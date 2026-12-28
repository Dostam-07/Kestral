'use strict';
/* On-device activation engine for Kestrel's triggers (plus accessibility hotkey):
   1. Voice: "Hey Kestrel" or start-addressed/bare "Kestrel" (plus observed en-IN/Hinglish STT variants)
   2. Global mouse wiggle: fast left-right reversals anywhere on screen
      (ignored while a mouse button is held or in full-screen games/presentations)
   3. Nudge: clicking or drag-wiggling the Kestrel companion character

// On activation: replies "At your service, master." once, shows the listening state,
// and listens for follow-ups. Repeat triggers during an active session do NOT repeat
// the greeting.

// Privacy guarantee: in `idle_wake` state NO audio leaves the computer.
*/
const DEFAULT_WAKE_WORDS = ['hey kestrel'];
const LEGACY_WAKE_WORDS = new Set(['hey dost', 'dost', 'yo dawg', 'yo dog', 'your dog', 'दोस्त', 'हे दोस्त', 'اے دوست', 'دوست', 'дост']);
const DEFAULT_GREETING = 'At your service, master.';

// Personalizes the greeting using the user's name when provided:
// - default "At your service, master." becomes "At your service, <name>."
// - custom greetings with "{name}" substitute the name
// - custom greetings without "{name}" are kept as written
// - with no name set, falls back to the base greeting unchanged
function resolveGreeting(greeting, userName = '') {
  const name = String(userName || '').trim();
  const base = String(greeting || DEFAULT_GREETING).trim() || DEFAULT_GREETING;
  if (!name) return base;
  if (/\{name\}/i.test(base)) return base.replace(/\{name\}/gi, name);
  if (/^at your service,?\s*master\.?$/i.test(base)) return `At your service, ${name}.`;
  return base;
}
const DEFAULT_FOLLOWUP_TIMEOUT_SEC = 30;
const DEFAULT_MOUSE_WIGGLE = { enabled: true, sensitivity: 5 };

const GOODBYE_RE = /^(?:(?:ok|okay|alright|thanks|thank\s+you|please|hey|hi|hello)\s*,?\s*)*(?:kestrel|kestral)?[\s,]*(?:bye(?:\s+bye)?|goodbye|good\s*bye|see\s+you|good\s*night|that'?s\s+all|never\s*mind|go\s+to\s+sleep|stop(?:\s+(?:listening|talking|speaking|it|now|please))?|shut\s*up|be\s*quiet|quiet|dismiss|alvida|khuda\s*hafiz|bas\s+itna\s+hi|bas\s*karo|bas|chup(?:\s*ho\s*jao)?|ab\s+so\s+jao|बाय|अलविदा|बस\s+इतना\s+ही|चुप(?:\s+हो\s+जाओ)?|सो\s+जाओ|अब\s+चुप\s+हो\s+जाओ|रुको|ruk\s+jao)(?:\s+(?:kestrel|kestral))?[।!.,?\s]*$/i;

// Clean wake-word transcripts (strip punctuation/extra whitespace, lowercase).
function normalizeTranscript(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[,.;:!?।"""()[\]{}\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeWakeWords(list) {
  const arr = Array.isArray(list) ? list : String(list || '').split(',');
  const cleaned = arr
    .map((w) => normalizeTranscript(w))
    .filter((w) => w.length >= 2 && !LEGACY_WAKE_WORDS.has(w) && w !== 'kestrel');
  return cleaned.length ? [...new Set(cleaned)] : DEFAULT_WAKE_WORDS.slice();
}

// Migrate legacy saved wake words so existing installs never retain old words.
function migrateLegacyWakeWords(list) {
  const arr = Array.isArray(list) ? list : String(list || '').split(',');
  const norm = arr.map((w) => normalizeTranscript(w)).filter(Boolean);
  const hadLegacy = norm.some((w) => LEGACY_WAKE_WORDS.has(w) || w === 'kestrel');
  const next = normalizeWakeWords(norm);
  const changed = hadLegacy || !norm.length || norm.length !== next.length || norm.some((w, i) => w !== next[i]);
  return { wakeWords: next, changed, hadLegacy };
}

// Observed faster-whisper-tiny transcripts from real Microsoft Heera (en-IN F)
// and Microsoft Ravi (en-IN M) Indian English & Hinglish samples of "Hey Kestrel":
//   - "Hey, Kestrel."       -> matches "hey kestrel"
//   - "Hey Kirstral, ..."   -> "hey kirstral" (en-IN F command)
//   - "Hey kistrel, ..."    -> "hey kistrel"  (Hinglish F plan)
//   - "Hake Astral ..."     -> "hake astral"  (en-IN M command, start-only)
//   - "He gets trolled."    -> "he gets trolled" (en-IN F bare, exact-only)
// [VERIFY] Add real human-recorded Indian English/Hinglish variants after field tests.
const KESTREL_SPELLING_VARIANTS = ['kestrel', 'kestral', 'castrol', 'castral', 'kirstral', 'kistrel', 'केस्ट्रेल', 'केस्ट्रल', 'केस्ट्राल'];
const KESTREL_GREETINGS = ['hey', 'hello', 'hi', 'ok', 'okay', 'हे', 'हेलो', 'हैलो', 'हाय', 'हाई'];

const OBSERVED_HEY_KESTREL_VARIANTS = [
  ...KESTREL_GREETINGS.flatMap((g) => KESTREL_SPELLING_VARIANTS.map((name) => ({
    wake: g + ' ' + name,
    canonical: 'hey kestrel',
    startOnly: false,
    exactOnly: false
  }))),
  { wake: 'hake astral', canonical: 'hey kestrel', startOnly: true, exactOnly: false },
  { wake: 'hey guest trill', canonical: 'hey kestrel', startOnly: true, exactOnly: true },
  { wake: 'he gets trolled', canonical: 'hey kestrel', startOnly: true, exactOnly: true },
  // Start-addressed or bare name/greeting variants (never matches mid-sentence mentions like "I saw a kestrel flying" or "she said hello").
  ...KESTREL_SPELLING_VARIANTS.map((name) => ({
    wake: name,
    canonical: 'kestrel',
    startOnly: true,
    exactOnly: false
  })),
  { wake: 'hello', canonical: 'hello', startOnly: true, exactOnly: false },
  { wake: 'हेलो', canonical: 'hello', startOnly: true, exactOnly: false },
  { wake: 'हैलो', canonical: 'hello', startOnly: true, exactOnly: false }
];

// Match a local transcript against configured wake words.
// Accepts "Hey Kestrel" (anywhere) and bare/start-addressed "Kestrel" (startOnly).
function matchWakeWord(rawTranscript, wakeWords = DEFAULT_WAKE_WORDS) {
  const original = String(rawTranscript || '').trim();
  const norm = normalizeTranscript(original);
  if (!norm) return null;

  const configured = normalizeWakeWords(wakeWords);
  const candidates = [];
  for (const w of configured) {
    if (w === 'hey kestrel') {
      candidates.push(...OBSERVED_HEY_KESTREL_VARIANTS);
    } else {
      candidates.push({ wake: w, canonical: w, startOnly: false, exactOnly: false });
    }
  }
  candidates.sort((a, b) => b.wake.length - a.wake.length);

  for (const c of candidates) {
    if (c.exactOnly) {
      if (norm !== c.wake) continue;
      return {
        matched: true,
        wake: c.canonical,
        matchedPhrase: c.wake,
        position: 'only',
        remainder: ''
      };
    }
    const idx = norm.indexOf(c.wake);
    if (idx === -1) continue;
    if (c.startOnly && idx !== 0) continue;
    const before = idx === 0 ? ' ' : norm[idx - 1];
    const after = idx + c.wake.length >= norm.length ? ' ' : norm[idx + c.wake.length];
    if (before !== ' ' || after !== ' ') continue;
    return {
      matched: true,
      wake: c.canonical,
      matchedPhrase: c.wake,
      position: idx === 0 ? 'start' : 'inside',
      remainder: stripAfterIndex(original, c.wake)
    };
  }
  return null;
}

function stripAfterIndex(original, phrase) {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s,]+');
  const re = new RegExp('(?:^|\\s)' + esc + '[,\\s:!?।.-]*', 'i');
  return String(original || '').replace(re, ' ').replace(/\s+/g, ' ').trim();
}

function isGoodbyePhrase(text) {
  return GOODBYE_RE.test(String(text || '').trim());
}

// Detect deliberate drag-wiggle nudge on the floating companion widget.
function isDragWiggle(samples, { minReversals = 3, minPathPx = 48, maxWindowMs = 800 } = {}) {
  if (!Array.isArray(samples) || samples.length < 4) return false;
  const latestT = samples[samples.length - 1].t;
  const recent = samples.filter((s) => latestT - s.t <= maxWindowMs);
  if (recent.length < 4) return false;

  let pathPx = 0;
  let reversals = 0;
  let lastDir = 0;
  for (let i = 1; i < recent.length; i++) {
    const dx = recent[i].x - recent[i - 1].x;
    const dy = recent[i].y - recent[i - 1].y;
    pathPx += Math.hypot(dx, dy);
    if (Math.abs(dx) >= 4) {
      const dir = dx > 0 ? 1 : -1;
      if (lastDir !== 0 && dir !== lastDir) reversals++;
      lastDir = dir;
    }
  }
  return pathPx >= minPathPx && reversals >= minReversals;
}

// Convert user sensitivity slider (1 = strict, 10 = sensitive) to wiggle thresholds.
function wiggleParamsForSensitivity(level = 5) {
  const s = Math.max(1, Math.min(10, Math.round(Number(level) || 5)));
  const t = (s - 1) / 9; // 0 (strict) .. 1 (sensitive)
  return {
    sensitivity: s,
    minReversals: Math.round(6 - t * 3),       // 6 .. 3 reversals
    minPathPx: Math.round(460 - t * 280),      // 460 .. 180 px
    maxWindowMs: Math.round(550 + t * 200),    // 550 .. 750 ms
    minSegmentDx: Math.round(30 - t * 16),     // 30 .. 14 px
    cooldownMs: 2500
  };
}

// Global mouse-wiggle detector: requires fast left-right reversals in a short window.
// Ignores motion whenever a mouse button is held or a full-screen app/game is active.
function createGlobalMouseWiggleDetector({
  enabled = true,
  sensitivity = 5,
  isButtonDown = () => false,
  isFullscreenActive = () => false,
  onTrigger = () => {},
  now = () => Date.now()
} = {}) {
  let cfg = { enabled: !!enabled, ...wiggleParamsForSensitivity(sensitivity) };
  let samples = [];
  let lastTriggerAt = -Infinity;
  let lastDir = 0;
  let anchorX = null;

  function reset() {
    samples = [];
    lastDir = 0;
    anchorX = null;
  }

  function updateConfig(patch = {}) {
    if (patch.enabled !== undefined) cfg.enabled = !!patch.enabled;
    if (patch.sensitivity !== undefined) cfg = { enabled: cfg.enabled, ...wiggleParamsForSensitivity(patch.sensitivity) };
    if (!cfg.enabled) reset();
    return { enabled: cfg.enabled, ...wiggleParamsForSensitivity(cfg.sensitivity) };
  }

  function sample(x, y, t = now()) {
    if (!cfg.enabled) { reset(); return { triggered: false, reason: 'disabled' }; }
    if (isButtonDown()) { reset(); return { triggered: false, reason: 'button_held' }; }
    if (isFullscreenActive()) { reset(); return { triggered: false, reason: 'fullscreen' }; }
    if (t - lastTriggerAt < cfg.cooldownMs) return { triggered: false, reason: 'cooldown' };

    const px = Number(x);
    const py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return { triggered: false, reason: 'bad_point' };

    samples.push({ x: px, y: py, t });
    samples = samples.filter((s) => t - s.t <= cfg.maxWindowMs);

    // Recompute horizontal reversals and cumulative path inside the sliding window.
    let pathPx = 0;
    let reversals = 0;
    let dir = 0;
    let segStart = samples[0].x;
    for (let i = 1; i < samples.length; i++) {
      pathPx += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
      const dx = samples[i].x - segStart;
      if (Math.abs(dx) >= cfg.minSegmentDx) {
        const nextDir = dx > 0 ? 1 : -1;
        if (dir !== 0 && nextDir !== dir) reversals++;
        dir = nextDir;
        segStart = samples[i].x;
      }
    }
    lastDir = dir;
    anchorX = segStart;

    if (samples.length >= 4 && reversals >= cfg.minReversals && pathPx >= cfg.minPathPx) {
      lastTriggerAt = t;
      reset();
      try { onTrigger({ trigger: 'wiggle', reversals, pathPx: Math.round(pathPx), at: t }); } catch { /* ignore */ }
      return { triggered: true, reversals, pathPx: Math.round(pathPx) };
    }
    return { triggered: false, reversals, pathPx: Math.round(pathPx) };
  }

  return { sample, reset, updateConfig, getConfig: () => ({ ...cfg }) };
}

// Compute real missed-wake rate and false-wakes-per-hour from labeled test clips.
function measureWakeMetrics(results, totalBackgroundHours = 1) {
  let trueWakes = 0;
  let missedWakes = 0;
  let falseWakes = 0;
  let trueNegatives = 0;
  for (const r of results || []) {
    if (r.expectedWake && r.detected) trueWakes++;
    else if (r.expectedWake && !r.detected) missedWakes++;
    else if (!r.expectedWake && r.detected) falseWakes++;
    else trueNegatives++;
  }
  const totalPos = trueWakes + missedWakes;
  const hours = Math.max(1e-6, Number(totalBackgroundHours) || 1);
  return {
    trueWakes,
    missedWakes,
    falseWakes,
    trueNegatives,
    missedWakeRate: totalPos ? +(missedWakes / totalPos).toFixed(4) : 0,
    falseWakesPerHour: +(falseWakes / hours).toFixed(2)
  };
}

// Stateful always-on conversation controller (pure, timer-injectable, testable).
function createAlwaysOnController({
  wakeWords = DEFAULT_WAKE_WORDS,
  greeting = DEFAULT_GREETING,
  followUpTimeoutSec = DEFAULT_FOLLOWUP_TIMEOUT_SEC,
  enabled = false,
  muted = false,
  continuous = false,
  onState = () => {},
  onGreet = () => {},
  onUtterance = () => {},
  onInterrupt = () => {},
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout
} = {}) {
  let cfg = {
    wakeWords: normalizeWakeWords(wakeWords),
    greeting: String(greeting || DEFAULT_GREETING),
    followUpTimeoutMs: Math.max(5, Number(followUpTimeoutSec) || DEFAULT_FOLLOWUP_TIMEOUT_SEC) * 1000,
    enabled: !!enabled,
    muted: !!muted,
    continuous: !!continuous
  };
  let state = cfg.muted ? 'muted' : (cfg.enabled ? 'idle_wake' : 'off');
  let silenceTimer = null;
  let lastWakeAt = null;
  let lastTrigger = '';

  function isSessionActive() {
    return state === 'greeting' || state === 'conversing' || state === 'thinking' || state === 'speaking';
  }

  function clearSilence() {
    if (silenceTimer) { clearTimer(silenceTimer); silenceTimer = null; }
  }

  function armSilence() {
    clearSilence();
    if (cfg.continuous) return;
    silenceTimer = setTimer(() => {
      if (state === 'conversing') {
        setState(cfg.muted ? 'muted' : (cfg.enabled ? 'idle_wake' : 'off'), 'silence_timeout');
      }
    }, cfg.followUpTimeoutMs);
    if (silenceTimer && typeof silenceTimer.unref === 'function') silenceTimer.unref();
  }

  function setState(next, reason = '') {
    state = next;
    onState({
      state,
      reason,
      enabled: cfg.enabled,
      muted: cfg.muted,
      continuous: cfg.continuous,
      listening: state === 'idle_wake' || state === 'conversing',
      conversing: state === 'conversing',
      lastWakeAt,
      lastTrigger,
      followUpTimeoutSec: Math.round(cfg.followUpTimeoutMs / 1000)
    });
  }

  // Unified activation path for all triggers (voice, mouse wiggle, nudge, hotkey).
  // Replies "At your service, master." once per session; repeat triggers during an
  // active session never repeat the greeting.
  function activate(trigger = 'nudge', remainder = '') {
    if (cfg.muted && trigger === 'wake') return { ok: false, reason: 'muted' };
    if (cfg.muted) cfg.muted = false;
    const alreadyActive = isSessionActive();
    lastWakeAt = now();
    lastTrigger = trigger;

    if (alreadyActive) {
      if (state === 'speaking' || state === 'thinking') onInterrupt(trigger);
      setState(state === 'greeting' ? 'greeting' : 'conversing', trigger);
      armSilence();
      if (remainder) onUtterance({ text: remainder, trigger, fromWake: false });
      return { ok: true, state, trigger, greeted: false, repeated: true, remainder };
    }

    setState('greeting', trigger);
    onGreet(cfg.greeting, { trigger, remainder });
    if (remainder) {
      onUtterance({ text: remainder, trigger, fromWake: true });
    }
    return { ok: true, state: 'greeting', trigger, greeted: true, repeated: false, greeting: cfg.greeting, remainder };
  }

  function onGreetingFinished() {
    if (state !== 'greeting') return;
    setState('conversing', 'greeting_done');
    armSilence();
  }

  function onReplyStarted() {
    if (state === 'off' || state === 'muted') return;
    clearSilence();
    setState('speaking', 'reply');
  }

  function onReplyFinished() {
    if (state === 'speaking' || state === 'thinking') {
      setState('conversing', 'reply_done');
      armSilence();
    }
  }

  function interrupt(reason = 'user_interrupt') {
    if (state === 'speaking' || state === 'thinking' || state === 'greeting') {
      onInterrupt(reason);
      setState('conversing', reason);
      armSilence();
      return true;
    }
    return false;
  }

  function handleTranscript(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { action: 'ignored', reason: 'empty', audioAllowedOut: false };
    if (cfg.muted || state === 'muted') return { action: 'ignored', reason: 'muted', audioAllowedOut: false };

    // Interrupt mid-sentence if the user speaks while assistant is talking.
    if (state === 'speaking' || state === 'greeting') {
      onInterrupt('barge_in');
      setState('conversing', 'barge_in');
    }

    if (state === 'idle_wake' || state === 'off') {
      const hit = matchWakeWord(text, cfg.wakeWords);
      if (!hit) {
        return { action: 'discarded', reason: 'no_wake_word', audioAllowedOut: false };
      }
      const res = activate('wake', hit.remainder);
      return { action: 'woke', wake: hit.wake, remainder: hit.remainder, greeted: res.greeted, greeting: res.greeting || '', audioAllowedOut: !!hit.remainder };
    }

    if (isGoodbyePhrase(text)) {
      clearSilence();
      setState(cfg.enabled ? 'idle_wake' : 'off', 'goodbye');
      return { action: 'goodbye', audioAllowedOut: false };
    }

    const dupWake = matchWakeWord(text, cfg.wakeWords);
    const cleaned = dupWake && dupWake.remainder ? dupWake.remainder : text;
    armSilence();
    setState('thinking', 'follow_up');
    onUtterance({ text: cleaned, trigger: 'follow_up', fromWake: false });
    return { action: 'follow_up', text: cleaned, audioAllowedOut: true };
  }

  function setMuted(nextMuted) {
    cfg.muted = !!nextMuted;
    if (cfg.muted) {
      clearSilence();
      onInterrupt('muted');
      setState('muted', 'mute_toggle');
    } else {
      setState(cfg.enabled ? 'idle_wake' : 'off', 'unmute');
    }
    return cfg.muted;
  }

  function toggleMute() { return setMuted(!cfg.muted); }

  function updateConfig(patch = {}) {
    if (patch.wakeWords !== undefined) cfg.wakeWords = normalizeWakeWords(patch.wakeWords);
    if (patch.greeting !== undefined) cfg.greeting = String(patch.greeting || DEFAULT_GREETING).trim() || DEFAULT_GREETING;
    if (patch.followUpTimeoutSec !== undefined) cfg.followUpTimeoutMs = Math.max(5, Math.min(300, Number(patch.followUpTimeoutSec) || DEFAULT_FOLLOWUP_TIMEOUT_SEC)) * 1000;
    if (patch.enabled !== undefined) {
      cfg.enabled = !!patch.enabled;
      if (!cfg.muted && !isSessionActive()) {
        setState(cfg.enabled ? 'idle_wake' : 'off', 'config');
      }
    }
    if (patch.continuous !== undefined) {
      cfg.continuous = !!patch.continuous;
      if (state === 'conversing') armSilence();
    }
    if (patch.muted !== undefined) setMuted(patch.muted);
    return getStatus();
  }

  function getStatus() {
    return {
      state,
      enabled: cfg.enabled,
      muted: cfg.muted,
      continuous: cfg.continuous,
      listening: state === 'idle_wake' || state === 'conversing',
      conversing: state === 'conversing',
      sessionActive: isSessionActive(),
      wakeWords: cfg.wakeWords.slice(),
      greeting: cfg.greeting,
      followUpTimeoutSec: Math.round(cfg.followUpTimeoutMs / 1000),
      lastWakeAt,
      lastTrigger
    };
  }

  function stop() {
    clearSilence();
    state = 'off';
  }

  function handleGoodbye(text) {
    if (isGoodbyePhrase(text)) {
      clearSilence();
      setState(cfg.enabled ? 'idle_wake' : 'off', 'goodbye');
      return true;
    }
    return false;
  }

  return {
    activate, interrupt, handleTranscript, handleGoodbye,
    onGreetingFinished, onReplyStarted, onReplyFinished,
    setMuted, toggleMute, updateConfig, getStatus, stop
  };
}

module.exports = {
  DEFAULT_WAKE_WORDS, LEGACY_WAKE_WORDS, DEFAULT_GREETING, resolveGreeting,
  DEFAULT_FOLLOWUP_TIMEOUT_SEC, DEFAULT_MOUSE_WIGGLE,
  OBSERVED_HEY_KESTREL_VARIANTS,
  normalizeTranscript, normalizeWakeWords, migrateLegacyWakeWords,
  matchWakeWord, isGoodbyePhrase, isDragWiggle,
  wiggleParamsForSensitivity, createGlobalMouseWiggleDetector,
  measureWakeMetrics, createAlwaysOnController,
  GOODBYE_RE
};