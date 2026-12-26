'use strict';
// Provider registry. Every provider is described by data so new
// OpenAI-compatible services can be added without touching the LLM client.
// Independent implementation; the URL-normalisation rules follow the same
// safety constraints documented for the reference (https unless local/private,
// no credentials/query/fragment, no duplicated /chat/completions suffix).

const SPECS = {
  gemini: {
    id: 'gemini', label: 'Google Gemini', kind: 'gemini', requiresKey: true, local: false, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta', keyPattern: /^AIza[0-9A-Za-z_-]{10,}$/,
    defaultModel: 'gemini-2.5-flash', defaultModels: { fast: 'gemini-2.5-flash', smart: 'gemini-2.5-pro' }
  },
  anthropic: {
    id: 'anthropic', label: 'Anthropic', kind: 'anthropic', requiresKey: true, local: false, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'https://api.anthropic.com/v1', keyPattern: /^sk-ant-[0-9A-Za-z_-]{10,}$/,
    defaultModel: 'claude-sonnet-4-5', defaultModels: { fast: 'claude-haiku-4-5', smart: 'claude-sonnet-4-5' }
  },
  openai: {
    id: 'openai', label: 'OpenAI', kind: 'openai', requiresKey: true, local: false, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'https://api.openai.com/v1', keyPattern: /^sk-[0-9A-Za-z_-]{10,}$/,
    defaultModel: 'gpt-4o-mini', defaultModels: { fast: 'gpt-4o-mini', smart: 'gpt-4o' }
  },
  nvidia: {
    id: 'nvidia', label: 'NVIDIA NIM', kind: 'openai', requiresKey: true, local: false, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'https://integrate.api.nvidia.com/v1', keyPattern: /^nvapi-[0-9A-Za-z_-]{10,}$/,
    defaultModel: 'meta/llama-3.3-70b-instruct', defaultModels: { fast: 'meta/llama-3.3-70b-instruct', smart: 'meta/llama-3.3-70b-instruct' },
    extra: { reasoning_effort: 'none' }
  },
  openrouter: {
    id: 'openrouter', label: 'OpenRouter', kind: 'openai', requiresKey: true, local: false, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'https://openrouter.ai/api/v1', keyPattern: /^sk-or-[0-9A-Za-z_-]{10,}$/,
    defaultModel: 'openai/gpt-4o-mini', defaultModels: { fast: 'openai/gpt-4o-mini', smart: 'openai/gpt-4o' },
    headers: { 'HTTP-Referer': 'https://localhost', 'X-Title': 'Kestrel' }
  },
  freellmapi: {
    id: 'freellmapi', label: 'FreeLLMAPI', kind: 'openai', requiresKey: true, local: false, showBaseUrl: true, usesCustomBaseUrl: true, requiresBaseUrl: true,
    baseUrl: '', // configurable endpoint: the user supplies it (e.g. http://localhost:3001/v1)
    defaultModel: '', defaultModels: { fast: '', smart: '' }
  },
  ollama: {
    id: 'ollama', label: 'Ollama', kind: 'openai', requiresKey: false, local: true, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: '', defaultModels: { fast: '', smart: '' }
  },
  lmstudio: {
    id: 'lmstudio', label: 'LM Studio', kind: 'openai', requiresKey: false, local: true, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: '', defaultModels: { fast: '', smart: '' }
  },
  llamacpp: {
    id: 'llamacpp', label: 'llama.cpp server', kind: 'openai', requiresKey: false, local: true, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'http://127.0.0.1:8080/v1',
    defaultModel: '', defaultModels: { fast: '', smart: '' }
  },
  vllm: {
    id: 'vllm', label: 'vLLM', kind: 'openai', requiresKey: false, local: true, showBaseUrl: false, usesCustomBaseUrl: false, requiresBaseUrl: false,
    baseUrl: 'http://127.0.0.1:8000/v1',
    defaultModel: '', defaultModels: { fast: '', smart: '' }
  },
  custom: {
    id: 'custom', label: 'Custom OpenAI-compatible', kind: 'openai', requiresKey: false, local: false, showBaseUrl: true, usesCustomBaseUrl: true, requiresBaseUrl: true,
    baseUrl: '',
    defaultModel: '', defaultModels: { fast: '', smart: '' }
  }
};

const PROVIDER_IDS = Object.keys(SPECS);
function getSpec(id) { return SPECS[id] || null; }

function isLoopback(host) { return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host); }
function isPrivateHost(host) {
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (ip) {
    const a = Number(ip[1]), b = Number(ip[2]);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return /^\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/i.test(host) || /^[a-z0-9-]+\.local$/i.test(host);
}

// Accepts a base URL and returns origin + path without a trailing slash or a
// pasted /chat/completions suffix. Throws a readable Error otherwise.
function normalizeBaseUrl(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  let url;
  try { url = new URL(input); } catch { throw new Error('Enter a base URL like https://host/v1.'); }
  if (!/^https?:\/\//i.test(input) || /[\s\\?#]/.test(input) || url.username || url.password) {
    throw new Error('Enter a base URL without credentials, a query or a fragment.');
  }
  if (url.protocol === 'http:' && !isLoopback(url.hostname) && !isPrivateHost(url.hostname)) {
    throw new Error('Use https://, or an address on your own machine or local network.');
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/+chat\/completions$/i, '');
  if (/\/chat\/completions$/i.test(path)) throw new Error('Enter the base URL without /chat/completions.');
  return url.origin + path;
}

// Effective configuration for one provider: saved values override defaults.
function resolveConfig(id, saved = {}) {
  const spec = SPECS[id];
  if (!spec) throw new Error('unknown provider: ' + id);
  const base = (saved.baseUrl && String(saved.baseUrl).trim()) || spec.baseUrl;
  const extra = Array.isArray(saved.apiKeys) ? saved.apiKeys : (Array.isArray(saved.extraKeys) ? saved.extraKeys : []);
  const keys = [...new Set([saved.apiKey || '', ...extra].map((k) => String(k || '').trim()).filter(Boolean))];
  return {
    id,
    label: spec.label,
    kind: spec.kind,
    local: spec.local,
    requiresKey: spec.requiresKey,
    showBaseUrl: !!spec.showBaseUrl,
    usesCustomBaseUrl: !!spec.usesCustomBaseUrl,
    requiresBaseUrl: !!spec.requiresBaseUrl,
    keyPattern: spec.keyPattern || null,
    apiKey: keys[0] || '',
    apiKeys: keys,
    baseUrl: base ? normalizeBaseUrl(base).replace(/\/+$/, '') : '',
    model: saved.model || spec.defaultModel || '',
    models: { ...spec.defaultModels, ...(saved.models || {}) },
    enabled: saved.enabled !== false,
    extra: spec.extra,
    headers: spec.headers
  };
}

// Providers the user has actually configured (or that need no key and were enabled).
function configuredProviders(providersCfg = {}) {
  const out = [];
  for (const id of PROVIDER_IDS) {
    const saved = providersCfg[id];
    if (!saved) continue;
    try {
      const cfg = resolveConfig(id, saved);
      const hasKey = cfg.apiKeys.length > 0 || !cfg.requiresKey;
      if (cfg.enabled && hasKey && cfg.baseUrl) out.push(cfg);
    } catch { /* invalid saved URL: skipped */ }
  }
  return out;
}

module.exports = { SPECS, PROVIDER_IDS, getSpec, resolveConfig, configuredProviders, normalizeBaseUrl, isLoopback, isPrivateHost, keyHint: (k) => (k && k.length > 6 ? '…' + String(k).slice(-4) : (k ? 'set' : '')) };
