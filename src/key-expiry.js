'use strict';
// Centralized proactive key & token expiration tracker.
// - Audits all AI provider API keys (primary + extraKeys + legacy slots),
//   local encryption fallback key (perch.key), and Agent Watch hook token.
// - Determines expiration from: (1) JWT `exp` claim, (2) configured expiry
//   date/TTL metadata, (3) provider health-probe status (`key_expired` /
//   `invalid_key`), or (4) optional file-age TTL.
// - NEVER returns, logs, or includes raw secret values in any output.
const fs = require('fs');
const path = require('path');
const { SPECS } = require('./providers');

const DEFAULT_WARNING_DAYS = [14, 7, 1];
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

function maskKeySuffix(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 6) return 'set';
  return '...' + s.slice(-4);
}

function normalizeThresholds(days) {
  const arr = Array.isArray(days) ? days : DEFAULT_WARNING_DAYS;
  const clean = [...new Set(arr.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => b - a);
  return clean.length ? clean : DEFAULT_WARNING_DAYS.slice();
}

// Pure base64url JWT `exp` decoder (reads expiration only, never logs token).
function decodeJwtExpMs(token) {
  const s = String(token || '').trim();
  const parts = s.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!payload || typeof payload !== 'object' || payload.exp === undefined) return null;
    const exp = Number(payload.exp);
    if (!Number.isFinite(exp) || exp <= 0) return null;
    return exp > 1e12 ? Math.round(exp) : Math.round(exp * 1000);
  } catch {
    return null;
  }
}

// Parse configured expiry value (ISO string, YYYY-MM-DD, or epoch ms).
function parseExpiryMs(value) {
  if (value === undefined || value === null || value === '') return { ms: null, malformed: false };
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return { ms: null, malformed: true };
    return { ms: value > 1e12 ? Math.round(value) : Math.round(value * 1000), malformed: false };
  }
  const s = String(value).trim();
  if (!s) return { ms: null, malformed: false };
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly) {
    const y = Number(dateOnly[1]), m = Number(dateOnly[2]), d = Number(dateOnly[3]);
    const dt = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return { ms: null, malformed: true };
    }
    return { ms: dt.getTime(), malformed: false };
  }
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return { ms: null, malformed: true };
  return { ms: parsed, malformed: false };
}

function classifyExpiry({
  id = '',
  name = '',
  label = '',
  kind = 'api_key',
  secret = '',
  required = false,
  expiresAt = '',
  healthKind = '',
  fileMtimeMs = null,
  ttlDays = 0,
  rotateHint = 'Settings -> Provider Keys & Endpoints -> paste a new key -> Validate and save',
  nowMs = Date.now(),
  warningDays = DEFAULT_WARNING_DAYS
} = {}) {
  const thresholds = normalizeThresholds(warningDays);
  const maskedHint = maskKeySuffix(secret);
  const hasSecret = String(secret || '').trim().length > 0;

  if (!hasSecret) {
    return {
      id, name, label: label || name, kind, maskedHint: '',
      status: required ? 'missing' : 'not_set',
      severity: required ? 'critical' : 'info',
      expiresAt: null, expirySource: 'none',
      daysRemaining: null, hoursRemaining: null,
      rotateHint,
      message: required
        ? `${label || name} is missing. Add a valid key to restore service.`
        : `${label || name} is not configured.`
    };
  }

  // Provider live probe already told us the key expired/revoked or is invalid.
  if (healthKind === 'key_expired') {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'expired', severity: 'critical',
      expiresAt: null, expirySource: 'provider_health',
      daysRemaining: 0, hoursRemaining: 0,
      rotateHint,
      message: `${label || name} (${maskedHint}) was rejected as expired or revoked by the provider. Rotate it immediately.`
    };
  }
  if (healthKind === 'invalid_key') {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'malformed', severity: 'critical',
      expiresAt: null, expirySource: 'provider_health',
      daysRemaining: null, hoursRemaining: null,
      rotateHint,
      message: `${label || name} (${maskedHint}) was rejected as invalid by the provider. Verify or replace the key.`
    };
  }

  // Determine expiration timestamp: JWT exp > configured expiresAt > file-age TTL.
  let expMs = null;
  let expirySource = 'none';
  const jwtExp = decodeJwtExpMs(secret);
  const cfgExp = parseExpiryMs(expiresAt);

  if (cfgExp.malformed) {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'malformed', severity: 'warn',
      expiresAt: null, expirySource: 'configured',
      daysRemaining: null, hoursRemaining: null,
      rotateHint,
      message: `${label || name} (${maskedHint}) has a malformed expiry date. Use YYYY-MM-DD or ISO-8601.`
    };
  }

  if (jwtExp !== null && cfgExp.ms !== null) {
    // Pick the earlier expiry when both exist so we never miss a real deadline.
    if (jwtExp <= cfgExp.ms) { expMs = jwtExp; expirySource = 'jwt_exp'; }
    else { expMs = cfgExp.ms; expirySource = 'configured'; }
  } else if (jwtExp !== null) {
    expMs = jwtExp;
    expirySource = 'jwt_exp';
  } else if (cfgExp.ms !== null) {
    expMs = cfgExp.ms;
    expirySource = 'configured';
  } else if (fileMtimeMs && Number(ttlDays) > 0) {
    expMs = fileMtimeMs + Number(ttlDays) * MS_PER_DAY;
    expirySource = 'file_ttl';
  }

  if (expMs === null) {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'healthy', severity: 'ok',
      expiresAt: null, expirySource: 'none',
      daysRemaining: null, hoursRemaining: null,
      rotateHint,
      message: `${label || name} (${maskedHint}) is set with no configured expiry date.`
    };
  }

  const remainingMs = expMs - nowMs;
  const hoursRemaining = Math.round((remainingMs / MS_PER_HOUR) * 10) / 10;
  const daysRemaining = Math.round((remainingMs / MS_PER_DAY) * 10) / 10;
  const expIso = new Date(expMs).toISOString();
  const shortDate = expIso.slice(0, 10);

  if (remainingMs <= 0) {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'expired', severity: 'critical',
      expiresAt: expIso, expirySource, daysRemaining: 0, hoursRemaining: 0,
      rotateHint,
      message: `${label || name} (${maskedHint}) expired on ${shortDate}. Rotate it now.`
    };
  }

  const max1 = thresholds[thresholds.length - 1] || 1;
  const mid = thresholds.length >= 2 ? thresholds[thresholds.length - 2] : 7;
  const hi = thresholds[0] || 14;

  if (daysRemaining <= max1) {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'expiring_24h', severity: 'critical',
      expiresAt: expIso, expirySource, daysRemaining, hoursRemaining,
      rotateHint,
      message: `${label || name} (${maskedHint}) expires in ${Math.max(0.1, hoursRemaining)} hour(s) (${shortDate}). Rotate urgently.`
    };
  }
  if (daysRemaining <= mid) {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'expiring_7d', severity: 'warn',
      expiresAt: expIso, expirySource, daysRemaining, hoursRemaining,
      rotateHint,
      message: `${label || name} (${maskedHint}) expires in ${daysRemaining} day(s) (${shortDate}). Plan rotation soon.`
    };
  }
  if (daysRemaining <= hi) {
    return {
      id, name, label: label || name, kind, maskedHint,
      status: 'expiring_14d', severity: 'warn',
      expiresAt: expIso, expirySource, daysRemaining, hoursRemaining,
      rotateHint,
      message: `${label || name} (${maskedHint}) expires in ${daysRemaining} day(s) (${shortDate}).`
    };
  }

  return {
    id, name, label: label || name, kind, maskedHint,
    status: 'healthy', severity: 'ok',
    expiresAt: expIso, expirySource, daysRemaining, hoursRemaining,
    rotateHint,
    message: `${label || name} (${maskedHint}) is healthy (${daysRemaining} day(s) remaining, until ${shortDate}).`
  };
}

function fileStatMtime(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return fs.statSync(file).mtimeMs;
  } catch { return null; }
}

function readSafeFileTrim(file) {
  try {
    if (!fs.existsSync(file)) return '';
    return fs.readFileSync(file, 'utf8').trim();
  } catch { return ''; }
}

function auditAllKeys({ settings = {}, healthReport = [], userData = '', nowMs = Date.now() } = {}) {
  const cfg = settings.keyExpiry || {};
  const thresholdsDays = normalizeThresholds(cfg.warningDays);
  const healthByProvider = new Map();
  for (const h of (Array.isArray(healthReport) ? healthReport : [])) {
    if (h && h.provider) healthByProvider.set(h.provider, h);
  }

  const items = [];
  const providers = settings.providers || {};
  const activeId = settings.providerStatus?.[settings.provider] || providers[settings.provider] ? settings.provider : '';

  // 1. Audit all configured AI provider API keys (and flag missing key on active required provider).
  const seenProviders = new Set(Object.keys(providers));
  if (activeId && SPECS[activeId] && SPECS[activeId].requiresKey) seenProviders.add(activeId);

  for (const id of [...seenProviders].sort()) {
    const spec = SPECS[id] || { label: id, requiresKey: false };
    const entry = providers[id] || {};
    if (entry.enabled === false) continue;
    const h = healthByProvider.get(id);
    const primaryKey = String(entry.apiKey || '').trim();
    const isActiveRequired = id === activeId && spec.requiresKey;
    items.push(classifyExpiry({
      id: 'provider:' + id,
      name: id,
      label: spec.label + ' API key',
      kind: 'provider_api_key',
      secret: primaryKey,
      required: isActiveRequired || !!spec.requiresKey && !!entry.apiKey,
      expiresAt: entry.expiresAt || '',
      healthKind: h && h.kind ? h.kind : '',
      rotateHint: `Settings -> Provider Keys & Endpoints -> select ${spec.label} -> paste new key -> Validate and save`,
      nowMs,
      warningDays: thresholdsDays
    }));

    // Also audit any extraKeys (used for 401 rotation) by safe index & JWT exp.
    const extras = Array.isArray(entry.extraKeys) ? entry.extraKeys.filter(Boolean) : [];
    extras.forEach((ek, idx) => {
      items.push(classifyExpiry({
        id: `provider:${id}:extra:${idx + 1}`,
        name: `${id}-extra-${idx + 1}`,
        label: `${spec.label} backup key #${idx + 1}`,
        kind: 'provider_backup_key',
        secret: String(ek),
        required: false,
        expiresAt: '',
        rotateHint: `Settings -> Provider Keys & Endpoints -> ${spec.label} -> update Extra keys`,
        nowMs,
        warningDays: thresholdsDays
      }));
    });
  }

  // 2. Audit Perch local AES-256-GCM fallback encryption key (when present on disk).
  if (userData) {
    const perchKeyPath = path.join(userData, 'perch.key');
    const pkMtime = fileStatMtime(perchKeyPath);
    if (pkMtime !== null) {
      let pkSize = 0;
      try { pkSize = fs.statSync(perchKeyPath).size; } catch { pkSize = 0; }
      items.push(classifyExpiry({
        id: 'local:perch-key',
        name: 'perch.key',
        label: 'Local Perch fallback key',
        kind: 'local_encryption_key',
        secret: pkSize === 32 ? 'key-32-bytes-ok' : '',
        required: false,
        fileMtimeMs: pkMtime,
        ttlDays: Number(cfg.localKeyTtlDays) || 0,
        rotateHint: 'OS keychain (safeStorage) is preferred; re-encrypt Perch data before rotating perch.key.',
        nowMs,
        warningDays: thresholdsDays
      }));
    }

    // 3. Audit Agent Watch loopback hook token (userData/perch/hook-token.txt).
    const hookPath = path.join(userData, 'perch', 'hook-token.txt');
    const hkMtime = fileStatMtime(hookPath);
    if (hkMtime !== null) {
      const hkVal = readSafeFileTrim(hookPath);
      items.push(classifyExpiry({
        id: 'local:hook-token',
        name: 'hook-token.txt',
        label: 'Agent Watch hook token',
        kind: 'local_hook_token',
        secret: hkVal,
        required: false,
        fileMtimeMs: hkMtime,
        ttlDays: Number(cfg.hookTokenTtlDays) || 0,
        rotateHint: 'Settings -> Diagnostics -> Rotate hook token (updates local loopback server with zero downtime).',
        nowMs,
        warningDays: thresholdsDays
      }));
    }
  }

  const warnings = items.filter((it) => it.severity === 'warn' || it.severity === 'critical');
  const summary = {
    total: items.length,
    healthy: items.filter((it) => it.status === 'healthy').length,
    expiringSoon: items.filter((it) => ['expiring_14d', 'expiring_7d', 'expiring_24h'].includes(it.status)).length,
    expired: items.filter((it) => it.status === 'expired').length,
    missing: items.filter((it) => it.status === 'missing').length,
    malformed: items.filter((it) => it.status === 'malformed').length,
    critical: items.filter((it) => it.severity === 'critical').length,
    warnings: warnings.length
  };

  return {
    checkedAt: new Date(nowMs).toISOString(),
    thresholdsDays,
    summary,
    items,
    warnings
  };
}

function formatExpiryLogLines(audit) {
  if (!audit || !Array.isArray(audit.warnings)) return [];
  return audit.warnings.map((w) => JSON.stringify({
    event: 'key_expiry_warning',
    id: w.id,
    name: w.name,
    status: w.status,
    severity: w.severity,
    maskedHint: w.maskedHint,
    expiresAt: w.expiresAt,
    expirySource: w.expirySource,
    daysRemaining: w.daysRemaining,
    message: w.message
  }));
}

function formatExpiryCliSummary(audit) {
  if (!audit || !audit.summary) return 'keys=unknown';
  const s = audit.summary;
  const base = `keys.total=${s.total} keys.healthy=${s.healthy} keys.expiring=${s.expiringSoon} keys.expired=${s.expired} keys.missing=${s.missing} keys.malformed=${s.malformed}`;
  if (!audit.warnings || !audit.warnings.length) return base;
  return base + ' warnings=[' + audit.warnings.map((w) => `${w.name}:${w.status}`).join(',') + ']';
}

module.exports = {
  DEFAULT_WARNING_DAYS,
  maskKeySuffix,
  normalizeThresholds,
  decodeJwtExpMs,
  parseExpiryMs,
  classifyExpiry,
  auditAllKeys,
  formatExpiryLogLines,
  formatExpiryCliSummary
};
