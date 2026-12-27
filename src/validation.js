'use strict';
// Real credential validation and model discovery. Every check performs HTTP
// against the provider endpoint: list models, then (unless probe:false) one
// minimal inference request. The result states clearly whether inference was
// verified. A model list alone is never reported as proof that inference works.

const { resolveConfig, isLoopback } = require('./providers');
const { buildRequest } = require('./llm');
const { normalizePricing, classifyModel } = require('./models');

const NON_CHAT_RE = /(embedding|text-embedding|embed|imagen|veo-|dall-e|whisper|tts|transcribe|moderation|rerank|babbage|davinci|\baqa\b|robotics|computer-use|sora|lyria|native-audio|audio-preview|realtime|speech-to-text)/i;
const SLOW_OR_EXP_RE = /(deep-research|thinking-exp|pro-exp|-exp\b|experimental|ultra-thinking|o1-pro|o3-pro)/i;
const PREVIEW_RE = /(preview|latest|beta|alpha|canary)/i;
const FAST_STRONG_RE = /(gemini-(3\.\d+|2\.5|2\.0)-flash(?!-lite)|claude-.*(sonnet|haiku)|gpt-4\.1-mini|gpt-4o-mini|gpt-4o(?!-mini)|llama-3\.3-70b|qwen(2\.5|3)-(14|32|72)b|deepseek-v3)/i;

function isChatCapable(m, kind) {
  if (!m || !m.id) return false;
  if (NON_CHAT_RE.test(m.id)) return false;
  if (kind === 'gemini' && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.length) {
    if (!m.supportedGenerationMethods.includes('generateContent')) return false;
  }
  return true;
}

// Deterministic budget-aware model ranking.
// Balances capability quality with latency (`deadlineMs`) and token budgets
// (`maxInputTokens`, `maxOutputTokens`), filtering non-chat models first.
// Disqualifies models whose reported context/maxOutput cap cannot fit the
// required budget; if none fit, falls back to the largest context and marks
// `budgetCapped: true` / `selectionReason: 'budget-capped'`.
function rankModels(models, { kind = 'openai', local = false, preferred = '', deadlineMs = 0, maxInputTokens = 0, maxOutputTokens = 0 } = {}) {
  const chat = (models || []).filter((m) => isChatCapable(m, kind));
  const basePool = chat;
  const reqInput = Math.max(0, Number(maxInputTokens) || 0);
  const reqOutput = Math.max(0, Number(maxOutputTokens) || 0);
  const reqTotal = reqInput + reqOutput;
  const deadline = Math.max(0, Number(deadlineMs) || 0);
  const tightTime = deadline > 0 && deadline <= 5000;

  let budgetCapped = false;
  let pool = basePool;
  if (reqTotal > 0 || reqOutput > 0) {
    const fitting = basePool.filter((m) => {
      const ctx = Number(m.contextWindow) || 0;
      const outCap = Number(m.maxOutputTokens) || 0;
      if (ctx > 0 && reqTotal > 0 && ctx < reqTotal) return false;
      if (outCap > 0 && reqOutput > 0 && outCap < reqOutput) return false;
      return true;
    });
    if (fitting.length) pool = fitting;
    else {
      budgetCapped = true;
      pool = basePool.slice().sort((a, b) => (Number(b.contextWindow) || 0) - (Number(a.contextWindow) || 0));
    }
  }

  const scored = pool.map((m) => {
    const c = classifyModel(m.id, {
      local,
      contextWindow: m.contextWindow,
      maxOutputTokens: m.maxOutputTokens,
      pricing: m.pricing,
      architecture: m.architecture
    });
    let score = c.quality * 100;
    const isFast = FAST_STRONG_RE.test(m.id);
    const isSlow = SLOW_OR_EXP_RE.test(m.id);
    const isHeavy = /(^|[-/])(o[134](?!-mini)|opus|pro)(?:$|[-/])/i.test(m.id) && !isFast;
    if (isFast) score += tightTime ? 150 : 85;
    if (tightTime && isHeavy) score -= 95;
    // Prefer newer Gemini/GPT/Claude version numbers cleanly inside the same tier.
    const ver = /gemini-(\d+\.\d+)|gpt-(\d+(?:\.\d+)?)|claude-.*-(\d+(?:\.\d+)?)/i.exec(m.id);
    if (ver) {
      const n = parseFloat(ver[1] || ver[2] || ver[3] || '0');
      if (Number.isFinite(n)) score += Math.min(n, 10) * 6;
    }
    // Balance time & tokens: penalize slow experimental / heavy preview models.
    if (isSlow) score -= tightTime ? 220 : 140;
    if (PREVIEW_RE.test(m.id)) score -= 35;
    if (/\b(lite|nano|tiny|8b|3b|1b)\b/i.test(m.id)) score += tightTime ? 20 : -22;
    if (/:free$/i.test(m.id) || c.cost === 0) score += 12;
    // Favor generous context windows without letting context dominate speed/quality.
    if (c.context) score += Math.min(Math.log2(Math.max(c.context, 1024)) * 2.5, 50);
    // Keep a tie-break nudge for the provider's known default if it is actually present.
    if (preferred && m.id === preferred && !isSlow) score += 18;
    return { m, score, quality: c.quality, context: c.context };
  });
  scored.sort((a, b) => b.score - a.score || a.m.id.localeCompare(b.m.id));
  return scored.map((item, idx) => ({
    ...item.m,
    recommended: idx === 0,
    score: Math.round(item.score),
    budgetCapped,
    selectionReason: idx === 0
      ? (budgetCapped ? 'budget-capped' : (preferred && item.m.id === preferred ? 'user-preferred' : 'auto-selected'))
      : 'fallback'
  }));
}

const KINDS = ['ok', 'invalid_key', 'key_expired', 'key_format', 'forbidden', 'quota', 'billing_required', 'rate_limit', 'bad_endpoint', 'model_unavailable', 'network', 'timeout', 'provider_down', 'local_offline', 'http_error'];

function classifyHttp(status, bodyText, stage) {
  const text = String(bodyText || '').toLowerCase();
  if (status === 401) return /revoked|expired|deactivated|disabled|invalidated/.test(text) ? 'key_expired' : 'invalid_key';
  if (status === 403) {
    if (/quota|out of|exceeded/.test(text)) return 'quota';
    if (/billing|payment|credit|subscription|upgrade|plan/.test(text)) return 'billing_required';
    return 'forbidden';
  }
  if (status === 402) return 'billing_required';
  if (status === 429) return /quota|billing|credit|insufficient_quota|exceeded your current quota/.test(text) ? 'quota' : 'rate_limit';
  if (status === 404) return stage === 'probe' ? 'model_unavailable' : 'bad_endpoint';
  if (status >= 500) return 'provider_down';
  if (status === 400 && /model.*(not|does not|unknown|unavailable|invalid)/.test(text)) return 'model_unavailable';
  return 'http_error';
}

// A local/loopback endpoint that cannot be reached is a local server problem,
// not a network outage. It is never reported as an invalid API key.
function networkKind(err, cfg) {
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) return 'timeout';
  let local = !!(cfg && cfg.local);
  if (!local && cfg && cfg.baseUrl) { try { local = isLoopback(new URL(cfg.baseUrl).hostname); } catch { /* ignore */ } }
  const code = String((err && (err.code || (err.cause && err.cause.code))) || '');
  const cause = err && err.cause;
  const sub = cause && Array.isArray(cause.errors) ? cause.errors.map((e) => (e && (e.code || e.message)) || '').join(' ') : '';
  const msg = String((err && err.message) || '') + ' ' + String((cause && (cause.message || cause.code)) || '') + ' ' + sub;
  // Electron main uses Chromium's network stack, which reports net::ERR_* names
  // instead of POSIX codes; Node uses POSIX codes. Accept both.
  const refused = /^(ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENOTFOUND|ENETUNREACH|EAI_AGAIN)$/.test(code)
    || /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_NAME_NOT_RESOLVED|ERR_ADDRESS_UNREACHABLE|ERR_CONNECTION_FAILED/.test(msg);
  if (local) return 'local_offline';
  return 'network';
}

// Advisory key-format check. A mismatch is reported but the real request still runs
// (providers may issue keys in other shapes, e.g. proxy keys).
function checkKeyFormat(cfg, key) {
  if (!cfg.requiresKey) return { checked: false, ok: true, note: 'This provider needs no key.' };
  if (!cfg.keyPattern) return { checked: false, ok: true, note: 'No pattern is known for this provider.' };
  const ok = cfg.keyPattern.test(String(key || ''));
  return { checked: true, ok, note: ok ? 'Key format looks right.' : 'The key does not look like a ' + cfg.label + ' key. It was still tested against the endpoint.' };
}

function authHeaders(cfg, key) {
  const h = { ...(cfg.headers || {}) };
  if (cfg.kind === 'anthropic') {
    if (key) h['x-api-key'] = key;
    h['anthropic-version'] = '2023-06-01';
  } else if (cfg.kind === 'gemini') {
    if (key) h['x-goog-api-key'] = key;
  } else if (key) {
    h.authorization = 'Bearer ' + key;
  }
  return h;
}

function listUrl(cfg) {
  const base = cfg.baseUrl.replace(/\/+$/, '') + '/models';
  return cfg.kind === 'gemini' ? base + '?pageSize=200' : base;
}

// Extract model IDs from the different list shapes, keeping only metadata the
// provider actually reports (context length, pricing, modalities, parameters).
function parseModels(kind, json, opts = {}) {
  const arr = Array.isArray(json && json.data) ? json.data
    : Array.isArray(json && json.models) ? json.models
      : Array.isArray(json) ? json : [];
  return arr.map((m) => (typeof m === 'string' ? { id: m } : {
    id: String((m && (m.id || m.name)) || ''),
    displayName: (m && (m.display_name || m.displayName || m.name)) || '',
    contextWindow: (m && (m.context_length || m.contextWindow || m.inputTokenLimit || m.max_input_tokens || (m.top_provider && m.top_provider.context_length))) || null,
    maxOutputTokens: (m && (m.maxOutputTokens || m.max_completion_tokens || m.outputTokenLimit || (m.top_provider && m.top_provider.max_completion_tokens))) || null,
    pricing: normalizePricing(m && m.pricing) || (opts.pricingFor ? opts.pricingFor(m) : null),
    architecture: (m && m.architecture) || null,
    supported_parameters: (m && m.supported_parameters) || null,
    supportedGenerationMethods: Array.isArray(m && m.supportedGenerationMethods) ? m.supportedGenerationMethods : null
  })).filter((m) => m.id).map((m) => {
    if (kind === 'gemini' && m.id.startsWith('models/')) m.id = m.id.slice('models/'.length);
    return m;
  });
}

async function readBody(res) { try { return await res.text(); } catch { return ''; } }
function header(res, name) { try { return res.headers && res.headers.get ? res.headers.get(name) : null; } catch { return null; } }

function limitsFrom(res) {
  const num = (n) => { const v = header(res, n); return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null; };
  const quota = { limitRequests: num('x-ratelimit-limit-requests'), remainingRequests: num('x-ratelimit-remaining-requests'), resetRequests: header(res, 'x-ratelimit-reset-requests') || null, limitTokens: num('x-ratelimit-limit-tokens'), remainingTokens: num('x-ratelimit-remaining-tokens'), retryAfter: header(res, 'retry-after') || null };
  const known = Object.values(quota).some((v) => v !== null);
  return known ? quota : null;
}

// Strip any query-string API key before logging URLs.
function safeLogUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    u.searchParams.delete('key');
    return u.toString();
  } catch {
    return String(rawUrl || '').replace(/([?&]key=)[^&]+/gi, '$1REDACTED');
  }
}

function pickFasterAlternative(rankedModels, currentModel) {
  const candidates = (rankedModels || []).filter((m) => m && m.id && m.id !== currentModel);
  if (!candidates.length) return '';
  const fast = candidates.find((m) => /(flash-lite|flash|haiku|4o-mini|4\.1-mini|mini|nano)/i.test(m.id));
  return (fast && fast.id) || candidates[0].id || '';
}

// Validate a provider configuration. Never throws; returns a structured result.
// opts.probe = false skips the inference call (cheap health check, model discovery).
async function validateProvider(opts, { fetchImpl = fetch, timeoutMs = 15000, probeTimeoutMs = 45000, maxRetries = 1, log = (m) => console.log(m) } = {}) {
  let cfg;
  try { cfg = resolveConfig(opts.provider, opts); }
  catch (e) { return { ok: false, kind: 'bad_endpoint', provider: opts.provider, stage: 'config', inferenceVerified: false, message: e.message }; }
  const format = checkKeyFormat(cfg, cfg.apiKey);
  if (cfg.requiresKey && !cfg.apiKey) {
    return { ok: false, kind: 'invalid_key', provider: cfg.id, stage: 'config', format, inferenceVerified: false, message: 'No API key set for ' + cfg.label + '.' };
  }
  if (!cfg.baseUrl) {
    return { ok: false, kind: 'bad_endpoint', provider: cfg.id, stage: 'config', format, inferenceVerified: false, message: 'Enter the base URL for ' + cfg.label + '.' };
  }
  const timeout = (ms) => { const c = new AbortController(); const t = setTimeout(() => c.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms); if (t.unref) t.unref(); return { signal: c.signal, clear: () => clearTimeout(t) }; };
  const started = Date.now();
  const keys = cfg.apiKeys && cfg.apiKeys.length ? cfg.apiKeys : [''];
  let key = keys[0];
  let usedKeyIndex = 0;
  let models = [];
  let limits = null;
  // 1) list models with real credential (rotating to extra keys on 401/key_expired)
  let listFailure = null;
  const targetListUrl = listUrl(cfg);
  for (let ki = 0; ki < keys.length; ki++) {
    const candidateKey = keys[ki];
    const t1 = timeout(timeoutMs);
    const listStarted = Date.now();
    try {
      const res = await fetchImpl(targetListUrl, { method: 'GET', redirect: 'manual', headers: { accept: 'application/json', ...authHeaders(cfg, candidateKey) }, signal: t1.signal });
      const listMs = Date.now() - listStarted;
      log(`[validation] stage=list url=${safeLogUrl(targetListUrl)} model=- status=${res.status} durationMs=${listMs} keyIndex=${ki}`);
      if (res.status >= 300 && res.status < 400) {
        return { ok: false, kind: 'bad_endpoint', provider: cfg.id, stage: 'list', url: safeLogUrl(targetListUrl), httpStatus: res.status, format, inferenceVerified: false, message: 'The endpoint returned a redirect, which is refused for security. Enter the final API base URL.', latencyMs: Date.now() - started, elapsedMs: Date.now() - started };
      }
      const body = await readBody(res);
      limits = limitsFrom(res);
      if (!res.ok) {
        const kind = classifyHttp(res.status, body, 'list');
        listFailure = { ok: false, kind, provider: cfg.id, stage: 'list', url: safeLogUrl(targetListUrl), httpStatus: res.status, format, limits, inferenceVerified: false, errorCause: kind, message: describe(kind, cfg, res.status), latencyMs: Date.now() - started, elapsedMs: Date.now() - started };
        if ((kind === 'invalid_key' || kind === 'key_expired') && ki + 1 < keys.length) continue;
        return listFailure;
      }
      try { models = parseModels(cfg.kind, JSON.parse(body)); }
      catch { return { ok: false, kind: 'bad_endpoint', provider: cfg.id, stage: 'list', url: safeLogUrl(targetListUrl), httpStatus: res.status, format, limits, inferenceVerified: false, errorCause: 'invalid_json', message: 'The endpoint answered with something that is not a model list. Check the base URL.', latencyMs: Date.now() - started, elapsedMs: Date.now() - started }; }
      key = candidateKey;
      usedKeyIndex = ki;
      listFailure = null;
      break;
    } catch (err) {
      const kind = networkKind(err, cfg);
      const cause = (err && (err.code || (err.cause && err.cause.code) || err.name || err.message)) || kind;
      log(`[validation] stage=list url=${safeLogUrl(targetListUrl)} model=- status=ERR durationMs=${Date.now() - listStarted} keyIndex=${ki} cause=${cause}`);
      return { ok: false, kind, provider: cfg.id, stage: 'list', url: safeLogUrl(targetListUrl), format, inferenceVerified: false, errorCause: String(cause), message: describe(kind, cfg), latencyMs: Date.now() - started, elapsedMs: Date.now() - started, networkCode: (err && (err.code || (err.cause && err.cause.code))) || null };
    } finally { t1.clear(); }
  }
  if (listFailure) return listFailure;

  if (cfg.kind === 'gemini' && opts.model) opts = { ...opts, model: String(opts.model).trim().replace(/^models\//, '') };
  const userSpecifiedModel = Boolean(opts.model && String(opts.model).trim());
  const rankedModels = rankModels(models, {
    kind: cfg.kind,
    local: cfg.local,
    preferred: userSpecifiedModel ? String(opts.model).trim() : cfg.model,
    deadlineMs: opts.deadlineMs || 0,
    maxInputTokens: opts.maxInputTokens || 0,
    maxOutputTokens: opts.maxOutputTokens || 0
  });
  const recommendedModel = (rankedModels[0] && rankedModels[0].id) || '';
  const topBudgetCapped = !!(rankedModels[0] && rankedModels[0].budgetCapped);
  const base = {
    ok: true, kind: 'ok', provider: cfg.id, stage: 'list', authVerified: true,
    usedKeyIndex,
    models: rankedModels, recommendedModel,
    selectionReason: userSpecifiedModel ? 'user-preferred' : (topBudgetCapped ? 'budget-capped' : 'auto-selected'),
    httpStatus: 200, format, limits, inferenceVerified: false,
    latencyMs: Date.now() - started,
    message: cfg.label + ' connected. ' + rankedModels.length + ' chat model(s) available.'
  };
  if (opts.probe === false) {
    return {
      ...base,
      message: cfg.label + ' connected (' + rankedModels.length + ' chat model(s) listed' + (recommendedModel ? '; recommended: ' + recommendedModel : '') + '; inference not checked).'
    };
  }

  // 2) Build probe candidate list:
  // - If the user explicitly typed a model, test that exact model only.
  // - Otherwise, auto-pick the best fast, reliable chat model from the live list,
  //   with up to 2 automatic fallbacks within a bounded time budget.
  let candidates = [];
  if (userSpecifiedModel) {
    const requested = String(opts.model).trim();
    if (models.length && !models.some((m) => m.id === requested && isChatCapable(m, cfg.kind))) {
      return { ...base, ok: false, kind: 'model_unavailable', stage: 'probe', model: requested, message: cfg.label + ' does not offer model "' + requested + '". Available: ' + rankedModels.slice(0, 8).map((m) => m.id).join(', ') };
    }
    candidates = [requested];
  } else {
    candidates = rankedModels.slice(0, 3).map((m) => m.id);
    if (!models.length && cfg.kind !== "gemini" && !candidates.length && cfg.model) candidates = [cfg.model];
  }
  if (!candidates.length) {
    return { ...base, ok: false, kind: 'model_unavailable', stage: 'probe', message: cfg.label + ' connected, but it lists no chat models. Load a model or enter one in Settings.' };
  }

  // Light probe: 45s default per attempt, retry once on timeout/network/5xx,
  // minimal thinkingConfig for Gemini 2.5 / 3+ and exact small token limit.
  const perAttemptMs = Math.max(1000, Number(probeTimeoutMs) || 45000);
  const retries = Math.max(0, Number(maxRetries) || 0);
  let lastFailure = null;
  for (let idx = 0; idx < candidates.length; idx++) {
    const model = candidates[idx];
    let omitThinkingConfig = false;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const t2 = timeout(perAttemptMs);
      const probeStarted = Date.now();
      let reqUrl = '';
      try {
        const req = buildRequest(cfg.kind === 'gemini' ? 'gemini' : cfg.kind === 'anthropic' ? 'anthropic' : 'openai', {
          apiKey: key, model, system: 'Reply with one word.', turns: [{ role: 'user', text: 'ping' }],
          maxTokens: 16, stream: false, baseURL: cfg.baseUrl, extra: cfg.extra,
          probe: true, omitThinkingConfig
        });
        reqUrl = safeLogUrl(req.url);
        const res = await fetchImpl(req.url, { method: 'POST', redirect: 'manual', headers: { ...req.headers, ...authHeadersPlain(cfg) }, body: JSON.stringify(req.body), signal: t2.signal });
        const probeMs = Date.now() - probeStarted;
        log(`[validation] stage=generate url=${reqUrl} model=${model} status=${res.status} durationMs=${probeMs} attempt=${attempt + 1}`);
        if (res.status >= 300 && res.status < 400) {
          return { ...base, ok: false, kind: 'bad_endpoint', stage: 'probe', url: reqUrl, httpStatus: res.status, models: rankedModels, model, attempt: attempt + 1, message: 'The endpoint returned a redirect during inference probe, which is refused for security.', latencyMs: Date.now() - started, elapsedMs: Date.now() - started };
        }
        const body = await readBody(res);
        const l2 = limitsFrom(res);
        if (l2) limits = { ...(limits || {}), ...l2 };
        if (!res.ok) {
          // Some preview checkpoints reject thinkingConfig with 400; retry once cleanly without it.
          if (res.status === 400 && !omitThinkingConfig && /think(ing)?(config|budget|level)/i.test(body)) {
            omitThinkingConfig = true;
            log(`[validation] stage=generate url=${reqUrl} model=${model} status=400 action=retry_without_thinking_config`);
            continue;
          }
          const kind = classifyHttp(res.status, body, 'probe');
          const totalMs = Date.now() - started;
          const faster = (kind === 'timeout' || kind === 'rate_limit') ? pickFasterAlternative(rankedModels, model) : '';
          lastFailure = {
            ...base, ok: false, kind, stage: 'probe', url: reqUrl,
            httpStatus: res.status, models: rankedModels, model, limits,
            attempt: attempt + 1, errorCause: kind,
            suggestedFasterModel: faster || null,
            canSaveUnverified: ['timeout', 'network', 'provider_down'].includes(kind),
            message: describe(kind, cfg, res.status),
            latencyMs: totalMs, elapsedMs: totalMs
          };
          // Retry same model once on transient 5xx.
          if (attempt < retries && kind === 'provider_down') continue;
          // Auto-selection (when user did NOT pin a model) may try next ranked candidate.
          if (!userSpecifiedModel && idx + 1 < candidates.length && ['model_unavailable', 'rate_limit', 'timeout', 'http_error'].includes(kind)) {
            break;
          }
          return lastFailure;
        }
        let answer = '';
        try { const j = JSON.parse(body); answer = extractAny(cfg.kind, j); } catch { /* non-JSON success body is unusual but not a failure */ }
        if (!String(answer).trim()) {
          lastFailure = { ...base, ok: false, kind: 'model_unavailable', stage: 'probe', model, message: 'The probe returned no usable text. Try another chat model.' };
          if (!userSpecifiedModel && idx + 1 < candidates.length) break;
          return lastFailure;
        }
        const totalMs = Date.now() - started;
        const selectionReason = userSpecifiedModel
          ? 'user-preferred'
          : (idx > 0 ? 'fallback' : (topBudgetCapped ? 'budget-capped' : 'auto-selected'));
        const autoNote = userSpecifiedModel ? '' : (idx > 0 ? ' (fallback to next best available model)' : (topBudgetCapped ? ' (budget-capped best fit)' : ' (auto-selected best model for speed and quality)'));
        return {
          ...base, ok: true, kind: 'ok', stage: 'list', probeStage: 'probe', url: reqUrl,
          model, probe: true, inferenceVerified: true, autoSelected: !userSpecifiedModel,
          selectionReason, attempt: attempt + 1,
          sample: String(answer || '').slice(0, 40), limits, latencyMs: totalMs, elapsedMs: totalMs,
          message: cfg.label + ' connected and verified with ' + model + ' in ' + totalMs + ' ms' + autoNote + '.'
        };
      } catch (err) {
        const kind = networkKind(err, cfg);
        const cause = (err && (err.code || (err.cause && err.cause.code) || err.name || err.message)) || kind;
        const totalMs = Date.now() - started;
        log(`[validation] stage=generate url=${reqUrl} model=${model} status=ERR durationMs=${Date.now() - probeStarted} attempt=${attempt + 1} cause=${cause}`);
        const faster = kind === 'timeout' ? pickFasterAlternative(rankedModels, model) : '';
        lastFailure = {
          ...base, ok: false, kind, stage: 'probe', url: reqUrl,
          models: rankedModels, model, limits,
          attempt: attempt + 1, errorCause: String(cause),
          suggestedFasterModel: faster || null,
          canSaveUnverified: ['timeout', 'network', 'local_offline', 'provider_down'].includes(kind),
          message: describe(kind, cfg),
          latencyMs: totalMs, elapsedMs: totalMs
        };
        if (attempt < retries && (kind === 'timeout' || kind === 'network')) continue;
        if (!userSpecifiedModel && idx + 1 < candidates.length && kind === 'timeout') break;
        return lastFailure;
      } finally { t2.clear(); }
    }
  }
  return lastFailure || { ...base, ok: false, kind: 'model_unavailable', stage: 'probe', message: cfg.label + ' could not verify any available model.' };
}

function extractAny(kind, obj) {
  if (kind === 'anthropic') return (obj.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  if (kind === 'gemini') { const p = obj.candidates && obj.candidates[0] && obj.candidates[0].content && obj.candidates[0].content.parts; return Array.isArray(p) ? p.map((x) => x.text || '').join('') : ''; }
  return (obj.choices && obj.choices[0] && obj.choices[0].message && obj.choices[0].message.content) || '';
}

// buildRequest already sets the protocol auth headers; keep only extra headers here.
function authHeadersPlain(cfg) { return { ...(cfg.headers || {}) }; }

function describe(kind, cfg, status) {
  const who = cfg.label;
  switch (kind) {
    case 'invalid_key': return 'The ' + who + ' key was rejected as invalid. Paste a valid key.';
    case 'key_expired': return 'The ' + who + ' key was revoked or expired. Create a new key.';
    case 'forbidden': return 'The ' + who + ' key is valid but has no permission for this request.';
    case 'quota': return 'The ' + who + ' account is out of quota. Wait for the reset or switch provider.';
    case 'billing_required': return who + ' requires billing or credit before this key can be used.';
    case 'rate_limit': return who + ' is rate limiting right now. Try again shortly.';
    case 'bad_endpoint': return 'No ' + who + '-compatible API was found at this address. Check the base URL.';
    case 'model_unavailable': return 'The chosen model is not available on ' + who + '.';
    case 'timeout': return who + ' did not answer in time. Check the network or the server.';
    case 'local_offline': return 'The local ' + who + ' server is offline. Start it and check the address and port.';
    case 'network': return 'Could not reach ' + who + '. Check the network connection and the address.';
    case 'provider_down': return who + ' is temporarily unavailable (HTTP ' + status + '). This is not a key problem.';
    default: return who + ' returned an unexpected response' + (status ? ' (HTTP ' + status + ')' : '') + '.';
  }
}

async function discoverModels(opts, deps) {
  const r = await validateProvider({ ...opts, probe: false }, deps);
  if (!r.ok) return r;
  return {
    ok: true, kind: 'ok', provider: r.provider,
    models: r.models,
    recommendedModel: r.recommendedModel || (r.models[0] && r.models[0].id) || '',
    selectionReason: r.selectionReason || 'auto-selected',
    usedKeyIndex: r.usedKeyIndex || 0,
    latencyMs: r.latencyMs, inferenceVerified: false, message: r.message
  };
}

module.exports = { validateProvider, discoverModels, classifyHttp, parseModels, isChatCapable, rankModels, describe, checkKeyFormat, networkKind, KINDS };
