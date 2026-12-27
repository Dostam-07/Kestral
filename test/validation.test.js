'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { validateProvider, discoverModels, classifyHttp, parseModels, rankModels, isChatCapable } = require('../src/validation');

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}/v1`, close: () => { s.closeAllConnections?.(); s.close(); } }));
  });
}

function jsonHandler({ models = [{ id: 'gpt-4o-mini' }], status = 200, auth = 'k', probeStatus = 200, probeBody = { choices: [{ message: { content: 'ok' } }] }, listBody } = {}) {
  const seen = [];
  return { seen, handler: (req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '' });
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(status, { 'content-type': 'application/json' });
      if (listBody !== undefined) return res.end(typeof listBody === 'string' ? listBody : JSON.stringify(listBody));
      if (status !== 200) return res.end(JSON.stringify({ error: { message: auth === 'k' ? 'Incorrect API key provided' : 'quota exceeded' } }));
      return res.end(JSON.stringify({ data: models }));
    }
    req.resume();
    req.on('end', () => {
      res.writeHead(probeStatus, { 'content-type': 'application/json' });
      res.end(JSON.stringify(probeBody));
    });
  } };
}

test('valid key: models listed, minimal inference succeeds', async () => {
  const { seen, handler } = jsonHandler();
  const srv = await server(handler);
  const r = await validateProvider({ provider: 'openai', apiKey: 'sk-good', baseUrl: srv.url });
  srv.close();
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'ok');
  assert.equal(r.stage, 'list');
  assert.equal(r.probe, true);
  assert.equal(r.model, 'gpt-4o-mini');
  assert.equal(r.models.length, 1);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].auth, 'Bearer sk-good');
  assert.match(seen[0].url, /\/v1\/models$/);
  assert.match(seen[1].url, /\/v1\/chat\/completions$/);
});

test('invalid key -> invalid_key, no probe sent', async () => {
  const { seen, handler } = jsonHandler({ status: 401 });
  const srv = await server(handler);
  const r = await validateProvider({ provider: 'openai', apiKey: 'sk-bad', baseUrl: srv.url });
  srv.close();
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'invalid_key');
  assert.equal(seen.length, 1);
  assert.match(r.message, /rejected/);
});

test('quota vs rate limit are distinguished on 429', async () => {
  assert.equal(classifyHttp(429, '{"error":{"message":"You exceeded your current quota"}}', 'list'), 'quota');
  assert.equal(classifyHttp(429, '{"error":{"message":"Rate limit reached"}}', 'list'), 'rate_limit');
  assert.equal(classifyHttp(403, 'insufficient permissions', 'list'), 'forbidden');
  assert.equal(classifyHttp(403, 'billing quota', 'list'), 'quota');
  assert.equal(classifyHttp(404, 'not found', 'list'), 'bad_endpoint');
  assert.equal(classifyHttp(404, 'not found', 'probe'), 'model_unavailable');
  assert.equal(classifyHttp(503, '', 'list'), 'provider_down');
});

test('model not offered by provider -> model_unavailable', async () => {
  const { handler } = jsonHandler({ models: [{ id: 'gpt-4o-mini' }] });
  const srv = await server(handler);
  const r = await validateProvider({ provider: 'openai', apiKey: 'k', baseUrl: srv.url, model: 'does-not-exist' });
  srv.close();
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'model_unavailable');
  assert.equal(r.stage, 'probe');
  assert.match(r.message, /gpt-4o-mini/);
});

test('probe failure is reported separately from model listing', async () => {
  const { handler } = jsonHandler({ probeStatus: 500 });
  const srv = await server(handler);
  const r = await validateProvider({ provider: 'openai', apiKey: 'k', baseUrl: srv.url });
  srv.close();
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'provider_down');
  assert.equal(r.stage, 'probe');
  assert.equal(r.models.length, 1);
});

test('non-JSON endpoint -> bad_endpoint', async () => {
  const { handler } = jsonHandler({ listBody: '<html>hello</html>' });
  const srv = await server(handler);
  const r = await validateProvider({ provider: 'openai', apiKey: 'k', baseUrl: srv.url });
  srv.close();
  assert.equal(r.kind, 'bad_endpoint');
});

test('unreachable local server -> local_offline; remote -> network; missing key -> invalid_key at config stage', async () => {
  const srv = await server(jsonHandler().handler);
  const url = srv.url;
  srv.close();
  const r = await validateProvider({ provider: 'ollama', baseUrl: url });
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'local_offline');
  const remote = await validateProvider({ provider: 'openai', apiKey: 'sk-test-key-123', baseUrl: 'https://127.0.0.1:9/v1' });
  assert.equal(remote.ok, false);
  assert.ok(['network', 'local_offline', 'timeout'].includes(remote.kind));
  const noKey = await validateProvider({ provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' });
  assert.equal(noKey.kind, 'invalid_key');
  assert.equal(noKey.stage, 'config');
});

test('local provider without key validates through OpenAI-compatible shape', async () => {
  const { seen, handler } = jsonHandler({ models: [{ id: 'qwen2.5:7b' }] });
  const srv = await server(handler);
  const r = await validateProvider({ provider: 'ollama', baseUrl: srv.url, model: 'qwen2.5:7b' });
  srv.close();
  assert.equal(r.ok, true);
  assert.equal(r.model, 'qwen2.5:7b');
  assert.equal(seen[0].auth, '');
});

test('discoverModels lists without probe', async () => {
  const { seen, handler } = jsonHandler({ models: [{ id: 'a' }, { id: 'b' }] });
  const srv = await server(handler);
  const r = await discoverModels({ provider: 'ollama', baseUrl: srv.url });
  srv.close();
  assert.equal(r.ok, true);
  assert.equal(r.models.length, 2);
  assert.equal(seen.length, 1);
});

test('parseModels handles openai, gemini and anthropic shapes', () => {
  assert.deepEqual(parseModels('openai', { data: [{ id: 'x' }] }).map(m => m.id), ['x']);
  assert.deepEqual(parseModels('gemini', { models: [{ name: 'models/gemini-2.5-flash', displayName: 'Flash' }] }).map(m => m.id), ['gemini-2.5-flash']);
  assert.deepEqual(parseModels('anthropic', { data: [{ id: 'claude-haiku-4-5', display_name: 'Haiku' }] }).map(m => m.id), ['claude-haiku-4-5']);
});

test('anthropic and gemini protocols use their own auth headers', async () => {
  const seen = [];
  const srv = await server((req, res) => {
    seen.push({ url: req.url, key: req.headers['x-api-key'] || req.headers['x-goog-api-key'] || '' });
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'm' }] })); }
    req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], candidates: [{ content: { parts: [{ text: 'ok' }] } }] })); });
  });
  const a = await validateProvider({ provider: 'anthropic', apiKey: 'ak', baseUrl: srv.url, probe: false });
  const g = await validateProvider({ provider: 'gemini', apiKey: 'gk', baseUrl: srv.url, probe: false });
  srv.close();
  assert.equal(a.ok, true);
  assert.equal(g.ok, true);
  assert.equal(seen[0].key, 'ak');
  assert.equal(seen[1].key, 'gk');
});

test('gemini filters non-chat models, ranks fast strong models first, and auto-picks best available', async () => {
  const models = [
    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/imagen-3.0-generate-002', supportedGenerationMethods: ['predict'] },
    { name: 'models/gemini-2.5-flash-exp-thinking', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1000000 },
    { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1048576 },
    { name: 'models/gemini-2.5-flash-lite-preview', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1048576 }
  ];
  const parsed = parseModels('gemini', { models });
  const ranked = rankModels(parsed, { kind: 'gemini', local: false });
  assert.equal(isChatCapable(parsed[0], 'gemini'), false);
  assert.equal(isChatCapable(parsed[1], 'gemini'), false);
  assert.equal(ranked[0].id, 'gemini-2.0-flash');
  assert.equal(ranked[0].recommended, true);

  // Even though hardcoded default gemini-2.5-flash is absent, validation auto-picks gemini-2.0-flash!
  const probed = [];
  const srv = await server((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ models }));
    }
    probed.push(req.url);
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'pong' }] } }] }));
    });
  });
  const r = await validateProvider({ provider: 'gemini', apiKey: 'AIzaTestKey123456', baseUrl: srv.url });
  srv.close();
  assert.equal(r.ok, true);
  assert.equal(r.model, 'gemini-2.0-flash');
  assert.equal(r.autoSelected, true);
  assert.equal(probed.length, 1);
  assert.match(probed[0], /gemini-2\.0-flash/);
});

test('auto-selection falls back to next ranked model when first probe fails with 429/404', async () => {
  const seenModels = [];
  const srv = await server((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        models: [
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1048576 },
          { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1048576 }
        ]
      }));
    }
    const m = /models\/([^:]+):/.exec(req.url);
    const id = m ? decodeURIComponent(m[1]) : '';
    seenModels.push(id);
    req.resume();
    req.on('end', () => {
      if (id === 'gemini-2.5-flash') {
        res.writeHead(404, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'model not found' } }));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    });
  });
  const r = await validateProvider({ provider: 'gemini', apiKey: 'AIzaTestKey123456', baseUrl: srv.url });
  srv.close();
  assert.equal(r.ok, true);
  assert.equal(r.model, 'gemini-2.0-flash');
  assert.deepEqual(seenModels, ['gemini-2.5-flash', 'gemini-2.0-flash']);
});

test('showBaseUrl is true exclusively for freellmapi and custom, and accepts localhost endpoints', () => {
  const { SPECS, PROVIDER_IDS, normalizeBaseUrl } = require('../src/providers');
  for (const id of PROVIDER_IDS) {
    assert.equal(!!SPECS[id].showBaseUrl, id === 'freellmapi' || id === 'custom', 'unexpected showBaseUrl for ' + id);
  }
  assert.equal(normalizeBaseUrl('http://localhost:3001/v1'), 'http://localhost:3001/v1');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:31415/v1/'), 'http://127.0.0.1:31415/v1');
});

test('discoverModels rotates to extra key on 401 without exposing raw keys', async () => {
  const seenAuth = [];
  const srv = await server((req, res) => {
    seenAuth.push(req.headers.authorization || '');
    if (req.headers.authorization === 'Bearer sk-expired') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'expired key' } }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini', context_length: 128000 }] }));
  });
  const r = await discoverModels({ provider: 'openai', apiKeys: ['sk-expired', 'sk-valid'], baseUrl: srv.url });
  srv.close();
  assert.equal(r.ok, true);
  assert.equal(r.usedKeyIndex, 1);
  assert.equal(seenAuth.length, 2);
  assert.ok(!JSON.stringify(r).includes('sk-expired') && !JSON.stringify(r).includes('sk-valid'));
});

test('budget-aware ranking and routing honor deadlineMs, token budgets, and budget-capped fallback', () => {
  const { route } = require('../src/routing');
  const models = [
    { id: 'gemini-2.5-pro', contextWindow: 1000000, maxOutputTokens: 8192 },
    { id: 'gemini-2.5-flash', contextWindow: 1000000, maxOutputTokens: 65536 },
    { id: 'small-fast-mini', contextWindow: 16000, maxOutputTokens: 2048 }
  ];
  // Tight deadline favors fast flash model over pro.
  const tight = rankModels(models, { kind: 'gemini', deadlineMs: 3000 });
  assert.equal(tight[0].id, 'gemini-2.5-flash');
  assert.equal(tight[0].selectionReason, 'auto-selected');

  // High output token requirement disqualifies 2048 & 8192 capped models.
  const bigOut = rankModels(models, { kind: 'gemini', maxInputTokens: 10000, maxOutputTokens: 32000 });
  assert.equal(bigOut.length, 1);
  assert.equal(bigOut[0].id, 'gemini-2.5-flash');
  assert.equal(bigOut[0].budgetCapped, false);

  // Impossible token requirement falls back to largest context marked budget-capped.
  const capped = rankModels(models, { kind: 'gemini', maxInputTokens: 5000000, maxOutputTokens: 1000 });
  assert.equal(capped[0].budgetCapped, true);
  assert.equal(capped[0].selectionReason, 'budget-capped');

  // Router integrates deadlineMs + token budget + selectionReason.
  const routed = route({
    providers: [{ id: 'gemini', local: false, models }],
    mode: 'auto',
    deadlineMs: 3000,
    maxInputTokens: 20000,
    maxOutputTokens: 16000
  });
  assert.equal(routed.model, 'gemini-2.5-flash');
  assert.equal(routed.selectionReason, 'auto-selected');

  const routedCap = route({
    providers: [{ id: 'gemini', local: false, models }],
    mode: 'auto',
    maxInputTokens: 5000000,
    maxOutputTokens: 1000
  });
  assert.equal(routedCap.selectionReason, 'budget-capped');
  assert.ok(routedCap.warning);
});

test('light probe respects maxTokens and verified thinkingConfig per Gemini family', () => {
  const { buildRequest } = require('../src/llm');
  const g25f = buildRequest('gemini', { apiKey: 'k', model: 'gemini-2.5-flash', turns: [{ role: 'user', text: 'ping' }], maxTokens: 16, stream: false, probe: true });
  assert.equal(g25f.body.generationConfig.maxOutputTokens, 16);
  assert.deepEqual(g25f.body.generationConfig.thinkingConfig, { thinkingBudget: 0 });

  const g25p = buildRequest('gemini', { apiKey: 'k', model: 'gemini-2.5-pro', turns: [{ role: 'user', text: 'ping' }], maxTokens: 16, stream: false, probe: true });
  assert.equal(g25p.body.generationConfig.maxOutputTokens, 16);
  assert.deepEqual(g25p.body.generationConfig.thinkingConfig, { thinkingBudget: 128 });

  const g3f = buildRequest('gemini', { apiKey: 'k', model: 'gemini-3.6-flash', turns: [{ role: 'user', text: 'ping' }], maxTokens: 16, stream: false, probe: true });
  assert.equal(g3f.body.generationConfig.maxOutputTokens, 16);
  assert.deepEqual(g3f.body.generationConfig.thinkingConfig, { thinkingLevel: 'minimal' });

  // Normal non-probe chat keeps floor of 1024 output tokens.
  const chatReq = buildRequest('gemini', { apiKey: 'k', model: 'gemini-2.5-flash', turns: [{ role: 'user', text: 'hi' }], maxTokens: 16, stream: true });
  assert.equal(chatReq.body.generationConfig.maxOutputTokens, 1024);
  assert.equal(chatReq.body.generationConfig.thinkingConfig, undefined);
});

test('slow probe retries once and succeeds; persistent timeout offers faster model without silent switch', async () => {
  const logs = [];
  let calls = 0;
  const slowSrv = await server((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        models: [
          { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }
        ]
      }));
    }
    calls++;
    req.resume();
    req.on('end', () => {
      if (calls === 1) {
        setTimeout(() => { try { res.writeHead(200); res.end('{}'); } catch {} }, 1600);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    });
  });
  const slowRes = await validateProvider(
    { provider: 'gemini', apiKey: 'AIzaSecretNeverLog', baseUrl: slowSrv.url, model: 'gemini-2.5-pro' },
    { probeTimeoutMs: 1100, maxRetries: 1, log: (m) => logs.push(m) }
  );
  slowSrv.close();
  assert.equal(slowRes.ok, true);
  assert.equal(slowRes.model, 'gemini-2.5-pro');
  assert.equal(slowRes.attempt, 2);
  assert.ok(logs.every((l) => !l.includes('AIzaSecretNeverLog')));

  // Persistent timeout on pinned model: MUST NOT silently switch, MUST offer faster alternative & allow Unverified save.
  const timeoutSrv = await server((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        models: [
          { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }
        ]
      }));
    }
    req.resume();
    // Hang until abort.
  });
  const toRes = await validateProvider(
    { provider: 'gemini', apiKey: 'AIzaSecretNeverLog', baseUrl: timeoutSrv.url, model: 'gemini-2.5-pro' },
    { probeTimeoutMs: 1000, maxRetries: 1, log: (m) => logs.push(m) }
  );
  timeoutSrv.close();
  assert.equal(toRes.ok, false);
  assert.equal(toRes.kind, 'timeout');
  assert.equal(toRes.stage, 'probe');
  assert.equal(toRes.model, 'gemini-2.5-pro');
  assert.equal(toRes.attempt, 2);
  assert.equal(toRes.suggestedFasterModel, 'gemini-2.5-flash');
  assert.equal(toRes.canSaveUnverified, true);
  assert.ok(Number.isFinite(toRes.elapsedMs) && toRes.elapsedMs >= 1900);
});

test('offline network failure marks canSaveUnverified; invalid key strictly forbids Unverified save', async () => {
  const closed = await server((req, res) => res.end(''));
  const deadUrl = closed.url;
  closed.close();
  const off = await validateProvider({ provider: 'openai', apiKey: 'sk-test-offline-123', baseUrl: deadUrl }, { maxRetries: 0, log: () => {} });
  assert.equal(off.ok, false);
  assert.equal(off.stage, 'list');
  assert.ok(['network', 'local_offline', 'timeout'].includes(off.kind));

  const badKeySrv = await server((req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
  });
  const bad = await validateProvider({ provider: 'gemini', apiKey: 'AIzaBadKey123456', baseUrl: badKeySrv.url }, { log: () => {} });
  badKeySrv.close();
  assert.equal(bad.ok, false);
  assert.equal(bad.kind, 'invalid_key');
  assert.ok(!bad.canSaveUnverified);
});

test('Gemini cannot verify embeddings, empty responses or a different pinned model', async () => {
  assert.deepEqual(rankModels([{ id:'embedding-001' }], { kind:'gemini' }), []);
  const opts = { provider:'gemini', apiKey:'fixture', model:'models/gemini-2.5-pro' };
  const probe = answer => validateProvider(opts, { fetchImpl: async url => Response.json(
    url.includes('generateContent') ? answer : { models:[{ name: opts.model, supportedGenerationMethods:['generateContent'] }] }
  ) });
  assert.equal((await probe({})).inferenceVerified, false);
  const r = await probe({ candidates:[{ content:{ parts:[{text:'pong'}] } }] });
  assert.equal(r.inferenceVerified, true);
  assert.equal(r.model, 'gemini-2.5-pro');
  const settings = { models:{ gemini:{ smart:r.model } } };
  require('../src/store').retireDeadModels(settings);
  assert.equal(settings.models.gemini.smart, r.model);
});
