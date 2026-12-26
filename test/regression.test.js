'use strict';
// Phase 5 regression tests verifying every P0/P1/P2 fix from BUGS.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { isHighRiskApp } = require('../src/commands');
const { createHands } = require('../src/hands');
const { createConsentManager } = require('../src/consent');
const { scanSecrets } = require('../src/secrets');
const { buildContext } = require('../src/context');
const { validateProvider } = require('../src/validation');
const { stream } = require('../src/llm');

test('BUG-001 & BUG-002 & BUG-007: main.js has no E2E consent bypass, locks navigation, and gates memory:clear', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.ok(!/if\s*\(\s*E2E\s*&&/.test(src), 'E2E flag must never bypass consent');
  assert.match(src, /setWindowOpenHandler/);
  assert.match(src, /will-navigate/);
  assert.match(src, /memory\.clear/);
  assert.match(src, /handle\('memory:clear',\s*async/);
});

test('BUG-003: shell and system tools are flagged as high-risk apps', () => {
  for (const app of ['cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'bash', 'regedit', 'wsl']) {
    assert.equal(isHighRiskApp(app), true, app + ' must be high risk');
  }
  assert.equal(isHighRiskApp('notepad'), false);
  assert.equal(isHighRiskApp('calculator'), false);
});

test('BUG-004: hands auto-allows and logs actions, and refuses when strictPasswordCheck is enabled on unverifiable focus', async () => {
  const cm = createConsentManager({ notify: () => {} });
  const hWarn = createHands({
    platform: 'linux', consent: cm,
    adapter: { isWayland: false, getFocusedControl: async () => ({ ok: false, error: 'AT-SPI missing' }), findBin: () => '/usr/bin/xdotool' }
  });
  await hWarn.execute({ op: 'keys.text', text: 'hello' });
  const log = cm.getActionLog();
  assert.ok(log.some((e) => e.action === 'keys.text' && e.decision === 'auto_allowed'), 'keys.text is auto-allowed and logged, not prompted');

  const hStrict = createHands({
    platform: 'linux', consent: cm, strictPasswordCheck: true,
    adapter: { isWayland: false, getFocusedControl: async () => ({ ok: false, error: 'AT-SPI missing' }), findBin: () => '/usr/bin/xdotool' }
  });
  const r = await hStrict.execute({ op: 'keys.text', text: 'hello' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'focus_unverifiable');
});

test('BUG-005: secret filter catches short 4+ char password assignments', () => {
  assert.equal(scanSecrets('password=12345').clean, false);
  assert.equal(scanSecrets('pwd: abcd').clean, false);
  assert.equal(scanSecrets('ordinary text without secrets').clean, true);
});

test('BUG-006: context.js clamps bogus #covered:N watermark to older.length', () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ role: 'user', content: 'msg ' + i }));
  const ctx = buildContext({ summary: '#covered:999\nold', history, query: 'msg', keepRecent: 8 });
  assert.match(ctx.summary, /^#covered:4\n/);
});

test('BUG-008: validation and llm stream refuse HTTP 3xx redirects', async () => {
  const redirectFetch = async () => ({ ok: false, status: 302, headers: { get: () => 'http://169.254.169.254/' }, text: async () => '' });
  const v = await validateProvider({ provider: 'openai', apiKey: 'sk-test1234567890' }, { fetchImpl: redirectFetch });
  assert.equal(v.ok, false);
  assert.equal(v.kind, 'bad_endpoint');
  assert.match(v.message, /redirect/i);

  await assert.rejects(
    () => stream({ provider: 'openai', apiKey: 'sk-test1234567890', model: 'gpt-4o', system: '', turns: [{ role: 'user', text: 'hi' }], fetchImpl: redirectFetch }),
    /redirect/i
  );
});
