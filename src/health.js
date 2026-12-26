'use strict';
// Proactive provider health monitoring. Uses lightweight model-list checks
// (no inference) with a TTL cache and optional low-quota warning tracking.

const KIND_LABEL = {
  ok: 'operational', invalid_key: 'invalid API key', key_expired: 'expired or revoked API key',
  forbidden: 'insufficient permissions', quota: 'quota exhausted', billing_required: 'billing required',
  rate_limit: 'rate limited', model_unavailable: 'model unavailable', bad_endpoint: 'incorrect endpoint',
  network: 'network connection failed', timeout: 'network timeout', provider_down: 'provider temporarily unavailable',
  local_offline: 'local inference server offline', key_missing: 'API key required', unknown: 'unknown'
};

function createHealth({ ttlMs = 10 * 60 * 1000, now = () => Date.now(), probe }) {
  const cache = new Map();

  function record(provider, res) {
    cache.set(provider, {
      checkedAt: now(), ok: !!res.ok, kind: res.kind || (res.ok ? 'ok' : 'unknown'),
      models: res.modelCount !== undefined ? res.modelCount : (res.models ? res.models.length : null),
      latencyMs: res.latencyMs || null,
      limits: res.limits || null
    });
  }
  function get(provider) { return cache.get(provider) || null; }
  function isStale(provider) { const c = cache.get(provider); return !c || (now() - c.checkedAt) > ttlMs; }
  async function check(cfg, { force = false } = {}) {
    const id = cfg.id;
    if (!force && !isStale(id)) return { checked: false, cached: true, ...cache.get(id) };
    let res;
    try { res = await probe({ provider: cfg.id, apiKey: cfg.apiKey, apiKeys: cfg.apiKeys, baseUrl: cfg.baseUrl, model: cfg.model, probe: false }); }
    catch (e) { res = { ok: false, kind: 'network', error: e.message }; }
    if (res.ok) record(id, { ok: true, kind: 'ok', modelCount: res.models ? res.models.length : null, latencyMs: res.latencyMs, limits: res.limits || null });
    else record(id, { ok: false, kind: res.kind, latencyMs: res.latencyMs, limits: res.limits || null });
    return { checked: true, cached: false, ...cache.get(id) };
  }
  function quotaWarnings(thresholdPct = 15) {
    const out = [];
    for (const [provider, c] of cache.entries()) {
      const l = c.limits;
      if (!l) continue;
      if (l.limitRequests > 0 && l.remainingRequests !== null) {
        const pct = (l.remainingRequests / l.limitRequests) * 100;
        if (pct <= thresholdPct) out.push({ provider, kind: 'requests', remaining: l.remainingRequests, limit: l.limitRequests, pct: Math.round(pct) });
      }
      if (l.limitTokens > 0 && l.remainingTokens !== null) {
        const pct = (l.remainingTokens / l.limitTokens) * 100;
        if (pct <= thresholdPct) out.push({ provider, kind: 'tokens', remaining: l.remainingTokens, limit: l.limitTokens, pct: Math.round(pct) });
      }
    }
    return out;
  }
  function clear(provider) { if (provider) cache.delete(provider); else cache.clear(); }
  function report() {
    return [...cache.entries()].map(([provider, c]) => ({ provider, label: KIND_LABEL[c.kind] || c.kind, ...c, stale: isStale(provider) }));
  }
  return { check, record, get, isStale, quotaWarnings, clear, report, KIND_LABEL, ttlMs };
}

module.exports = { createHealth, KIND_LABEL };
