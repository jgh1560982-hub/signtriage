/*
 * SignTriage — Sign-Speak API client (v1)
 * ---------------------------------------------------------------------------
 * A tiny, dependency-free wrapper around the endpoints SignTriage uses:
 *
 *   POST   /v1/files                 (multipart: `purpose` part BEFORE `file`)
 *   GET    /v1/files/{file_id}       (poll until status: ready)
 *   DELETE /v1/files/{file_id}       (right after the translation finishes)
 *   POST   /v1/sign/translations     (model iris.5.glance, ase -> en, srt)
 *   GET    /v1/sign/translations/{id}(poll until completed)
 *   POST   /v1/sign/generations      (slg.3.md avatar – used by scripts/make_question_clips.py)
 *   GET    /v1/sign/generations/{id}
 *   POST   /v1/feedback              (nurse correction attached to a segment_id)
 *
 * Auth: `Authorization: Bearer <publishable key s8k_pk_…>`.
 * The API answers CORS requests from any origin, so the browser calls it directly.
 * The API base can be overridden with window.SIGNTRIAGE_API_BASE (used by tests).
 */
(function (global) {
  'use strict';

  var API_BASE = global.SIGNTRIAGE_API_BASE || 'https://api.sign-speak.com/v1';
  var DEFAULT_MODEL = 'iris.5.glance';
  var AVATAR_MODEL = 'slg.3.md';

  function SignSpeakError(status, code, message, requestId, retryAfter) {
    var err = Error.call(this, message || ('Sign-Speak request failed (' + status + ')'));
    this.name = 'SignSpeakError';
    this.message = err.message;
    this.status = status || 0;
    this.code = code || 'unknown_error';
    this.requestId = requestId || null;
    this.retryAfter = typeof retryAfter === 'number' && !isNaN(retryAfter) ? retryAfter : null;
    if (Error.captureStackTrace) Error.captureStackTrace(this, SignSpeakError);
  }
  SignSpeakError.prototype = Object.create(Error.prototype);
  SignSpeakError.prototype.constructor = SignSpeakError;

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      try { return global.crypto.randomUUID(); } catch (e) { /* fall through */ }
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function createClient(options) {
    options = options || {};
    var onRequest = typeof options.onRequest === 'function' ? options.onRequest : function () {};
    var fetchImpl = options.fetch || function (url, init) { return global.fetch(url, init); };

    function parseErrorResponse(res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        var e = (body && body.error) || {};
        var retryAfterRaw = res.headers.get('Retry-After');
        var retryAfter = retryAfterRaw !== null && retryAfterRaw !== '' ? Number(retryAfterRaw) : null;
        return new SignSpeakError(
          res.status,
          e.code || ('http_' + res.status),
          e.message || res.statusText || 'Sign-Speak request failed',
          body && body.request_id,
          retryAfter
        );
      });
    }

    function request(method, path, key, req) {
      req = req || {};
      var headers = { Authorization: 'Bearer ' + key };
      if (req.headers) {
        Object.keys(req.headers).forEach(function (k) { headers[k] = req.headers[k]; });
      }
      var body = req.body;
      if (req.json !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(req.json);
      }
      onRequest({ method: method, path: path });
      return fetchImpl(API_BASE + path, { method: method, headers: headers, body: body })
        .catch(function () {
          throw new SignSpeakError(0, 'network_error', 'Could not reach the Sign-Speak API. Check the internet connection and try again.');
        })
        .then(function (res) {
          if (!res.ok) return parseErrorResponse(res).then(function (err) { throw err; });
          if (res.status === 204) return null;
          return res.json().catch(function () { return null; });
        });
    }

    return {
      /** Upload an ASL answer clip. `purpose` MUST be appended before `file`. */
      uploadFile: function (key, blob, filename) {
        var form = new FormData();
        form.append('purpose', 'input');
        form.append('file', blob, filename || 'answer.webm');
        return request('POST', '/files', key, { body: form });
      },
      getFile: function (key, fileId) {
        return request('GET', '/files/' + encodeURIComponent(fileId), key);
      },
      deleteFile: function (key, fileId) {
        return request('DELETE', '/files/' + encodeURIComponent(fileId), key);
      },
      /** ASL → English with IRIS 5. Sent with a fresh Idempotency-Key. */
      createTranslation: function (key, params) {
        return request('POST', '/sign/translations', key, {
          headers: { 'Idempotency-Key': uuid() },
          json: {
            model: DEFAULT_MODEL,
            input: { file_id: params.fileId },
            sign_language: 'ase',
            language: 'en',
            response_format: 'srt',
            metadata: { question: params.questionId, session: params.sessionId, app: 'SignTriage' }
          }
        });
      },
      getTranslation: function (key, translationId) {
        return request('GET', '/sign/translations/' + encodeURIComponent(translationId), key);
      },
      /** Text → signing avatar video (CLI helper only; not called from the browser app). */
      createGeneration: function (key, params) {
        var body = {
          model: AVATAR_MODEL,
          input: { text: params.text },
          avatar: params.avatar || 'v2-subject-1',
          background: params.background || 'solid',
          background_color: params.backgroundColor || '#1F4FD8'
        };
        if (params.metadata) body.metadata = params.metadata;
        return request('POST', '/sign/generations', key, { json: body });
      },
      getGeneration: function (key, generationId) {
        return request('GET', '/sign/generations/' + encodeURIComponent(generationId), key);
      },
      /** RN: nurse correction tied to the exact recognized segment. */
      sendFeedback: function (key, params) {
        return request('POST', '/feedback', key, {
          json: {
            segment_id: params.segmentId,
            rating: params.rating || 'bad',
            correction: params.correction,
            comment: params.comment || 'nurse corrected at front desk'
          }
        });
      }
    };
  }

  /**
   * Retry transport-level retryables: 429 (Retry-After), 502/503/504, network.
   * Everything else (400/401/402/403/404/409/422) is returned to the caller at once.
   */
  function withRetry(fn, options) {
    options = options || {};
    var maxRetries = options.retries != null ? options.retries : 3;
    var attempt = 0;
    function run() {
      return fn().catch(function (err) {
        var retryable = err instanceof SignSpeakError &&
          (err.status === 429 || err.status === 502 || err.status === 503 || err.status === 504 || err.status === 0);
        if (!retryable || attempt >= maxRetries) throw err;
        attempt++;
        var waitMs;
        if (err.status === 429 && err.retryAfter != null) waitMs = Math.min(err.retryAfter * 1000, 30000);
        else waitMs = Math.min(1000 * Math.pow(2, attempt - 1), 8000);
        if (typeof options.onRetry === 'function') options.onRetry(err, attempt, waitMs);
        return sleep(waitMs).then(run);
      });
    }
    return run();
  }

  /** Poll GET /files/{id} until status is `ready`; `rejected` becomes an error. */
  function waitForFile(client, key, fileId, options) {
    options = options || {};
    var maxWaitMs = options.maxWaitMs || 60000;
    var intervalMs = options.intervalMs || 400;
    var started = Date.now();
    function poll() {
      return withRetry(function () { return client.getFile(key, fileId); }).then(function (file) {
        if (file && file.status === 'ready') return file;
        if (file && file.status === 'rejected') {
          var reason = (file.error && file.error.message) || 'the uploaded video was rejected';
          throw new SignSpeakError(422, 'unsupported_media', reason);
        }
        if (Date.now() - started > maxWaitMs) {
          throw new SignSpeakError(0, 'timeout', 'Timed out while Sign-Speak was checking the video.');
        }
        return sleep(intervalMs).then(poll);
      });
    }
    return poll();
  }

  /** Poll GET /sign/translations/{id} every second until `completed`. */
  function waitForTranslation(client, key, translationId, options) {
    options = options || {};
    var maxWaitMs = options.maxWaitMs || 180000;
    var intervalMs = options.intervalMs || 1000;
    var started = Date.now();
    var slowNotified = false;

    function poll() {
      return client.getTranslation(key, translationId)
        .catch(function (err) {
          // 409 file_not_ready → wait half a second and ask again (docs: inputs guide)
          if (err instanceof SignSpeakError && err.code === 'file_not_ready') return null;
          if (err instanceof SignSpeakError && (err.status === 429 || err.status === 503 || err.status === 502 || err.status === 504)) return null;
          throw err;
        })
        .then(function (job) {
          if (job && job.status === 'completed') return job;
          if (job && job.status === 'failed') {
            var e = job.error || {};
            throw new SignSpeakError(422, e.code || 'translation_failed', e.message || 'IRIS 5 could not translate this clip.');
          }
          if (job && job.status === 'canceled') {
            throw new SignSpeakError(409, 'canceled', 'The translation was canceled.');
          }
          var elapsed = Date.now() - started;
          if (!slowNotified && elapsed > 5000) {
            slowNotified = true;
            if (typeof options.onSlow === 'function') options.onSlow(elapsed);
          }
          if (elapsed > maxWaitMs) {
            throw new SignSpeakError(0, 'timeout', 'Timed out waiting for IRIS 5 to finish.');
          }
          return sleep(intervalMs).then(poll);
        });
    }
    return poll();
  }

  /** Human-friendly sentence for a SignSpeakError, used at the processing screen. */
  function describeError(err) {
    if (!(err instanceof SignSpeakError)) return 'Something went wrong. Please try again.';
    if (err.status === 0 && err.code === 'network_error') return 'Could not reach the Sign-Speak API. Check the internet connection and try again.';
    if (err.status === 401) return 'The Sign-Speak key was not accepted. Open “Connect a Sign-Speak key” on the welcome screen and check the publishable key (s8k_pk_…).';
    if (err.status === 402 || err.code === 'insufficient_credits' || err.code === 'quota_exceeded') return 'This Sign-Speak key has run out of credits (quota). Add a key with remaining credits, or use “Try a sample patient”.';
    if (err.status === 422) return err.message || 'We could not read that video. Please sign again or upload an MP4 file.';
    if (err.status === 429) return 'Sign-Speak is rate-limiting requests right now. Wait a moment and try again.';
    if (err.status === 503) return 'Sign-Speak is busy right now. Please try again in a moment.';
    if (err.code === 'timeout') return err.message;
    return err.message || 'Something went wrong. Please try again.';
  }

  global.SignSpeakApi = {
    API_BASE: API_BASE,
    DEFAULT_MODEL: DEFAULT_MODEL,
    SignSpeakError: SignSpeakError,
    createClient: createClient,
    withRetry: withRetry,
    waitForFile: waitForFile,
    waitForTranslation: waitForTranslation,
    describeError: describeError,
    uuid: uuid,
    sleep: sleep
  };
})(window);
