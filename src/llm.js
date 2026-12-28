'use strict';
// Streaming LLM adapter over direct fetch for OpenAI-compatible providers,
// Anthropic, and Gemini. No vendor SDKs required.
// Providers and their base URLs come from ./providers.

const { getSpec, isLoopback } = require('./providers');

const OLD_BASE = {
  openai: 'https://api.openai.com/v1',
  nvidia: 'https://integrate.api.nvidia.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta'
};
function kindOf(provider) {
  if (provider === 'anthropic') return 'anthropic';
  if (provider === 'gemini') return 'gemini';
  const spec = getSpec(provider);
  return spec ? spec.kind : 'openai';
}
function baseOf(provider, baseURL) {
  if (baseURL) return baseURL.replace(/\/+$/, '');
  const spec = getSpec(provider);
  if (spec && spec.baseUrl) return spec.baseUrl.replace(/\/+$/, '');
  return OLD_BASE[provider];
}

function stripDataUrl(dataUrl) {
  const m = /^data:(.+?);base64,(.*)$/s.exec(dataUrl || '');
  return m ? { mime: m[1], b64: m[2] } : null;
}

function openAiMessages(system, turns, imageDataUrl) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  turns.forEach((t, i) => {
    const last = i === turns.length - 1;
    if (last && imageDataUrl && t.role === 'user') {
      messages.push({ role: 'user', content: [{ type: 'text', text: t.text }, { type: 'image_url', image_url: { url: imageDataUrl } }] });
    } else {
      messages.push({ role: t.role === 'assistant' ? 'assistant' : 'user', content: t.text });
    }
  });
  return messages;
}

// Returns the complete HTTP request description for a provider call.
function buildRequest(provider, opts) {
  const { apiKey, model, system, turns = [], imageDataUrl, maxTokens = 1024, json = false, stream = true, baseURL, extra, probe = false } = opts;
  const kind = kindOf(provider);
  if (!getSpec(provider) && !OLD_BASE[provider]) throw new Error('unknown provider: ' + provider);
  const base = baseOf(provider, baseURL);
  if (!base) throw new Error('no base URL configured for provider: ' + provider);

  if (kind === 'openai') {
    const body = { model, messages: openAiMessages(system, turns, imageDataUrl), max_tokens: maxTokens, stream };
    if (json === 'email_draft' && (getSpec(provider)?.local || provider==='custom') && isLoopback(new URL(base).hostname)) {
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: 'email_draft', strict: true, schema: {
          type: 'object', properties: { draft: { type: 'string' } },
          required: ['draft'], additionalProperties: false
        }}
      };
    } else if (json) body.response_format = { type: 'json_object' };
    if (opts.includeUsage && stream) body.stream_options = { include_usage: true };
    if (provider === 'nvidia') Object.assign(body, extra || {}, { reasoning_effort: 'none' });
    else if (extra) Object.assign(body, extra);
    const headers = { 'content-type': 'application/json' };
    if (apiKey) headers.authorization = 'Bearer ' + apiKey;
    const spec = getSpec(provider);
    if (spec && spec.headers) Object.assign(headers, spec.headers);
    return { url: base + '/chat/completions', headers, body };
  }
  if (kind === 'anthropic') {
    const messages = turns.map((t, i) => {
      const last = i === turns.length - 1;
      if (last && imageDataUrl && t.role === 'user') {
        const img = stripDataUrl(imageDataUrl);
        const content = [];
        if (img) content.push({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.b64 } });
        content.push({ type: 'text', text: t.text });
        return { role: 'user', content };
      }
      return { role: t.role === 'assistant' ? 'assistant' : 'user', content: t.text };
    });
    return {
      url: base + '/messages',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: { model, max_tokens: probe ? Math.max(1, maxTokens) : Math.max(maxTokens, 1024), system: system ? [{ type: 'text', text: String(system), cache_control: { type: 'ephemeral' } }] : undefined, messages, stream }
    };
  }
  if (kind === 'gemini') {
    const contents = turns.map((t, i) => {
      const last = i === turns.length - 1;
      const parts = [{ text: t.text }];
      if (last && imageDataUrl && t.role === 'user') {
        const img = stripDataUrl(imageDataUrl);
        if (img) parts.push({ inlineData: { mimeType: img.mime, data: img.b64 } });
      }
      return { role: t.role === 'assistant' ? 'model' : 'user', parts };
    });
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const generationConfig = {
      maxOutputTokens: probe ? Math.max(1, maxTokens) : Math.max(maxTokens, 1024),
      ...(json ? { responseMimeType: 'application/json' } : {})
    };
    // Verified Gemini thinkingConfig per model family (only applied on probe or explicit opts):
    // - Gemini 2.5 series uses integer `thinkingBudget` (0 for flash, minimal 128 for pro).
    // - Gemini 3+ series uses string enum `thinkingLevel: 'minimal'`.
    if (probe && opts.omitThinkingConfig !== true) {
      if (/^gemini-[3-9]/i.test(model)) {
        generationConfig.thinkingConfig = { thinkingLevel: 'minimal' };
      } else if (/^gemini-2\.5-flash/i.test(model)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      } else if (/^gemini-2\.5-pro/i.test(model)) {
        generationConfig.thinkingConfig = { thinkingBudget: 128 };
      }
    }
    return {
      url: `${base}/models/${encodeURIComponent(model)}:${method}`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: { systemInstruction: system ? { parts: [{ text: system }] } : undefined, contents, generationConfig }
    };
  }
  throw new Error('unknown provider: ' + provider);
}

// Parse one SSE line into a text delta. Returns '' when the line carries none.
function parseSseLine(provider, line) {
  if (!line.startsWith('data:')) return '';
  const payload = line.slice(5).trim();
  if (!payload || payload === '[DONE]') return '';
  let obj;
  try { obj = JSON.parse(payload); } catch { return ''; }
  const kind = kindOf(provider);
  if (kind === 'anthropic') {
    return obj.type === 'content_block_delta' && obj.delta && obj.delta.type === 'text_delta' ? obj.delta.text : '';
  }
  if (kind === 'gemini') {
    const parts = obj.candidates && obj.candidates[0] && obj.candidates[0].content && obj.candidates[0].content.parts;
    return Array.isArray(parts) ? parts.map(p => p.text || '').join('') : '';
  }
  const d = obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content;
  return typeof d === 'string' ? d : '';
}

// Extract token usage from one SSE line or a complete JSON body. Returns null
// when the vendor sent no usage information.
function usageFrom(kind, obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (kind === 'anthropic') {
    const u = (obj.message && obj.message.usage) || obj.usage;
    if (!u) return null;
    if (typeof u.input_tokens === 'number' || typeof u.output_tokens === 'number') return { inputTokens: u.input_tokens || 0, outputTokens: u.output_tokens || 0 };
    return null;
  }
  if (kind === 'gemini') {
    const m = obj.usageMetadata;
    if (!m) return null;
    if (typeof m.promptTokenCount === 'number' || typeof m.candidatesTokenCount === 'number') return { inputTokens: m.promptTokenCount || 0, outputTokens: m.candidatesTokenCount || 0 };
    return null;
  }
  const u = obj.usage;
  if (u && (typeof u.prompt_tokens === 'number' || typeof u.completion_tokens === 'number')) return { inputTokens: u.prompt_tokens || 0, outputTokens: u.completion_tokens || 0 };
  return null;
}
function mergeUsage(acc, u) { return u ? { inputTokens: Math.max(acc.inputTokens, u.inputTokens), outputTokens: Math.max(acc.outputTokens, u.outputTokens) } : acc; }

function errorFor(provider, status, detail) {
  const err = new Error(`${provider} request failed (${status})${detail ? ': ' + detail : ''}`);
  err.status = status;
  return err;
}

async function stream({ provider, apiKey, model, system, turns, imageDataUrl, maxTokens, json, onToken = () => {}, onUsage, signal, baseURL, extra, fetchImpl = fetch, idleTimeoutMs = 45000 }) {
  const req = buildRequest(provider, { apiKey, model, system, turns, imageDataUrl, maxTokens, json, stream: true, baseURL, extra, includeUsage: !!onUsage });
  const localCtrl = new AbortController();
  let timedOut = false;
  let idleTimer = null;
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (idleTimeoutMs > 0) {
      idleTimer = setTimeout(() => { timedOut = true; localCtrl.abort(Object.assign(new Error('stream idle timeout'), { name: 'TimeoutError' })); }, idleTimeoutMs);
      if (idleTimer.unref) idleTimer.unref();
    }
  };
  const onOuterAbort = () => localCtrl.abort(signal.reason || Object.assign(new Error('cancelled'), { name: 'AbortError' }));
  if (signal) {
    if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  resetIdle();
  try {
    const post = body => fetchImpl(req.url, { method: 'POST', redirect: 'manual', headers: { ...req.headers, accept: 'text/event-stream' }, body: JSON.stringify(body), signal: localCtrl.signal });
    let res = await post(req.body);
    // Older local servers can reject the schema before producing any text.
    if (req.body.response_format?.type === 'json_schema' && [400,422].includes(res.status)) {
      const detail = (await res.text()).slice(0,300);
      if (!/json_schema|response_format/i.test(detail)) throw errorFor(provider,res.status,detail);
      res = await post({...req.body, response_format:{type:'json_object'}});
    }
    if (res.status >= 300 && res.status < 400) {
      throw errorFor(provider, res.status, 'Refused HTTP redirect from provider endpoint');
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* body not readable */ }
      throw errorFor(provider, res.status, detail);
    }
    const ctype = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
    if (ctype.includes('application/json')) {
      const obj = await res.json();
      const text = extractComplete(kindOf(provider), obj);
      if (text) onToken(text);
      const u = usageFrom(kindOf(provider), obj);
      if (u && onUsage) onUsage(u);
      return text;
    }
    let full = '';
    let usage = { inputTokens: 0, outputTokens: 0 };
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body) {
      resetIdle();
      buf += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        const d = parseSseLine(provider, line);
        if (d) { full += d; onToken(d); }
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (payload && payload !== '[DONE]') {
            try { usage = mergeUsage(usage, usageFrom(kindOf(provider), JSON.parse(payload))); } catch { /* not JSON */ }
          }
        }
      }
    }
    if (onUsage && (usage.inputTokens || usage.outputTokens)) onUsage(usage);
    return full;
  } catch (e) {
    if (timedOut) {
      const err = new Error(provider + ' stream timed out after ' + Math.round(idleTimeoutMs / 1000) + 's of inactivity');
      err.name = 'TimeoutError';
      throw err;
    }
    throw e;
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
}

// ---- tool calling ---------------------------------------------------------
// Neutral history entries: { role: 'user'|'assistant', text }, { role: 'assistant_tool', calls: [{ id, name, args }] }
// and { role: 'tool', id, name, text } (the tool result sent back to the model).
// Gemini rejects unknown JSON-schema keys, so only the portable subset is sent.
function geminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'string' };
  const out = {};
  if (schema.type) out.type = String(schema.type).toUpperCase();
  if (schema.description) out.description = String(schema.description);
  if (Array.isArray(schema.enum)) out.enum = schema.enum.map(String);
  if (schema.items) out.items = geminiSchema(schema.items);
  if (schema.properties) {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) out.properties[k] = geminiSchema(v);
  }
  if (Array.isArray(schema.required)) out.required = schema.required;
  return out;
}

function buildToolRequest(provider, opts) {
  const { apiKey, model, system, history = [], tools = [], maxTokens = 900, baseURL, extra } = opts;
  const kind = kindOf(provider);
  if (!getSpec(provider) && !OLD_BASE[provider]) throw new Error('unknown provider: ' + provider);
  const base = baseOf(provider, baseURL);
  if (!base) throw new Error('no base URL configured for provider: ' + provider);
  const params = (t) => t.parameters || { type: 'object', properties: {} };

  if (kind === 'openai') {
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    for (const m of history) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.text });
      else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.text || '' });
      else if (m.role === 'assistant_tool') messages.push({ role: 'assistant', content: m.text || null, tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })) });
      else if (m.role === 'tool') messages.push({ role: 'tool', tool_call_id: m.id, content: String(m.text || '') });
    }
    const body = { model, messages, max_tokens: maxTokens, stream: false };
    if (tools.length) {
      body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: params(t) } }));
      body.tool_choice = 'auto';
    }
    if (provider === 'nvidia') Object.assign(body, extra || {}, { reasoning_effort: 'none' });
    else if (extra) Object.assign(body, extra);
    const headers = { 'content-type': 'application/json' };
    if (apiKey) headers.authorization = 'Bearer ' + apiKey;
    const spec = getSpec(provider);
    if (spec && spec.headers) Object.assign(headers, spec.headers);
    return { url: base + '/chat/completions', headers, body };
  }

  if (kind === 'anthropic') {
    const messages = [];
    for (const m of history) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.text });
      else if (m.role === 'assistant') messages.push({ role: 'assistant', content: [{ type: 'text', text: m.text || '' }] });
      else if (m.role === 'assistant_tool') messages.push({ role: 'assistant', content: m.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args || {} })) });
      else if (m.role === 'tool') messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.id, content: String(m.text || '') }] });
    }
    const body = { model, max_tokens: Math.max(maxTokens, 512), messages };
    if (system) body.system = [{ type: 'text', text: String(system), cache_control: { type: 'ephemeral' } }];
    if (tools.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: params(t) }));
    return { url: base + '/messages', headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }, body };
  }

  if (kind === 'gemini') {
    const contents = [];
    for (const m of history) {
      if (m.role === 'user') contents.push({ role: 'user', parts: [{ text: m.text }] });
      else if (m.role === 'assistant') contents.push({ role: 'model', parts: [{ text: m.text || '' }] });
      else if (m.role === 'assistant_tool') contents.push({ role: 'model', parts: m.calls.map((c) => ({ functionCall: { name: c.name, args: c.args || {} } })) });
      else if (m.role === 'tool') contents.push({ role: 'user', parts: [{ functionResponse: { name: m.name, response: { result: String(m.text || '') } } }] });
    }
    const body = { contents, generationConfig: { maxOutputTokens: Math.max(maxTokens, 512) } };
    if (system) body.systemInstruction = { parts: [{ text: String(system) }] };
    if (tools.length) body.tools = [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(params(t)) })) }];
    return { url: `${base}/models/${encodeURIComponent(model)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey }, body };
  }
  throw new Error('unknown provider: ' + provider);
}

// Tool calls out of one provider response, in the neutral shape above.
function parseToolResponse(provider, obj) {
  const kind = kindOf(provider);
  if (kind === 'anthropic') {
    const blocks = Array.isArray(obj && obj.content) ? obj.content : [];
    return {
      text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join(''),
      calls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id || ('toolu_' + Math.random().toString(36).slice(2)), name: b.name, args: b.input || {} }))
    };
  }
  if (kind === 'gemini') {
    const parts = (obj && obj.candidates && obj.candidates[0] && obj.candidates[0].content && obj.candidates[0].content.parts) || [];
    return {
      text: parts.filter((p) => typeof p.text === 'string').map((p) => p.text).join(''),
      calls: parts.filter((p) => p.functionCall).map((p, i) => ({ id: 'gem_' + i + '_' + Math.random().toString(36).slice(2, 8), name: p.functionCall.name, args: p.functionCall.args || {} }))
    };
  }
  const msg = (obj && obj.choices && obj.choices[0] && obj.choices[0].message) || {};
  const calls = (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).map((c) => {
    let args = {};
    try { args = JSON.parse((c.function && c.function.arguments) || '{}'); } catch { args = {}; }
    return { id: c.id || ('call_' + Math.random().toString(36).slice(2)), name: c.function && c.function.name, args: args || {} };
  });
  return { text: typeof msg.content === 'string' ? msg.content : '', calls };
}

async function completeWithTools({ provider, apiKey, model, system, history, tools, maxTokens = 900, signal, baseURL, extra, fetchImpl = fetch }) {
  const req = buildToolRequest(provider, { apiKey, model, system, history, tools, maxTokens, baseURL, extra });
  const res = await fetchImpl(req.url, { method: 'POST', redirect: 'manual', headers: req.headers, body: JSON.stringify(req.body), signal });
  if (res.status >= 300 && res.status < 400) throw errorFor(provider, res.status, 'Refused HTTP redirect from provider endpoint');
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch { /* body not readable */ }
    throw errorFor(provider, res.status, detail);
  }
  return parseToolResponse(provider, await res.json());
}

function extractComplete(kind, obj) {
  if (kind === 'anthropic') return (obj.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  if (kind === 'gemini') {
    const parts = obj.candidates && obj.candidates[0] && obj.candidates[0].content && obj.candidates[0].content.parts;
    return Array.isArray(parts) ? parts.map(p => p.text || '').join('') : '';
  }
  return (obj.choices && obj.choices[0] && obj.choices[0].message && obj.choices[0].message.content) || '';
}

async function complete({ provider, apiKey, model, system, turns, imageDataUrl, maxTokens, json, signal, baseURL, extra, fetchImpl = fetch }) {
  const req = buildRequest(provider, { apiKey, model, system, turns, imageDataUrl, maxTokens, json, stream: false, baseURL, extra });
  const res = await fetchImpl(req.url, { method: 'POST', redirect: 'manual', headers: req.headers, body: JSON.stringify(req.body), signal });
  if (res.status >= 300 && res.status < 400) throw errorFor(provider, res.status, 'Refused HTTP redirect from provider endpoint');
  if (!res.ok) throw errorFor(provider, res.status, '');
  const obj = await res.json();
  return extractComplete(kindOf(provider), obj);
}

// ---- health monitor + failover -------------------------------------------
const { createHealth } = require('./provider-health');

// Try adapters in order until one streams. `candidates` is an ordered list of
// adapters { id, label, quality, stream(args) }. Alternatives weaker than
// opts.minQuality are never used, so failover cannot silently downgrade.
async function streamWithFailover(candidates, args, { health = createHealth(), minQuality = 0, onFailover } = {}) {
  const errors = [];
  for (const c of candidates) {
    if ((c.quality || 0) < minQuality) continue;
    if (!health.healthy(c.id)) { errors.push({ id: c.id, skipped: true, reason: health.status(c.id).kind }); continue; }
    let got = false;
    const onToken = (d) => { got = true; if (args.onToken) args.onToken(d); };
    try {
      const text = await c.stream({ ...args, onToken });
      health.recordSuccess(c.id);
      if (errors.length && onFailover) onFailover(errors.slice(), c.id);
      return { text, provider: c.id, failovers: errors.slice() };
    } catch (err) {
      if (err && (err.name === 'AbortError' || (args.signal && args.signal.aborted))) throw err;
      health.recordFailure(c.id, err);
      errors.push({ id: c.id, skipped: false, status: err && err.status, message: String((err && err.message) || err) });
      // If the stream already emitted text, do not restart on another provider (no duplicated partial answer).
      if (got) throw new Error('Stream from ' + c.id + ' broke mid-answer after text was sent');
    }
  }
  const e = new Error('No suitable AI provider is available. ' + errors.map(x => x.id + ': ' + (x.message || x.reason || 'unavailable')).join('; '));
  e.failures = errors;
  throw e;
}

// Config -> ready adapter, using settings and the selected tier.
// Supports old shape { provider, apiKeys, models } and new multi-provider
// settings { providers: { id: { apiKey, baseUrl, model } } }.
function configFor(settings, id) {
  const saved = (settings.providers || {})[id];
  const key = (saved && saved.apiKey) || (settings.apiKeys || {})[id] || '';
  const tier = settings.smart ? 'smart' : 'fast';
  const model = (saved && saved.model) || (((settings.models || {})[id] || {})[tier]) || '';
  const baseURL = (saved && saved.baseUrl) || ((settings.baseURLs || {})[id]) || '';
  return { apiKey: key, model, baseURL };
}

function createLLM({ settings, fetchImpl, provider, model: modelOverride, apiKey: keyOverride }) {
  const id = provider || settings.provider;
  const spec = getSpec(id);
  const conf = configFor(settings, id);
  const apiKey = keyOverride !== undefined ? keyOverride : conf.apiKey;
  const model = modelOverride !== undefined ? modelOverride : conf.model;
  const baseURL = conf.baseURL;
  const needsKey = spec ? spec.requiresKey : true;
  return {
    id, provider: id, model,
    ready: (!!apiKey || !needsKey) && !!model && !!(baseURL || (spec && spec.baseUrl) || OLD_BASE[id]),
    stream: (args) => stream({ provider: id, apiKey, model, fetchImpl, baseURL: baseURL || args.baseURL, ...args }),
    complete: (args) => complete({ provider: id, apiKey, model, fetchImpl, baseURL: baseURL || args.baseURL, ...args })
  };
}

module.exports = { buildRequest, parseSseLine, stream, complete, createLLM, createHealth, streamWithFailover, stripDataUrl, kindOf, configFor, usageFrom, OLD_BASE, buildToolRequest, parseToolResponse, completeWithTools, geminiSchema };
