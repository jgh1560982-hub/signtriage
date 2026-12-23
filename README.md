# SignTriage — Sign your way in

An ASL-speaking front desk for clinics. A signing avatar asks six short intake questions in
American Sign Language, the patient answers in ASL, **IRIS 5** turns the signing into
English, **the patient confirms it**, and the nurse receives a structured English summary
with confidence flags, the original clips, and a one-tap correction loop that sends segment
feedback back to Sign-Speak.

Built solo as a static web app (no build step, no server, no database) with the
**Sign-Speak API** for the **IRIS 5 Hackathon**.

> **Demo prototype — not for real medical use.** Do not enter real medical information.

---

## What it is

| | |
| --- | --- |
| **Who it is for** | Deaf ASL users who walk into a clinic, urgent care or emergency department when no interpreter is available — and the front-desk nurse who has to take their intake. |
| **Problem** | The clipboard. A Deaf adult who signs is handed an English form about allergies, medicines and pain — in their second language, at a stressful moment. |
| **What SignTriage does** | Turns a clinic tablet into a six-question ASL intake: avatar asks in ASL → patient signs → IRIS 5 translates → **patient confirms** → nurse gets a clean, structured summary with `High` / `Check` confidence badges. |
| **What it is not** | It does not replace an interpreter. It fixes the first five minutes of a visit — the sign-in, before the nurse sees the patient. The sample patient even signs *“I need an interpreter for the rest of the visit.”* |
| **Modes** | **Try a sample patient** — the whole 5-screen flow with six pre-written sample answers (no camera, no API call, clearly labelled *demo data*). **Start in ASL** — live: records the answer (or uploads a video) and calls the Sign-Speak API. |
| **Language** | English / ASL only (`ase` → `en`), which is all the Sign-Speak API supports today. |

---

## Try it in 2 minutes (judges)

1. Open the hosted demo: **https://jgh1560982-hub.github.io/signtriage/** (or open `index.html` locally).
2. Press **“Try a sample patient”**. That is the whole app: six questions, confirmation, the
   nurse summary, edit + feedback — with no camera, no key and no API call. The screen
   says *Sample mode — pre-written sample data* on every relevant step.
3. Want the real pipeline? In the **“Judges & developers: connect a Sign-Speak key”**
   panel on the welcome screen, paste a **publishable key** (`s8k_pk_…`; stored in
   `sessionStorage` for that tab only), tick the consent box and press **“Start in ASL”**.
   Allow the camera, tap **“Sign my answer”**, wait for the 3-2-1 countdown, sign, then tap
   **“Done signing”** (or let it stop at 15 s). If the camera is blocked you can use
   **“Upload a video instead”**.
4. On the hosted submission build the publishable key may already be in `config.js`
   (quota-capped, see [Deploy to GitHub Pages](#deploy-to-github-pages)), in which case
   step 3 skips the key panel.

A full session is six answers. Each answer: record ≤ 15 s → `POST /files` → `GET /files/{id}`
→ `POST /sign/translations` (`iris.5.glance`, `ase` → `en`, `srt`) → poll
`GET /sign/translations/{id}` → `DELETE /files/{id}` → **patient confirms** → nurse summary.

---

## Screenshots

| Welcome (1280×800) | Question 1 of 6 (tablet 1024×768) |
| --- | --- |
| ![Welcome](screenshots/01-welcome.png) | ![Question](screenshots/02-question-tablet.png) |

| Patient confirmation — low confidence (tablet) | Nurse summary — sample patient |
| --- | --- |
| ![Low confidence](screenshots/03-confirm-low-confidence-tablet.png) | ![Summary](screenshots/04-nurse-summary.png) |

| Nurse edit → segment feedback (simulated in sample mode) | Live session (mocked API, automated test) |
| --- | --- |
| ![Edit + feedback](screenshots/05-nurse-edit-feedback.png) | ![Live summary](screenshots/10-live-summary-mock.png) |

| Welcome (phone 390×844) | Question (phone) | Confirm — low confidence (phone) | Summary (phone) |
| --- | --- | --- | --- |
| ![Mobile welcome](screenshots/06-welcome-mobile.png) | ![Mobile question](screenshots/07-question-mobile.png) | ![Mobile confirm](screenshots/08-confirm-low-mobile.png) | ![Mobile summary](screenshots/09-nurse-summary-mobile.png) |

*All screenshots were produced by `tests/test_e2e.py` in headless Chromium at the stated
viewports. Screenshot 10 comes from the live pipeline driven against a mocked Sign-Speak
API (no real key was used).*

---

## How it works — five screens

| Screen | What the patient / nurse sees | Key behaviours |
| --- | --- | --- |
| **S0 Welcome & consent** | “Sign your way in.” · **Start in ASL** · **Try a sample patient** · consent checkbox (demo prototype, no real medical info, videos sent to Sign-Speak and deleted right after) · key panel for judges | `Start in ASL` needs the consent box and a publishable key; refuses `s8k_sk_…` secret keys in the browser |
| **S1 Question (1/6 … 6/6)** | Progress dots + bar · **avatar video slot** (plays `clips/qN.mp4` if present, otherwise a built-in animated signing avatar) · Replay question · the question in large type · **Sign my answer** · **Upload a video instead** (live only) | 3-second countdown → record up to 15 s (or **Done signing**) → camera stream stopped immediately · sample mode runs a clearly labelled demo signing sequence instead |
| **S2 Processing** | “IRIS 5 is reading your signing…” with the four signed step rows (upload → check → translate → delete) · “Almost there…” after 5 s · on error: plain message + **Try again** / **Back to the question** | Upload `purpose` part **before** `file` · poll file until `ready` · `Idempotency-Key` UUID per translation · poll translation every 1 s · `DELETE` the file right after the translation (also on failure) · retry on 429 / 502–504 / network |
| **S3 Patient confirmation** | “IRIS 5 heard: …” in huge type · amber **⚠ Please check — sign again if this is not right.** when confidence < 0.55 (or missing) · **Yes, that’s right** · **Sign again** · **▶ Replay my clip** (live) | Nothing enters the summary until the patient taps “Yes”. “Sign again” discards the answer and re-asks the same question; clips stay in browser memory only |
| **S4 Nurse summary** | Six structured fields (Chief complaint · Duration · Pain 0–10 · Allergies · Medicines · Other), each with `High` / `Check` badge, confidence number, **See original words** (timed segments + segment id), **Play clip**; **Edit summary**, **Copy summary**, **Download .txt**, **New patient**; footer with API request count + estimated credits | Edit → **Save change** → **Send correction to Sign-Speak** → `POST /v1/feedback` with that answer’s `segment_id`, `rating: "bad"`, `correction`, `comment` · rule-based extraction (no LLM): duration → “3 days”, pain → “7 / 10”, failed parse → `Check` · printing CSS hides controls |

### Structured extraction (`parser.js`) — deterministic, no hallucination

| Field | Rule | Example |
| --- | --- | --- |
| Chief complaint, Allergies, Medicines, Other | Recognized sentence, tidied (first letter capitalized, closing period) | “i take ibuprofen for the pain” → “I take ibuprofen for the pain.” |
| Duration | Digits or number words + hour/day/week/month/year, “a couple of”, “a few”, “since Monday”, “yesterday”, “this morning”, “last night” | “Three days.” → **3 days**; unparseable → raw text + `Check` |
| Pain (0–10) | “seven out of ten”, “7/10”, digits 0–10, words zero–ten | “Seven.” → **7 / 10**; not found → “Not detected — nurse check” + `Check` |

**Confidence**: IRIS 5 returns one relative score per request (0–1) for the whole answer —
[the docs say it is not a calibrated probability](https://docs.sign-speak.com/api-reference/sign/get-a-sign-translation),
so the UI only ever says *relative score*. Below **0.55** (starting threshold, tune after
real measurements) — or a missing score, or a failed parse — the field is flagged
`Check` and the patient sees the amber “Please check” card.

### URL state, storage and privacy

- **No server, no database.** All state lives in the browser tab’s memory; a reload clears
  it. `sessionStorage` holds only a publishable key if a judge types one (cleared on tab close).
- The publishable key is public by design; cap it in the portal (e.g. `credit_limit` 60
  credits, `max_realtime_sessions` 2) so exposure is bounded to about $15.
- **Uploaded clips are deleted from Sign-Speak right after translation**
  (`DELETE /v1/files/{file_id}`), including when the translation fails.
- The original clip stays only as an in-tab `blob:` URL so the patient and nurse can replay
  it during the session.
- No analytics, no tracking pixels, no ads, no third-party scripts, no fonts fetched from a CDN.

---

## Sign-Speak API integration

All requests go from the browser to `https://api.sign-speak.com/v1` with
`Authorization: Bearer <publishable key s8k_pk_…>` (the API answers CORS from any origin).
Client code: `api.js`.

| # | Feature | Endpoint | Details |
| --- | --- | --- | --- |
| 1 | Six ASL question avatar videos | `POST /sign/generations` → `GET /sign/generations/{id}` | `model: slg.3.md`, `input: { text }`, `avatar: v2-subject-1`, `background: solid`, `background_color: #1F4FD8`. Build-time only: `scripts/make_question_clips.py` downloads the MP4s into `clips/` and rewrites `clips/manifest.js`. The browser plays whichever clips are listed there. |
| 2 | Upload the patient’s answer | `POST /files` | `multipart/form-data` with **`purpose` appended before `file`** (the API refuses a file sent first with 400). `GET /files/{id}` is polled until `status: ready` (`rejected` → user message). |
| 3 | **ASL → English (IRIS 5)** | `POST /sign/translations` → `GET /sign/translations/{id}` | Body: `{ model: "iris.5.glance", input: { file_id }, sign_language: "ase", language: "en", response_format: "srt", metadata: { question: "q1", session, app } }`, header `Idempotency-Key: <uuid>`. 202 → `slrtx_…`; polled every 1 s until `completed` (reads `text`, `segments[]`, `confidence`, `caption_file.url`, `usage.input_seconds`). |
| 4 | Delete the clip | `DELETE /files/{file_id}` | Called immediately after the translation completes — and also when it fails. |
| 5 | Nurse correction | `POST /feedback` | `{ segment_id, rating: "bad", correction, comment: "SignTriage nurse corrected at front desk (field: …)" }`. `segment_id` is the answer’s recognized segment id (first segment). Each field card shows the exact segment id it will send. |

**Error handling** (mapped to patient-friendly text at S2, with no dead ends):

| Status / code | Behaviour |
| --- | --- |
| `409 file_not_ready` | Wait 0.5 s and ask again |
| `429 rate_limited` | Honour `Retry-After` (auto-retry, up to 3 times) |
| `502 / 503 / 504`, network error | Exponential backoff 1 s → 2 s → 4 s |
| `402` / `insufficient_credits` / `quota_exceeded` | “This Sign-Speak key has run out of credits (quota)…” |
| `422 unsupported_media` | “We could not read that video. Please sign again or upload an MP4 file.” |
| `401` | “The Sign-Speak key was not accepted…” |
| Empty `text` from IRIS 5 | “IRIS 5 did not catch any signing in that clip. Please sign again…” |

**Estimated cost for one full six-question session** (`iris.5.glance` batch, $0.125/min =
0.5 credits/min; 1 credit = $0.25): 6 clips × ~6 s ≈ 0.6 min → **≈ 0.3 credits (~$0.07)**.
The summary footer shows the live count of API requests and an estimated credit line
(clearly marked *Estimate only — see GET /v1/usage*).

**Question clips** (build-time, one-off): six clips of `slg.3.md` came to **14.025 s →
0.374 credits (~$0.094)** at 1.6 credits/min. See [`clips/README.md`](clips/README.md).

---

## Honest labels — what is real and what is sample

| Thing | Sample mode (“Try a sample patient”) | Live mode (“Start in ASL”) |
| --- | --- | --- |
| Questions | The six fixed questions (text + animated avatar, or `clips/qN.mp4`) | Same |
| Answers | **Pre-written sample answers** in `sample-data.js` (Maya R., 3-day fever). *Not* IRIS 5 output and *not* a real person. Banner at S1, card label at S3, notice at S4, `— SAMPLE DATA` in the `.txt`. | The patient’s own recorded/uploaded clip, translated by IRIS 5 |
| Confidence values | Fixed demo numbers chosen to show both `High` and `Check` (Q3 = 0.47) | IRIS 5 `confidence` field (or “no score” → `Check`) |
| Segments / segment ids | `seg_demo_q1 … q6` | `segments[].id` from the translation response |
| “Send correction to Sign-Speak” | **Simulated** after 650 ms; the result text says *simulated in sample mode, no API call was made* | Real `POST /v1/feedback` (the card shows the returned feedback id) |
| “Play clip” | Explains that no clip is bundled in sample mode | Replays the recorded blob in a dialog |
| Usage counter | `Sample mode (simulated): 21 API requests · ≈ 0.28 credits` — counted, not called | Actual fetch count + estimated credits |

No third-party footage is bundled. If paid, consenting ASL signer clips are added later,
they go under `clips/sample/` and are listed in `THIRD_PARTY.md` with the signer’s written
consent, and are labelled in the demo video as *“Sample signing: ASL signer, paid,
consented”*. Avatar-generated clips are labelled *“SignTriage avatar — Sign-Speak slg.3.md”*.

---

## Accessibility & UX choices

- Large type and **≥ 84 px primary buttons** (`Start in ASL`, `Sign my answer`,
  `Yes, that’s right`, `Sign again`); every control is ≥ 44 px tall.
- **No typing required** for the patient: only big buttons. Keyboard focus is moved to
  the question/summary heading on each screen change; visible 3 px focus ring.
- High contrast palette, text labels always accompany colour badges (`High`/`Check`
  include words, not just green/amber).
- `prefers-reduced-motion` turns off the avatar animation and screen transitions.
- Responsive from 360 px phones to 1024×768 tablets (landscape) and desktops; no
  horizontal scroll at 390 px (checked in the automated test).
- `aria-live` status on processing steps, the answer card and toasts; native `<dialog>`
  for clip playback; print stylesheet for a clean summary printout.

---

## Run locally

No build step, no dependencies. Any static file server works:

```bash
cd signtriage-app
python3 -m http.server 8080
# open http://localhost:8080/
```

Opening `index.html` directly (`file://`) also works for sample mode; use `http://localhost`
or HTTPS for the camera (browsers require a secure context for `getUserMedia`).

### Automated tests (`tests/test_e2e.py`)

```bash
pip install playwright && playwright install chromium
python3 tests/test_e2e.py
```

Headless Chromium drives the real UI. Latest run: **6/6 passed, 0 console errors, 0
uncaught page errors** (stored in `tests/last_run.json`).

| Test | What it verifies |
| --- | --- |
| `parser units` | Duration (digits, words, “since Monday”, “a couple of”), pain (words, “x out of ten”, “7/10”, none), 0.55 threshold boundary, sentence tidy, timestamps |
| `config.js shared key` | A publishable key in `config.js` is picked up automatically; a secret key in `config.js` is ignored |
| `sample patient flow (desktop + tablet)` | Consent gate; secret key & bad-prefix refusal; key save in `sessionStorage`; all 5 screens; progress dots; **Sign again** discards the pending answer and re-asks Q1; low-confidence badge at Q3 (0.47); 6 fields with 5 `High` / 1 `Check`; `3 days`, `7 / 10`; “See original words” segments + ids; sample-mode clip dialog; edit → save → simulated feedback; `.txt` download contents; copy; New patient reset; screenshots 01–05 |
| `mobile 390x844` | No horizontal overflow and no element past the right edge on welcome / question / confirm / summary; every visible button ≥ 44 px; screenshots 06–09 |
| `live mode (mocked Sign-Speak API + fake camera)` | `MediaRecorder` recording after the 3-2-1 countdown and **Done signing**; replay dialog; exact call order `POST /files → GET /files ×2 → POST /sign/translations → GET /sign/translations ×2 → DELETE /files`; multipart **`purpose` before `file`**; `Authorization: Bearer s8k_pk_…`; `model: iris.5.glance`, `input.file_id`, `sign_language: ase`, `language: en`, `response_format: srt`, `metadata.question`, unique `Idempotency-Key`; upload fallback for Q2–Q6; 4 `High` / 2 `Check`; 6 deletes; `POST /feedback` body (`segment_id`, `rating: bad`, `correction`, `comment`); usage count equals the requests actually sent; screenshot 10 |
| `live error path (422)` | `unsupported_media` shows the message + **Try again / Back to the question**, the uploaded file is still deleted, nothing is added to the summary, and there are no app-level console errors |

*This build sandbox has no system libnss; on machines without the Playwright system
libraries run it with `LD_LIBRARY_PATH=<folder with libnspr4.so> python3 tests/test_e2e.py`.
Screenshots are written to `screenshots/`.*

---

## Deploy to GitHub Pages

Target: `https://jgh1560982-hub.github.io/signtriage/` — free, HTTPS (camera allowed), no build.

**Pages settings (summary)**

| Setting | Value |
| --- | --- |
| Repository | `jgh1560982-hub/signtriage` — **Public** (also serves as technical verification) |
| Source | Deploy from a branch |
| Branch / folder | `main` · `/ (root)` — this `signtriage-app/` folder becomes the repo root |
| Build command | none (static HTML/CSS/JS) |
| Environment variables | none |
| `.nojekyll` | included at the root so files are served as-is |
| Custom domain / HTTPS | none / default `github.io` certificate |
| Cost | $0 |

**Steps (one time — done: repo created, `main` pushed, Pages enabled on `main` · `/` root)**

1. Create the public repository `signtriage` under the `jgh1560982-hub` account.
2. From inside `signtriage-app/`:
   ```bash
   git init -b main
   git add . && git commit -m "SignTriage MVP — IRIS 5 Hackathon"
   git remote add origin https://github.com/jgh1560982-hub/signtriage.git
   git push -u origin main
   ```
3. Repository → **Settings → Pages → Build and deployment**: Source **Deploy from a branch**,
   Branch **main**, folder **/ (root)** → **Save**.
4. Wait 1–2 minutes → `https://jgh1560982-hub.github.io/signtriage/`.
5. *(Recommended for judges)* Create a **publishable** key in the Sign-Speak portal with
   `credit_limit: 60` credits and `max_realtime_sessions: 2` (`POST /v1/admin/api_keys`,
   `type: "publishable"`), put it in `config.js` (`window.SIGNTRIAGE_PUBLISHABLE_KEY =
   's8k_pk_…';`) and commit. Never put `s8k_sk_…` in this file; the app ignores secret keys.
6. Verify in an incognito window (clean device):
   - [ ] `https://` URL loads; **“Try a sample patient”** completes all 6 questions with no key
   - [ ] (with key) **Start in ASL** → allow camera → record → confirmation → summary
   - [ ] Camera prompt appears (HTTPS / localhost required for `getUserMedia`)
   - [ ] Phone width: no horizontal scroll; all buttons tappable
   - [ ] No console errors (DevTools open)
   - [ ] Repo link, README screenshots and `.txt` download work
7. If Pages is unavailable: drag the folder into Netlify Drop or Cloudflare Pages (static,
   no build). Same files, same HTTPS.

**Updates after deployment:** edit → `git commit` → `git push`; Pages redeploys in ~1 min.
Key rotation: update `config.js` (one line) → commit. Keeping the site live until **Jan 5** is
required for judging (free, no ongoing cost).

---

## 3-minute demo video checklist

Requirement: **≤ 3:00**, YouTube or Vimeo **unlisted/public**, **English or ASL** audio,
shows the working app. Target **2:45**.

**Before recording**

- [ ] Clean browser profile (no extensions, no bookmarks bar, zoom 100%), notifications off,
      one tab only; 1280×800 or tablet 1024×768 window — the layout was designed for this
- [ ] Decide the mode: real live session (needs a real ASL signer clip, paid & consented
      or the SignTriage avatar) **or** the sample patient (label it honestly on screen —
      the app already says *Sample patient — demo data*)
- [ ] `config.js` key present (or key typed in the panel); camera/mic permission prompt
      pre-accepted so it does not appear during the take
- [ ] Rehearse the clicks once; keep mouse movement slow, pause ~0.5 s so each result is readable
- [ ] English narration script ready (own voice or TTS); no copyrighted music (or CC0/directly generated)

**Storyboard (2:45)**

| Time | Screen | English narration |
| --- | --- | --- |
| 0:00–0:15 | Black → caption “9:40 p.m. Urgent care.” | “9:40 p.m. Urgent care. The interpreter line closed an hour ago. Maya is Deaf, and she has had a fever for three days.” |
| 0:15–0:35 | 3 problem cards (text only) | “Millions of people sign. Almost every waiting room still hands them a clipboard. For many Deaf adults, reading and writing English is hard, stressful work — and what is on that clipboard is allergies, medicines, and pain. The interpreter is usually not there. The clipboard always is.” |
| 0:35–0:45 | SignTriage welcome | “This is SignTriage. It turns a clinic tablet into an ASL-speaking front desk. No app. No account. No typing.” |
| 0:45–1:40 | **Real app walkthrough** (sample patient or live, start to finish) | (0:45) “Maya taps Try a sample patient.” (0:52) “The signing avatar asks in ASL. She signs her answer.” (1:00) “IRIS 5 reads it.” (1:08) “And nothing moves on until Maya confirms that it says what she meant.” (1:16) “Pain: seven out of ten — low confidence, so it is flagged for a check.” (1:24) “Six questions later, the nurse gets a structured summary with a confidence flag on anything unsure, and the original clip one tap away.” (1:32) “When the nurse corrects a sentence, SignTriage sends that correction straight back to Sign-Speak as segment feedback.” |
| 1:40–2:05 | Architecture slide (static image) | “How it works: SignTriage is a static web app that calls the Sign-Speak API directly. Sign generations makes the six ASL question videos. Files and sign translations with IRIS 5 Glance turn each answer into English, with timed segments and a relative confidence score. Low confidence asks the patient to sign again. And the feedback endpoint carries the nurse’s corrections back to Sign-Speak.” |
| 2:05–2:35 | Honest scope slide | “SignTriage does not replace an interpreter. It fixes the first five minutes of a visit — when there is no interpreter and someone hands over a clipboard. Next: a question builder for each clinic, a one-tap hand-off to a live interpreter, and a signed summary sent back to the patient in ASL.” |
| 2:35–2:45 | End card | “SignTriage. Sign your way in.” + demo URL + “Built solo with the Sign-Speak API for the IRIS 5 Hackathon.” |

**Recording & post**

- [ ] Record at 1080p / 30 fps; **two takes** (one with burn-in captions, one clean)
- [ ] Add English narration + burned-in English captions; no third-party audio/images
- [ ] Show the honest labels on screen: *Sample patient — demo data* (already visible in
      sample mode); if avatar clips are used: *“Question videos: SignTriage avatar —
      Sign-Speak slg.3.md”*; if a human signer: *“Sample signing: ASL signer, paid, consented”*
- [ ] Final length **≤ 3:00** (check the exported file, not the timeline)
- [ ] Upload to YouTube as **Unlisted** (not Private); title “SignTriage — ASL clinic check-in
      (IRIS 5 Hackathon demo)”; description with demo URL + repo + honest notes; language English
- [ ] Open the video link in an incognito window → plays without sign-in, length shows ≤ 3:00
- [ ] Keep the URL for the submission form (`Demo video` field)

---

## Final English submission copy (for the hackathon form)

> Character counts use Python `len()` including spaces and newlines. **`[…]` placeholders
> must be replaced with the final live URL / repo URL at submission time.** All four long
> answers are under the 1,000-character limit.

**Short description** — 295 chars (one or two sentences)

```text
SignTriage turns a clinic waiting-room tablet into an ASL-speaking front desk. A signing avatar asks six intake questions in ASL, the patient answers in ASL, IRIS 5 translates each answer to English, the patient confirms it, and the nurse gets a structured English summary with confidence flags.
```

**What problem does it solve, and who is it for?** — 769 / 1,000 chars

```text
Walk-in clinics, urgent care centers and emergency departments often have no ASL interpreter when a Deaf patient arrives. The front desk hands over a clipboard, and a Deaf adult who signs is left to read and write in English, a second language, about something urgent and stressful. Mistakes in allergies, medicines or pain levels can be dangerous, and the nurse gets guesswork instead of a clear story.

SignTriage is for those patients and the front-desk staff helping them. On a tablet, a signing avatar asks six short intake questions in ASL. The patient answers in ASL; IRIS 5 turns the signing into English; the patient confirms what it said; then the nurse gets a plain-English summary with confidence flags and the original clips. No app, no account, no typing.
```

**Which parts are new?** — 621 / 1,000 chars

```text
Everything in SignTriage is new and was built during the Submission Period. It is a brand-new project, not an extension of earlier work: the five-screen intake flow, the six-question set, the avatar question slots, the patient confirmation step, the rule-based English summary (duration normalization and 0–10 pain parsing), the confidence "Check" flag, the nurse correction loop and the usage counter are all new. No third-party footage is bundled: "Try a sample patient" uses six pre-written sample answers that the UI clearly labels as demo data, and live mode uses clips the patient records or uploads in the browser.
```

**How is Sign-Speak’s technology integrated?** — 931 / 1,000 chars

```text
SignTriage is a static web app that calls the Sign-Speak API directly from the browser with a quota-capped publishable key. (1) POST /v1/sign/generations (slg.3.md) creates the six ASL question avatar videos the question screen plays; scripts/make_question_clips.py generates them. (2) For each answer, POST /v1/files uploads the clip (purpose before file), GET /v1/files/{id} waits for ready, and POST /v1/sign/translations with model iris.5.glance (sign_language ase, language en, response_format srt, Idempotency-Key, metadata) turns the ASL into English text, timed segments and a confidence score. IRIS 5 Glance is the heart of the app: every word the nurse reads comes from it. (3) GET /v1/sign/translations/{id} polls until completed, then DELETE /v1/files/{id} removes the clip. (4) When the nurse corrects a field, POST /v1/feedback sends the segment_id, rating bad and the correction. Confidence below 0.55 is flagged Check.
```

**Technical verification** — 547 / 1,000 chars

```text
Public repository: https://github.com/jgh1560982-hub/signtriage (MIT). Hosted demo: https://jgh1560982-hub.github.io/signtriage/. The README has a 2-minute walkthrough; "Try a sample patient" runs a full patient through all five screens without a camera or a key. The repo includes tests/test_e2e.py (Playwright), which drives the live pipeline against a mocked Sign-Speak API and checks request payloads (purpose before file, iris.5.glance, Idempotency-Key, DELETE after translation, POST /feedback), the question-clip generation script, and the sample data used by the demo mode.
```

**Working prototype field** — `https://jgh1560982-hub.github.io/signtriage/` (GitHub Pages). The site must stay reachable until
**Jan 5, 2027**.

**Demo video field** — `[UNLISTED YOUTUBE URL]` (≤ 3:00, English).

---

## Repository map

```text
signtriage-app/
├── index.html                 five screens (S0–S4), dialogs, toast — static markup
├── styles.css                 responsive, high-contrast styles + print + reduced-motion
├── app.js                     state machine: sample + live flows, recording, summary, feedback
├── api.js                     Sign-Speak v1 client: files, translations, generations, feedback, retries, polling
├── parser.js                  rule-based structured extraction (duration, pain, badges), summary .txt
├── sample-data.js             six questions, pre-written sample answers, pricing constants
├── config.js                  optional quota-capped publishable key for the deployed demo (empty)
├── clips/
│   ├── manifest.js            window.SIGNTRIAGE_CLIPS = {} (written by the generation script)
│   └── README.md              how to generate clips/q1.mp4 … q6.mp4
├── scripts/
│   └── make_question_clips.py build-time: POST /sign/generations (slg.3.md) → clips/*.mp4 + manifest
├── tests/
│   ├── test_e2e.py            Playwright end-to-end suite (6 tests, mocked API for live mode)
│   └── last_run.json          result of the last run
├── screenshots/               10 screenshots produced by the test suite
├── LICENSE                    MIT
├── .nojekyll                  serve files as-is on GitHub Pages
└── README.md                  this file
```

---

## Limitations and next steps

- **Not a medical device.** No HIPAA/BAA readiness yet; real deployment would need a
  covered-entity agreement, audit logging and encrypted storage. No real patient data.
- **ASL → English only** (`ase` → `en`) — the only language pair the API supports today.
  A Korean Sign Language version is not possible with this API.
- **Accuracy**: short utterances work best; names, fingerspelled words and fast signing may
  be misread — that is why every answer is patient-confirmed, low confidence is flagged,
  and the nurse can replay the clip and correct the text.
- **Feedback granularity**: one `POST /feedback` per corrected field, attached to the
  answer’s first `segment_id`; very long multi-segment answers would benefit from
  per-segment corrections.
- **Not shipped in this MVP** (possible next steps): real-time WebRTC interim captions
  (`/realtime/client_secrets` + `/realtime/calls`), signing the confirmed summary back to
  the patient with `/sign/generations`, audio TTS prompts, a per-clinic question builder,
  and a one-tap hand-off to a live interpreter.
- **Recording format**: Chrome records `video/webm` (vp8/vp9), Safari `video/mp4`; the API
  detects the format from the bytes — verify webm acceptance with a real key on Day 2; the
  “Upload a video instead” fallback covers browsers where recording is blocked.
- **Key in `config.js`** is public; its quota must be capped (60 credits) and rotated after
  the judging window.

## License

MIT — see [`LICENSE`](LICENSE). Built solo with the Sign-Speak API for the IRIS 5 Hackathon
(Dec 2026 – Jan 2027).
