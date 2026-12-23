/*
 * SignTriage — app.js
 * ---------------------------------------------------------------------------
 * Vanilla JS single-page state machine for the five screens:
 *   S0 welcome → S1 question (avatar + record/upload) → S2 processing
 *   → S3 patient confirmation → S4 nurse summary (+ feedback)
 *
 * Two modes:
 *   sample — "Try a sample patient": walks the whole flow with six pre-written
 *            sample answers. No camera, no Sign-Speak API call. Clearly labelled.
 *   live   — "Start in ASL": records the patient's ASL answer with MediaRecorder
 *            (or accepts an uploaded video), then calls the Sign-Speak API:
 *            POST /files → GET /files/{id} → POST /sign/translations (iris.5.glance)
 *            → GET /sign/translations/{id} → DELETE /files/{id}
 *            and POST /feedback when the nurse sends a correction.
 */
(function () {
  'use strict';

  var Data = window.SignTriageData;
  var Parser = window.SignTriageParser;
  var Api = window.SignSpeakApi;
  var QUESTIONS = Data.QUESTIONS;
  var KEY_STORAGE = 'signtriage.session_key';
  var CREDIT_PER_MINUTE = Data.PRICING.creditsPerMinuteBatch;
  var USD_PER_CREDIT = Data.PRICING.usdPerCredit;
  var SCREENS = ['welcome', 'question', 'processing', 'confirm', 'summary'];

  var els = {};
  var recorder = null; // active live recording session (see cleanupRecorder)

  var state = {
    screen: 'welcome',
    mode: null,          // null | 'sample' | 'live'
    apiKey: '',
    sharedKey: '',       // optional publishable key from config.js (deployment)
    answers: [],         // patient-confirmed answers
    currentIndex: 0,
    pending: null,       // answer waiting for confirmation on S3
    fields: [],          // nurse summary fields
    editing: false,
    procSteps: [],
    procWork: null,      // { type:'live', clip } for "Try again"
    client: null,
    stats: { apiRequests: 0, credits: 0, simulated: false, feedbackSent: 0 },
    sessionId: 'sess_' + Math.random().toString(36).slice(2, 10),
    flowId: 0,
    toastTimer: null
  };

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function collapse(text) { return Parser.collapse(text); }

  function creditsFor(seconds) {
    return (Number(seconds) || 0) / 60 * CREDIT_PER_MINUTE;
  }

  /* ============================================================ screen flow */

  function showScreen(name) {
    state.screen = name;
    SCREENS.forEach(function (n) {
      var node = $('screen-' + n);
      if (node) node.hidden = (n !== name);
    });
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
    updateModeChip();
  }

  function updateModeChip() {
    if (!els.modeChip) return;
    var chip = els.modeChip;
    chip.classList.remove('is-live');
    if (state.mode === 'live') {
      chip.textContent = 'Live · Sign-Speak API';
      chip.classList.add('is-live');
    } else if (state.mode === 'sample') {
      chip.textContent = state.apiKey ? 'Sample mode · key ready' : 'Sample mode';
    } else if (state.apiKey) {
      chip.textContent = 'Key ready · Live or Sample';
    } else {
      chip.textContent = 'Sample mode · no key';
    }
  }

  /* ============================================================ api key UI */

  function maskKey(key) {
    if (key.length <= 14) return key.slice(0, 8) + '…';
    return key.slice(0, 10) + '…' + key.slice(-4);
  }

  function setKeyMessage(text, kind) {
    els.keyMessage.textContent = text || '';
    els.keyMessage.classList.remove('is-ok', 'is-error');
    if (kind === 'ok') els.keyMessage.classList.add('is-ok');
    if (kind === 'error') els.keyMessage.classList.add('is-error');
  }

  function updateKeyUi() {
    var set = !!state.apiKey;
    var isShared = set && state.apiKey === state.sharedKey;
    els.keyStatePill.textContent = set ? (isShared ? 'Demo key · config.js' : 'Key saved · this tab') : 'No key';
    els.keyStatePill.classList.toggle('is-set', set);
    state.client = Api.createClient({ onRequest: function () { state.stats.apiRequests++; } });
    updateModeChip();
  }

  function loadKey() {
    var shared = validateKey(window.SIGNTRIAGE_PUBLISHABLE_KEY || '');
    state.sharedKey = shared.ok ? shared.key : '';
    var saved = '';
    try { saved = window.sessionStorage.getItem(KEY_STORAGE) || ''; } catch (e) { saved = ''; }
    state.apiKey = saved || state.sharedKey;
    updateKeyUi();
  }

  function validateKey(raw) {
    var k = String(raw || '').trim();
    if (!k) return { ok: false, msg: 'Enter a publishable key (s8k_pk_…).' };
    if (k.indexOf('s8k_sk_') === 0) {
      return { ok: false, msg: 'That is a secret key (s8k_sk_…). Never put a secret key in a browser — create a publishable key (s8k_pk_…) with a per-key quota in the Sign-Speak portal.' };
    }
    if (k.indexOf('s8k_pk_') !== 0) return { ok: false, msg: 'A Sign-Speak publishable key starts with s8k_pk_.' };
    if (k.length < 12) return { ok: false, msg: 'That key looks too short — paste the whole publishable key.' };
    if (/\s/.test(k)) return { ok: false, msg: 'The key should not contain spaces.' };
    return { ok: true, key: k };
  }

  function onKeySave(ev) {
    if (ev) ev.preventDefault();
    var result = validateKey(els.keyInput.value);
    if (!result.ok) { setKeyMessage(result.msg, 'error'); return; }
    state.apiKey = result.key;
    try { window.sessionStorage.setItem(KEY_STORAGE, result.key); } catch (e) { /* private mode */ }
    els.keyInput.value = '';
    updateKeyUi();
    setKeyMessage('Publishable key ' + maskKey(result.key) + ' saved for this tab. “Start in ASL” now calls api.sign-speak.com.', 'ok');
  }

  function onKeyClear() {
    try { window.sessionStorage.removeItem(KEY_STORAGE); } catch (e) { /* ignore */ }
    els.keyInput.value = '';
    state.apiKey = state.sharedKey || '';
    updateKeyUi();
    if (state.sharedKey) {
      setKeyMessage('Tab key removed. Using the demo publishable key from config.js (' + maskKey(state.sharedKey) + ').', 'ok');
    } else {
      setKeyMessage('Key removed. Live sessions need a key; the sample patient still works.', 'ok');
    }
  }

  /* ============================================================ session start */

  function revokeUrl(url) {
    if (url && url.indexOf('blob:') === 0) {
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    }
  }

  function revokePending() {
    if (state.pending) revokeUrl(state.pending.clipUrl);
  }

  function revokeAllClips() {
    state.answers.forEach(function (a) { revokeUrl(a.clipUrl); });
    if (state.procWork && state.procWork.clip) revokeUrl(state.procWork.clip.url);
  }

  function resetToWelcome() {
    state.flowId++;
    cleanupRecorder();
    revokePending();
    revokeAllClips();
    state.mode = null;
    state.answers = [];
    state.currentIndex = 0;
    state.pending = null;
    state.fields = [];
    state.editing = false;
    state.procWork = null;
    state.stats = { apiRequests: 0, credits: 0, simulated: false, feedbackSent: 0 };
    els.consentCheck.checked = false;
    els.consentError.hidden = true;
    showScreen('welcome');
  }

  function startSession(mode) {
    state.flowId++;
    cleanupRecorder();
    revokePending();
    state.mode = mode;
    state.answers = [];
    state.currentIndex = 0;
    state.pending = null;
    state.fields = [];
    state.editing = false;
    state.procWork = null;
    state.stats = { apiRequests: 0, credits: 0, simulated: mode === 'sample', feedbackSent: 0 };
    if (mode === 'live' && state.client) {
      // keep the same counting hook (state.stats was just replaced)
    }
    showQuestion(0);
  }

  /* ============================================================ S1 · question */

  function renderProgress(index) {
    var wrap = els.progressDots;
    wrap.textContent = '';
    for (var i = 0; i < QUESTIONS.length; i++) {
      var d = el('span', 'dot' + (i < index ? ' is-done' : (i === index ? ' is-current' : '')));
      wrap.appendChild(d);
    }
    wrap.setAttribute('aria-label', 'Question ' + (index + 1) + ' of ' + QUESTIONS.length);
    els.qCount.textContent = 'Question ' + (index + 1) + ' of ' + QUESTIONS.length;
    els.qProgress.setAttribute('aria-valuenow', String(index));
    els.qProgressFill.style.width = (((index + 0.5) / QUESTIONS.length) * 100).toFixed(1) + '%';
  }

  function showQuestion(index) {
    state.flowId++;
    cleanupRecorder();
    revokePending();
    state.pending = null;
    state.currentIndex = index;

    var q = QUESTIONS[index];
    var clips = window.SIGNTRIAGE_CLIPS || {};
    var clipPath = clips[q.id];

    renderProgress(index);
    els.qField.textContent = 'Question ' + q.number + ' · ' + q.label;
    els.qText.textContent = q.question;
    els.qHint.textContent = q.hint;
    els.qSampleNote.hidden = state.mode !== 'sample';
    els.qModePill.textContent = state.mode === 'sample' ? 'Sample mode' : 'Live · IRIS 5';
    els.qModePill.classList.toggle('is-live', state.mode === 'live');
    els.uploadBtn.hidden = state.mode === 'sample';

    if (clipPath) {
      els.avatarVideo.hidden = false;
      els.avatarVideo.src = clipPath;
      els.questionAvatarStage.classList.remove('is-signing');
      els.avatarPillText.textContent = 'ASL question video';
      var playPromise = els.avatarVideo.play();
      if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(function () {});
    } else {
      els.avatarVideo.hidden = true;
      els.avatarVideo.removeAttribute('src');
      els.questionAvatarStage.classList.add('is-signing');
      els.avatarPillText.textContent = 'ASL question · signing avatar';
    }

    resetQuestionIdle();
    els.qError.hidden = true;
    els.qError.textContent = '';
    els.fileInput.value = '';
    showScreen('question');
    try { els.qText.focus({ preventScroll: true }); } catch (e) { els.qText.focus(); }
  }

  function resetQuestionIdle() {
    els.answerCta.hidden = false;
    els.btnSign.disabled = false;
    els.recorderArea.hidden = true;
    els.camPreview.hidden = true;
    els.camPreview.srcObject = null;
    els.sampleStage.hidden = true;
    els.sampleStage.classList.remove('is-signing');
    els.btnStopSign.hidden = false;
    els.btnStopSign.disabled = true;
    els.recBadge.classList.remove('rec-live');
    els.recBarFill.style.transition = 'none';
    els.recBarFill.style.width = '0%';
  }

  function showQuestionError(message) {
    els.qError.textContent = message;
    els.qError.hidden = false;
  }

  function onReplayQuestion() {
    var q = QUESTIONS[state.currentIndex];
    var clips = window.SIGNTRIAGE_CLIPS || {};
    if (clips[q.id] && !els.avatarVideo.hidden) {
      try {
        els.avatarVideo.currentTime = 0;
        var p = els.avatarVideo.play();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (e) { /* ignore */ }
    } else {
      els.questionAvatarStage.classList.remove('is-signing');
      void els.questionAvatarStage.offsetWidth; // restart CSS animation
      els.questionAvatarStage.classList.add('is-signing');
    }
  }

  function onSignClicked() {
    els.qError.hidden = true;
    els.qError.textContent = '';
    if (state.mode === 'sample') {
      runSampleSigning();
    } else {
      beginLiveRecording();
    }
  }

  /* --------------------------------------------------- sample (demo) signing */

  function animateRecBar(durationMs) {
    var bar = els.recBarFill;
    bar.style.transition = 'none';
    bar.style.width = '0%';
    void bar.offsetWidth;
    bar.style.transition = 'width ' + durationMs + 'ms linear';
    bar.style.width = '100%';
  }

  function runSampleSigning() {
    var token = ++state.flowId;
    var q = QUESTIONS[state.currentIndex];

    els.answerCta.hidden = true;
    els.recorderArea.hidden = false;
    els.camPreview.hidden = true;
    els.sampleStage.hidden = false;
    els.sampleStage.classList.add('is-signing');
    els.btnStopSign.hidden = true;
    els.recBadge.classList.remove('rec-live');
    els.recStatus.textContent = 'Get ready… (sample mode)';
    els.recBarFill.style.transition = 'none';
    els.recBarFill.style.width = '0%';

    var n = Data.COUNTDOWN_SECONDS;
    function tick() {
      if (token !== state.flowId) return;
      if (n >= 1) {
        els.recBadge.textContent = String(n);
        n -= 1;
        window.setTimeout(tick, 700);
        return;
      }
      sampleRecordingLive();
    }
    tick();

    function sampleRecordingLive() {
      if (token !== state.flowId) return;
      els.recBadge.classList.add('rec-live');
      els.recBadge.textContent = '● REC';
      els.recStatus.textContent = 'Sample signing (demo) — pretend the patient is signing…';
      animateRecBar(1700);
      window.setTimeout(function () {
        if (token !== state.flowId) return;
        els.sampleStage.classList.remove('is-signing');
        state.stats.apiRequests += 3; // simulated: upload + translation + delete
        showProcessingSample(q);
        window.setTimeout(function () {
          if (token !== state.flowId) return;
          var sample = Data.SAMPLE_ANSWERS[q.id];
          state.stats.credits += creditsFor(sample.durationSec);
          state.pending = {
            questionId: q.id,
            text: sample.text,
            confidence: sample.confidence,
            segments: sample.segments.map(function (s) { return { id: s.id, start: s.start, end: s.end, text: s.text }; }),
            captionUrl: null,
            usageSeconds: sample.durationSec,
            clipUrl: null,
            live: false
          };
          showConfirm();
        }, 1500);
      }, 1700);
    }
  }

  /* ---------------------------------------------------------- live recording */

  function pickRecorderMimeType() {
    if (!window.MediaRecorder || typeof window.MediaRecorder.isTypeSupported !== 'function') return '';
    var candidates = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4'];
    for (var i = 0; i < candidates.length; i++) {
      if (window.MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return '';
  }

  function stopStream(stream) {
    if (!stream) return;
    try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ }
  }

  function cleanupRecorder() {
    if (!recorder) return;
    var rec = recorder;
    recorder = null;
    rec.cancelled = true;
    if (rec.autoTimer) clearTimeout(rec.autoTimer);
    try {
      if (rec.mediaRecorder && rec.mediaRecorder.state !== 'inactive') {
        rec.mediaRecorder.onstop = null;
        rec.mediaRecorder.ondataavailable = null;
        rec.mediaRecorder.stop();
      }
    } catch (e) { /* ignore */ }
    stopStream(rec.stream);
  }

  function beginLiveRecording() {
    var token = ++state.flowId;
    var qIndex = state.currentIndex;
    els.btnSign.disabled = true;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || !window.MediaRecorder) {
      showQuestionError('This browser cannot record video. Use “Upload a video instead”, or open the page in Chrome, Edge or Safari over HTTPS.');
      return;
    }

    navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false
    }).then(function (stream) {
      if (token !== state.flowId) { stopStream(stream); return; }
      cleanupRecorder();

      var rec = {
        token: token,
        questionIndex: qIndex,
        stream: stream,
        chunks: [],
        mediaRecorder: null,
        mimeType: '',
        startedAt: 0,
        cancelled: false,
        autoTimer: null
      };
      recorder = rec;

      els.answerCta.hidden = true;
      els.recorderArea.hidden = false;
      els.sampleStage.hidden = true;
      els.camPreview.hidden = false;
      els.camPreview.srcObject = stream;
      try {
        var pp = els.camPreview.play();
        if (pp && typeof pp.catch === 'function') pp.catch(function () {});
      } catch (e) { /* ignore */ }
      els.btnStopSign.hidden = false;
      els.btnStopSign.disabled = true;
      els.recBadge.classList.remove('rec-live');
      els.recStatus.textContent = 'Get ready… look at the camera and sign naturally.';
      els.recBarFill.style.transition = 'none';
      els.recBarFill.style.width = '0%';

      var count = Data.COUNTDOWN_SECONDS;
      function tick() {
        if (recorder !== rec || rec.cancelled || token !== state.flowId) return;
        if (count >= 1) {
          els.recBadge.textContent = String(count);
          count -= 1;
          window.setTimeout(tick, 1000);
          return;
        }
        startRecorder(rec);
      }
      tick();
    }).catch(function (err) {
      if (token !== state.flowId) return;
      var message = 'Camera access was blocked. Allow camera access in the browser, or use “Upload a video instead”.';
      if (err && (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError' || err.name === 'OverconstrainedError')) {
        message = 'No camera was found on this device. Use “Upload a video instead”.';
      }
      resetQuestionIdle();
      els.btnSign.disabled = false;
      showQuestionError(message);
    });
  }

  function startRecorder(rec) {
    var stream = rec.stream;
    var mimeType = pickRecorderMimeType();
    var mr;
    try {
      mr = mimeType ? new window.MediaRecorder(stream, { mimeType: mimeType }) : new window.MediaRecorder(stream);
    } catch (e) {
      try { mr = new window.MediaRecorder(stream); } catch (e2) {
        cleanupRecorder();
        resetQuestionIdle();
        showQuestionError('Recording could not start in this browser. Use “Upload a video instead”.');
        return;
      }
    }
    rec.mediaRecorder = mr;
    rec.mimeType = mr.mimeType || mimeType || 'video/webm';

    mr.ondataavailable = function (ev) {
      if (ev.data && ev.data.size > 0) rec.chunks.push(ev.data);
    };
    mr.onstop = function () {
      var elapsed = rec.startedAt ? (Date.now() - rec.startedAt) / 1000 : 0;
      if (rec.autoTimer) { clearTimeout(rec.autoTimer); rec.autoTimer = null; }
      stopStream(rec.stream);
      if (rec.cancelled || rec.token !== state.flowId) return;
      if (recorder === rec) recorder = null;

      var blob = new Blob(rec.chunks, { type: rec.mimeType || 'video/webm' });
      els.recStatus.textContent = 'Clip recorded (' + elapsed.toFixed(1) + ' s).';
      if (blob.size < 1000 || elapsed < 0.8) {
        resetQuestionIdle();
        showQuestionError('That clip was too short. Tap “Sign my answer” and sign for a second or two.');
        return;
      }
      var isMp4 = /mp4/i.test(rec.mimeType);
      var clip = {
        blob: blob,
        url: URL.createObjectURL(blob),
        filename: 'answer-' + QUESTIONS[rec.questionIndex].id + (isMp4 ? '.mp4' : '.webm'),
        mimeType: rec.mimeType,
        durationSec: elapsed
      };
      processLiveClip(clip, QUESTIONS[rec.questionIndex]);
    };

    try { mr.start(); } catch (e3) {
      cleanupRecorder();
      resetQuestionIdle();
      showQuestionError('Recording could not start in this browser. Use “Upload a video instead”.');
      return;
    }
    rec.startedAt = Date.now();
    els.recBadge.classList.add('rec-live');
    els.recBadge.textContent = '● REC';
    els.btnStopSign.disabled = false;
    els.recStatus.textContent = 'Recording… sign naturally (up to ' + Data.MAX_RECORD_SECONDS + ' seconds).';
    els.recBarFill.style.transition = 'width ' + (Data.MAX_RECORD_SECONDS * 1000) + 'ms linear';
    els.recBarFill.style.width = '100%';
    rec.autoTimer = window.setTimeout(function () {
      if (rec.mediaRecorder && rec.mediaRecorder.state === 'recording') stopLiveRecording();
    }, Data.MAX_RECORD_SECONDS * 1000);
  }

  function stopLiveRecording() {
    if (!recorder || !recorder.mediaRecorder) return;
    if (recorder.autoTimer) { clearTimeout(recorder.autoTimer); recorder.autoTimer = null; }
    try {
      if (recorder.mediaRecorder.state !== 'inactive') recorder.mediaRecorder.stop();
    } catch (e) { /* ignore */ }
  }

  function onCancelRecording() {
    state.flowId++;
    cleanupRecorder();
    resetQuestionIdle();
  }

  function onFileChosen() {
    var f = els.fileInput.files && els.fileInput.files[0];
    els.fileInput.value = '';
    if (!f) return;
    if (state.mode !== 'live') return;
    if (!/^video\//.test(f.type) && !/\.(mp4|webm|mov|m4v|qt)$/i.test(f.name)) {
      showQuestionError('Please choose a video file (MP4, WebM or MOV).');
      return;
    }
    els.qError.hidden = true;
    cleanupRecorder();
    var clip = {
      blob: f,
      url: URL.createObjectURL(f),
      filename: f.name || 'answer.mp4',
      mimeType: f.type || '',
      durationSec: null
    };
    processLiveClip(clip, QUESTIONS[state.currentIndex]);
  }

  /* ============================================================ S2 · processing */

  function paintProcSteps() {
    var list = els.procSteps;
    list.textContent = '';
    state.procSteps.forEach(function (s) {
      var li = el('li', s.status === 'done' ? 'is-done' : (s.status === 'active' ? 'is-active' : ''));
      li.dataset.step = s.id;
      var icon = el('span', 'step-icon', s.status === 'done' ? '✓' : '');
      icon.setAttribute('aria-hidden', 'true');
      li.appendChild(icon);
      li.appendChild(el('span', 'step-label', s.label));
      list.appendChild(li);
    });
  }

  function setProcStep(id, status) {
    state.procSteps.forEach(function (s) { if (s.id === id) s.status = status; });
    paintProcSteps();
  }

  function showProcessingSample(q) {
    els.procEyebrow.textContent = 'Question ' + q.number + ' · ' + q.label;
    els.procTitle.textContent = 'Loading the sample answer…';
    els.procSub.textContent = 'Sample mode — no Sign-Speak API call is made. The next screen shows the pre-written sample answer for this question.';
    els.procAlmost.hidden = true;
    els.procError.hidden = true;
    els.procSpinner.hidden = false;
    state.procSteps = [{ id: 'sample', label: 'Sample mode: pre-written demo answer (not IRIS 5)', status: 'active' }];
    paintProcSteps();
    showScreen('processing');
  }

  function processLiveClip(clip, question) {
    var token = ++state.flowId;
    runLivePipeline(clip, question, token);
  }

  function safeDelete(fileId) {
    if (!fileId || !state.client) return Promise.resolve();
    return state.client.deleteFile(state.apiKey, fileId).catch(function () { /* best effort */ });
  }

  function runLivePipeline(clip, question, token) {
    var client = state.client;
    var key = state.apiKey;
    var fileId = null;

    state.pending = null;
    state.procWork = { type: 'live', clip: clip, questionId: question.id };

    els.procEyebrow.textContent = 'Question ' + question.number + ' · ' + question.label;
    els.procTitle.textContent = 'IRIS 5 is reading your signing…';
    els.procSub.textContent = 'Your clip is being sent to Sign-Speak for translation. It is deleted right after processing.';
    els.procAlmost.hidden = true;
    els.procError.hidden = true;
    els.procSpinner.hidden = false;
    state.procSteps = [
      { id: 'upload', label: 'Uploading the clip to Sign-Speak', status: 'active' },
      { id: 'check', label: 'Sign-Speak is checking the video', status: 'pending' },
      { id: 'translate', label: 'IRIS 5 is reading the signing… (iris.5.glance)', status: 'pending' },
      { id: 'delete', label: 'Deleting the clip from Sign-Speak', status: 'pending' }
    ];
    paintProcSteps();
    showScreen('processing');

    function cancelled() { return token !== state.flowId; }

    client.uploadFile(key, clip.blob, clip.filename).then(function (file) {
      if (cancelled()) return null;
      fileId = file && file.id;
      if (!fileId) throw new Api.SignSpeakError(0, 'bad_response', 'Sign-Speak did not return a file id.');
      setProcStep('upload', 'done');
      setProcStep('check', 'active');
      return Api.waitForFile(client, key, fileId, { intervalMs: 400, maxWaitMs: 60000 });
    }).then(function (ready) {
      if (cancelled() || !ready) return null;
      setProcStep('check', 'done');
      setProcStep('translate', 'active');
      return client.createTranslation(key, {
        fileId: fileId,
        questionId: question.id,
        sessionId: state.sessionId
      }).then(function (job) {
        if (cancelled()) return null;
        if (!job || !job.id) throw new Api.SignSpeakError(0, 'bad_response', 'Sign-Speak did not return a translation id.');
        return Api.waitForTranslation(client, key, job.id, {
          intervalMs: 1000,
          maxWaitMs: 180000,
          onSlow: function () {
            if (cancelled()) return;
            els.procAlmost.hidden = false;
            els.procTitle.textContent = 'Almost there…';
          }
        }).then(function (result) {
          return { result: result, ready: ready, job: job };
        });
      });
    }).then(function (bundle) {
      if (cancelled()) return null;
      if (!bundle) return null;
      var result = bundle.result;
      var ready = bundle.ready;
      setProcStep('translate', 'done');
      setProcStep('delete', 'active');
      var idToDelete = fileId;
      fileId = null;
      return safeDelete(idToDelete).then(function () {
        if (cancelled()) return;
        setProcStep('delete', 'done');
        var text = String(result.text || '').trim();
        if (!text) {
          throw new Api.SignSpeakError(422, 'empty_translation', 'IRIS 5 did not catch any signing in that clip. Please sign again — naturally, with your face and hands in the frame.');
        }
        var usageSeconds = 0;
        if (result.usage && typeof result.usage.input_seconds === 'number') usageSeconds = result.usage.input_seconds;
        else if (ready && typeof ready.duration_sec === 'number') usageSeconds = ready.duration_sec;
        else if (clip.durationSec) usageSeconds = clip.durationSec;
        state.stats.credits += creditsFor(usageSeconds);

        state.pending = {
          questionId: question.id,
          text: text,
          confidence: typeof result.confidence === 'number' ? result.confidence : null,
          segments: Array.isArray(result.segments) ? result.segments.map(function (s) {
            return { id: s.id, start: s.start, end: s.end, text: s.text };
          }) : [],
          captionUrl: result.caption_file && result.caption_file.url ? result.caption_file.url : null,
          usageSeconds: usageSeconds,
          translationId: result.id || (bundle.job && bundle.job.id) || null,
          clipUrl: clip.url,
          live: true
        };
        showConfirm();
      });
    }).catch(function (err) {
      if (cancelled()) return;
      if (fileId) { safeDelete(fileId); fileId = null; }
      showProcError(err);
    });
  }

  function showProcError(err) {
    els.procSpinner.hidden = true;
    els.procAlmost.hidden = true;
    els.procError.hidden = false;
    els.procTitle.textContent = 'We couldn’t finish this answer';
    els.procSub.textContent = 'The clip was not added to the summary. Nothing is sent to the nurse until an answer is translated and you confirm it.';
    els.procErrorMsg.textContent = Api.describeError(err);
    // mark the step that was running
    state.procSteps.forEach(function (s) { if (s.status === 'active') s.status = 'error'; });
    paintProcSteps();
  }

  function onProcRetry() {
    var work = state.procWork;
    if (work && work.type === 'live' && work.clip) {
      processLiveClip(work.clip, QUESTIONS[state.currentIndex]);
    } else {
      showQuestion(state.currentIndex);
    }
  }

  function onProcAgain() {
    state.flowId++;
    showQuestion(state.currentIndex);
  }

  /* ============================================================ S3 · confirm */

  function showConfirm() {
    var p = state.pending;
    var q = QUESTIONS[state.currentIndex];
    var low = Parser.isLowConfidence(p.confidence);

    els.confirmEyebrow.textContent = 'Question ' + q.number + ' · ' + q.label;
    els.confirmQuestion.textContent = q.question;
    els.answerCardLabel.textContent = p.live ? 'IRIS 5 heard:' : 'Sample answer (demo data) — what IRIS 5 would return:';
    els.confirmText.textContent = p.text;
    els.lowBadge.hidden = !low;
    els.answerCard.classList.toggle('is-low', low);

    var meta = p.live ? 'Live IRIS 5 translation' : 'Sample mode';
    if (typeof p.confidence === 'number') meta += ' · Confidence ' + Parser.confidenceLabel(p.confidence) + ' (relative score, not a probability)';
    else meta += ' · no confidence score returned';
    if (p.live && p.usageSeconds) meta += ' · clip ' + Number(p.usageSeconds).toFixed(1) + ' s';
    els.confMeta.textContent = meta;

    els.confirmModePill.textContent = p.live ? 'Live · IRIS 5 (iris.5.glance)' : 'Sample data';
    els.confirmModePill.classList.toggle('is-live', !!p.live);
    els.btnPlayClip.hidden = !p.clipUrl;

    showScreen('confirm');
    try { els.confirmText.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  function onConfirmYes() {
    var p = state.pending;
    if (!p) return;
    state.pending = null;
    var answer = {
      questionId: p.questionId,
      text: p.text,
      confidence: p.confidence,
      segments: p.segments,
      captionUrl: p.captionUrl,
      clipUrl: p.clipUrl,
      usageSeconds: p.usageSeconds,
      live: !!p.live
    };
    // replace any earlier copy of this question's answer (re-recorded)
    var replaced = false;
    state.answers = state.answers.map(function (a) {
      if (a.questionId === p.questionId) { replaced = true; revokeUrl(a.clipUrl); return answer; }
      return a;
    });
    if (!replaced) state.answers.push(answer);

    if (state.currentIndex + 1 < QUESTIONS.length) {
      showQuestion(state.currentIndex + 1);
    } else {
      showSummary();
    }
  }

  function onConfirmAgain() {
    var p = state.pending;
    if (p) revokeUrl(p.clipUrl);
    state.pending = null;
    state.flowId++;
    showQuestion(state.currentIndex);
  }

  /* ============================================================ S4 · summary */

  function buildMeta() {
    var sample = state.mode === 'sample';
    return {
      sample: sample,
      patient: sample ? Data.SAMPLE_PATIENT.name : 'Walk-in patient (this session)',
      generatedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
      confirmedCount: state.answers.length,
      totalQuestions: QUESTIONS.length
    };
  }

  function showSummary() {
    state.editing = false;
    state.fields = Parser.buildSummary(QUESTIONS, state.answers);
    renderSummary();
    updateEditButton();
    showScreen('summary');
  }

  function updateEditButton() {
    els.btnEdit.textContent = state.editing ? 'Done editing' : 'Edit summary';
    els.btnEdit.setAttribute('aria-pressed', state.editing ? 'true' : 'false');
  }

  function renderSummary() {
    var meta = buildMeta();
    var sample = meta.sample;

    els.sumEyebrow.textContent = 'Nurse summary · ' + (sample ? 'Sample patient' : 'Live session');
    els.sumMeta.textContent = meta.patient + ' · ' + meta.confirmedCount + ' of ' + QUESTIONS.length +
      ' answers confirmed by the patient · ' + meta.generatedAt;
    els.sumNotice.className = 'notice ' + (sample ? 'is-demo' : 'is-live');
    els.sumNotice.textContent = sample
      ? 'Sample patient — demo data. These answers are pre-written samples: no camera, no Sign-Speak API call and no real patient information were used. The “Send correction” buttons below are simulated in this mode.'
      : 'Live session — answers were translated by Sign-Speak IRIS 5 (iris.5.glance) and confirmed by the patient. Each uploaded clip was deleted from Sign-Speak right after its translation.';

    renderSummaryFields();
    updateUsageLine();
  }

  function updateUsageLine() {
    var st = state.stats;
    var usd = st.credits * USD_PER_CREDIT;
    var prefix = st.simulated ? 'Sample mode (simulated): ' : 'Live session: ';
    var calls = st.apiRequests + ' API request' + (st.apiRequests === 1 ? '' : 's');
    els.usageLine.textContent = prefix + calls + ' · ≈ ' + st.credits.toFixed(2) + ' credits (~$' + usd.toFixed(2) +
      ') at the iris.5.glance batch rate ($0.125/min). ' +
      (st.simulated ? 'Counts are illustrative — no API call was made.' : 'Estimate only — see GET /v1/usage for billed usage.');
  }

  function renderSummaryFields() {
    var list = els.fieldList;
    list.textContent = '';
    state.fields.forEach(function (f) {
      list.appendChild(buildFieldCard(f));
    });
  }

  function buildFieldCard(f) {
    var card = el('article', 'field-card' + (f.check ? ' is-check' : ''));
    card.dataset.field = f.field;
    card.dataset.question = f.questionId;

    var head = el('div', 'field-head');
    head.appendChild(el('span', 'field-index', 'Q' + f.number));
    head.appendChild(el('h3', 'field-label', f.label));
    var badge = el('span', 'badge ' + (f.check ? 'badge-check' : 'badge-high'), f.check ? 'Check' : 'High');
    badge.title = f.badgeReason;
    head.appendChild(badge);
    head.appendChild(el('span', 'conf-score', f.confidence === null ? 'conf n/a' : 'conf ' + Parser.confidenceLabel(f.confidence)));
    card.appendChild(head);

    if (f.inEdit) {
      var box = el('div', 'edit-box');
      var ta = el('textarea');
      ta.value = f.draft;
      ta.rows = 2;
      ta.setAttribute('aria-label', 'Edit ' + f.label);
      ta.addEventListener('input', function () { f.draft = ta.value; });
      var actions = el('div', 'edit-actions');
      var save = el('button', 'btn btn-primary btn-sm', 'Save change');
      save.type = 'button';
      save.dataset.action = 'save-edit';
      save.addEventListener('click', function () {
        var v = collapse(f.draft);
        if (v) {
          f.value = v;
          f.edited = true;
          f.feedbackStatus = 'idle';
          f.feedbackMessage = '';
        }
        f.inEdit = false;
        renderSummaryFields();
      });
      var cancel = el('button', 'btn btn-ghost btn-sm', 'Cancel');
      cancel.type = 'button';
      cancel.dataset.action = 'cancel-edit';
      cancel.addEventListener('click', function () { f.inEdit = false; renderSummaryFields(); });
      actions.appendChild(save);
      actions.appendChild(cancel);
      box.appendChild(ta);
      box.appendChild(actions);
      card.appendChild(box);
      // allow keyboard shortcut Ctrl/Cmd+Enter to save
      ta.addEventListener('keydown', function (ev) {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); save.click(); }
      });
      return card;
    }

    card.appendChild(el('p', 'field-value', f.value));

    if (f.edited) {
      card.appendChild(el('p', 'field-note field-edited-tag', 'Edited by nurse — original: “' + f.originalValue + '”'));
    } else if (f.parseNote && f.value !== f.raw) {
      card.appendChild(el('p', 'field-note', f.parseNote));
    }

    var tools = el('div', 'field-tools');
    var wordsBtn = el('button', 'link-btn', f.showSegments ? 'Hide original words' : 'See original words');
    wordsBtn.type = 'button';
    wordsBtn.dataset.action = 'toggle-words';
    wordsBtn.setAttribute('aria-expanded', f.showSegments ? 'true' : 'false');
    wordsBtn.addEventListener('click', function () { f.showSegments = !f.showSegments; renderSummaryFields(); });
    var playBtn = el('button', 'link-btn', '▶ Play clip');
    playBtn.type = 'button';
    playBtn.dataset.action = 'play-clip';
    playBtn.addEventListener('click', function () { playFieldClip(f); });
    tools.appendChild(wordsBtn);
    tools.appendChild(playBtn);
    card.appendChild(tools);

    if (f.showSegments) {
      var segWrap = el('div', 'segments');
      if (f.segments.length) {
        f.segments.forEach(function (s) {
          var row = el('div', 'segment');
          row.appendChild(el('span', 'segment-time', Parser.formatStamp(s.start) + '–' + Parser.formatStamp(s.end)));
          row.appendChild(el('span', 'segment-text', s.text || ''));
          row.appendChild(el('code', 'segment-id', s.id || 'no id'));
          segWrap.appendChild(row);
        });
      } else {
        segWrap.appendChild(el('div', 'segment', 'No timed segments were returned for this answer.'));
      }
      var fullRow = el('div', 'segment');
      fullRow.appendChild(el('span', 'segment-time', 'full text'));
      fullRow.appendChild(el('span', 'segment-text', f.raw));
      segWrap.appendChild(fullRow);
      card.appendChild(segWrap);
    }

    if (f.edited) {
      var fbClass = 'feedback-row' + (f.feedbackStatus === 'sent' ? ' is-sent' : (f.feedbackStatus === 'error' ? ' is-error' : ''));
      var fb = el('div', fbClass);
      fb.dataset.feedback = f.feedbackStatus;
      fb.appendChild(el('span', 'edited-chip', 'Nurse correction:'));
      var segId = f.segments.length ? f.segments[0].id : null;

      if (f.feedbackStatus === 'sending' || f.feedbackStatus === 'sent' || f.feedbackStatus === 'error') {
        fb.appendChild(el('span', 'feedback-msg', f.feedbackMessage || 'Sending feedback to Sign-Speak…'));
        if (f.feedbackStatus === 'error' && segId) {
          var retry = el('button', 'btn btn-secondary btn-sm', 'Retry feedback');
          retry.type = 'button';
          retry.dataset.action = 'send-feedback';
          retry.addEventListener('click', function () { sendFeedbackFor(f); });
          fb.appendChild(retry);
        }
      } else if (!segId) {
        fb.appendChild(el('span', 'feedback-msg', 'No segment id came back from IRIS 5 — the correction is kept for the nurse but cannot be sent as segment feedback.'));
      } else {
        var send = el('button', 'btn btn-secondary btn-sm', 'Send correction to Sign-Speak');
        send.type = 'button';
        send.dataset.action = 'send-feedback';
        send.addEventListener('click', function () { sendFeedbackFor(f); });
        fb.appendChild(send);
        fb.appendChild(el('span', 'feedback-msg', 'POST /v1/feedback → segment ' + segId));
      }
      card.appendChild(fb);
    }

    return card;
  }

  function findAnswer(questionId) {
    for (var i = 0; i < state.answers.length; i++) {
      if (state.answers[i].questionId === questionId) return state.answers[i];
    }
    return null;
  }

  function openClipDialog(videoUrl, message) {
    var dlg = els.clipDialog;
    if (videoUrl) {
      els.clipDialogVideo.hidden = false;
      els.clipDialogVideo.src = videoUrl;
      els.clipDialogText.hidden = true;
      els.clipDialogText.textContent = '';
      try { els.clipDialogVideo.currentTime = 0; } catch (e) { /* ignore */ }
      var p = els.clipDialogVideo.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } else {
      els.clipDialogVideo.hidden = true;
      els.clipDialogVideo.removeAttribute('src');
      els.clipDialogText.hidden = false;
      els.clipDialogText.textContent = message || '';
    }
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.setAttribute('open', '');
    }
  }

  function closeClipDialog() {
    var dlg = els.clipDialog;
    try { els.clipDialogVideo.pause(); } catch (e) { /* ignore */ }
    if (typeof dlg.close === 'function') { if (dlg.open) dlg.close(); } else { dlg.removeAttribute('open'); }
  }

  function playFieldClip(f) {
    var answer = findAnswer(f.questionId);
    if (answer && answer.clipUrl) {
      openClipDialog(answer.clipUrl, '');
      return;
    }
    if (state.mode === 'live') {
      showToast('No recorded clip is available for this answer.');
      return;
    }
    openClipDialog(null, 'Sample mode — the ASL clip is not bundled in this demo. In a live session this button replays the patient’s recorded answer for this question (“' + f.question + '”).');
  }

  function sendFeedbackFor(f) {
    if (f.feedbackStatus === 'sending') return;
    var segId = f.segments.length ? f.segments[0].id : null;
    if (!segId) return;
    var sample = state.mode !== 'live';

    f.feedbackStatus = 'sending';
    f.feedbackMessage = sample ? 'Simulating feedback (sample mode)…' : 'Sending feedback to Sign-Speak…';
    renderSummaryFields();

    function finish(status, message) {
      f.feedbackStatus = status;
      f.feedbackMessage = message;
      renderSummaryFields();
    }

    if (sample) {
      window.setTimeout(function () {
        finish('sent', 'Feedback recorded (sample) · segment ' + segId + ' · rating “bad” — simulated in sample mode, no API call was made.');
      }, 650);
      return;
    }

    state.client.sendFeedback(state.apiKey, {
      segmentId: segId,
      rating: 'bad',
      correction: f.value,
      comment: 'SignTriage nurse corrected at front desk (field: ' + f.field + ')'
    }).then(function (res) {
      var id = res && res.id ? res.id : 'feedback';
      state.stats.feedbackSent += 1;
      finish('sent', 'Feedback recorded by Sign-Speak · ' + id + ' → segment ' + segId);
      updateUsageLine();    }).catch(function (err) {
      finish('error', 'Could not send feedback: ' + err.message);
    });
  }

  function summaryPlainText() {
    return Parser.buildSummaryText(state.fields, buildMeta());
  }

  function onEditToggle() {
    if (!state.editing) {
      state.editing = true;
      state.fields.forEach(function (f) {
        if (!f.inEdit) {
          f.inEdit = true;
          f.draft = f.value;
        }
      });
    } else {
      state.editing = false;
      state.fields.forEach(function (f) { f.inEdit = false; });
    }
    updateEditButton();
    renderSummaryFields();
    showToast(state.editing ? 'Editing on — change any field, then press “Save change”.' : 'Editing off.');
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () { els.toast.hidden = true; }, 2800);
  }

  function onCopy() {
    var text = summaryPlainText();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      showToast(ok ? 'Summary copied to clipboard.' : 'Copy was blocked by the browser — use “Download .txt” instead.');
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(function () {
        showToast('Summary copied to clipboard.');
      }, fallback);
    } else {
      fallback();
    }
  }

  function onDownload() {
    var text = summaryPlainText();
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'signtriage-summary-' + (state.mode === 'sample' ? 'sample' : 'live') + '.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    showToast('Summary downloaded as ' + a.download + '.');
  }

  /* ============================================================ wiring */

  function bindEvents() {
    // welcome
    els.btnStart.addEventListener('click', function () {
      if (!els.consentCheck.checked) {
        els.consentError.hidden = false;
        els.consentCheck.focus();
        return;
      }
      els.consentError.hidden = true;
      if (!state.apiKey) {
        els.keyPanel.open = true;
        setKeyMessage('Add a Sign-Speak publishable key (s8k_pk_…) below to start a live session — or use “Try a sample patient”.', 'error');
        els.keyInput.focus();
        return;
      }
      startSession('live');
    });
    els.btnSample.addEventListener('click', function () {
      els.consentError.hidden = true;
      startSession('sample');
    });
    els.consentCheck.addEventListener('change', function () {
      if (els.consentCheck.checked) els.consentError.hidden = true;
    });
    els.keyForm.addEventListener('submit', onKeySave);
    els.btnKeyClear.addEventListener('click', onKeyClear);

    // question screen
    els.btnReplay.addEventListener('click', onReplayQuestion);
    els.btnExit.addEventListener('click', resetToWelcome);
    els.btnSign.addEventListener('click', onSignClicked);
    els.btnStopSign.addEventListener('click', stopLiveRecording);
    els.btnCancelRec.addEventListener('click', onCancelRecording);
    els.fileInput.addEventListener('change', onFileChosen);

    // processing screen
    els.btnProcRetry.addEventListener('click', onProcRetry);
    els.btnProcAgain.addEventListener('click', onProcAgain);

    // confirm screen
    els.btnConfirmYes.addEventListener('click', onConfirmYes);
    els.btnConfirmAgain.addEventListener('click', onConfirmAgain);
    els.btnPlayClip.addEventListener('click', function () {
      if (state.pending && state.pending.clipUrl) openClipDialog(state.pending.clipUrl, '');
    });

    // summary screen
    els.btnEdit.addEventListener('click', onEditToggle);
    els.btnCopy.addEventListener('click', onCopy);
    els.btnDownload.addEventListener('click', onDownload);
    els.btnNew.addEventListener('click', resetToWelcome);

    // clip dialog
    els.btnClipClose.addEventListener('click', closeClipDialog);
    els.clipDialog.addEventListener('close', function () {
      try { els.clipDialogVideo.pause(); } catch (e) { /* ignore */ }
    });
    els.clipDialog.addEventListener('click', function (ev) {
      if (ev.target === els.clipDialog) closeClipDialog(); // click on the backdrop
    });
  }

  function init() {
    els = {
      modeChip: $('mode-chip'),
      btnStart: $('btn-start'),
      btnSample: $('btn-sample'),
      consentCheck: $('consent-check'),
      consentError: $('consent-error'),
      keyPanel: $('key-panel'),
      keyStatePill: $('key-state-pill'),
      keyForm: $('key-form'),
      keyInput: $('key-input'),
      btnKeyClear: $('btn-key-clear'),
      keyMessage: $('key-message'),

      qField: $('q-field'),
      qText: $('q-text'),
      qHint: $('q-hint'),
      qSampleNote: $('q-sample-note'),
      qModePill: $('q-mode-pill'),
      btnExit: $('btn-exit'),
      progressDots: $('progress-dots'),
      qCount: $('q-count'),
      qProgress: $('q-progress'),
      qProgressFill: $('q-progress-fill'),
      questionAvatarStage: $('question-avatar-stage'),
      avatarVideo: $('avatar-video'),
      avatarPillText: $('avatar-pill-text'),
      btnReplay: $('btn-replay'),
      answerCta: $('answer-cta'),
      btnSign: $('btn-sign'),
      uploadBtn: document.querySelector('.upload-btn'),
      fileInput: $('file-input'),
      recorderArea: $('recorder-area'),
      camPreview: $('cam-preview'),
      sampleStage: $('sample-stage'),
      recBadge: $('rec-badge'),
      recBarFill: $('rec-bar-fill'),
      recStatus: $('rec-status'),
      btnCancelRec: $('btn-cancel-rec'),
      btnStopSign: $('btn-stop-sign'),
      qError: $('q-error'),

      procEyebrow: $('proc-eyebrow'),
      procTitle: $('proc-title'),
      procSub: $('proc-sub'),
      procSpinner: $('proc-spinner'),
      procSteps: $('proc-steps'),
      procAlmost: $('proc-almost'),
      procError: $('proc-error'),
      procErrorTitle: $('proc-error-title'),
      procErrorMsg: $('proc-error-msg'),
      btnProcRetry: $('btn-proc-retry'),
      btnProcAgain: $('btn-proc-again'),

      confirmEyebrow: $('confirm-eyebrow'),
      confirmModePill: $('confirm-mode-pill'),
      confirmQuestion: $('confirm-question'),
      answerCard: $('answer-card'),
      answerCardLabel: $('answer-card-label'),
      confirmText: $('confirm-text'),
      lowBadge: $('low-badge'),
      confMeta: $('conf-meta'),
      btnConfirmYes: $('btn-confirm-yes'),
      btnConfirmAgain: $('btn-confirm-again'),
      btnPlayClip: $('btn-play-clip'),

      sumEyebrow: $('sum-eyebrow'),
      sumMeta: $('sum-meta'),
      sumNotice: $('sum-notice'),
      fieldList: $('field-list'),
      usageLine: $('usage-line'),
      btnEdit: $('btn-edit'),
      btnCopy: $('btn-copy'),
      btnDownload: $('btn-download'),
      btnNew: $('btn-new'),

      clipDialog: $('clip-dialog'),
      clipDialogTitle: $('clip-dialog-title'),
      clipDialogVideo: $('clip-dialog-video'),
      clipDialogText: $('clip-dialog-text'),
      btnClipClose: $('btn-clip-close'),
      toast: $('toast')
    };

    if (els.procErrorTitle) els.procErrorTitle.hidden = true;
    bindEvents();
    loadKey();
    showScreen('welcome');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Exposed for debugging and the automated test harness.
  window.SignTriageApp = {
    state: state,
    showQuestion: showQuestion,
    startSession: startSession,
    resetToWelcome: resetToWelcome
  };
})();
