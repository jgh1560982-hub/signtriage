#!/usr/bin/env python3
"""
SignTriage — generate the six ASL question avatar videos.

Calls the Sign-Speak API once per question:

    POST https://api.sign-speak.com/v1/sign/generations
         { "model": "slg.3.md", "input": { "text": "<question>" },
           "avatar": "v2-subject-1", "background": "solid",
           "background_color": "#1F4FD8", "metadata": { "question": "q1" } }
    GET  https://api.sign-speak.com/v1/sign/generations/{id}   (poll until completed)
    GET  <output.url>                                            (short-lived MP4 URL)

and saves the results into  clips/q1.mp4 … clips/q6.mp4, then rewrites
clips/manifest.js (window.SIGNTRIAGE_CLIPS = {...}) so the app plays the real
avatar video in the question screen instead of the animated illustration.

Usage
    export SIGN_SPEAK_API_KEY="s8k_sk_..."      # SECRET key, local machine only
    python3 scripts/make_question_clips.py              # all six questions
    python3 scripts/make_question_clips.py --only q1    # a single question
    python3 scripts/make_question_clips.py --avatar v2-subject-2 --background-color "#1F4FD8"

Notes
  - This script is a build-time helper. The web app itself never sees a secret key
    and never calls /sign/generations from the browser.
  - Estimated cost: 6 questions x ~10 s = ~1 min of slg.3.md → about 1.6 credits (~$0.40).
  - Output URLs are short-lived and Sign-Speak removes generated media after 30 days,
    so the MP4s are downloaded into clips/ (commit them). Generated output files are
    managed by Sign-Speak; DELETE /files/{id} applies only to uploaded input files.
  - Needs only the Python standard library (3.8+).
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

API_BASE = os.environ.get("SIGNTRIAGE_API_BASE", "https://api.sign-speak.com/v1")
ROOT = Path(__file__).resolve().parent.parent
CLIPS_DIR = ROOT / "clips"

# Keep in sync with QUESTIONS in sample-data.js (id + text only).
QUESTIONS = [
    ("q1", "What brings you in today?"),
    ("q2", "How long has this been going on?"),
    ("q3", "On a scale of one to ten, how bad is the pain right now?"),
    ("q4", "Are you allergic to any medicines?"),
    ("q5", "What medicines do you take every day?"),
    ("q6", "Anything else the nurse should know?"),
]


def request_json(method, path, key, payload=None, headers=None, raw=False, auth=True):
    url = (path if path.startswith("http") else API_BASE + path)
    body = None
    req_headers = {"Authorization": "Bearer " + key} if auth else {}
    if headers:
        req_headers.update(headers)
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            data = res.read()
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")
        raise SystemExit(f"HTTP {err.code} on {method} {path}: {detail}")
    except urllib.error.URLError as err:
        raise SystemExit(f"Network error on {method} {path}: {err}")
    if raw:
        return data
    if not data:  # e.g. 204 No Content from DELETE /files/{id}
        return None
    try:
        return json.loads(data.decode("utf-8"))
    except ValueError:
        return None


def find_existing_generation(key, qid, avatar, background_color):
    """Return a completed SignTriage job for this question, so a retry after a
    download/network error does not create (and bill) a second generation."""
    data = request_json("GET", "/sign/generations?limit=100", key)
    jobs = data.get("data", []) if isinstance(data, dict) else []
    for job in jobs:
        meta = job.get("metadata") or {}
        if (
            job.get("status") == "completed"
            and job.get("model") == "slg.3.md"
            and job.get("avatar") == avatar
            and job.get("background") == "solid"
            and job.get("background_color") == background_color
            and meta.get("question") == qid
            and meta.get("app") == "SignTriage"
        ):
            return job
    return None


def generate_one(key, qid, text, avatar, background_color, poll_seconds, reuse_existing=False):
    job = find_existing_generation(key, qid, avatar, background_color) if reuse_existing else None
    if job is not None:
        print(f"[{qid}] reusing completed generation {job['id']}")
    else:
        print(f"[{qid}] POST /sign/generations  «{text}»")
        job = request_json(
            "POST",
            "/sign/generations",
            key,
            payload={
                "model": "slg.3.md",
                "input": {"text": text},
                "avatar": avatar,
                "background": "solid",
                "background_color": background_color,
                "metadata": {"question": qid, "app": "SignTriage"},
            },
            headers={"Idempotency-Key": str(uuid.uuid4())},
        )
    gen_id = job["id"]
    started = time.time()
    while True:
        if job.get("status") == "completed":
            break
        if job.get("status") in ("failed", "canceled"):
            err = job.get("error") or {}
            raise SystemExit(f"[{qid}] generation {job.get('status')}: {err.get('code')} {err.get('message')}")
        if time.time() - started > 600:
            raise SystemExit(f"[{qid}] timed out waiting for generation {gen_id}")
        time.sleep(poll_seconds)
        job = request_json("GET", f"/sign/generations/{gen_id}", key)
        print(f"[{qid}]   status: {job.get('status')}")

    output = job.get("output") or {}
    url = output.get("url")
    if not url:
        raise SystemExit(f"[{qid}] completed but no output.url: {job}")
    # output.url is an absolute pre-signed S3 URL. Sending an Authorization
    # header as well makes S3 reject the request, so download without auth.
    mp4 = request_json("GET", url, key, raw=True, auth=False)
    out_path = CLIPS_DIR / f"{qid}.mp4"
    out_path.write_bytes(mp4)
    print(f"[{qid}] saved {out_path.relative_to(ROOT)} ({len(mp4) / 1024:.0f} KB)")

    # Generated output media stays on Sign-Speak for 30 days and is removed
    # automatically. DELETE /v1/files/{id} is only for uploaded input files, so
    # do not call it with an output file_id (it returns 404).
    file_id = output.get("file_id")

    return {
        "question": qid,
        "text": text,
        "generation_id": gen_id,
        "model": job.get("model"),
        "avatar": job.get("avatar"),
        "background": job.get("background"),
        "background_color": job.get("background_color"),
        "output_file_id": file_id,
        "duration_sec": output.get("duration_sec"),
        "usage": job.get("usage"),
        "saved": f"clips/{qid}.mp4",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


def write_manifests(records):
    # Rebuild the mapping from the MP4s actually present in clips/ (keeps clips
    # generated in earlier runs, e.g. when using --only q1).
    mapping = {}
    for mp4 in sorted(CLIPS_DIR.glob("q*.mp4"), key=lambda p: int(p.stem[1:]) if p.stem[1:].isdigit() else 999):
        mapping[mp4.stem] = f"clips/{mp4.name}"
    for rec in records:
        mapping[rec["question"]] = rec["saved"]
    ordered = {k: mapping[k] for k in sorted(mapping, key=lambda x: int(x[1:]))}
    existing_js = CLIPS_DIR / "manifest.js"
    js = (
        "/* SignTriage — avatar question clips manifest (written by scripts/make_question_clips.py).\n"
        " * Generated with POST /v1/sign/generations (model slg.3.md). Do not edit by hand. */\n"
        "window.SIGNTRIAGE_CLIPS = " + json.dumps(ordered, indent=2) + ";\n"
    )
    existing_js.write_text(js, encoding="utf-8")

    manifest_json = CLIPS_DIR / "manifest.json"
    history = []
    if manifest_json.exists():
        try:
            history = json.loads(manifest_json.read_text(encoding="utf-8")).get("clips", [])
        except Exception:  # noqa: BLE001
            history = []
    history.extend(records)
    manifest_json.write_text(json.dumps({"clips": history}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("wrote clips/manifest.js and clips/manifest.json")
    print("mapping:", ordered)


def main():
    parser = argparse.ArgumentParser(description="Generate SignTriage's six ASL question avatar clips (Sign-Speak slg.3).")
    parser.add_argument("--only", action="append", default=None, metavar="q1", help="generate only this question id (repeatable)")
    parser.add_argument("--avatar", default="v2-subject-1", help="avatar id from GET /avatars (default: v2-subject-1)")
    parser.add_argument("--background-color", default="#1F4FD8", help="backdrop for background: solid (default #1F4FD8)")
    parser.add_argument("--poll-seconds", type=float, default=2.0, help="polling interval (default 2 s)")
    parser.add_argument(
        "--reuse-existing",
        action="store_true",
        help="reuse a completed SignTriage generation for the same question instead of creating a new one",
    )
    args = parser.parse_args()

    key = os.environ.get("SIGN_SPEAK_API_KEY", "").strip()
    if not key.startswith("s8k_sk_"):
        raise SystemExit("Set SIGN_SPEAK_API_KEY to a SECRET key (s8k_sk_…). Do not use a publishable key here.")
    if not API_BASE.startswith("https://") and "localhost" not in API_BASE and "127.0.0.1" not in API_BASE:
        raise SystemExit("SIGNTRIAGE_API_BASE must be https")

    CLIPS_DIR.mkdir(exist_ok=True)
    todo = [(qid, text) for qid, text in QUESTIONS if not args.only or qid in args.only]
    records = []
    for qid, text in todo:
        records.append(generate_one(key, qid, text, args.avatar, args.background_color, args.poll_seconds, args.reuse_existing))
    write_manifests(records)
    total = sum((r.get("usage") or {}).get("input_seconds", 0) or 0 for r in records)
    print(f"done: {len(records)} clip(s), {total:.1f} s of signing generated")


if __name__ == "__main__":
    sys.exit(main())
