#!/usr/bin/env python3
"""
SignTriage — automated end-to-end test (Playwright, headless Chromium).

Run from the signtriage-app folder:
    pip install playwright && playwright install chromium
    python3 tests/test_e2e.py

What it verifies
  1. Sample-patient flow with no API key: all five screens, the low-confidence
     "Please check" badge (Q3), "Sign again" re-record, patient confirmation,
     nurse summary badges (5 High / 1 Check), parsed Duration ("3 days") and
     Pain ("7 / 10"), nurse edit + segment feedback (simulated), copy/download.
  2. Responsive views: tablet 1024x768 and phone 390x844, no horizontal overflow.
  3. Live mode against a MOCKED Sign-Speak API (Playwright route interception):
     request order + payloads for POST /files (purpose before file),
     GET /files/{id} polling, POST /sign/translations (iris.5.glance, ase -> en,
     Idempotency-Key, metadata), GET /sign/translations/{id} polling,
     DELETE /files/{id} right after translation, POST /feedback on nurse
     correction — plus real MediaRecorder recording with Chromium's fake camera.
  4. Error path: 422 unsupported_media shows the error panel, still deletes the
     uploaded file, and "Back to the question" recovers.

Console errors and uncaught page errors on every page must be 0.
Screenshots are written to ../screenshots/.
"""
import functools
import http.server
import json
import os
import re
import socketserver
import sys
import threading
import urllib.parse
from pathlib import Path

from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parent.parent
SHOTS = APP_DIR / "screenshots"
SHOTS.mkdir(exist_ok=True)

API_PREFIX = "https://api.sign-speak.com/v1"
TEST_KEY = "s8k_pk_test_key_1234567890"
FAKE_MEDIA_ARGS = [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
]

RESULTS = []


# --------------------------------------------------------------------------- server
class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):  # silence request log
        pass


def start_server():
    handler = functools.partial(_QuietHandler, directory=str(APP_DIR))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


# --------------------------------------------------------------------------- helpers
class PageBundle:
    def __init__(self, context, page, url):
        self.context = context
        self.page = page
        self.url = url
        self.console_errors = []
        self.page_errors = []
        page.on("console", self._on_console)
        page.on("pageerror", lambda exc: self.page_errors.append(str(exc)))

    def _on_console(self, msg):
        if msg.type == "error":
            self.console_errors.append(msg.text)

    @property
    def all_errors(self):
        return self.console_errors + ["pageerror: " + e for e in self.page_errors]

    def goto(self):
        self.page.goto(self.url)
        self.page.wait_for_selector("#screen-welcome:not([hidden])")
        self.page.wait_for_timeout(350)

    def shot(self, name, full_page=False):
        path = SHOTS / name
        if full_page:
            self.page.evaluate("() => window.scrollTo(0, 0)")
            self.page.wait_for_timeout(120)
        self.page.screenshot(path=str(path), full_page=full_page)
        return path


def new_page(browser, url, viewport=(1280, 800), extra=None, empty_config=True):
    ctx_kwargs = {"viewport": {"width": viewport[0], "height": viewport[1]}}
    if extra:
        ctx_kwargs.update(extra)
    ctx = browser.new_context(**ctx_kwargs)
    if empty_config:
        # Keep tests isolated from the deployed publishable key in config.js.
        ctx.route(
            "**/config.js",
            lambda route, request: route.fulfill(status=200, content_type="application/javascript", body="window.SIGNTRIAGE_PUBLISHABLE_KEY = '';"),
        )
    page = ctx.new_page()
    return PageBundle(ctx, page, url)


def assert_eq(actual, expected, what):
    if actual != expected:
        raise AssertionError(f"{what}: expected {expected!r}, got {actual!r}")


def assert_true(cond, what):
    if not cond:
        raise AssertionError(what)


def assert_contains(haystack, needle, what):
    if needle not in haystack:
        raise AssertionError(f"{what}: {needle!r} not found in {haystack!r}")


def run_sample_answer(page, expect_confirm=True):
    """Click 'Sign my answer' in sample mode and wait for the confirm screen."""
    page.wait_for_selector("#screen-question:not([hidden])")
    page.click("#btn-sign")
    if expect_confirm:
        page.wait_for_selector("#screen-confirm:not([hidden])", timeout=15000)
    else:
        page.wait_for_selector("#screen-processing:not([hidden])", timeout=8000)


def complete_sample_flow(bundle, on_confirm=None):
    """Walk all six sample questions. on_confirm(index, page) runs before 'Yes'."""
    page = bundle.page
    for i in range(6):
        run_sample_answer(page)
        if on_confirm:
            on_confirm(i, page)
        page.click("#btn-confirm-yes")


# --------------------------------------------------------------------------- tests
def test_parser_units(browser, url):
    b = new_page(browser, url)
    b.goto()
    res = b.page.evaluate(
        """() => {
          const P = window.SignTriageParser;
          return {
            d1: P.parseDuration('Three days.'),
            d2: P.parseDuration('for about 2 weeks'),
            d3: P.parseDuration('since Monday'),
            d4: P.parseDuration('hmm, not sure'),
            d5: P.parseDuration('a couple of days'),
            p1: P.parsePain('Seven.'),
            p2: P.parsePain('seven out of ten'),
            p3: P.parsePain('7/10'),
            p4: P.parsePain('not sure'),
            p5: P.parsePain('ten'),
            low1: P.isLowConfidence(0.549),
            low2: P.isLowConfidence(0.55),
            low3: P.isLowConfidence(null),
            tidy: P.tidySentence('  i take   ibuprofen '),
            stamp: P.formatStamp(8.2),
          };
        }"""
    )
    assert_eq(res["d1"], {"matched": True, "value": "3 days"}, "parseDuration('Three days.')")
    assert_eq(res["d2"]["value"], "2 weeks", "parseDuration('for about 2 weeks')")
    assert_eq(res["d3"]["value"], "since monday", "parseDuration('since Monday')")
    assert_eq(res["d4"]["matched"], False, "parseDuration('hmm, not sure')")
    assert_eq(res["d5"]["value"], "2 days", "parseDuration('a couple of days')")
    assert_eq(res["p1"]["score"], 7, "parsePain('Seven.')")
    assert_eq(res["p1"]["value"], "7 / 10", "parsePain('Seven.') value")
    assert_eq(res["p2"]["score"], 7, "parsePain('seven out of ten')")
    assert_eq(res["p3"]["score"], 7, "parsePain('7/10')")
    assert_eq(res["p4"]["matched"], False, "parsePain('not sure')")
    assert_eq(res["p5"]["score"], 10, "parsePain('ten')")
    assert_eq(res["low1"], True, "confidence 0.549 is low")
    assert_eq(res["low2"], False, "confidence 0.55 is not low")
    assert_eq(res["low3"], True, "missing confidence is low")
    assert_eq(res["tidy"], "I take ibuprofen.", "tidySentence")
    assert_eq(res["stamp"], "0:08", "formatStamp(8.2)")
    assert_eq(b.all_errors, [], "console errors on parser page")
    b.context.close()
    return "parser: duration/pain/confidence-threshold units OK"


def test_shared_key_config(browser, url):
    """Deployment: a quota-capped publishable key in config.js is picked up without typing."""
    b = new_page(browser, url, empty_config=False)
    b.context.route(
        "**/config.js",
        lambda route, request: route.fulfill(status=200, content_type="application/javascript", body="window.SIGNTRIAGE_PUBLISHABLE_KEY = 's8k_pk_shared_demo_key_123456';"),
    )
    b.goto()
    assert_eq(b.page.inner_text("#mode-chip"), "Key ready · Live or Sample", "shared key from config.js picked up")
    assert_true("is-set" in b.page.get_attribute("#key-state-pill", "class"), "key pill shows the shared key")
    # a secret key in config.js must be ignored (never used in a browser)
    b.context.unroute("**/config.js")
    b.context.route(
        "**/config.js",
        lambda route, request: route.fulfill(status=200, content_type="application/javascript", body="window.SIGNTRIAGE_PUBLISHABLE_KEY = 's8k_sk_secret_must_be_ignored_123';"),
    )
    b.goto()
    assert_eq(b.page.inner_text("#mode-chip"), "Sample mode · no key", "secret key in config.js is ignored")
    assert_eq(b.all_errors, [], "console errors shared key")
    b.context.close()
    return "config.js shared publishable key picked up; secret key in config.js ignored"


def test_sample_flow_desktop_tablet(browser, url):
    b = new_page(browser, url, viewport=(1280, 800))
    page = b.page
    b.goto()

    # --- S0 welcome
    assert_eq(page.inner_text("#mode-chip"), "Sample mode · no key", "mode chip on load")
    assert_true(page.is_visible("#btn-start") and page.is_visible("#btn-sample"), "welcome buttons visible")
    b.shot("01-welcome.png")

    # Start without ticking consent → blocked with message
    page.click("#btn-start")
    assert_true(page.is_visible("#consent-error"), "consent error shown when box is unticked")
    assert_true(page.is_visible("#screen-welcome"), "still on welcome after blocked start")

    # Secret key is refused in the browser
    page.click("#key-panel summary")
    page.fill("#key-input", "s8k_sk_should_never_be_in_a_browser_123")
    page.click("#btn-key-save")
    assert_contains(page.inner_text("#key-message"), "secret key", "secret key rejection message")
    assert_true("is-error" in page.get_attribute("#key-message", "class"), "key message styled as error")

    # Invalid key prefix refused
    page.fill("#key-input", "pk_live_123456789")
    page.click("#btn-key-save")
    assert_contains(page.inner_text("#key-message"), "s8k_pk_", "publishable key prefix message")

    # Valid key is stored for the tab only
    page.fill("#key-input", TEST_KEY)
    page.click("#btn-key-save")
    assert_contains(page.inner_text("#key-message"), "saved for this tab", "key save message")
    assert_eq(page.inner_text("#mode-chip"), "Key ready · Live or Sample", "chip after key save")
    stored = page.evaluate("() => window.sessionStorage.getItem('signtriage.session_key')")
    assert_eq(stored, TEST_KEY, "key stored in sessionStorage")
    # clear the key again: sample flow must work with no key
    page.click("#btn-key-clear")
    assert_eq(page.inner_text("#mode-chip"), "Sample mode · no key", "chip after key clear")
    page.click("#key-panel summary")  # collapse panel

    # --- tablet viewport for the question screen
    page.set_viewport_size({"width": 1024, "height": 768})
    page.click("#btn-sample")
    page.wait_for_selector("#screen-question:not([hidden])")
    page.wait_for_timeout(450)
    assert_eq(page.inner_text("#q-text"), "What brings you in today?", "Q1 question text")
    assert_eq(page.inner_text("#q-count"), "Question 1 of 6", "Q1 counter")
    assert_eq(page.locator("#progress-dots .dot").count(), 6, "6 progress dots")
    assert_true("is-current" in page.get_attribute("#progress-dots .dot >> nth=0", "class"), "dot 1 is current")
    assert_true(page.is_visible("#q-sample-note"), "sample-mode notice shown")
    assert_eq(page.inner_text("#q-mode-pill"), "Sample mode", "mode pill")
    assert_eq(page.inner_text("#q-field"), "Question 1 · Chief complaint", "Q1 field label")
    assert_true(page.is_visible("#question-avatar-stage"), "avatar stage visible")
    b.shot("02-question-tablet.png")

    # --- "Replay question" does not break anything
    page.click("#btn-replay")
    if page.is_visible("#avatar-video"):
        # A real clip is installed: replay restarts the video instead of the CSS animation.
        page.wait_for_function(
            """() => { const v = document.getElementById('avatar-video');
                return v && !v.hidden && v.readyState >= 2 && v.videoWidth > 0
                    && (v.currentTime > 0.05 || v.ended); }""",
            timeout=5000,
        )
        info = page.evaluate("""() => { const v = document.getElementById('avatar-video');
            return { hidden: v.hidden, ready: v.readyState, w: v.videoWidth, h: v.videoHeight, src: v.currentSrc }; }""")
        assert_true(not info["hidden"] and info["ready"] >= 2, f"real avatar video is ready: {info}")
        assert_true(info["w"] > 0 and info["h"] > 0, f"real avatar video has dimensions: {info}")
        assert_contains(info["src"], "/clips/q1.mp4", "Q1 plays clips/q1.mp4")
    else:
        assert_true("is-signing" in page.get_attribute("#question-avatar-stage", "class"), "avatar keeps signing after replay")

    # --- Q1: sign → processing → confirm (high confidence) → Sign again (re-record) → confirm
    page.click("#btn-sign")
    page.wait_for_selector("#recorder-area:not([hidden])")
    assert_true(page.is_visible("#sample-stage"), "sample signing stage visible")
    page.wait_for_selector("#screen-processing:not([hidden])", timeout=8000)
    assert_contains(page.inner_text("#proc-title"), "sample", "processing screen labelled sample")
    page.wait_for_selector("#screen-confirm:not([hidden])", timeout=8000)
    assert_eq(page.inner_text("#confirm-text"), "I have had a fever for three days and my right ear hurts.", "Q1 sample text")
    assert_true(not page.is_visible("#low-badge"), "Q1 (0.81) shows no low-confidence badge")
    assert_contains(page.inner_text("#conf-meta"), "0.81", "Q1 confidence shown")
    assert_contains(page.text_content("#answer-card-label"), "Sample answer", "confirm card labelled sample data")
    assert_true(not page.is_visible("#btn-play-clip"), "sample mode has no clip to replay")

    # "Sign again" returns to the same question and discards the pending answer
    page.click("#btn-confirm-again")
    page.wait_for_selector("#screen-question:not([hidden])")
    assert_eq(page.inner_text("#q-count"), "Question 1 of 6", "Sign again keeps question 1")
    assert_true(page.evaluate("() => window.SignTriageApp.state.pending === null"), "pending answer discarded")

    # Q1 again → confirm
    run_sample_answer(page)
    page.click("#btn-confirm-yes")
    page.wait_for_selector("#screen-question:not([hidden])")
    assert_eq(page.inner_text("#q-count"), "Question 2 of 6", "advanced to Q2")

    # Q2 Duration: answer → confirm shows 0.72
    run_sample_answer(page)
    assert_eq(page.inner_text("#confirm-text"), "Three days.", "Q2 text")
    page.click("#btn-confirm-yes")

    # Q3 Pain: LOW confidence (0.47) → yellow "Please check" badge — screenshot on tablet
    run_sample_answer(page)
    assert_eq(page.inner_text("#confirm-text"), "Seven.", "Q3 text")
    assert_true(page.is_visible("#low-badge"), "Q3 low-confidence badge visible")
    assert_contains(page.inner_text("#low-badge"), "Please check", "low badge text")
    assert_contains(page.inner_text("#conf-meta"), "0.47", "Q3 confidence shown")
    assert_true("is-low" in page.get_attribute("#answer-card", "class"), "answer card flagged low")
    page.wait_for_timeout(300)
    b.shot("03-confirm-low-confidence-tablet.png")
    page.click("#btn-confirm-yes")

    # Q4–Q6
    page.set_viewport_size({"width": 1280, "height": 900})
    for i in range(3, 6):
        run_sample_answer(page)
        if i == 5:
            assert_eq(page.inner_text("#confirm-question"), "Anything else the nurse should know?", "Q6 question")
        page.click("#btn-confirm-yes")

    # --- S4 nurse summary
    page.wait_for_selector("#screen-summary:not([hidden])")
    page.wait_for_timeout(350)
    assert_eq(page.locator(".field-card").count(), 6, "six summary fields")
    badges = page.locator(".field-card .badge").all_inner_texts()
    assert_eq(badges, ["High", "High", "Check", "High", "High", "High"], "nurse badges (5 High / 1 Check)")
    check_cards = page.locator(".field-card.is-check").count()
    assert_eq(check_cards, 1, "exactly one Check card")

    values = page.locator(".field-card .field-value").all_inner_texts()
    assert_eq(values[0], "I have had a fever for three days and my right ear hurts.", "chief complaint value")
    assert_eq(values[1], "3 days", "duration normalized to 3 days")
    assert_eq(values[2], "7 / 10", "pain parsed to 7 / 10")
    assert_eq(values[3], "I am allergic to penicillin.", "allergies value")
    assert_eq(values[4], "I take ibuprofen for the pain.", "medicines value")
    assert_eq(values[5], "I came alone. I need an interpreter for the rest of the visit.", "other value")

    meta = page.inner_text("#sum-meta")
    assert_contains(meta, "Maya R. (sample patient)", "summary patient label")
    assert_contains(meta, "6 of 6 answers confirmed", "confirmed count")
    notice = page.inner_text("#sum-notice")
    assert_contains(notice, "Sample patient — demo data", "sample notice on summary")
    assert_contains(page.text_content("#sum-eyebrow"), "Sample patient", "summary eyebrow")
    assert_contains(page.inner_text("#usage-line"), "Sample mode (simulated)", "usage line labelled simulated")
    assert_contains(page.inner_text("#usage-line"), "21 API requests", "21 simulated requests (7 signings x 3: upload, translate, delete)")
    assert_contains(page.inner_text("#usage-line"), "no API call was made", "usage disclaimers")
    b.shot("04-nurse-summary.png", full_page=True)

    # See original words (segments with ids)
    pain_card = page.locator(".field-card[data-field='pain']")
    pain_card.locator("[data-action='toggle-words']").click()
    seg_text = pain_card.locator(".segments").inner_text()
    assert_contains(seg_text, "seg_demo_q3", "segment id shown for pain")
    assert_contains(seg_text, "Seven.", "raw words shown for pain")
    assert_contains(seg_text, "0:00–0:02", "segment timestamps shown")
    pain_card.locator("[data-action='toggle-words']").click()
    assert_eq(pain_card.locator(".segments").count(), 0, "segments hidden again")

    # Play clip in sample mode → honest dialog (no clip bundled)
    page.locator(".field-card[data-field='pain'] [data-action='play-clip']").click()
    page.wait_for_selector("#clip-dialog[open]")
    assert_contains(page.inner_text("#clip-dialog-text"), "Sample mode", "clip dialog explains sample mode")
    page.click("#btn-clip-close")
    page.wait_for_function("() => !document.getElementById('clip-dialog').open")

    # Edit → Save → Send correction (simulated)
    page.click("#btn-edit")
    assert_eq(page.inner_text("#btn-edit"), "Done editing", "edit button toggled")
    assert_eq(page.locator(".edit-box textarea").count(), 6, "six editable fields")
    pain_ta = page.locator(".field-card[data-field='pain'] textarea")
    pain_ta.fill("8 / 10")
    pain_card.locator("[data-action='save-edit']").click()
    assert_eq(pain_card.locator(".field-value").inner_text(), "8 / 10", "edited pain value saved")
    assert_contains(pain_card.locator(".field-edited-tag").inner_text(), "Edited by nurse", "edited tag shown")
    pain_card.locator("[data-action='send-feedback']").click()
    page.wait_for_selector(".field-card[data-field='pain'] .feedback-row.is-sent", timeout=5000)
    fb_text = pain_card.locator(".feedback-row").inner_text()
    assert_contains(fb_text, "segment seg_demo_q3", "feedback targets the segment id")
    assert_contains(fb_text, "simulated in sample mode", "feedback labelled simulated")
    page.click("#btn-edit")  # Done editing
    assert_eq(page.inner_text("#btn-edit"), "Edit summary", "edit mode off")
    page.wait_for_selector("#toast", state="hidden", timeout=6000)  # let the toast fade so it is not in the screenshot
    page.wait_for_timeout(200)
    b.shot("05-nurse-edit-feedback.png", full_page=True)

    # Download .txt
    with page.expect_download() as dl_info:
        page.click("#btn-download")
    dl = dl_info.value
    assert_eq(dl.suggested_filename, "signtriage-summary-sample.txt", "download filename")
    dl_path = dl.path()
    txt = Path(dl_path).read_text(encoding="utf-8")
    assert_contains(txt, "SignTriage intake summary — SAMPLE DATA", "txt header")
    assert_contains(txt, "Pain (0–10): 8 / 10 [Check 0.47] (edited by nurse)", "txt edited pain line")
    assert_contains(txt, "Duration: 3 days [High 0.72]", "txt duration line")

    # Copy summary (clipboard or fallback toast)
    page.click("#btn-copy")
    page.wait_for_selector("#toast:not([hidden])", timeout=3000)
    toast = page.inner_text("#toast")
    assert_true("copied" in toast.lower() or "download" in toast.lower(), f"copy toast message: {toast!r}")

    # New patient → back to welcome, state cleared
    page.click("#btn-new")
    page.wait_for_selector("#screen-welcome:not([hidden])")
    cleared = page.evaluate("() => window.SignTriageApp.state.answers.length")
    assert_eq(cleared, 0, "answers cleared after New patient")
    assert_eq(page.inner_text("#mode-chip"), "Sample mode · no key", "chip after reset")

    assert_eq(b.console_errors, [], "console errors (sample flow)")
    assert_eq(b.page_errors, [], "page errors (sample flow)")
    b.context.close()
    return "sample flow: 5 screens, Sign again, 5 High/1 Check badges, edit+feedback, download, copy OK"


def test_mobile_view(browser, url):
    b = new_page(browser, url, viewport=(390, 844), extra={"device_scale_factor": 2, "is_mobile": True, "has_touch": True})
    page = b.page
    b.goto()

    def no_overflow(where):
        ok = page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
        assert_true(ok, f"no horizontal overflow at {where}")
        # nothing visible may stick out past the right edge (clipped chips, buttons...)
        outside = page.evaluate(
            """() => Array.from(document.querySelectorAll('body *'))
                 .filter(el => {
                   const r = el.getBoundingClientRect();
                   if (r.width === 0 || r.height === 0) return false;
                   const st = getComputedStyle(el);
                   if (st.visibility === 'hidden' || st.display === 'none') return false;
                   if (st.position === 'fixed' || st.position === 'absolute') return false;
                   if (el.closest('svg')) return false;
                   return r.right > window.innerWidth + 1;
                 })
                 .slice(0, 5)
                 .map(el => (el.id || el.className || el.tagName) + ':' + Math.round(el.getBoundingClientRect().right))"""
        )
        assert_eq(outside, [], f"elements inside the viewport at {where}")
        # every visible button must be at least 44px tall (touch target)
        small = page.evaluate(
            """() => Array.from(document.querySelectorAll('button, label.btn'))
                 .filter(el => el.offsetParent !== null && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 44)
                 .map(el => (el.id || el.textContent.trim().slice(0, 24)) + ':' + Math.round(el.getBoundingClientRect().height))"""
        )
        assert_eq(small, [], f"touch targets >= 44px at {where}")

    no_overflow("welcome")
    b.shot("06-welcome-mobile.png")

    page.click("#btn-sample")
    page.wait_for_selector("#screen-question:not([hidden])")
    page.wait_for_timeout(450)
    no_overflow("question 1")
    b.shot("07-question-mobile.png")

    # Walk the flow at phone size; check confirm + summary
    def on_confirm(i, p):
        if i == 2:
            no_overflow("confirm (low confidence)")
            b.shot("08-confirm-low-mobile.png")

    complete_sample_flow(b, on_confirm)
    page.wait_for_selector("#screen-summary:not([hidden])")
    page.wait_for_timeout(350)
    no_overflow("summary")
    b.shot("09-nurse-summary-mobile.png", full_page=True)
    assert_eq(page.locator(".field-card").count(), 6, "mobile summary has 6 fields")
    assert_eq(b.console_errors, [], "console errors (mobile)")
    assert_eq(b.page_errors, [], "page errors (mobile)")
    b.context.close()
    return "mobile 390x844: no horizontal overflow, touch targets >= 44px, screenshots OK"


# --------------------------------------------------------------------------- mocked API
MOCK_TEXTS = {
    "q1": "I have a fever and my right ear hurts.",
    "q2": "Three days.",
    "q3": "Seven.",
    "q4": "I am allergic to penicillin.",
    "q5": "I take ibuprofen for the pain.",
    "q6": "I came alone.",
}
MOCK_CONF = {"q1": 0.83, "q2": 0.70, "q3": 0.42, "q4": 0.88, "q5": 0.61, "q6": 0.50}


class MockSignSpeak:
    """Playwright route handler that imitates the Sign-Speak v1 API."""

    def __init__(self, fail_translation=False, fail_status=422, fail_code="unsupported_media", fail_message="The uploaded file could not be decoded."):
        self.calls = []          # every non-OPTIONS request: dict(method, path, query, headers, json, raw)
        self.counters = {}
        self.seq = 0
        self.fail_translation = fail_translation
        self.fail_status = fail_status
        self.fail_code = fail_code
        self.fail_message = fail_message
        self.file_to_question = {}

    def _cors(self, request):
        origin = request.headers.get("origin", "*")
        return {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "authorization, content-type, idempotency-key",
            "Access-Control-Max-Age": "600",
            "Vary": "Origin",
        }

    def handler(self, route, request):
        parsed = urllib.parse.urlparse(request.url)
        path = parsed.path
        method = request.method
        if method == "OPTIONS":
            route.fulfill(status=204, headers=self._cors(request), body="")
            return

        headers = {k.lower(): v for k, v in request.headers.items()}
        raw = request.post_data_buffer or b""
        body_json = None
        if "application/json" in headers.get("content-type", ""):
            try:
                body_json = json.loads(raw.decode("utf-8"))
            except Exception:
                body_json = None
        self.calls.append({
            "method": method,
            "path": path,
            "headers": headers,
            "json": body_json,
            "raw": raw,
        })

        cors = self._cors(request)
        json_headers = dict(cors)
        json_headers["Content-Type"] = "application/json"

        def send(status, payload=None):
            route.fulfill(status=status, headers=json_headers, body=json.dumps(payload) if payload is not None else "")

        # ---- POST /files
        if method == "POST" and path == f"/v1/files":
            self.seq += 1
            fid = f"file_test_{self.seq}"
            # Infer the question from the multipart filename answer-qN.ext (if present)
            m = re.search(rb'answer-(q\d)', raw) or re.search(rb'filename="[^"]*(q\d)', raw)
            q = m.group(1).decode() if m else f"q{min(self.seq, 6)}"
            self.file_to_question[fid] = q
            send(201, {"id": fid, "object": "file", "bytes": len(raw), "status": "processing", "purpose": "input", "created_at": 1766500000, "mime_type": None, "duration_sec": None, "error": None, "expires_at": None})
            return

        # ---- GET /files/{id}
        m = re.match(r"^/v1/files/([^/]+)$", path)
        if method == "GET" and m:
            fid = m.group(1)
            n = self.counters.get("get:" + fid, 0) + 1
            self.counters["get:" + fid] = n
            if n == 1 and fid == "file_test_1":
                send(200, {"id": fid, "object": "file", "bytes": 1234, "status": "processing", "purpose": "input", "created_at": 1766500000, "mime_type": None, "duration_sec": None, "error": None, "expires_at": None})
            else:
                send(200, {"id": fid, "object": "file", "bytes": 1234, "status": "ready", "purpose": "input", "created_at": 1766500000, "mime_type": "video/webm", "duration_sec": 2.4, "error": None, "expires_at": None})
            return

        # ---- DELETE /files/{id}
        m = re.match(r"^/v1/files/([^/]+)$", path)
        if method == "DELETE" and m:
            route.fulfill(status=204, headers=cors, body="")
            return

        # ---- POST /sign/translations
        if method == "POST" and path == "/v1/sign/translations":
            if self.fail_translation:
                send(self.fail_status, {"error": {"type": "invalid_request_error", "code": self.fail_code, "message": self.fail_message, "param": None}, "request_id": "req_test_fail"})
                return
            q = (body_json or {}).get("metadata", {}).get("question", "q1")
            send(202, {"id": "slrtx_" + q, "object": "sign.translation", "status": "queued", "created_at": 1766500000, "model": "iris.5.glance-2026-11", "started_at": None, "completed_at": None, "error": None, "metadata": (body_json or {}).get("metadata"), "sign_language": "ase", "language": "en", "text": None, "confidence": None, "segments": [], "caption_file": None, "usage": None})
            return

        # ---- GET /sign/translations/{id}
        m = re.match(r"^/v1/sign/translations/([^/]+)$", path)
        if method == "GET" and m:
            tid = m.group(1)
            n = self.counters.get("get:" + tid, 0) + 1
            self.counters["get:" + tid] = n
            q = tid.replace("slrtx_", "")
            if n == 1 and q == "q1":
                send(200, {"id": tid, "object": "sign.translation", "status": "in_progress", "created_at": 1766500000, "model": "iris.5.glance-2026-11", "started_at": 1766500001, "completed_at": None, "error": None, "text": None, "confidence": None, "segments": [], "caption_file": None, "usage": None})
                return
            text = MOCK_TEXTS.get(q, "Sample text.")
            send(200, {
                "id": tid, "object": "sign.translation", "status": "completed", "created_at": 1766500000,
                "model": "iris.5.glance-2026-11", "started_at": 1766500001, "completed_at": 1766500004,
                "error": None, "metadata": {"question": q},
                "sign_language": "ase", "language": "en",
                "text": text, "confidence": MOCK_CONF.get(q, 0.8),
                "segments": [{"id": f"seg_test_{q}", "start": 0.2, "end": 2.3, "text": text}],
                "caption_file": {"file_id": f"file_cap_{q}", "url": "https://cdn.sign-speak.test/cap.srt", "expires_at": 1766503600, "mime_type": "application/x-subrip", "duration_sec": 2.4},
                "usage": {"input_seconds": 2.4},
            })
            return

        # ---- POST /feedback
        if method == "POST" and path == "/v1/feedback":
            b = body_json or {}
            send(201, {"id": "fb_test_1", "object": "feedback", "segment_id": b.get("segment_id", ""), "created_at": 1766500100})
            return

        send(404, {"error": {"type": "not_found_error", "code": "not_found", "message": "no mock for " + method + " " + path}, "request_id": "req_test"})

    def calls_for(self, method, path_prefix):
        return [c for c in self.calls if c["method"] == method and c["path"].startswith(path_prefix)]


def test_live_mode_mock_api(browser, url):
    mock = MockSignSpeak()
    b = new_page(browser, url, viewport=(1280, 800))
    page = b.page
    b.context.route(API_PREFIX + "/**", mock.handler)
    b.goto()

    # Save key through the UI
    page.click("#key-panel summary")
    page.fill("#key-input", TEST_KEY)
    page.click("#btn-key-save")
    assert_contains(page.inner_text("#key-message"), "saved for this tab", "key saved message")
    # Tick consent and start live
    page.check("#consent-check")
    page.click("#btn-start")
    page.wait_for_selector("#screen-question:not([hidden])")
    assert_eq(page.inner_text("#mode-chip"), "Live · Sign-Speak API", "live chip")
    assert_eq(page.inner_text("#q-mode-pill"), "Live · IRIS 5", "live mode pill (no sample warning)")
    assert_true(not page.is_visible("#q-sample-note"), "no sample notice in live mode")
    assert_true(page.is_visible(".upload-btn"), "upload fallback visible in live mode")

    # ---- Q1: real MediaRecorder recording with Chromium's fake camera
    page.click("#btn-sign")
    page.wait_for_selector("#recorder-area:not([hidden])", timeout=8000)
    page.wait_for_function("() => !document.getElementById('btn-stop-sign').disabled", timeout=10000)  # after 3s countdown
    assert_eq(page.inner_text("#rec-badge"), "● REC", "recording badge")
    page.wait_for_timeout(1500)
    page.click("#btn-stop-sign")
    page.wait_for_selector("#screen-processing:not([hidden])", timeout=5000)
    page.wait_for_selector("#screen-confirm:not([hidden])", timeout=15000)

    assert_eq(page.inner_text("#confirm-text"), MOCK_TEXTS["q1"], "Q1 live translation text")
    assert_contains(page.inner_text("#conf-meta"), "0.83", "Q1 confidence in meta")
    assert_true(not page.is_visible("#low-badge"), "Q1 0.83 → no low badge")
    assert_contains(page.text_content("#answer-card-label"), "IRIS 5 heard", "live card label")
    assert_true(page.is_visible("#btn-play-clip"), "recorded clip can be replayed")
    # replay the clip in the dialog
    page.click("#btn-play-clip")
    page.wait_for_selector("#clip-dialog[open]")
    assert_true(page.is_visible("#clip-dialog-video"), "video element in dialog")
    has_src = page.evaluate("() => !!document.getElementById('clip-dialog-video').src")
    assert_true(has_src, "dialog video has a blob src")
    page.click("#btn-clip-close")

    # ---- verify the request sequence for Q1
    seq = [(c["method"], c["path"]) for c in mock.calls]
    expected_order = [
        ("POST", "/v1/files"),
        ("GET", "/v1/files/file_test_1"),      # processing
        ("GET", "/v1/files/file_test_1"),      # ready
        ("POST", "/v1/sign/translations"),
        ("GET", "/v1/sign/translations/slrtx_q1"),  # in_progress
        ("GET", "/v1/sign/translations/slrtx_q1"),  # completed
        ("DELETE", "/v1/files/file_test_1"),
    ]
    assert_eq(seq[:7], expected_order, "Q1 API call order")

    up = mock.calls[0]
    assert_eq(up["headers"].get("authorization"), "Bearer " + TEST_KEY, "Authorization header")
    raw = up["raw"]
    assert_true(b'name="purpose"' in raw and b'name="file"' in raw, "multipart has purpose and file parts")
    assert_true(raw.index(b'name="purpose"') < raw.index(b'name="file"'), "purpose part comes BEFORE file part")
    assert_true(b"purpose" in raw and b"input" in raw, "purpose=input sent")

    tr = mock.calls[3]
    tj = tr["json"]
    assert_eq(tj["model"], "iris.5.glance", "translation model")
    assert_eq(tj["input"], {"file_id": "file_test_1"}, "translation input.file_id")
    assert_eq(tj["sign_language"], "ase", "sign_language")
    assert_eq(tj["language"], "en", "language")
    assert_eq(tj["response_format"], "srt", "response_format")
    assert_contains(json.dumps(tj["metadata"]), '"question": "q1"', "metadata.question")
    assert_true(bool(tr["headers"].get("idempotency-key")), "Idempotency-Key header sent on POST /sign/translations")
    assert_contains(tr["headers"].get("content-type", ""), "application/json", "JSON content type")

    # ---- confirm Q1 → Q2..Q6 via the upload fallback (fast, still live pipeline)
    page.click("#btn-confirm-yes")
    page.wait_for_selector("#screen-question:not([hidden])")

    for i in range(2, 7):
        qid = f"q{i}"
        assert_eq(page.inner_text("#q-count"), f"Question {i} of 6", f"at question {i}")
        page.set_input_files(
            "#file-input",
            {"name": f"answer-{qid}.webm", "mimeType": "video/webm", "buffer": b"\x1a\x45\xdf\xa3 fake-webm-bytes " * 80},
        )
        page.wait_for_selector("#screen-confirm:not([hidden])", timeout=15000)
        assert_eq(page.inner_text("#confirm-text"), MOCK_TEXTS[qid], f"{qid} live translation text")
        if qid == "q3":
            assert_true(page.is_visible("#low-badge"), "Q3 (0.42) shows the low-confidence badge in live mode")
        if qid == "q4":
            assert_true(not page.is_visible("#low-badge"), "Q4 (0.88) no low badge")
        page.click("#btn-confirm-yes")
        if i < 6:
            page.wait_for_selector("#screen-question:not([hidden])")

    # ---- summary
    page.wait_for_selector("#screen-summary:not([hidden])")
    page.wait_for_timeout(350)
    assert_eq(page.locator(".field-card").count(), 6, "live summary has 6 fields")
    badges = page.locator(".field-card .badge").all_inner_texts()
    assert_eq(badges, ["High", "High", "Check", "High", "High", "Check"], "live badges (4 High / 2 Check from mock confidences)")
    values = page.locator(".field-card .field-value").all_inner_texts()
    assert_eq(values[1], "3 days", "live duration parsed")
    assert_eq(values[2], "7 / 10", "live pain parsed")
    assert_contains(page.inner_text("#sum-notice"), "Live session", "live notice")
    assert_contains(page.inner_text("#sum-notice"), "deleted from Sign-Speak", "deletion notice")
    assert_contains(page.inner_text("#usage-line"), "Live session:", "live usage line")
    count_before_feedback = len(mock.calls)
    assert_contains(page.inner_text("#usage-line"), f"Live session: {count_before_feedback} API requests", "live API request count matches the requests actually sent")

    # every uploaded file was deleted exactly once, right after its translation
    deletes = mock.calls_for("DELETE", "/v1/files/")
    assert_eq(len(deletes), 6, "6 DELETE /files calls")
    posts_files = mock.calls_for("POST", "/v1/files")
    assert_eq(len(posts_files), 6, "6 POST /files calls")
    assert_eq(len(mock.calls_for("POST", "/v1/sign/translations")), 6, "6 POST /sign/translations calls")

    # every /sign/translations got its own fresh Idempotency-Key
    idem = [c["headers"].get("idempotency-key") for c in mock.calls_for("POST", "/v1/sign/translations")]
    assert_eq(len(set(idem)), 6, "unique Idempotency-Key per translation")
    # q2..q6 were sent as multipart with purpose first as well
    for c in posts_files:
        raw = c["raw"]
        assert_true(raw.index(b'name="purpose"') < raw.index(b'name="file"'), "purpose before file on every upload")

    # ---- See original words shows the real segment id + timed segment
    q1_card = page.locator(".field-card[data-field='chiefComplaint']")
    q1_card.locator("[data-action='toggle-words']").click()
    seg = q1_card.locator(".segments").inner_text()
    assert_contains(seg, "seg_test_q1", "live segment id shown")
    assert_contains(seg, "0:00–0:02", "live segment timing shown")

    # ---- Edit → Save → Send correction to Sign-Speak → POST /feedback (real, mocked)
    page.click("#btn-edit")
    pain_card = page.locator(".field-card[data-field='pain']")
    pain_card.locator("textarea").fill("8 / 10")
    pain_card.locator("[data-action='save-edit']").click()
    pain_card.locator("[data-action='send-feedback']").click()
    page.wait_for_selector(".field-card[data-field='pain'] .feedback-row.is-sent", timeout=5000)
    fb_text = pain_card.locator(".feedback-row").inner_text()
    assert_contains(fb_text, "Feedback recorded by Sign-Speak", "live feedback confirmation")
    assert_contains(fb_text, "fb_test_1", "feedback id shown")
    assert_contains(fb_text, "seg_test_q3", "feedback segment id shown")

    fb_calls = mock.calls_for("POST", "/v1/feedback")
    assert_eq(len(fb_calls), 1, "one POST /feedback call")
    fb_body = fb_calls[0]["json"]
    assert_eq(fb_body["segment_id"], "seg_test_q3", "feedback segment_id")
    assert_eq(fb_body["rating"], "bad", "feedback rating")
    assert_eq(fb_body["correction"], "8 / 10", "feedback correction = nurse edit")
    assert_contains(fb_body["comment"], "pain", "feedback comment names the field")
    assert_eq(fb_calls[0]["headers"].get("authorization"), "Bearer " + TEST_KEY, "feedback Authorization header")
    assert_contains(page.inner_text("#usage-line"), f"Live session: {len(mock.calls)} API requests", "usage line counts the feedback request too")

    # leave edit mode + wait for the toast so the proof screenshot is clean
    page.click("#btn-edit")
    page.wait_for_selector("#toast", state="hidden", timeout=6000)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(150)
    b.shot("10-live-summary-mock.png", full_page=True)
    assert_eq(b.console_errors, [], "console errors (live mock)")
    assert_eq(b.page_errors, [], "page errors (live mock)")
    b.context.close()
    return "live mode (mocked API): camera recording, upload, 6x files→translations→delete, feedback OK"


def test_live_error_path(browser, url):
    mock = MockSignSpeak(fail_translation=True)
    b = new_page(browser, url, viewport=(1280, 800))
    page = b.page
    b.context.route(API_PREFIX + "/**", mock.handler)
    b.goto()
    page.click("#key-panel summary")
    page.fill("#key-input", TEST_KEY)
    page.click("#btn-key-save")
    page.check("#consent-check")
    page.click("#btn-start")
    page.wait_for_selector("#screen-question:not([hidden])")

    page.set_input_files("#file-input", {"name": "answer-q1.webm", "mimeType": "video/webm", "buffer": b"\x1a\x45\xdf\xa3" + b"0" * 2000})
    page.wait_for_selector("#screen-processing:not([hidden])")
    page.wait_for_selector("#proc-error:not([hidden])", timeout=10000)
    err_text = page.inner_text("#proc-error-msg")
    assert_contains(err_text, "could not be decoded", "error message from API shown to user")
    assert_true(not page.is_visible("#proc-spinner"), "spinner hidden on error")
    assert_true(page.evaluate("() => window.SignTriageApp.state.pending === null"), "no pending answer after error")
    # uploaded file still deleted after the failure
    dels = mock.calls_for("DELETE", "/v1/files/")
    assert_eq(len(dels), 1, "uploaded file deleted after translation error")

    # upload payload had purpose before file
    up = mock.calls_for("POST", "/v1/files")[0]
    assert_true(up["raw"].index(b'name="purpose"') < up["raw"].index(b'name="file"'), "purpose before file (error path)")

    # recover: Back to the question → S1, then sample-mode style reset via Exit
    page.click("#btn-proc-again")
    page.wait_for_selector("#screen-question:not([hidden])")
    assert_eq(page.inner_text("#q-count"), "Question 1 of 6", "back at question 1")
    assert_eq(page.evaluate("() => window.SignTriageApp.state.answers.length"), 0, "nothing added to summary")

    # browser logs the 422 resource load itself; app-level errors must still be zero
    app_console = [e for e in b.console_errors if "Failed to load resource" not in e]
    assert_eq(app_console, [], "console errors (error path, excluding the browser's own 422 network log)")
    assert_eq(b.page_errors, [], "page errors (error path)")
    b.context.close()
    return "error path: 422 unsupported_media → message + retry/back, file deleted, no app errors"


TESTS = [
    ("parser units", test_parser_units),
    ("config.js shared key", test_shared_key_config),
    ("sample patient flow (desktop + tablet screenshots)", test_sample_flow_desktop_tablet),
    ("mobile 390x844 responsive", test_mobile_view),
    ("live mode with mocked Sign-Speak API + camera", test_live_mode_mock_api),
    ("live error path (422)", test_live_error_path),
]


def main():
    httpd, port = start_server()
    url = f"http://127.0.0.1:{port}/index.html"
    print(f"Serving {APP_DIR} at {url}")
    failures = 0
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=FAKE_MEDIA_ARGS)
        for name, fn in TESTS:
            try:
                msg = fn(browser, url)
                RESULTS.append({"test": name, "ok": True, "detail": msg})
                print(f"PASS  {name} — {msg}")
            except Exception as exc:  # noqa: BLE001
                failures += 1
                RESULTS.append({"test": name, "ok": False, "detail": str(exc)})
                print(f"FAIL  {name} — {exc}")
        browser.close()
    httpd.shutdown()

    (APP_DIR / "tests" / "last_run.json").write_text(json.dumps({"url": url, "results": RESULTS}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n{len(TESTS) - failures}/{len(TESTS)} tests passed.")
    if failures:
        sys.exit(1)


if __name__ == "__main__":
    main()
