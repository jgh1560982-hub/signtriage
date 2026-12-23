#!/usr/bin/env python3
"""SignTriage — real-asset smoke test (headless Chromium, real Sign-Speak API).

This is an OPTIONAL manual smoke test, separate from the mocked suite in
test_e2e.py. It uses the publishable key already configured in config.js and
makes one real upload + one IRIS 5 translation (a few hundredths of a credit).

Checks
  1. index.html loads config.js's publishable key (no typing).
  2. The question screen plays the real clips/q1.mp4 <video> (dimensions,
     readyState, currentTime advances; screenshot).
  3. "Start in ASL" → upload clips/q1.mp4 as Q1's answer through the UI →
     real POST /files → GET /files/{id} → POST /sign/translations →
     GET /sign/translations/{id} → DELETE /files/{id} → patient confirmation
     screen with IRIS 5's real text and confidence. Screenshot.
  4. Zero console errors and zero uncaught page errors.

Run (from signtriage-app/):
    python3 tests/verify_real_avatar_live.py

The publishable key stays in config.js/sessionStorage and is never printed.
"""
import functools
import http.server
import json
import socketserver
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parent.parent
SHOTS = APP_DIR / "screenshots"
SHOTS.mkdir(exist_ok=True)
OUT_JSON = APP_DIR / "tests" / "last_real_smoke.json"

BROWSER_ARGS = [
    "--autoplay-policy=no-user-gesture-required",
]


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass


def start_server():
    handler = functools.partial(_QuietHandler, directory=str(APP_DIR))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


def main():
    httpd, port = start_server()
    url = f"http://127.0.0.1:{port}/index.html"
    console_errors = []
    page_errors = []
    api_calls = []
    result = {"url": url, "ok": False, "steps": [], "api_calls": api_calls}

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=BROWSER_ARGS)
        ctx = browser.new_context(viewport={"width": 1280, "height": 800})
        page = ctx.new_page()

        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda exc: page_errors.append(str(exc)))

        def on_response(resp):
            if "api.sign-speak.com/v1/" in resp.url:
                api_calls.append({
                    "method": resp.request.method,
                    "path": resp.url.split("api.sign-speak.com", 1)[1],
                    "status": resp.status,
                })

        page.on("response", on_response)

        # ---- 1. Welcome picks up the shared publishable key from config.js
        page.goto(url)
        page.wait_for_selector("#screen-welcome:not([hidden])")
        page.wait_for_timeout(300)
        key_pill = page.inner_text("#key-state-pill")
        mode_chip = page.inner_text("#mode-chip")
        assert key_pill == "Demo key · config.js", f"config.js publishable key not loaded: {key_pill!r} / {mode_chip!r}"
        assert mode_chip == "Key ready · Live or Sample", f"unexpected mode chip: {mode_chip!r}"
        result["steps"].append({"name": "config.js publishable key loaded", "ok": True})

        # ---- 2. Question screen plays the real generated video
        page.click("#btn-sample")
        page.wait_for_selector("#screen-question:not([hidden])")
        page.wait_for_function(
            """() => { const v = document.getElementById('avatar-video');
                return v && !v.hidden && v.readyState >= 2 && v.videoWidth > 0; }""",
            timeout=15000,
        )
        video = page.evaluate(
            """() => { const v = document.getElementById('avatar-video');
                return { src: v.currentSrc || v.src, w: v.videoWidth, h: v.videoHeight,
                         duration: v.duration, readyState: v.readyState, muted: v.muted,
                         loop: v.loop, playsInline: v.playsInline }; }"""
        )
        assert "/clips/q1.mp4" in video["src"], f"Q1 video src unexpected: {video}"
        assert video["w"] == 628 and video["h"] == 512, f"unexpected dimensions: {video}"
        assert abs(float(video["duration"]) - 1.65) < 0.15, f"unexpected duration: {video}"
        # Replay and confirm playback advances (video is short, so sample quickly).
        page.click("#btn-replay")
        page.wait_for_timeout(350)
        playing = page.evaluate(
            """() => { const v = document.getElementById('avatar-video');
                return { currentTime: v.currentTime, paused: v.paused, ended: v.ended }; }"""
        )
        assert playing["currentTime"] > 0.05 or playing["ended"], f"avatar video did not advance: {playing}"
        result["video"] = dict(video, playback=playing)
        shot_question = SHOTS / "11-question-avatar-video-real.png"
        page.screenshot(path=str(shot_question))
        result["screenshots"] = [str(shot_question.relative_to(APP_DIR))]
        result["steps"].append({"name": "real avatar video plays on question screen", "ok": True})

        # ---- 3. Live mode: upload clips/q1.mp4 and reach real IRIS 5 confirmation
        page.click("#btn-exit")
        page.wait_for_selector("#screen-welcome:not([hidden])")
        page.check("#consent-check")
        page.click("#btn-start")
        page.wait_for_selector("#screen-question:not([hidden])")
        assert page.inner_text("#mode-chip") == "Live · Sign-Speak API", "live mode did not start"
        page.set_input_files("#file-input", str(APP_DIR / "clips" / "q1.mp4"))
        page.wait_for_selector("#screen-processing:not([hidden])", timeout=10000)
        page.wait_for_selector("#screen-confirm:not([hidden])", timeout=180000)
        page.wait_for_timeout(500)

        pending = page.evaluate(
            """() => { const p = window.SignTriageApp.state.pending || {};
                return { text: p.text, confidence: p.confidence, usageSeconds: p.usageSeconds,
                         translationId: p.translationId, live: p.live,
                         segments: (p.segments || []).map(s => ({ id: s.id, start: s.start, end: s.end })) }; }"""
        )
        confirm_text = page.inner_text("#confirm-text").strip()
        confirm_meta = page.inner_text("#conf-meta").strip()
        assert confirm_text, "IRIS 5 returned empty text"
        assert pending.get("live") is True, f"confirmation is not live: {pending}"
        assert pending.get("text") == confirm_text, "UI text differs from pending live result"
        assert pending.get("translationId"), "no translation id in pending result"
        result["live"] = {
            "text": confirm_text,
            "confidence": pending.get("confidence"),
            "usageSeconds": pending.get("usageSeconds"),
            "translationId": pending.get("translationId"),
            "segments": pending.get("segments"),
            "confirm_meta": confirm_meta,
        }
        shot_confirm = SHOTS / "12-live-iris-real-confirm.png"
        page.screenshot(path=str(shot_confirm))
        result["screenshots"].append(str(shot_confirm.relative_to(APP_DIR)))
        result["steps"].append({"name": "live upload → IRIS 5 translation → confirmation", "ok": True})

        # Verify actual API call sequence occurred (no mocks in this script).
        methods_paths = [(c["method"], c["path"]) for c in api_calls]
        result["steps"].append({"name": "real API calls observed", "ok": True, "calls": len(api_calls), "sequence": methods_paths})
        assert any(m == "POST" and p.endswith("/v1/files") for m, p in methods_paths), "no POST /v1/files observed"
        assert any(m == "POST" and p.endswith("/v1/sign/translations") for m, p in methods_paths), "no POST /sign/translations observed"
        assert any(m == "DELETE" and "/v1/files/" in p for m, p in methods_paths), "no DELETE /files/{id} observed"
        assert all(200 <= c["status"] < 300 for c in api_calls), f"non-2xx API response: {api_calls}"

        ctx.close()
        browser.close()

    httpd.shutdown()

    assert console_errors == [], f"console errors: {console_errors}"
    assert page_errors == [], f"page errors: {page_errors}"
    result["console_errors"] = console_errors
    result["page_errors"] = page_errors
    result["ok"] = True
    OUT_JSON.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("PASS  real avatar video + live IRIS 5 API smoke test (console errors 0)")
    print("video:", json.dumps(result["video"], ensure_ascii=False))
    print("live:", json.dumps(result["live"], ensure_ascii=False))
    print("api calls:")
    for c in api_calls:
        print(f"  {c['status']} {c['method']} {c['path']}")
    print("screenshots:", ", ".join(result["screenshots"]))
    print("result json:", str(OUT_JSON.relative_to(APP_DIR)))


if __name__ == "__main__":
    main()
