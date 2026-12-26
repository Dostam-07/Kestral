'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { routeTypedIntent, routeVoiceIntent, executeIntent, CAREFUL } = require('../src/intents');
const { createHands } = require('../src/hands');
const { EventEmitter } = require('events');

function makeSafeHands({ allow = true, password = false, seen = [] } = {}) {
  const adapter = {
    isWayland: false,
    findBin: () => 'xdotool',
    getFocusedControl: async () => ({ ok: true, type: 'Edit', isPassword: password, name: password ? '[password field]' : 'Notes' }),
    getWindows: async () => ({ ok: true, foreground: { hwnd: 1, title: 'Notepad' } }),
    getIdleMs: async () => 5000
  };
  return createHands({
    platform: 'win32',
    adapter,
    consent: {
      request: async (req) => {
        seen.push({ phase: 'consent', action: req.action });
        return { allowed: allow, reason: allow ? 'approved' : 'denied' };
      },
      cancelAll: () => {}
    },
    spawnImpl: () => {
      const p = new EventEmitter();
      p.stdin = { end: (d) => seen.push({ phase: 'exec', payload: JSON.parse(d) }) };
      p.stdout = new EventEmitter();
      p.stderr = new EventEmitter();
      p.kill = () => p.emit('close', null);
      setTimeout(() => {
        p.stdout.emit('data', JSON.stringify({ ok: true }) + '\n');
        p.emit('close', 0);
      }, 10);
      return p;
    }
  });
}

test('all 9 keyboard and window automation intents execute cleanly via hands', async () => {
  const phrases = [
    ['new tab', 'new_tab', 'keys.chord'],
    ['close tab', 'close_tab', 'keys.chord'],
    ['next tab', 'next_tab', 'keys.chord'],
    ['snap window left', 'snap_left', 'keys.chord'],
    ['snap window right', 'snap_right', 'keys.chord'],
    ['maximize window', 'maximize', 'keys.chord'],
    ['minimize window', 'minimize', 'keys.chord'],
    ['pause music', 'play_pause', 'keys.press'],
    ['type hello kestrel', 'type_text', 'keys.text']
  ];

  for (const [phrase, expectedIntent, expectedOp] of phrases) {
    const seen = [];
    const hands = makeSafeHands({ allow: true, seen });
    const d = routeTypedIntent(phrase);
    assert.equal(d.fire, true, `expected fire for "${phrase}", got reason=${d.reason}`);
    assert.equal(d.intent, expectedIntent);
    const res = await executeIntent(d, { platform: 'win32', hands });
    assert.equal(res.ok, true, `failed executing ${expectedIntent}: ${res.message}`);
    assert.equal(res.executed, true);
    const execEvt = seen.find((e) => e.phase === 'exec');
    assert.ok(execEvt, `expected OS exec for ${expectedIntent}`);
    assert.equal(execEvt.payload.op, expectedOp);
    if (expectedIntent === 'play_pause') {
      assert.equal(execEvt.payload.key, 'playpause', 'must use media key, never spacebar');
    }
  }
});

test('careful-intent checks block question phrasing and low-confidence tab/doc actions', () => {
  for (const intent of ['new_item', 'new_tab', 'close_tab', 'next_tab']) {
    assert.equal(CAREFUL.has(intent), true);
  }
  const q1 = routeTypedIntent('how do I close this tab?');
  assert.equal(q1.fire, false);
  const q2 = routeVoiceIntent('where is the new tab button?', { final: true, openMic: true });
  assert.equal(q2.fire, false);
  const low = routeTypedIntent('insert something');
  assert.equal(low.fire, false);
});

test('safe stop (kill switch), password refusal, and secret filter block execution', async () => {
  // 1) Safe stop blocks window/tab automation immediately.
  const seenStop = [];
  const hStop = makeSafeHands({ allow: true, seen: seenStop });
  hStop.kill('safe_stop');
  const stopped = await executeIntent(routeTypedIntent('close tab'), { platform: 'win32', hands: hStop });
  assert.equal(stopped.ok, false);
  assert.equal(stopped.executed, false);
  assert.equal(seenStop.filter((e) => e.phase === 'exec').length, 0);

  // 2) Password field refusal on type_text.
  const seenPw = [];
  const hPw = makeSafeHands({ allow: true, password: true, seen: seenPw });
  const pwRes = await executeIntent(routeTypedIntent('type mysecret'), { platform: 'win32', hands: hPw });
  assert.equal(pwRes.ok, false);
  assert.match(pwRes.message, /password/i);
  assert.equal(seenPw.filter((e) => e.phase === 'exec').length, 0);

  // 3) Secret filter blocks typing API keys.
  const seenSec = [];
  const hSec = makeSafeHands({ allow: true, seen: seenSec });
  const secRes = await executeIntent(routeTypedIntent('type sk-1234567890abcdefghijklmnop'), { platform: 'win32', hands: hSec });
  assert.equal(secRes.ok, false);
  assert.match(secRes.message, /secret filter/i);
  assert.equal(seenSec.filter((e) => e.phase === 'exec').length, 0);

  // 4) Denied consent blocks execution.
  const seenDeny = [];
  const hDeny = makeSafeHands({ allow: false, seen: seenDeny });
  const denyRes = await executeIntent(routeTypedIntent('maximize window'), { platform: 'win32', hands: hDeny });
  assert.equal(denyRes.ok, false);
  assert.equal(seenDeny.filter((e) => e.phase === 'exec').length, 0);
});
