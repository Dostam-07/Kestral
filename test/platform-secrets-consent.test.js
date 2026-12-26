'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const { createPlatformAdapter } = require('../src/platform');
const { scanSecrets, redactSecrets, luhnCheck } = require('../src/secrets');
const { createConsentManager, requiresUserApproval, parseApprovalReply } = require('../src/consent');
const { isKillSwitchPhrase, parseCommand } = require('../src/commands');
const { isGoodbyePhrase } = require('../src/wake-engine');

function fakeSpawn() {
  const calls = [];
  const spawnImpl = (exe, args, opts) => {
    calls.push({ exe, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { end: () => {} };
    child.kill = () => {};
    child.unref = () => {};
    setImmediate(() => {
      if (exe === 'osascript' && args.join(' ').includes('JSON.stringify')) {
        child.stdout.emit('data', JSON.stringify({ ok: true, foreground: { hwnd: 1, title: 'Notes', process: 'Notes', x: 0, y: 0, width: 800, height: 600, foreground: true }, windows: [] }));
      }
      if (exe === 'wmctrl') {
        child.stdout.emit('data', '0x04000001  0 100 200 900 700 host Terminal\n');
      }
      if (exe === 'xdotool' && args[0] === 'getactivewindow') {
        child.stdout.emit('data', String(0x04000001));
      }
      child.emit('close', 0);
    });
    return child;
  };
  return { spawnImpl, calls };
}

test('platform adapter dispatches openApp safely on win32, darwin, and linux without shell interpolation', () => {
  for (const plat of ['win32', 'darwin', 'linux']) {
    const { spawnImpl, calls } = fakeSpawn();
    const adapter = createPlatformAdapter({ platform: plat, spawnImpl, env: { PATH: '/usr/bin', OPENAI_API_KEY: 'sk-secret-must-not-leak' }, findBinImpl: (n) => (n === 'notepad' ? '/usr/bin/notepad' : null) });
    adapter.openApp('notepad');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.env.OPENAI_API_KEY, undefined);
    assert.throws(() => adapter.openApp('notepad; rm -rf /'), /Invalid application name/);
  }
});

test('platform adapter handles system actions across win32, darwin, and linux', async () => {
  const mac = fakeSpawn();
  const macAd = createPlatformAdapter({ platform: 'darwin', spawnImpl: mac.spawnImpl });
  assert.equal((await macAd.systemAction('volume_up')).ok, true);
  assert.equal(mac.calls[0].exe, 'osascript');

  const lin = fakeSpawn();
  const linAd = createPlatformAdapter({ platform: 'linux', spawnImpl: lin.spawnImpl, env: {}, findBinImpl: (b) => b === 'pactl' ? '/usr/bin/pactl' : (b === 'loginctl' ? '/usr/bin/loginctl' : (b === 'xdotool' ? '/usr/bin/xdotool' : null)) });
  await linAd.systemAction('mute');
  assert.equal(lin.calls[0].exe, 'pactl');
  await linAd.systemAction('lock');
  assert.equal(lin.calls[1].exe, 'loginctl');
  await linAd.systemAction('new_tab');
  assert.equal(lin.calls[2].exe, 'xdotool');

  const waylandAd = createPlatformAdapter({ platform: 'linux', spawnImpl: fakeSpawn().spawnImpl, env: { WAYLAND_DISPLAY: 'wayland-0' }, findBinImpl: () => '/usr/bin/xdotool' });
  await assert.rejects(() => waylandAd.systemAction('new_tab'), /Wayland/i);
});

test('platform adapter reads windows on darwin and linux X11, and reports Wayland honestly', async () => {
  const macAd = createPlatformAdapter({ platform: 'darwin', spawnImpl: fakeSpawn().spawnImpl });
  const mw = await macAd.getWindows();
  assert.equal(mw.ok, true);
  assert.equal(mw.foreground.title, 'Notes');

  const linAd = createPlatformAdapter({ platform: 'linux', spawnImpl: fakeSpawn().spawnImpl, env: {}, findBinImpl: (b) => (b === 'wmctrl' || b === 'xdotool') ? '/usr/bin/' + b : null });
  const lw = await linAd.getWindows();
  assert.equal(lw.ok, true);
  assert.equal(lw.windows[0].title, 'Terminal');
  assert.equal(lw.windows[0].foreground, true);

  const wayAd = createPlatformAdapter({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland' }, findBinImpl: () => null });
  const ww = await wayAd.getWindows();
  assert.equal(ww.ok, false);
  assert.match(ww.error, /Wayland/i);
});

test('secret filter detects and redacts API keys, JWTs, private keys, password assignments, and Luhn cards', () => {
  const samples = [
    'key is sk-1234567890abcdefghijklmnop',
    'AIzaSyDummyKeyValue12345678901234567890',
    'token: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghijklmnop',
    'password=SuperSecretPassword99',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----',
    'card 4111 1111 1111 1111'
  ];
  for (const s of samples) {
    const res = scanSecrets(s);
    assert.equal(res.clean, false, 'Expected secret detected in: ' + s);
    const red = redactSecrets(s);
    assert.match(red, /\[REDACTED:/);
  }
  assert.equal(luhnCheck('4111111111111111'), true);
  assert.equal(luhnCheck('4111111111111112'), false);
  assert.equal(scanSecrets('normal sentence with phone 123-456-7890 and date 2026-12-26').clean, true);
});

test('consent manager supports allow, deny, timeout auto-deny, and kill-switch cancelAll', async () => {
  const events = [];
  const logged = [];
  const cm = createConsentManager({
    db: { logConsent: (...args) => logged.push(args) },
    notify: (e) => events.push(e),
    timeoutMs: 80
  });
  const p1 = cm.request({ action: 'close_app', summary: 'Close Chrome', app: 'chrome' });
  const req1 = events.find((e) => e.type === 'request');
  assert.ok(req1);
  assert.equal(req1.category, 'close_browser');
  assert.equal(cm.respond(req1.id, true), true);
  assert.equal((await p1).allowed, true);

  const p2 = cm.request({ action: 'send_message', summary: 'Send email' });
  const id2 = cm.listPending()[0].id;
  cm.respond(id2, false);
  const r2 = await p2;
  assert.equal(r2.allowed, false);
  assert.equal(r2.reason, 'denied');

  const keepAlive = setTimeout(() => {}, 2000);
  try {
    const p3 = cm.request({ action: 'mouse.click', summary: 'Click Send', target: 'Send' });
    const r3 = await p3;
    assert.equal(r3.allowed, false);
    assert.equal(r3.reason, 'timeout');
  } finally {
    clearTimeout(keepAlive);
  }

  const p4 = cm.request({ action: 'keys.chord', summary: 'Press Ctrl+W', targetWindowTitle: 'Google Chrome', payload: { keys: ['ctrl', 'w'] } });
  assert.equal(cm.cancelAll('kill_switch'), 1);
  const r4 = await p4;
  assert.equal(r4.allowed, false);
  assert.equal(r4.reason, 'kill_switch');
  assert.equal(logged.length, 4);
});

test('stop phrases, bare-domain open, and send/close-only approval policy work cleanly', () => {
  for (const s of ['stop', 'stop listening', 'stop talking', 'please stop', 'hey kestrel stop', 'kestral stop', 'shut up', 'be quiet', 'chup ho jao', 'चुप हो जाओ', 'रुको']) {
    assert.equal(isKillSwitchPhrase(s), true, 'expected kill-switch for: ' + s);
    assert.equal(isGoodbyePhrase(s), true, 'expected goodbye/stop for: ' + s);
  }
  assert.deepEqual(parseCommand('open pinterest'), { action: 'open_url', url: 'https://www.pinterest.com' });
  assert.deepEqual(parseCommand('open pinterest.com'), { action: 'open_url', url: 'https://pinterest.com' });

  // Everyday actions auto-allow (including non-browser close, typing, scroll, normal clicks, lock)
  assert.equal(requiresUserApproval({ action: 'open_url', summary: 'Open pinterest.com' }), false);
  assert.equal(requiresUserApproval({ action: 'mouse.scroll', summary: 'Scroll down' }), false);
  assert.equal(requiresUserApproval({ action: 'close_app', summary: 'Close Notepad', app: 'notepad' }), false);
  assert.equal(requiresUserApproval({ action: 'keys.chord', summary: 'Press shortcut: ctrl+t', payload: { keys: ['ctrl', 't'] } }), false);
  assert.equal(requiresUserApproval({ action: 'keys.text', summary: 'Type text (5 chars): "hello"' }), false);
  assert.equal(requiresUserApproval({ action: 'lock', summary: 'Lock screen' }), false);

  // ONLY (a) closing a browser and (b) sending a message/email ask
  assert.equal(requiresUserApproval({ action: 'close_tab', summary: 'Close tab' }), true);
  assert.equal(requiresUserApproval({ action: 'close_app', summary: 'Close Chrome', app: 'chrome' }), true);
  assert.equal(requiresUserApproval({ action: 'keys.chord', summary: 'Press shortcut: ctrl+w', targetWindowTitle: 'Google Chrome', payload: { keys: ['ctrl', 'w'] } }), true);
  assert.equal(requiresUserApproval({ action: 'keys.chord', summary: 'Press shortcut: alt+f4', targetWindowTitle: 'Microsoft Edge', payload: { keys: ['alt', 'f4'] } }), true);
  assert.equal(requiresUserApproval({ action: 'keys.chord', summary: 'Press shortcut: ctrl+enter', payload: { keys: ['ctrl', 'enter'] } }), true);
  assert.equal(requiresUserApproval({ action: 'keys.press', summary: 'Press Enter', targetWindowTitle: 'WhatsApp', payload: { key: 'enter' } }), true);
  assert.equal(requiresUserApproval({ action: 'mouse.click', summary: 'Click Send', target: 'Send' }), true);

  // Voice/chat approval replies
  for (const y of ['yes', 'approve', 'approved', 'go ahead', 'do it', 'haan', 'kar do', 'हाँ']) {
    assert.equal(parseApprovalReply(y), true, 'expected approve for: ' + y);
  }
  for (const n of ['no', 'cancel', 'deny', 'nahi', 'मत करो']) {
    assert.equal(parseApprovalReply(n), false, 'expected deny for: ' + n);
  }
  assert.equal(parseApprovalReply('what is the weather'), null);
});
