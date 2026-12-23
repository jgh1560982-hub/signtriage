/*
 * SignTriage — deployment config (optional).
 * ---------------------------------------------------------------------------
 * Put a quota-capped PUBLISHABLE key (s8k_pk_…) here for the deployed demo so
 * judges can press "Start in ASL" without typing anything. It is public by
 * design: cap it in the Sign-Speak portal (e.g. credit_limit 60 credits,
 * max_realtime_sessions 2) with POST /v1/admin/api_keys, type "publishable".
 *
 * NEVER put a secret key (s8k_sk_…) here — this file is served to every browser.
 *
 * Leave it empty to ship the demo with Sample mode only; a judge or developer
 * can still paste a publishable key in the "Judges & developers" panel — it is
 * kept in sessionStorage for that tab only.
 */
window.SIGNTRIAGE_PUBLISHABLE_KEY = 's8k_pk_e792cec3e9dfd28dcfefd7227340dd1ee1abd02cdad5d8eab6b3d6b80f5ae51b';
