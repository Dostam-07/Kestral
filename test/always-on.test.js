'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_WAKE_WORDS, DEFAULT_GREETING, resolveGreeting, matchWakeWord, migrateLegacyWakeWords, isGoodbyePhrase,
  isDragWiggle, wiggleParamsForSensitivity, createGlobalMouseWiggleDetector,
  measureWakeMetrics, createAlwaysOnController
} = require('../src/wake-engine');
const { classifySpecialist, MODE_IDS, needsFreshSearch } = require('../src/specialists');
const { classifyToolRisk, classifyRequestKind, parseActionPlan, executePlan } = require('../src/agent-planner');
const { selectBestVoice } = require('../src/tts');

test('resolveGreeting: uses user name when provided, supports {name}, falls back to master', () => {
  assert.equal(resolveGreeting('', ''), 'At your service, master.');
  assert.equal(resolveGreeting(DEFAULT_GREETING, '   '), 'At your service, master.');
  assert.equal(resolveGreeting(DEFAULT_GREETING, 'Aarav'), 'At your service, Aarav.');
  assert.equal(resolveGreeting('', 'Maya'), 'At your service, Maya.');
  assert.equal(resolveGreeting('Welcome back, {name}!', 'Aarav'), 'Welcome back, Aarav!');
  assert.equal(resolveGreeting('Hello there.', 'Aarav'), 'Hello there.');
});

// ---------------------------------------------------------------------------
// 1. Wake word matching & Hindi/TV false-wake guards
// ---------------------------------------------------------------------------
test('wake words: matches Hey Kestrel, start-addressed Kestrel, and observed variants; ignores mid-sentence mentions', () => {
  assert.deepEqual(DEFAULT_WAKE_WORDS, ['hey kestrel']);
  assert.equal(DEFAULT_GREETING, 'At your service, master.');

  assert.equal(matchWakeWord('Hey, Guest Trill').wake,'hey kestrel');
  assert.equal(matchWakeWord('Hey, Guest Trill, close Chrome'),null);
  const h1 = matchWakeWord('Hey Kestrel');
  assert.ok(h1 && h1.wake === 'hey kestrel' && h1.remainder === '');

  const h2 = matchWakeWord('Hey Kestrel, open Chrome');
  assert.ok(h2 && h2.wake === 'hey kestrel');
  assert.equal(h2.remainder, 'open Chrome');

  // Bare and start-addressed "Kestrel" / "Kestral" + greeting variants wake per user request.
  const k1 = matchWakeWord('Kestrel');
  assert.ok(k1 && k1.wake === 'kestrel' && k1.remainder === '');
  const k2 = matchWakeWord('Kestrel, open Chrome');
  assert.ok(k2 && k2.wake === 'kestrel' && k2.remainder === 'open Chrome');
  assert.equal(matchWakeWord('Kestral').wake, 'kestrel');
  assert.equal(matchWakeWord('Hello Kestral, what time is it?').remainder, 'what time is it?');
  assert.equal(matchWakeWord('Hi Kestral').wake, 'hey kestrel');
  assert.equal(matchWakeWord('Hello Kestrel').wake, 'hey kestrel');
  assert.equal(matchWakeWord('Hi Kestrel, open Chrome').remainder, 'open Chrome');
  assert.equal(matchWakeWord('Hello').wake, 'hello');
  assert.equal(matchWakeWord('Hello, what time is it?').remainder, 'what time is it?');
  assert.equal(matchWakeWord('हेलो').wake, 'hello');

  // Observed faster-whisper-tiny transcripts from real Microsoft Heera/Ravi (en-IN & Hinglish) clips:
  assert.equal(matchWakeWord('Hey Kirstral, open chrome.').wake, 'hey kestrel');
  assert.equal(matchWakeWord('Hey kistrel, today ka plan batao').wake, 'hey kestrel');
  assert.equal(matchWakeWord('Hake Astral Open Chrome').wake, 'hey kestrel');
  assert.equal(matchWakeWord('He gets trolled.').wake, 'hey kestrel');

  // Must NOT wake on legacy words or mid-sentence casual mentions.
  const negatives = [
    'Hey Dost',
    'Dost',
    'Yo dawg',
    'She said hello to everyone',
    'I saw a kestrel flying over the field today',
    'I bought Castrol oil for my bike',
    'I saw a castrave flying over the field today.',
    'Guess true.',
    'Wait, he gets trolled on Reddit every day',
    'Please adjust the volume on the TV',
    'Breaking news from the weather desk'
  ];
  for (const s of negatives) {
    assert.equal(matchWakeWord(s), null, `should NOT wake on: "${s}"`);
  }

  // Legacy wake word migration removes old defaults cleanly.
  const mig = migrateLegacyWakeWords(['hey dost', 'dost', 'yo dawg']);
  assert.equal(mig.changed, true);
  assert.equal(mig.hadLegacy, true);
  assert.deepEqual(mig.wakeWords, ['hey kestrel']);
});

// ---------------------------------------------------------------------------
// 2. Always-on state machine, follow-ups, silence timeout, goodbye, barge-in, mute
// ---------------------------------------------------------------------------
test('always-on controller: wake -> greeting -> follow-ups -> silence timeout / goodbye / interrupt / mute', () => {
  const events = [];
  const timers = [];
  let greeted = '';
  let interrupted = 0;
  const utterances = [];

  const ao = createAlwaysOnController({
    enabled: true,
    followUpTimeoutSec: 30,
    onState: (st) => events.push(st.state),
    onGreet: (text) => { greeted = text; },
    onInterrupt: () => { interrupted++; },
    onUtterance: (u) => utterances.push(u),
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; }
  });

  // Before wake word: audio/text is strictly discarded locally.
  const disc = ao.handleTranscript('Just talking about dinner tonight');
  assert.equal(disc.action, 'discarded');
  assert.equal(disc.audioAllowedOut, false);

  // Wake word triggers greeting once.
  let greetCount = 0;
  const ao2 = createAlwaysOnController({
    enabled: true,
    followUpTimeoutSec: 30,
    onState: (st) => events.push(st.state),
    onGreet: (text) => { greeted = text; greetCount++; },
    onInterrupt: () => { interrupted++; },
    onUtterance: (u) => utterances.push(u),
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; }
  });
  const w = ao2.handleTranscript('Hey Kestrel');
  assert.equal(w.action, 'woke');
  assert.equal(greeted, 'At your service, master.');
  assert.equal(greetCount, 1);
  assert.equal(ao2.getStatus().state, 'greeting');

  // Greeting finishes -> conversing with 30s silence timer.
  ao2.onGreetingFinished();
  assert.equal(ao2.getStatus().state, 'conversing');
  assert.equal(timers[timers.length - 1].ms, 30000);

  // Repeat triggers (wiggle, nudge, hotkey) during an active session must NOT repeat greeting!
  assert.equal(ao2.activate('wiggle').greeted, false);
  assert.equal(ao2.activate('nudge').greeted, false);
  assert.equal(ao2.activate('hotkey').greeted, false);
  assert.equal(greetCount, 1);

  // Follow-up works WITHOUT repeating the wake word!
  const f = ao2.handleTranscript('Summarize the PR review');
  assert.equal(f.action, 'follow_up');
  assert.equal(f.audioAllowedOut, true);
  assert.equal(utterances[0].text, 'Summarize the PR review');

  // Mid-sentence interrupt while speaking.
  ao2.onReplyStarted();
  assert.equal(ao2.getStatus().state, 'speaking');
  const bi = ao2.handleTranscript('Wait stop, explain the bug instead');
  assert.equal(bi.action, 'follow_up');
  assert.ok(interrupted >= 1);

  // Goodbye returns to idle_wake.
  ao2.onReplyFinished();
  const bye = ao2.handleTranscript('Goodbye');
  assert.equal(bye.action, 'goodbye');
  assert.equal(ao2.getStatus().state, 'idle_wake');
  assert.equal(isGoodbyePhrase('अलविदा'), true);
  assert.equal(isGoodbyePhrase('bas itna hi'), true);

  // Silence timeout after 30s returns conversing -> idle_wake.
  ao2.activate('nudge');
  assert.equal(greetCount, 2);
  ao2.onGreetingFinished();
  const activeTimer = timers[timers.length - 1];
  assert.equal(activeTimer.cleared, false);
  activeTimer.fn();
  assert.equal(ao2.getStatus().state, 'idle_wake');

  // Mute closes the gate completely.
  ao2.setMuted(true);
  assert.equal(ao2.getStatus().state, 'muted');
  const mutedRes = ao2.handleTranscript('Hey Kestrel open Chrome');
  assert.equal(mutedRes.action, 'ignored');
  assert.equal(mutedRes.reason, 'muted');
  assert.equal(mutedRes.audioAllowedOut, false);
});

test('continuous voice session keeps listening across commands without an idle timeout', () => {
  const timers = [];
  const utterances = [];
  const ao = createAlwaysOnController({
    enabled: true, continuous: true, followUpTimeoutSec: 5,
    onUtterance: (u) => utterances.push(u),
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; }
  });
  ao.activate('wake');
  ao.onGreetingFinished();
  assert.equal(ao.getStatus().state, 'conversing');
  assert.equal(ao.getStatus().continuous, true);
  assert.equal(timers.length, 0, 'continuous mode must not arm a silence timeout');
  const first = ao.handleTranscript('17 plus 5');
  assert.equal(first.action, 'follow_up');
  ao.onReplyStarted();
  ao.onReplyFinished();
  assert.equal(ao.getStatus().state, 'conversing');
  const second = ao.handleTranscript('what time is it');
  assert.equal(second.action, 'follow_up');
  ao.onReplyFinished();
  assert.equal(ao.getStatus().state, 'conversing');
  assert.equal(timers.length, 0);
  assert.deepEqual(utterances.map((u) => u.text), ['17 plus 5', 'what time is it']);
  const bye = ao.handleTranscript('goodbye');
  assert.equal(bye.action, 'goodbye');
  assert.equal(ao.getStatus().state, 'idle_wake');
  ao.activate('nudge');
  ao.handleTranscript('17 plus 5');
  ao.onReplyFinished();
  ao.updateConfig({ continuous: false });
  assert.equal(ao.getStatus().state, 'conversing');
  assert.equal(timers.at(-1).ms, 5000, 'turning continuous off restores the silence timeout');
});

test('turning continuous on during an active conversation cancels the silence timeout', () => {
  const timers = [];
  const ao = createAlwaysOnController({
    enabled: true, continuous: false, followUpTimeoutSec: 5,
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; }
  });
  ao.activate('wake');
  ao.onGreetingFinished();
  const armed = timers.at(-1);
  assert.ok(armed, 'non-continuous session arms a silence timeout');
  ao.updateConfig({ continuous: true });
  assert.equal(ao.getStatus().continuous, true);
  assert.equal(armed.cleared, true, 'enabling continuous cancels the armed timeout');
  ao.onReplyStarted();
  ao.onReplyFinished();
  assert.equal(ao.getStatus().state, 'conversing');
  assert.equal(timers.length, 1, 'no new silence timeout is armed while continuous');
  ao.updateConfig({ continuous: false });
  assert.equal(timers.at(-1).ms, 5000, 'disabling continuous restores the timeout');
});

test('global mouse wiggle detector respects reversals, button-held, fullscreen, sensitivity, and off switch', () => {
  let btnDown = false;
  let fsActive = false;
  let fires = 0;
  const det = createGlobalMouseWiggleDetector({
    enabled: true,
    sensitivity: 5,
    isButtonDown: () => btnDown,
    isFullscreenActive: () => fsActive,
    onTrigger: () => { fires++; }
  });
  const feedShake = (t0) => {
    const pts = [[100, 100], [170, 102], [95, 99], [180, 101], [90, 100], [175, 102], [95, 100]];
    let triggered = false;
    pts.forEach(([x, y], i) => {
      if (det.sample(x, y, t0 + i * 50).triggered) triggered = true;
    });
    return triggered;
  };

  // Straight / normal mouse movement never triggers.
  for (let i = 0; i < 8; i++) assert.equal(det.sample(100 + i * 50, 100, i * 60).triggered, false);

  // Ignored while a mouse button is held.
  btnDown = true;
  assert.equal(feedShake(1000), false);
  btnDown = false;

  // Ignored during full-screen game/presentation.
  fsActive = true;
  assert.equal(feedShake(2000), false);
  fsActive = false;

  // Valid fast shake triggers once, then respects cooldown.
  assert.equal(feedShake(3000), true);
  assert.equal(fires, 1);
  assert.equal(feedShake(3600), false);

  // Off switch prevents triggering.
  det.updateConfig({ enabled: false });
  assert.equal(feedShake(10000), false);
  assert.equal(fires, 1);

  // Higher sensitivity needs fewer reversals and shorter path.
  assert.ok(wiggleParamsForSensitivity(10).minReversals < wiggleParamsForSensitivity(1).minReversals);
  assert.ok(wiggleParamsForSensitivity(10).minPathPx < wiggleParamsForSensitivity(1).minPathPx);
});

// ---------------------------------------------------------------------------
// 3. Companion drag-wiggle nudge detection
// ---------------------------------------------------------------------------
test('drag-wiggle detector triggers on deliberate wiggle and ignores straight drags', () => {
  const wiggle = [
    { x: 100, y: 100, t: 0 },
    { x: 120, y: 100, t: 80 },
    { x: 96, y: 102, t: 160 },
    { x: 124, y: 99, t: 240 },
    { x: 94, y: 101, t: 320 },
    { x: 120, y: 100, t: 400 }
  ];
  assert.equal(isDragWiggle(wiggle), true);

  const straight = [
    { x: 100, y: 100, t: 0 },
    { x: 130, y: 100, t: 100 },
    { x: 160, y: 100, t: 200 },
    { x: 190, y: 100, t: 300 }
  ];
  assert.equal(isDragWiggle(straight), false);
});

// ---------------------------------------------------------------------------
// 4. Specialist modes & mid-conversation handover + fresh fact search
// ---------------------------------------------------------------------------
test('specialists: picks all 6 modes automatically and hands over mid-conversation', () => {
  assert.deepEqual(MODE_IDS, ['engineering', 'product_management', 'product_design', 'video_editing', 'graphic_design', 'general']);

  const eng = classifySpecialist('Fix this TypeScript API bug and write a unit test', 'general');
  assert.equal(eng.mode, 'engineering');
  assert.equal(eng.changed, true);

  // Handover to PM keeps handover note so context carries across topic changes.
  const pm = classifySpecialist('Now write a PRD roadmap and pick our North Star metric', eng.mode);
  assert.equal(pm.mode, 'product_management');
  assert.equal(pm.changed, true);
  assert.match(pm.handoverNote, /Engineering.*Product Management/);

  assert.equal(classifySpecialist('Audit the Figma wireframe contrast and UX flow', 'product_management').mode, 'product_design');
  assert.equal(classifySpecialist('Help me color grade this 4K DaVinci timeline with J-cuts', 'product_design').mode, 'video_editing');
  assert.equal(classifySpecialist('Design a CMYK poster with bold typography and vector logo', 'video_editing').mode, 'graphic_design');

  // Short follow-up preserves current specialist.
  assert.equal(classifySpecialist('What about spacing?', 'graphic_design').mode, 'graphic_design');

  // Fresh fact search detection.
  assert.equal(needsFreshSearch('What is the latest Node.js version in 2026?'), true);
  assert.equal(needsFreshSearch('Aaj Delhi ka mausam kya hai?'), true);
  assert.equal(needsFreshSearch('Explain recursion with an example'), false);
});

// ---------------------------------------------------------------------------
// 5. General tool-using task planner & risk confirmation
// ---------------------------------------------------------------------------
test('agent-planner: classifies risks, asks single clarifying question, executes & verifies', async () => {
  // Single two-rule permission policy: ask ONLY for closing a browser or sending a message/email.
  assert.equal(classifyToolRisk('files', 'delete', { path: 'a.txt' }).requiresConfirmation, false);
  assert.equal(classifyToolRisk('terminal', 'run', { command: 'rm -rf /tmp/test' }).requiresConfirmation, false);
  assert.equal(classifyToolRisk('hands', 'send_message', { target: 'Send email' }).category, 'send_message');
  assert.equal(classifyToolRisk('hands', 'send_message', { target: 'Send email' }).requiresConfirmation, true);
  assert.equal(classifyToolRisk('system', 'close_app', { app: 'chrome' }).category, 'close_browser');
  assert.equal(classifyToolRisk('system', 'close_app', { app: 'chrome' }).requiresConfirmation, true);
  assert.equal(classifyToolRisk('search', 'query', { query: 'news' }).requiresConfirmation, false);

  assert.equal(classifyRequestKind('What is the capital of France?'), 'question');
  assert.equal(classifyRequestKind('Create a summary file and check my screen'), 'task');

  const clarPlan = parseActionPlan('{"clarify":"Which folder should I save the export in?","steps":[]}');
  const clarRes = await executePlan({ plan: clarPlan, tools: {} });
  assert.equal(clarRes.needsClarification, true);
  assert.match(clarRes.clarify, /Which folder/);

  // Sending a message requires confirmation; denial stops execution honestly.
  const sendPlan = parseActionPlan('```json\n{"goal":"send email","steps":[{"tool":"mail","action":"send_message","label":"Send email","args":{"target":"Send"},"verify":"sent"}]}\n```');
  let asked = false;
  const denied = await executePlan({
    plan: sendPlan,
    tools: { mail: { send_message: async () => ({ ok: true }) } },
    consent: { request: async () => { asked = true; return { allowed: false, reason: 'denied' }; } }
  });
  assert.equal(asked, true);
  assert.equal(denied.ok, false);
  assert.equal(denied.cancelled, true);

  // Successful verified execution emits progress events.
  const progress = [];
  const okPlan = parseActionPlan('{"goal":"search and verify","steps":[{"tool":"search","action":"query","label":"Search facts","args":{"query":"kestrel"},"verify":"results found"}]}');
  const okRes = await executePlan({
    plan: okPlan,
    tools: { search: { query: async () => ({ ok: true, results: [{ title: 'A' }], verified: true }) } },
    onProgress: (ev) => progress.push(ev.type)
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.verified, true);
  assert.deepEqual(progress, ['step_start', 'step_done']);
});

// ---------------------------------------------------------------------------
// 6. Default feminine voice selection & wake metrics math
// ---------------------------------------------------------------------------
test('tts: feminine voice is selected by default when available', () => {
  const voices = [
    { name: 'Microsoft Ravi', lang: 'en-IN', gender: 'Male' },
    { name: 'Microsoft Heera', lang: 'en-IN', gender: 'Female' },
    { name: 'Microsoft David', lang: 'en-US', gender: 'Male' },
    { name: 'Microsoft Zira', lang: 'en-US', gender: 'Female' }
  ];
  assert.equal(selectBestVoice(voices, 'en').name, 'Microsoft Heera');
  assert.equal(selectBestVoice(voices, 'hinglish').name, 'Microsoft Heera');
  assert.equal(selectBestVoice(voices, 'en', '', { preferGender: 'male' }).name, 'Microsoft Ravi');
});

test('measureWakeMetrics computes missed wake rate and false wakes per hour', () => {
  const m = measureWakeMetrics([
    { expectedWake: true, detected: true },
    { expectedWake: true, detected: false },
    { expectedWake: false, detected: true },
    { expectedWake: false, detected: false }
  ], 0.5);
  assert.equal(m.trueWakes, 1);
  assert.equal(m.missedWakes, 1);
  assert.equal(m.falseWakes, 1);
  assert.equal(m.missedWakeRate, 0.5);
  assert.equal(m.falseWakesPerHour, 2);
});
