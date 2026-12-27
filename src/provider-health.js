'use strict';
// A provider that failed with a retryable error is skipped for a cooldown.
// An auth/quota failure marks it "needs attention" until the config changes.
function createHealth({ cooldownMs = 30000, now = () => Date.now() } = {}) {
  const state = new Map();
  return {
    recordFailure(id, err) {
      const status = err && err.status;
      const kind = status === 401 || status === 403 ? 'auth'
        : status === 404 ? 'unavailable'
          : status === 429 ? 'quota'
            : status && status >= 500 ? 'down'
              : (err && (err.name === 'AbortError')) ? 'cancelled' : 'network';
      const prev = state.get(id) || { failures: 0 };
      const cooldownUntil = kind === 'auth' ? Infinity
        : kind === 'unavailable' ? now() + 60 * 60 * 1000
          : kind === 'quota' ? now() + Math.max(cooldownMs, 60000) * Math.min(prev.failures + 1, 4)
            : now() + cooldownMs * Math.min(prev.failures + 1, 4);
      state.set(id, {
        failures: prev.failures + 1, kind, lastErrorAt: now(),
        cooldownUntil
      });
    },
    recordSuccess(id) { state.set(id, { failures: 0, kind: 'ok', lastErrorAt: null, cooldownUntil: 0 }); },
    healthy(id) { const s = state.get(id); return !s || s.cooldownUntil <= now(); },
    status(id) { return state.get(id) || { failures: 0, kind: 'ok', cooldownUntil: 0 }; },
    snapshot() { return Object.fromEntries(state); },
    reset(id) { if (id) state.delete(id); else state.clear(); }
  };
}

module.exports = { createHealth };
