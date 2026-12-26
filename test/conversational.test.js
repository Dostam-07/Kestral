'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { buildSystemPrompt, currentDateTimeContext } = require('../src/chat');
const { findScreenQuestion } = require('../src/screen');
const { routeTypedIntent } = require('../src/intents');
const { matchWakeWord } = require('../src/wake-engine');
const { matchInstalledApp, normalizeQuery } = require('../src/app-discovery');
const { DEFAULTS } = require('../src/store');

test('V5: system prompt includes live local date, time, and timezone', () => {
  const fixed = new Date('2026-12-26T14:00:00Z').getTime();
  const line = currentDateTimeContext(fixed);
  assert.match(line, /Current local date and time:/);
  assert.match(line, /2026/);
  const sys = buildSystemPrompt('general', { nowMs: fixed });
  assert.ok(sys.includes(line));
});

test('V3/V4: hands-free alwaysOn and spoken TTS are enabled by default with 45s follow-up', () => {
  assert.equal(DEFAULTS.alwaysOn.enabled, true);
  assert.equal(DEFAULTS.alwaysOn.followUpTimeoutSec, 45);
  assert.equal(DEFAULTS.tts.enabled, true);
});

test('V6: findScreenQuestion recognizes natural EN/HI/Hinglish screen queries', () => {
  assert.ok(findScreenQuestion('Can you see my screen?'));
  assert.ok(findScreenQuestion('Do you see my screen?'));
  assert.ok(findScreenQuestion('look at my screen'));
  assert.ok(findScreenQuestion('read my screen'));
  assert.ok(findScreenQuestion('meri screen dekho'));
  assert.ok(findScreenQuestion('screen pe kya hai'));
  assert.ok(findScreenQuestion('स्क्रीन पर क्या है'));
  assert.equal(findScreenQuestion('tell me a joke'), null);
});

test('V7: WhatsApp and Hindi/Hinglish app-open commands fire cleanly + fuzzy runtime match', () => {
  const wa = routeTypedIntent('open whatsapp');
  assert.equal(wa.intent, 'open_app');
  assert.equal(wa.fire, true);

  const hi = routeTypedIntent('क्रोम खोलो');
  assert.equal(hi.intent, 'open_app');
  assert.equal(hi.app.name, 'chrome');
  assert.equal(hi.fire, true);

  const hing = routeTypedIntent('whatsapp kholo');
  assert.equal(hing.intent, 'open_app');
  assert.equal(hing.fire, true);

  const apps = [
    { name: 'Google Chrome', target: 'C:\\chrome.lnk' },
    { name: 'WhatsApp', target: 'C:\\whatsapp.lnk' }
  ];
  assert.equal(normalizeQuery('क्रोम खोलो'), 'chrome');
  assert.equal(matchInstalledApp('क्रोम', apps).name, 'Google Chrome');
  assert.equal(matchInstalledApp('whatsapp', apps).name, 'WhatsApp');
});

test('V10: wake word recognizes observed variants and start-addressed Kestrel/Kestral, ignores mid-sentence', () => {
  assert.ok(matchWakeWord('hey kestral'));
  assert.ok(matchWakeWord('hey castrol'));
  assert.ok(matchWakeWord('हे केस्ट्रेल'));
  assert.ok(matchWakeWord('kestrel'));
  assert.ok(matchWakeWord('kestral'));
  assert.ok(matchWakeWord('Hello Kestral'));
  assert.ok(matchWakeWord('Hi Kestral'));
  assert.ok(matchWakeWord('Kestrel, what time is it?'));
  assert.equal(matchWakeWord('I saw a kestrel flying outside'), null);
  assert.equal(matchWakeWord('I bought Castrol oil today'), null);
});

test('V1/V2/A2/header invariants in src/main.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.ok(!src.includes('if (isVoice && isOpenMic && !intent.brain)'), 'V1 drop gate must be removed');
  const applyBlock = src.slice(src.indexOf('function applyPerchSettings()'), src.indexOf('function applyPerchSettings()') + 1200);
  assert.ok(!applyBlock.includes('perchWin.setContentProtection(false)'), 'A2 must not blindly reset contentProtection in applyPerchSettings');
  assert.ok(applyBlock.includes('perchWin.setContentProtection(teleprompterProtected)'), 'A2 must preserve teleprompterProtected');
  assert.ok(!src.includes(':generateContent?key='), 'Gemini key must use x-goog-api-key header, not URL');
  assert.ok(src.includes('if (perchExpanded && !perchHoldOpen) collapsePerch()'), 'N1 blur guard must respect perchHoldOpen');
  assert.ok(src.includes('matchInstalledApp(name, getInstalledAppsCached())'), 'V7 openApp must fall back to runtime app discovery');
});

test('V12: resolveRealtimeModel prefers discovered live models over pinned preview defaults', () => {
  const { resolveRealtimeModel, GEMINI_LIVE_MODEL, OPENAI_REALTIME_MODEL } = require('../src/realtime-voice');
  assert.equal(resolveRealtimeModel('gemini-live', [], {}), GEMINI_LIVE_MODEL);
  assert.equal(resolveRealtimeModel('gemini-live', [{ id: 'gemini-2.5-flash' }, { id: 'gemini-3.0-native-audio-live' }], {}), 'gemini-3.0-native-audio-live');
  assert.equal(resolveRealtimeModel('openai-realtime', [], {}), OPENAI_REALTIME_MODEL);
  assert.equal(resolveRealtimeModel('openai-realtime', [{ id: 'gpt-4o-mini' }, { id: 'gpt-5-realtime' }], {}), 'gpt-5-realtime');
});
