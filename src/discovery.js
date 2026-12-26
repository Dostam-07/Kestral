'use strict';
// Model discovery cache. Stores provider-reported model lists with a timestamp
// so routing can use everything a provider offers instead of a fixed list.
// Cache file: userData/models-cache.json
const fs = require('fs');
const path = require('path');

function createCatalog({ file, now = () => Date.now(), ttlMs = 10 * 60 * 1000 }) {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { data = {}; }
  const save = () => { const tmp = file + '.tmp'; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, file); };

  function set(provider, models, meta = {}) {
    data[provider] = { models: (models || []).map((m) => ({ id: m.id, contextWindow: m.contextWindow || null, pricing: m.pricing || null, displayName: m.displayName || '' })), fetchedAt: now(), ...meta };
    save();
    return data[provider];
  }
  function get(provider) { return data[provider] || null; }
  // Drop one model from a provider's list (e.g. it returned 404 'not found for this account').
  function removeModel(provider, modelId) {
    const e = data[provider];
    if (!e || !Array.isArray(e.models)) return false;
    const before = e.models.length;
    e.models = e.models.filter((m) => m.id !== modelId);
    if (e.models.length !== before) { save(); return true; }
    return false;
  }
  function remove(provider) { if (data[provider]) { delete data[provider]; save(); } }
  function stale(provider) { const e = data[provider]; return !e || (now() - e.fetchedAt) > ttlMs; }
  function all() { return data; }
  function clear() { data = {}; save(); }
  return { file, ttlMs, set, get, removeModel, remove, stale, all, clear };
}

module.exports = { createCatalog };
