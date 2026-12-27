'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  maskKeySuffix,
  decodeJwtExpMs,
  parseExpiryMs,
  classifyExpiry,
  auditAllKeys,
  formatExpiryLogLines,
  formatExpiryCliSummary
} = require('../src/key-expiry');

const temps = [];
function tmpDir(prefix = 'kestrel-exp-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(d);
  return d;
}
after(() => {
  for (const d of temps) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function makeJwt(payload) {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(payload)}.fakesig`;
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);

test('maskKeySuffix and parseExpiryMs handle safe masking and invalid dates', () => {
  assert.equal(maskKeySuffix(''), '');
  assert.equal(maskKeySuffix('abc'), 'set');
  assert.equal(maskKeySuffix('sk-proj-SUPERSECRETVALUE9999'), '...9999');
  assert.equal(parseExpiryMs('2026-02-31').malformed, true);
  assert.equal(parseExpiryMs('not-a-date').malformed, true);
  assert.equal(parseExpiryMs('2027-01-15').malformed, false);
  assert.equal(parseExpiryMs('').ms, null);
});

test('classifyExpiry covers healthy, 14d, 7d, 24h, expired, missing, malformed, and JWT exp', () => {
  const secret = 'sk-proj-SECRETTOKENVALUE1234';

  const healthy = classifyExpiry({ name: 'openai', secret, expiresAt: new Date(NOW + 30 * DAY).toISOString(), nowMs: NOW });
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.severity, 'ok');

  const d14 = classifyExpiry({ name: 'openai', secret, expiresAt: new Date(NOW + 12 * DAY).toISOString(), nowMs: NOW });
  assert.equal(d14.status, 'expiring_14d');
  assert.equal(d14.severity, 'warn');

  const d7 = classifyExpiry({ name: 'openai', secret, expiresAt: new Date(NOW + 5 * DAY).toISOString(), nowMs: NOW });
  assert.equal(d7.status, 'expiring_7d');
  assert.equal(d7.severity, 'warn');

  const h24 = classifyExpiry({ name: 'openai', secret, expiresAt: new Date(NOW + 10 * HOUR).toISOString(), nowMs: NOW });
  assert.equal(h24.status, 'expiring_24h');
  assert.equal(h24.severity, 'critical');

  const expired = classifyExpiry({ name: 'openai', secret, expiresAt: new Date(NOW - 2 * HOUR).toISOString(), nowMs: NOW });
  assert.equal(expired.status, 'expired');
  assert.equal(expired.severity, 'critical');

  const missing = classifyExpiry({ name: 'gemini', secret: '', required: true, nowMs: NOW });
  assert.equal(missing.status, 'missing');
  assert.equal(missing.severity, 'critical');

  const malformed = classifyExpiry({ name: 'openai', secret, expiresAt: '2026-02-31', nowMs: NOW });
  assert.equal(malformed.status, 'malformed');
  assert.equal(malformed.severity, 'warn');

  const healthExpired = classifyExpiry({ name: 'openai', secret, healthKind: 'key_expired', nowMs: NOW });
  assert.equal(healthExpired.status, 'expired');
  assert.equal(healthExpired.expirySource, 'provider_health');

  const healthInvalid = classifyExpiry({ name: 'openai', secret, healthKind: 'invalid_key', nowMs: NOW });
  assert.equal(healthInvalid.status, 'malformed');
  assert.equal(healthInvalid.severity, 'critical');

  // JWT exp decoding picks earlier expiry
  const jwtSoon = makeJwt({ exp: Math.floor((NOW + 3 * DAY) / 1000) });
  assert.equal(decodeJwtExpMs(jwtSoon), Math.floor((NOW + 3 * DAY) / 1000) * 1000);
  const jwtCheck = classifyExpiry({ name: 'custom', secret: jwtSoon, expiresAt: new Date(NOW + 40 * DAY).toISOString(), nowMs: NOW });
  assert.equal(jwtCheck.status, 'expiring_7d');
  assert.equal(jwtCheck.expirySource, 'jwt_exp');
});

test('auditAllKeys checks providers, backup keys, local perch.key, hook-token.txt, rotation, and never leaks secrets', () => {
  const d = tmpDir();
  fs.mkdirSync(path.join(d, 'perch'), { recursive: true });
  const pk = path.join(d, 'perch.key');
  fs.writeFileSync(pk, Buffer.alloc(32, 0xaa));
  const oldTime = new Date(NOW - 100 * DAY);
  fs.utimesSync(pk, oldTime, oldTime);

  const hk = path.join(d, 'perch', 'hook-token.txt');
  const rawHook = 'deadbeef1234567890abcdef1234567890abcdef1234567890abcdef12345678';
  fs.writeFileSync(hk, rawHook);
  fs.utimesSync(hk, oldTime, oldTime);

  const rawOpenAi = 'sk-proj-ULTRASECRETOPENAIKEY5678';
  const rawJwt = makeJwt({ exp: Math.floor((NOW - DAY) / 1000) });

  const settings = {
    provider: 'gemini',
    keyExpiry: { enabled: true, warningDays: [14, 7, 1], localKeyTtlDays: 90, hookTokenTtlDays: 90 },
    providers: {
      openai: { apiKey: rawOpenAi, extraKeys: [rawJwt], enabled: true, expiresAt: new Date(NOW + 4 * DAY).toISOString() },
      gemini: { apiKey: '', enabled: true }
    }
  };

  const audit = auditAllKeys({ settings, userData: d, nowMs: NOW });
  assert.equal(audit.summary.missing, 1); // gemini active key missing
  assert.equal(audit.summary.expiringSoon, 1); // openai 4d
  assert.equal(audit.summary.expired, 3); // openai backup JWT + perch.key + hook-token.txt

  // ZERO raw secrets allowed in audit JSON, structured log lines, or CLI summary!
  const dump = JSON.stringify(audit) + '\n' + formatExpiryLogLines(audit).join('\n') + '\n' + formatExpiryCliSummary(audit);
  assert.equal(dump.includes(rawOpenAi), false, 'raw OpenAI key must never appear');
  assert.equal(dump.includes(rawJwt), false, 'raw JWT must never appear');
  assert.equal(dump.includes(rawHook), false, 'raw hook token must never appear');
  assert.match(formatExpiryCliSummary(audit), /keys\.expired=3/);

  // Simulate zero-downtime rotation: replace OpenAI key + clear backup + rotate hook token + renew perch.key
  fs.writeFileSync(hk, 'rotated-new-token-value-abcd');
  fs.utimesSync(hk, new Date(NOW), new Date(NOW));
  fs.utimesSync(pk, new Date(NOW), new Date(NOW));
  const rotated = auditAllKeys({
    settings: {
      ...settings,
      providers: {
        openai: { apiKey: 'sk-proj-NEWROTATEDKEY9999', extraKeys: [], enabled: true, expiresAt: new Date(NOW + 90 * DAY).toISOString() },
        gemini: { apiKey: 'AIzaSyNEWVALIDGEMINIKEY123456', enabled: true, expiresAt: new Date(NOW + 90 * DAY).toISOString() }
      }
    },
    userData: d,
    nowMs: NOW
  });
  assert.equal(rotated.summary.warnings, 0);
  assert.equal(rotated.summary.critical, 0);
  assert.equal(rotated.summary.expired, 0);
});
test('a fresh keyless profile has no broken service to restore', () => {
  const audit = auditAllKeys({settings:{provider:'gemini',providers:{}}});
  assert.equal(audit.summary.missing,0);
});
