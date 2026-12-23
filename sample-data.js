/*
 * SignTriage — sample data
 * ---------------------------------------------------------------------------
 * Everything in this file is used ONLY by the "Try a sample patient" demo
 * mode. Sample answers are pre-written demo data: no camera, no Sign-Speak
 * API call and no real patient information is involved when they are shown.
 * The UI labels them as sample data wherever they appear.
 */
(function (global) {
  'use strict';

  /** IRIS 5 confidence is a relative score (not a probability). Below this → "Check". */
  var CONFIDENCE_THRESHOLD = 0.55;

  /** Recording rules for the patient's ASL answer (see Sign-Speak recording guidance). */
  var MAX_RECORD_SECONDS = 15;
  var COUNTDOWN_SECONDS = 3;

  /** The six intake questions (1 short sentence each). */
  var QUESTIONS = [
    {
      id: 'q1',
      number: 1,
      field: 'chiefComplaint',
      label: 'Chief complaint',
      question: 'What brings you in today?',
      hint: 'Tell the nurse why you came in today.'
    },
    {
      id: 'q2',
      number: 2,
      field: 'duration',
      label: 'Duration',
      question: 'How long has this been going on?',
      hint: 'For example: three days.'
    },
    {
      id: 'q3',
      number: 3,
      field: 'pain',
      label: 'Pain (0–10)',
      question: 'On a scale of one to ten, how bad is the pain right now?',
      hint: 'Sign a number from zero to ten.'
    },
    {
      id: 'q4',
      number: 4,
      field: 'allergies',
      label: 'Allergies',
      question: 'Are you allergic to any medicines?',
      hint: 'Sign “no” if you have none.'
    },
    {
      id: 'q5',
      number: 5,
      field: 'medicines',
      label: 'Medicines',
      question: 'What medicines do you take every day?',
      hint: 'Sign the medicine names you know.'
    },
    {
      id: 'q6',
      number: 6,
      field: 'other',
      label: 'Other',
      question: 'Anything else the nurse should know?',
      hint: 'Anything you want the nurse to know.'
    }
  ];

  /** One consistent patient story for the sample walkthrough (Maya, 3-day fever). */
  var SAMPLE_PATIENT = {
    name: 'Maya R. (sample patient)',
    summary: 'Sample patient — demo data'
  };

  /**
   * Sample answers (pre-written, NOT produced by IRIS 5).
   * - confidence mimics IRIS 5's relative score so both "High" and "Check" badges show.
   * - segments mimic the timed segments returned by POST /sign/translations.
   * - durationSec is a made-up clip length used for the estimated credit line.
   */
  var SAMPLE_ANSWERS = {
    q1: {
      text: 'I have had a fever for three days and my right ear hurts.',
      confidence: 0.81,
      durationSec: 8.4,
      segments: [
        { id: 'seg_demo_q1', start: 0.4, end: 8.2, text: 'I have had a fever for three days and my right ear hurts.' }
      ]
    },
    q2: {
      text: 'Three days.',
      confidence: 0.72,
      durationSec: 2.1,
      segments: [
        { id: 'seg_demo_q2', start: 0.4, end: 2.0, text: 'Three days.' }
      ]
    },
    q3: {
      text: 'Seven.',
      confidence: 0.47,
      durationSec: 1.6,
      segments: [
        { id: 'seg_demo_q3', start: 0.3, end: 1.5, text: 'Seven.' }
      ]
    },
    q4: {
      text: 'I am allergic to penicillin.',
      confidence: 0.86,
      durationSec: 3.4,
      segments: [
        { id: 'seg_demo_q4', start: 0.4, end: 3.3, text: 'I am allergic to penicillin.' }
      ]
    },
    q5: {
      text: 'I take ibuprofen for the pain.',
      confidence: 0.63,
      durationSec: 3.8,
      segments: [
        { id: 'seg_demo_q5', start: 0.4, end: 3.7, text: 'I take ibuprofen for the pain.' }
      ]
    },
    q6: {
      text: 'I came alone. I need an interpreter for the rest of the visit.',
      confidence: 0.58,
      durationSec: 6.4,
      segments: [
        { id: 'seg_demo_q6', start: 0.3, end: 6.2, text: 'I came alone. I need an interpreter for the rest of the visit.' }
      ]
    }
  };

  /** Estimated Sign-Speak pricing used for the transparent usage line (1 credit = $0.25). */
  var PRICING = {
    model: 'iris.5.glance',
    creditsPerMinuteBatch: 0.5, // $0.125 / min, batch
    usdPerCredit: 0.25,
    avatarCreditsPerMinute: 1.6, // slg.3.md, batch (shown in README)
    avatarModel: 'slg.3.md',
    avatarId: 'v2-subject-1',
    avatarBackground: '#1F4FD8'
  };

  global.SignTriageData = {
    CONFIDENCE_THRESHOLD: CONFIDENCE_THRESHOLD,
    MAX_RECORD_SECONDS: MAX_RECORD_SECONDS,
    COUNTDOWN_SECONDS: COUNTDOWN_SECONDS,
    QUESTIONS: QUESTIONS,
    SAMPLE_PATIENT: SAMPLE_PATIENT,
    SAMPLE_ANSWERS: SAMPLE_ANSWERS,
    PRICING: PRICING
  };
})(window);
