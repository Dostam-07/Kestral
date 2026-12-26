'use strict';
// Model capability registry. Combines:
//   - provider-discovered metadata (id, context length, pricing) when exposed,
//   - name-family heuristics (clearly marked heuristic: true),
//   - user overrides (settings.pricing, capability overrides).
// Nothing is invented: unknown fields stay null / false and pricing stays null
// unless the provider reported it or the user supplied it.

const FAMILIES = [
  { re: /\b(o[134]\b|o[134]-|gpt-5|gpt-4\.1(?!-mini|-nano)|claude-(opus|sonnet)-(4|5)|gemini-(2\.5|3\.\d+)-(pro|ultra)|gemini-pro-latest|deepseek-r1|llama-4-(maverick|behemoth)|qwen3-(235|72)b|kimi-k2)/i, quality: 5, vision: true, reasoning: true, coding: true, tools: true, context: 200000 },
  { re: /(gpt-4\.1-mini|gpt-4o(?!-mini)|claude-.*(sonnet|opus)-3|gemini-(2\.0|2\.5|3\.\d+)-flash(?!-lite)|gemini-flash-latest|deepseek-v3|llama-3\.[13]-(70|405)b|llama-4-scout|qwen2\.5-(72|32)b|qwen3-(32|14)b|mistral-large|mistral-small-3|pixtral|nemotron.*(70|120)b|grok-[3-9])/i, quality: 4, vision: true, reasoning: true, coding: true, tools: true, context: 128000 },
  { re: /(gpt-4o-mini|claude-haiku|gemini-.*flash-lite|llama-3\.[12]-8b|llama-3\.2-(3|11)b|qwen2\.5-(7|14)b|qwen3-(4|8)b|mistral-(small|nemo|7b)|phi-4|gemma-?2|gpt-3\.5)/i, quality: 3, vision: false, reasoning: false, coding: true, tools: true, context: 32000 },
  { re: /(phi-3|gemma:?2b|llama-3\.2-(1|3)b|tinyllama|qwen2\.5-(0\.5|1\.5|3)b|smollm|minicpm)/i, quality: 2, vision: false, reasoning: false, coding: false, tools: false, context: 8000 }
];

// Heuristic capability estimate for an id. `meta` is provider-discovered data.
function classifyModel(id, meta = {}) {
  const s = String(id || '');
  const hit = FAMILIES.find((f) => f.re.test(s)) || null;
  const local = !!meta.local;
  const context = Number(meta.contextWindow || meta.context_length || meta.max_input_tokens) || (hit ? hit.context : 8192);
  const maxOutput = Number(meta.maxOutputTokens || meta.max_completion_tokens || meta.max_output_tokens) || null;
  const visionByMeta = meta.architecture && Array.isArray(meta.architecture.modality)
    ? meta.architecture.modality.includes('image') : null;
  const visionByName = /(vl|vision|multimodal|omni|llava|pixtral|gemma-?3|gemini-2|gemini-3|llama-4)/i.test(s);
  return {
    id: s,
    quality: hit ? hit.quality : 3,
    qualityHeuristic: !!hit,
    vision: meta.vision !== undefined ? !!meta.vision : (visionByMeta !== null ? visionByMeta : (hit ? (hit.vision || visionByName) : visionByName)),
    reasoning: hit ? hit.reasoning : /(r1|reason|think|o[134])/i.test(s),
    coding: hit ? hit.coding : /(code|coder)/i.test(s),
    tools: hit ? hit.tools : (meta.supported_parameters ? meta.supported_parameters.includes('tools') : meta.tools !== false),
    audio: /(audio|realtime|live|omni)/i.test(s),
    structured: meta.structured_outputs !== undefined ? !!meta.structured_outputs : (hit ? hit.tools : true),
    streaming: meta.streaming !== undefined ? !!meta.streaming : true,
    context,
    maxOutput,
    local,
    cost: typeof meta.cost === 'number' ? meta.cost : (local || /:free$/i.test(s) ? 0 : hit ? (hit.quality >= 5 ? 3 : hit.quality >= 4 ? 2 : 1) : 2),
    pricing: meta.pricing || null, // { inputPer1M, outputPer1M } or null when unknown
    source: meta.source || 'heuristic'
  };
}

// Cost in USD for a usage record. Returns null when pricing is unknown.
function estimateCost(modelInfo, usage) {
  if (!usage || !modelInfo || !modelInfo.pricing) return null;
  const p = modelInfo.pricing;
  const inp = Number(usage.inputTokens || 0), out = Number(usage.outputTokens || 0);
  if (typeof p.inputPer1M !== 'number' || typeof p.outputPer1M !== 'number') return null;
  const cost = (inp / 1e6) * p.inputPer1M + (out / 1e6) * p.outputPer1M;
  return Math.round(cost * 1e6) / 1e6;
}

function normalizePricing(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // OpenRouter: { prompt: "0.0000025", completion: "0.00001" } per token (USD strings)
  if (raw.prompt !== undefined && raw.completion !== undefined) {
    const p = Number(raw.prompt), c = Number(raw.completion);
    if (Number.isFinite(p) && Number.isFinite(c)) return { inputPer1M: Math.round(p * 1e6 * 1e4) / 1e4, outputPer1M: Math.round(c * 1e6 * 1e4) / 1e4 };
    return null;
  }
  if (typeof raw.inputPer1M === 'number' && typeof raw.outputPer1M === 'number') return { inputPer1M: raw.inputPer1M, outputPer1M: raw.outputPer1M };
  return null;
}

module.exports = { classifyModel, estimateCost, normalizePricing, FAMILIES };
