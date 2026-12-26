'use strict';
// Intelligent routing engine. Chooses the best sustainable model for a task
// from every model available through configured providers (discovered models
// plus the configured model). Quality is the primary factor; capability needs
// filter candidates; cost/latency only break ties or apply mode rules.
const { classifyModel } = require('./models');
const { classifyTask } = require('./taskclassifier');

const MODES = ['auto', 'max_quality', 'long_session', 'balanced', 'local_only', 'manual'];

const NON_CHAT_MODEL_RE = /(embedding|text-embedding|embed|imagen|veo-|dall-e|whisper|tts|transcribe|moderation|rerank|babbage|davinci|\baqa\b|robotics|computer-use|sora|lyria|native-audio|audio-preview|realtime|speech-to-text)/i;
const SLOW_EXP_RE = /(deep-research|thinking-exp|pro-exp|-exp\b|experimental|o1-pro|o3-pro)/i;

// providers: [{ id, label, local, requiresKey, apiKey, baseUrl, configuredModel, models: [{id, contextWindow, pricing, ...}] }]
// options: { mode, task: text|{kind,needs}, usage: {[provider]: {spentUsd, todayUsd}}, spendingLimitUsd, overrides, autoFallback }
function buildPool(providers, { overrides = {} } = {}) {
  const pool = [];
  for (const p of providers) {
    if (!p || p.enabled === false) continue;
    const list = (p.models && p.models.length ? p.models : (p.configuredModel ? [{ id: p.configuredModel }] : []));
    const seen = new Set();
    for (const m of list) {
      const id = typeof m === 'string' ? m : m && m.id;
      if (!id || seen.has(id) || NON_CHAT_MODEL_RE.test(id)) continue;
      seen.add(id);
      const ov = overrides[id] || {};
      const base = classifyModel(id, { local: p.local, contextWindow: m.contextWindow, pricing: m.pricing, architecture: m.architecture, vision: m.vision, maxOutputTokens: m.maxOutputTokens, source: m.pricing ? 'provider' : 'heuristic' });
      const cap = { ...base, ...ov, provider: p.id, local: p.local, configured: p.configuredModel === id };
      pool.push(cap);
    }
  }
  return pool;
}

function needsFor(task) {
  if (task === undefined || task === null) return { needs: [], kind: 'general', longContext: false };
  if (typeof task === 'string') return classifyTask(task);
  const needs = [...new Set(task.needs || [])];
  return { needs, kind: task.kind || 'general', longContext: !!task.longContext || needs.includes('long_context') };
}

function route({ providers = [], mode = 'auto', task = null, usage = {}, spendingLimitUsd = 0, overrides = {}, autoFallback = true, deadlineMs = 0, maxInputTokens = 0, maxOutputTokens = 0 } = {}) {
  if (!MODES.includes(mode)) throw new Error('unknown selection mode: ' + mode);
  const { needs, kind, longContext } = needsFor(task);
  let pool = buildPool(providers, { overrides });
  if (!pool.length) return { error: 'No configured provider has an available model.' };

  // Manual: respect the explicit provider/model choice. No silent override.
  if (mode === 'manual') {
    const manualProvider = providers.find((p) => p.manual) || providers[0];
    const m = pool.find((x) => x.provider === manualProvider.id && x.configured) || pool.find((x) => x.provider === manualProvider.id);
    if (!m) return { error: 'Manual mode: the selected provider has no available model.' };
    return result(m, 'manual: explicit selection', autoFallback ? 'fallback allowed' : 'no fallback', 'user-preferred');
  }
  if (mode === 'local_only') pool = pool.filter((m) => m.local);
  if (!pool.length) return { error: mode === 'local_only' ? 'Local only: no local model is available.' : 'No available model.' };

  // Token-budget hard filter (input + output reserve against context & maxOutput).
  const reqInput = Math.max(0, Number(maxInputTokens) || 0);
  const reqOutput = Math.max(0, Number(maxOutputTokens) || 0);
  const reqTotal = reqInput + reqOutput;
  let budgetCapped = false;
  if (reqTotal > 0 || reqOutput > 0) {
    const fitting = pool.filter((m) => {
      const ctx = Number(m.context) || 0;
      const outCap = Number(m.maxOutput) || 0;
      if (ctx > 0 && reqTotal > 0 && ctx < reqTotal) return false;
      if (outCap > 0 && reqOutput > 0 && outCap < reqOutput) return false;
      return true;
    });
    if (fitting.length) pool = fitting;
    else {
      budgetCapped = true;
      pool = pool.slice().sort((a, b) => (Number(b.context) || 0) - (Number(a.context) || 0));
    }
  }

  // Capability filter; if nothing satisfies every need, relax optional needs one by one.
  const mandatory = needs.filter((n) => ['vision', 'audio', 'coding', 'reasoning', 'tools', 'structured'].includes(n));
  let eligible = pool.filter((m) => mandatory.every((n) => m[n] === true));
  let relaxed = [];
  if (!eligible.length) {
    for (let drop = mandatory.length - 1; drop >= 0 && !eligible.length; drop--) {
      const keep = mandatory.slice(0, drop);
      eligible = pool.filter((m) => keep.every((n) => m[n] === true));
      relaxed = mandatory.slice(drop);
    }
  }
  if (!eligible.length) eligible = pool;

  // Spending limit (when set and a provider's spend is tracked): exclude providers at limit.
  const limit = Number(spendingLimitUsd) || 0;
  if (limit > 0) {
    const within = eligible.filter((m) => {
      const u = usage[m.provider];
      return !u || (Number(u.todayUsd !== undefined ? u.todayUsd : (u.periodUsd || u.spentUsd || 0)) < limit);
    });
    if (!within.length) return { error: 'Daily spending limit reached ($' + limit + '). Raise it in Settings or wait until tomorrow.' };
    eligible = within;
  }

  const deadline = Math.max(0, Number(deadlineMs) || 0);
  const tightTime = deadline > 0 && deadline <= 5000;
  const isFastModel = (m) => /(flash(?!-lite)|haiku|4o-mini|4\.1-mini|mini|lite)/i.test(m.id);
  const isHeavySlow = (m) => SLOW_EXP_RE.test(m.id) || (tightTime && /(^|[-/])(o[134](?!-mini)|opus|pro)(?:$|[-/])/i.test(m.id));
  const timeAdjust = (m) => tightTime ? ((isFastModel(m) ? 1400 : 0) - (isHeavySlow(m) ? 1600 : 0)) : (SLOW_EXP_RE.test(m.id) ? -600 : 0);

  const score = {
    auto: (m) => m.quality * 1000 + (m.reasoning ? 20 : 0) + Math.log2(m.context) + timeAdjust(m) - (/(preview|customtools)/i.test(m.id) ? 120 : 0) - m.cost * 4,
    max_quality: (m) => m.quality * 1000 + m.context / 1000 + (tightTime ? timeAdjust(m) : 0),
    long_session: (m) => (m.quality >= 4 ? 100000 : 0) + Math.min(m.context, 2000000) + m.quality * 100,
    balanced: (m) => m.quality * 1000 + Math.log2(m.context) * 4 - m.cost * 12 + timeAdjust(m),
    local_only: (m) => m.quality * 1000 + (m.reasoning ? 20 : 0) + Math.log2(m.context) + timeAdjust(m)
  }[mode];
  const sorted = eligible.slice().sort((a, b) => score(b) - score(a) || a.cost - b.cost || a.id.localeCompare(b.id));
  const best = sorted[0];
  const selectionReason = budgetCapped ? 'budget-capped' : (relaxed.length ? 'fallback' : 'auto-selected');
  const reason = {
    auto: 'automatic: best quality for the task (' + kind + ')' + (tightTime ? ' under tight time limit' : ''),
    max_quality: 'maximum quality',
    long_session: 'long session: quality with large context',
    balanced: 'balanced: quality first, then context and cost',
    local_only: 'local only: no external provider'
  }[mode];
  const maxQ = Math.max(...eligible.map((m) => m.quality));
  // Never pick a model that is more than one tier below the best available (no silent downgrade),
  // unless a tight time deadline requires a lower-latency model.
  if (!tightTime && best.quality < maxQ - 1) {
    const better = sorted.find((m) => m.quality >= maxQ - 1);
    if (better) return result(better, reason + ' (upgraded to avoid downgrade)', '', selectionReason);
  }
  const res = result(best, reason, '', selectionReason);
  if (budgetCapped) res.warning = 'No model fit the full token budget (' + reqTotal + ' tokens); picked largest available context.';
  if (longContext && best.context < 32000) res.warning = (res.warning ? res.warning + ' ' : '') + 'Chosen model has a small context window (' + best.context + ' tokens).';
  if (relaxed.length) res.warning = (res.warning ? res.warning + ' ' : '') + 'No model had every capability (' + relaxed.join(', ') + '); relaxed.';
  return res;
}

function result(m, reason, note, selectionReason = 'auto-selected') {
  return {
    provider: m.provider, model: m.id, quality: m.quality, context: m.context, local: m.local,
    cost: m.cost, pricing: m.pricing || null, heuristic: m.qualityHeuristic, reason, note: note || '',
    selectionReason,
    capabilities: { vision: m.vision, reasoning: m.reasoning, coding: m.coding, tools: m.tools, audio: m.audio, structured: m.structured, streaming: m.streaming }
  };
}

// Ordered fallback candidates: other models from all providers that meet the
// needs and are not weaker than the selected model (unless includeOneTierDown
// is explicitly requested for 404/429 exhaustion recovery).
function fallbacksFor(selected, providers, { token, mode, overrides = {}, usage = {}, spendingLimitUsd = 0, includeOneTierDown = false } = {}) {
  const { needs } = needsFor(token);
  const pool = buildPool(providers, { overrides });
  const minQuality = includeOneTierDown ? Math.max(3, selected.quality - 1) : selected.quality;
  const limit = Number(spendingLimitUsd) || 0;
  return pool
    .filter((m) => !(m.provider === selected.provider && m.id === selected.model))
    .filter((m) => (mode === 'local_only' ? m.local : true))
    .filter((m) => m.quality >= minQuality)
    .filter((m) => needs.every((n) => m[n] === true))
    .filter((m) => {
      if (!limit) return true;
      const u = usage[m.provider];
      return !u || Number(u.todayUsd !== undefined ? u.todayUsd : (u.periodUsd || u.spentUsd || 0)) < limit;
    })
    .sort((a, b) => {
      const aPrev = /(preview|customtools)/i.test(a.id) ? 1 : 0;
      const bPrev = /(preview|customtools)/i.test(b.id) ? 1 : 0;
      return b.quality - a.quality || aPrev - bPrev || b.context - a.context || a.cost - b.cost;
    })
    .map((m) => ({ provider: m.provider, model: m.id, quality: m.quality, local: m.local }));
}

module.exports = { route, fallbacksFor, buildPool, needsFor, MODES };
