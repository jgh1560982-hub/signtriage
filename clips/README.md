# Question avatar clips (`clips/`)

The question screen (S1) has a **video slot** for each of the six ASL questions, plus a
built-in animated signing-avatar illustration used while no clip exists.

| File | Purpose |
| --- | --- |
| `manifest.js` | `window.SIGNTRIAGE_CLIPS = { q1: 'clips/q1.mp4', … }`. Read by `app.js` on every question. Empty by default (`{}`), so the app shows the animated avatar and makes **no network request** (zero console errors). |
| `manifest.json` | Written by the generation script: generation ids, model, avatar, timestamps, usage seconds — evidence for the build log / `usage_log.md`. |
| `q1.mp4 … q6.mp4` | **Not committed yet.** Generate them on Day 2 (12/24) with the script below and commit them, because Sign-Speak output URLs are short-lived and media is removed after 30 days. |

## Generate the six clips (build time, once)

```bash
export SIGN_SPEAK_API_KEY="s8k_sk_…"        # SECRET key — local machine only, never in the browser
python3 scripts/make_question_clips.py      # → clips/q1.mp4 … clips/q6.mp4 + manifest.js
```

The script calls `POST /v1/sign/generations` (`model: slg.3.md`, `avatar: v2-subject-1`,
`background: solid`, `background_color: #1F4FD8`), polls
`GET /v1/sign/generations/{id}` until `completed`, downloads `output.url` (pre-signed;
do not send an `Authorization` header to S3), and rewrites `clips/manifest.js`.
Generated output media is kept by Sign-Speak for 30 days and then removed automatically;
the MP4s committed in `clips/` are the durable copy.

- Questions (keep in sync with `QUESTIONS` in `sample-data.js`):
  - Q1 "What brings you in today?"
  - Q2 "How long has this been going on?"
  - Q3 "On a scale of one to ten, how bad is the pain right now?"
  - Q4 "Are you allergic to any medicines?"
  - Q5 "What medicines do you take every day?"
  - Q6 "Anything else the nurse should know?"
- Actual generation (2026-12-23): six clips, **14.025 s** of `slg.3.md` → **0.374 credits**
  (~$0.094) at $0.40/min (1.6 credits/min). Check `GET /avatars` first if you want a
  different avatar id (`v2-subject-1`, `v2-subject-2`, `v2-subject-3` support the solid
  backdrop). Re-running with `--reuse-existing` reuses an already-completed generation
  for the same question instead of creating a second billed job.
- Avatar videos are generated with Sign-Speak's own signing avatar (our API output). Label
  them honestly in the demo video: *"Question videos: SignTriage avatar, Sign-Speak slg.3."*
- No third-party ASL footage is bundled in this repository. If paid signer clips are added
  later, put the script's files in `clips/sample/q1.mp4 … q6.mp4`, record the signer's
  written consent in `THIRD_PARTY.md`, and label them "Sample signing: ASL signer, paid,
  consented".
