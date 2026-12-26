'use strict';
// Model capability selection helpers. Delegates classification to ./models so
// capability heuristics live in one place (fixing an earlier duplicated regex bug).
const { classifyModel: baseClassifyModel } = require('./models');

const QUALITY = { frontier: 5, strong: 4, good: 3, small: 2, tiny: 1 };
const MODES = ['auto', 'max_quality', 'long_session', 'balanced', 'local_only', 'manual'];
const TASK_NEEDS = {
  vision: ['vision'], screenshot: ['vision'], audio: ['audio'], voice: ['audio'],
  reasoning: ['reasoning'], coding: ['coding'], code: ['coding']
};

function classifyModel(id, hints = {}) {
  const c = baseClassifyModel(id, { local: hints.local, contextWindow: hints.contextWindow, cost: hints.cost });
  return {
    id: c.id,
    quality: hints.quality !== undefined ? hints.quality : c.quality,
    vision: hints.vision !== undefined ? !!hints.vision : c.vision,
    reasoning: hints.reasoning !== undefined ? !!hints.reasoning : c.reasoning,
    coding: hints.coding !== undefined ? !!hints.coding : c.coding,
    audio: hints.audio !== undefined ? !!hints.audio : c.audio,
    context: c.context,
    local: c.local,
    cost: c.cost,
    qualityHeuristic: c.qualityHeuristic
  };
}

function needsFor(task) {
  if (!task) return [];
  const list = Array.isArray(task.needs) ? task.needs.slice() : [];
  for (const key of (task.kind ? [task.kind] : [])) for (const n of (TASK_NEEDS[key] || [])) list.push(n);
  return [...new Set(list)];
}

function selectModel({ mode = 'auto', task = {}, providers = [], overrides = {} } = {}) {
  if (!MODES.includes(mode)) throw new Error('unknown selection mode: ' + mode);
  const needs = needsFor(task);
  const pool = [];
  for (const p of providers) {
    if (mode === 'local_only' && !p.local) continue;
    const list = (p.models || []).map((m) => (typeof m === 'string' ? { id: m } : m)).filter((m) => m && m.id);
    for (const m of list) {
      const cap = { ...classifyModel(m.id, { local: p.local, contextWindow: m.contextWindow }), ...(overrides[m.id] || {}) };
      if (needs.every((n) => cap[n] === true)) pool.push({ provider: p.id, local: p.local, ...cap, configured: p.configuredModel === m.id });
    }
  }
  if (!pool.length) return { error: (mode === 'local_only' ? 'No local model is available.' : 'No available model matches this task.') + (needs.length ? ' Needs: ' + needs.join(', ') + '.' : '') };

  if (mode === 'manual') {
    const chosen = pool.find((m) => m.configured);
    return chosen ? pick(chosen, 'manual: configured model') : { error: 'Manual mode is on but the configured model is not available.' };
  }
  const maxQ = Math.max(...pool.map((m) => m.quality));
  const byQuality = (a, b) => b.quality - a.quality || b.context - a.context || a.cost - b.cost;

  if (mode === 'max_quality' || mode === 'local_only') {
    const best = pool.slice().sort(byQuality)[0];
    return pick(best, mode === 'local_only' ? 'local only: best local quality' : 'maximum quality');
  }
  if (mode === 'long_session') {
    const best = pool.slice().sort((a, b) => b.context - a.context || b.quality - a.quality)[0];
    return pick(best, 'long session: largest context window');
  }
  if (mode === 'balanced') {
    const eligible = pool.filter((m) => m.quality >= maxQ - 1);
    const score = (m) => m.quality * 100 + Math.log2(Math.max(m.context, 1024)) * 4 - m.cost * 6;
    const best = eligible.sort((a, b) => score(b) - score(a))[0];
    return pick(best, 'balanced: quality within one tier, context and cost considered');
  }
  const best = pool.slice().sort(byQuality)[0];
  return pick(best, 'automatic: best available for the task');
}

function pick(m, reason) {
  return { provider: m.provider, model: m.id, quality: m.quality, context: m.context, local: m.local, reason, capabilities: { vision: m.vision, reasoning: m.reasoning, coding: m.coding, audio: m.audio } };
}

function failoverOrder(selected, providers, { overrides = {}, health } = {}) {
  const out = [];
  const seen = new Set();
  for (const p of providers) {
    if (health && !health.healthy(p.id)) continue;
    for (const m of (p.models || [])) {
      const id = typeof m === 'string' ? m : m.id;
      if (!id || seen.has(id)) continue;
      const cap = { ...classifyModel(id, { local: p.local, contextWindow: m && m.contextWindow }), ...(overrides[id] || {}) };
      if (cap.quality < selected.quality) continue;
      seen.add(id);
      out.push({ provider: p.id, model: id, quality: cap.quality });
    }
  }
  return out.sort((a, b) => b.quality - a.quality);
}

module.exports = { classifyModel, selectModel, failoverOrder, needsFor, MODES, QUALITY };
