/*
 * SignTriage — avatar question clips manifest.
 * Run scripts/make_question_clips.py with a Sign-Speak secret key to generate
 * clips/q1.mp4 … clips/q6.mp4 (POST /v1/sign/generations, model slg.3). The
 * script rewrites this file with the real paths (keys q1 … q6 mapped to
 * 'clips/qN.mp4'). While an entry is missing, the question screen shows the
 * built-in animated avatar illustration instead of a video — no network
 * request and no console error.
 */
window.SIGNTRIAGE_CLIPS = {};
