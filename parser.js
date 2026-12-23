/*
 * SignTriage — deterministic answer parser
 * ---------------------------------------------------------------------------
 * Turns the six IRIS 5 English answers into the nurse's structured summary.
 * Rule-based on purpose: no LLM, no hallucination, fully reproducible.
 *   - Chief complaint / Allergies / Medicines / Other → recognized sentence, tidied.
 *   - Duration → number + unit normalized ("Three days." → "3 days"); else raw + Check.
 *   - Pain     → 0–10 score ("Seven." → "7 / 10"); else "Not detected" + Check.
 * Confidence is IRIS 5's relative score for the whole request (not a probability).
 * Below CONFIDENCE_THRESHOLD (0.55) — or missing — a field is flagged "Check".
 */
(function (global) {
  'use strict';

  var THRESHOLD = (global.SignTriageData && global.SignTriageData.CONFIDENCE_THRESHOLD) || 0.55;

  var WORD_NUMBERS = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
    fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
    nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
    seventy: 70, eighty: 80, ninety: 90
  };
  var NUMBER_WORD_LIST = Object.keys(WORD_NUMBERS).sort(function (a, b) { return b.length - a.length; });
  var WORD_NUM_RE = new RegExp('\\b(' + NUMBER_WORD_LIST.join('|') + ')\\b', 'i');

  var UNIT_DAYS = {
    hour: 'hour', hours: 'hour',
    day: 'day', days: 'day',
    week: 'week', weeks: 'week',
    month: 'month', months: 'month',
    year: 'year', years: 'year'
  };

  function collapse(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  }

  /** Tidy a recognized sentence for display: capitalize first letter, end with punctuation. */
  function tidySentence(text) {
    var s = collapse(text);
    if (!s) return '';
    s = s.charAt(0).toUpperCase() + s.slice(1);
    if (!/[.!?…]$/.test(s)) s += '.';
    return s;
  }

  /** Normalize the start of a sentence for pattern matching. */
  function lower(text) {
    return collapse(text).toLowerCase();
  }

  function pluralize(unit, value) {
    return value === 1 ? unit : unit + 's';
  }

  /**
   * Duration: "three days", "3 days", "a couple of weeks", "since Monday",
   * "yesterday", "this morning", "last night".
   * @returns {{matched: boolean, value: string}}
   */
  function parseDuration(text) {
    var t = lower(text).replace(/[.]/g, '');
    if (!t) return { matched: false, value: collapse(text) };

    // digits + unit: "3 days", "2-3 days", "10 days"
    var m = t.match(/\b(\d+(?:\.\d+)?)\s*(hours?|days?|weeks?|months?|years?)\b/);
    if (m) {
      var n = Number(m[1]);
      return { matched: true, value: n + ' ' + pluralize(UNIT_DAYS[m[2]], n) };
    }

    // word numbers + unit: "three days", "one week"
    var unitRe = /\b(hours?|days?|weeks?|months?|years?)\b/;
    var um = t.match(unitRe);
    if (um) {
      var wm = t.match(WORD_NUM_RE);
      if (wm) {
        var wn = WORD_NUMBERS[wm[1].toLowerCase()];
        return { matched: true, value: wn + ' ' + pluralize(UNIT_DAYS[um[1]], wn) };
      }
      if (/\b(a couple of|couple)\s+/.test(t)) return { matched: true, value: '2 ' + pluralize(UNIT_DAYS[um[1]], 2) };
      if (/\b(a few|couple)\b/.test(t)) return { matched: true, value: '3 ' + pluralize(UNIT_DAYS[um[1]], 3) };
      if (/\b(a|an|one)\s+/.test(t) && /\b(a|an)\s+(hours?|days?|weeks?|months?|years?)\b/.test(t)) {
        return { matched: true, value: '1 ' + UNIT_DAYS[um[1]] };
      }
    }

    // calendar expressions
    var since = t.match(/\bsince\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|yesterday|last\s+\w+)\b/);
    if (since) return { matched: true, value: 'since ' + since[1].replace(/\s+/g, ' ') };
    if (/\byesterday\b/.test(t)) return { matched: true, value: 'since yesterday' };
    if (/\blast night\b/.test(t)) return { matched: true, value: 'since last night' };
    if (/\bthis morning\b/.test(t)) return { matched: true, value: 'since this morning' };
    if (/\btoday\b/.test(t)) return { matched: true, value: 'today' };

    return { matched: false, value: collapse(text) };
  }

  /**
   * Pain 0–10: "Seven.", "7", "seven out of ten", "7/10", "about an 8".
   * @returns {{matched: boolean, score: number|null, value: string}}
   */
  function parsePain(text) {
    var t = lower(text);
    if (!t) return { matched: false, score: null, value: 'Not detected — nurse check' };

    // "seven out of ten" / "7 out of 10" / "7/10"
    var outOf = t.match(/\b(\d|10|zero|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:out of|\/)\s*(?:10|ten)\b/);
    if (outOf) {
      var score = toScore(outOf[1]);
      if (score !== null) return { matched: true, score: score, value: score + ' / 10' };
    }

    // digits (prefer 0–10, ignore numbers > 10)
    var digits = t.match(/\b(10|[0-9])\b/);
    if (digits) {
      var d = Number(digits[1]);
      return { matched: true, score: d, value: d + ' / 10' };
    }

    // word numbers zero–ten only
    var limited = NUMBER_WORD_LIST.filter(function (w) { return WORD_NUMBERS[w] <= 10; });
    var wordRe = new RegExp('\\b(' + limited.join('|') + ')\\b', 'i');
    var wm = t.match(wordRe);
    if (wm) {
      var s = WORD_NUMBERS[wm[1].toLowerCase()];
      return { matched: true, score: s, value: s + ' / 10' };
    }

    return { matched: false, score: null, value: 'Not detected — nurse check' };
  }

  function toScore(token) {
    var k = String(token).toLowerCase();
    if (k === '10' || k === 'ten') return 10;
    if (/^\d$/.test(k)) return Number(k);
    if (Object.prototype.hasOwnProperty.call(WORD_NUMBERS, k) && WORD_NUMBERS[k] <= 20) return WORD_NUMBERS[k];
    return null;
  }

  /** True when IRIS 5's score is missing or below the check threshold. */
  function isLowConfidence(confidence) {
    if (typeof confidence !== 'number' || isNaN(confidence)) return true;
    return confidence < THRESHOLD;
  }

  /**
   * Build one nurse-summary field from a confirmed answer.
   * @param {object} question  entry from SignTriageData.QUESTIONS
   * @param {object} answer    { text, confidence, segments[] }
   */
  function buildField(question, answer) {
    var text = collapse(answer && answer.text);
    var confidence = answer && typeof answer.confidence === 'number' ? answer.confidence : null;
    var low = isLowConfidence(confidence);
    var value = text;
    var parseMatched = true;
    var parseNote = '';
    var score = null;

    if (question.field === 'duration') {
      var dur = parseDuration(text);
      parseMatched = dur.matched;
      if (dur.matched) {
        value = dur.value;
        parseNote = 'Read from: “' + text + '”';
      } else {
        value = text;
        parseNote = 'No time period detected — nurse, please confirm.';
      }
    } else if (question.field === 'pain') {
      var pain = parsePain(text);
      parseMatched = pain.matched;
      score = pain.score;
      value = pain.value;
      parseNote = pain.matched
        ? 'Read from: “' + text + '”'
        : 'No 0–10 number detected — nurse, please ask and edit.';
    } else {
      value = tidySentence(text);
    }

    var check = low || !parseMatched;
    var reasons = [];
    if (low) reasons.push(confidence === null ? 'no confidence score' : 'confidence below ' + THRESHOLD);
    if (!parseMatched) reasons.push('could not parse answer');
    if (!reasons.length) reasons.push('patient confirmed');

    return {
      questionId: question.id,
      number: question.number,
      field: question.field,
      label: question.label,
      question: question.question,
      raw: text,
      value: value,
      originalValue: value,
      score: score,
      parseMatched: parseMatched,
      parseNote: parseNote,
      confidence: confidence,
      low: low,
      check: check,
      badge: check ? 'Check' : 'High',
      badgeReason: reasons.join(' · '),
      segments: (answer && answer.segments) ? answer.segments.slice() : [],
      // nurse editing / feedback state
      edited: false,
      inEdit: false,
      draft: '',
      feedbackStatus: 'idle', // idle | sending | sent | error | unavailable
      feedbackMessage: '',
      showSegments: false
    };
  }

  function buildSummary(questions, answers) {
    var byId = {};
    (answers || []).forEach(function (a) { byId[a.questionId] = a; });
    var fields = [];
    (questions || []).forEach(function (q) {
      if (byId[q.id]) fields.push(buildField(q, byId[q.id]));
    });
    return fields;
  }

  function formatStamp(seconds) {
    var s = Math.max(0, Math.round(Number(seconds) || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function confidenceLabel(confidence) {
    if (typeof confidence !== 'number' || isNaN(confidence)) return 'n/a';
    return confidence.toFixed(2);
  }

  /** Plain-text summary used by "Copy summary" and "Download .txt". */
  function buildSummaryText(fields, meta) {
    meta = meta || {};
    var lines = [];
    lines.push('SignTriage intake summary' + (meta.sample ? ' — SAMPLE DATA' : ''));
    lines.push('Patient: ' + (meta.patient || 'Walk-in patient'));
    lines.push('Generated: ' + (meta.generatedAt || new Date().toLocaleString('en-US')));
    lines.push('Status: ' + (meta.confirmedCount || fields.length) + ' of ' + (meta.totalQuestions || fields.length) + ' answers confirmed by the patient');
    if (meta.sample) lines.push('Note: sample patient — pre-written demo answers, no Sign-Speak API calls were made.');
    lines.push('');
    fields.forEach(function (f) {
      var badge = '[' + f.badge + (f.confidence === null ? '' : ' ' + confidenceLabel(f.confidence)) + ']';
      lines.push((f.number ? f.number + '. ' : '') + f.label + ': ' + f.value + ' ' + badge + (f.edited ? ' (edited by nurse)' : ''));
    });
    lines.push('');
    lines.push('Confidence is a relative IRIS 5 score for the whole answer (not a probability). "Check" = below ' + THRESHOLD + ' or could not be parsed.');
    lines.push('Demo prototype — not for real medical use.');
    return lines.join('\n');
  }

  global.SignTriageParser = {
    THRESHOLD: THRESHOLD,
    collapse: collapse,
    tidySentence: tidySentence,
    parseDuration: parseDuration,
    parsePain: parsePain,
    isLowConfidence: isLowConfidence,
    buildField: buildField,
    buildSummary: buildSummary,
    buildSummaryText: buildSummaryText,
    formatStamp: formatStamp,
    confidenceLabel: confidenceLabel
  };
})(window);
