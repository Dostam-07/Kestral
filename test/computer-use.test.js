'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');

const { createHands } = require('../src/hands');
const { createComputerUseLoop } = require('../src/computer-use');

function makeMockAdapter(state) {
  return {
    isWayland: false,
    findBin: () => null,
    getWindows: async () => ({
      ok: true,
      foreground: { hwnd: state.hwnd, title: state.title, process: state.process },
      windows: [{ hwnd: state.hwnd, title: state.title, process: state.process }]
    }),
    getFocusedControl: async () => ({ ok: true, type: state.pw ? 'Edit' : 'Document', isPassword: !!state.pw, name: state.pw ? '[password field]' : 'Editor' }),
    getIdleMs: async () => 5000
  };
}

function makeHands({ state, consentAllow = true, onSpawn = () => {} }) {
  const consentCalls = [];
  const hands = createHands({
    platform: 'win32',
    adapter: makeMockAdapter(state),
    consent: {
      request: async (req) => {
        consentCalls.push(req);
        return { allowed: consentAllow, reason: consentAllow ? 'approved' : 'denied' };
      },
      cancelAll: () => {}
    },
    clipboardWrite: async (t) => { state.clipboard = t; state.hash = 'hash-' + t; },
    spawnImpl: () => {
      const p = new EventEmitter();
      p.stdin = { end: (d) => onSpawn(d) };
      p.stdout = new EventEmitter();
      p.stderr = new EventEmitter();
      p.kill = () => p.emit('close', null);
      setTimeout(() => {
        state.title = 'Notepad - Updated';
        state.hash = 'hash-after-type';
        p.stdout.emit('data', JSON.stringify({ ok: true }) + '\n');
        p.emit('close', 0);
      }, 15);
      return p;
    }
  });
  return { hands, consentCalls };
}

test('computer-use loop executes with per-step confirmation, verifies real outcome, and emits trace', async () => {
  const state = { hwnd: 1, title: 'Notepad - Empty', process: 'notepad', clipboard: '', hash: 'hash-0', pw: false };
  const { hands, consentCalls } = makeHands({ state, consentAllow: true });
  const events = [];
  const loop = createComputerUseLoop({
    hands,
    platformAdapter: makeMockAdapter(state),
    captureHash: async () => state.hash,
    readClipboard: async () => state.clipboard,
    onEvent: (e) => events.push(e.type)
  });

  const res = await loop.run({
    goal: 'Copy note and type confirmation',
    steps: [
      { op: { op: 'keys.copy', text: 'hello' }, label: 'Copy hello', verify: { clipboardContains: 'hello' } },
      { op: { op: 'keys.text', text: 'world' }, label: 'Type world', verify: { titleContains: 'Updated', screenChange: true } }
    ]
  });

  assert.equal(res.ok, true, res.error);
  assert.equal(res.verifiedCount, 2);
  assert.equal(consentCalls.length, 2, 'must prompt consent for EVERY step');
  assert.deepEqual(events, ['plan', 'before_step', 'step_verified', 'before_step', 'step_verified', 'summary']);
  assert.equal(loop.getTrace().length, 6);
});

test('computer-use loop stops on denied confirmation and unverified outcomes', async () => {
  const state = { hwnd: 1, title: 'Notepad', process: 'notepad', clipboard: '', hash: 'same', pw: false };
  const deniedRun = makeHands({ state, consentAllow: false });
  const loop1 = createComputerUseLoop({ hands: deniedRun.hands, platformAdapter: makeMockAdapter(state) });
  const r1 = await loop1.run({ steps: [{ op: { op: 'keys.copy', text: 'blocked' } }] });
  assert.equal(r1.ok, false);
  assert.equal(state.clipboard, '');

  // Verification failure stops instead of silently reporting success.
  const okConsent = makeHands({ state, consentAllow: true });
  const loop2 = createComputerUseLoop({
    hands: okConsent.hands,
    platformAdapter: makeMockAdapter(state),
    captureHash: async () => 'unchanged-hash',
    readClipboard: async () => state.clipboard
  });
  const r2 = await loop2.run({
    steps: [{ op: { op: 'keys.copy', text: 'hello' }, verify: { screenChange: true, clipboardContains: 'wrong-text' } }]
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.unverified, true);
  assert.ok(loop2.getTrace().some((e) => e.type === 'verification_failed'));
});

test('computer-use loop supports immediate cancellation mid-run and refuses password fields', async () => {
  const state = { hwnd: 1, title: 'Login', process: 'chrome', clipboard: '', hash: 'h0', pw: true };
  const pwRun = makeHands({ state, consentAllow: true });
  const loopPw = createComputerUseLoop({ hands: pwRun.hands, platformAdapter: makeMockAdapter(state) });
  const rPw = await loopPw.run({ steps: [{ op: { op: 'keys.text', text: 'hunter2' } }] });
  assert.equal(rPw.ok, false);
  assert.match(rPw.error, /password/i);

  // Immediate cancellation stops before step 2 runs.
  const state2 = { hwnd: 1, title: 'Notepad', process: 'notepad', clipboard: '', hash: 'h0', pw: false };
  let cancelLoop;
  const hands = createHands({
    platform: 'win32',
    adapter: makeMockAdapter(state2),
    consent: { request: async () => ({ allowed: true }), cancelAll: () => {} },
    clipboardWrite: async (t) => { state2.clipboard = t; cancelLoop.cancel('stop_now'); }
  });
  cancelLoop = createComputerUseLoop({ hands, platformAdapter: makeMockAdapter(state2) });
  const rCancel = await cancelLoop.run({
    steps: [
      { op: { op: 'keys.copy', text: 'step1' } },
      { op: { op: 'keys.copy', text: 'step2' } }
    ]
  });
  assert.equal(rCancel.ok, false);
  assert.equal(rCancel.cancelled, true);
  assert.equal(state2.clipboard, 'step1');
  assert.notEqual(state2.clipboard, 'step2');
});

test('computer-use pauses when the user takes over and resumes after input stops', async () => {
  const state = { hwnd: 1, title: 'Editor', process: 'notepad', clipboard: '', hash: 'h0', pw: false };
  const { hands } = makeHands({ state, consentAllow: true });
  const events = [];
  const loop = createComputerUseLoop({
    hands,
    platformAdapter: makeMockAdapter(state),
    captureHash: async () => state.hash,
    readClipboard: async () => state.clipboard,
    getIdleMs: async () => 100,
    onEvent: (e) => events.push(e.type)
  });
  const first = loop.run({
    steps: [{ op: { op: 'keys.copy', text: 'one' } }, { op: { op: 'keys.copy', text: 'two' } }]
  });
  loop.pause('user_mouse_moved:20px');
  assert.equal(loop.isPaused(), true);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(loop.isPaused(), true, 'keeps waiting while the user is active');
  assert.equal(state.clipboard, '', 'no step runs while paused');
  loop.resume();
  assert.equal(loop.isPaused(), false);
  const result = await first;
  assert.equal(result.ok, true, result.error);
  assert.equal(state.clipboard, 'two');
  assert.ok(events.includes('paused'));
  assert.ok(events.includes('resumed'));
});

test('computer-use resumes automatically after the user stops moving or typing', async () => {
  const state = { hwnd: 1, title: 'Editor', process: 'notepad', clipboard: '', hash: 'h0', pw: false };
  let idle = 100;
  const { hands } = makeHands({ state, consentAllow: true });
  const events = [];
  const loop = createComputerUseLoop({
    hands,
    platformAdapter: makeMockAdapter(state),
    captureHash: async () => state.hash,
    readClipboard: async () => state.clipboard,
    getIdleMs: async () => idle,
    quietMs: 700,
    onEvent: (e) => events.push(e.type)
  });
  const running = loop.run({ steps: [{ op: { op: 'keys.copy', text: 'one' } }] });
  loop.pause('user_typing');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(loop.isPaused(), true);
  idle = 5000;
  const result = await running;
  assert.equal(result.ok, true, result.error);
  assert.ok(events.includes('paused'));
  assert.ok(events.includes('resumed'));
});

test('only a hard interrupt latches the desktop lock during a running task', async () => {
  for (const reason of ['redirect', 'stop_command', 'panic']) {
    const controller = new AbortController();
    const state = { hwnd: 1, title: 'Editor', process: 'notepad', clipboard: '', hash: 'h0', pw: false };
    const adapter = makeMockAdapter(state);
    const hands = createHands({
      platform: 'win32', adapter,
      consent: { request: async () => ({ allowed: true }), cancelAll: () => {} },
      clipboardWrite: async text => { state.clipboard = text; controller.abort(reason); }
    });
    const loop = createComputerUseLoop({ hands, platformAdapter: adapter });
    const result = await loop.run({
      signal: controller.signal,
      steps: ['one', 'two'].map(text => ({ op: { op: 'keys.copy', text } }))
    });
    assert.equal(result.cancelled, true, reason);
    assert.equal(state.clipboard, 'one', reason);
    assert.equal(hands.isKilled(), reason === 'panic', reason);
  }
});
