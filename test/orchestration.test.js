'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const initSqlJs = require('sql.js');
const { classifyTask } = require('../src/taskclassifier');
const { route, fallbacksFor } = require('../src/routing');
const { classifyModel, estimateCost, normalizePricing } = require('../src/models');
const { buildContext, summarize } = require('../src/context');
const { createUsage } = require('../src/usage');
const { createCatalog } = require('../src/discovery');
const { createHealth } = require('../src/health');
const { recommend } = require('../src/hardware');
const { resolveConfig, SPECS, keyHint } = require('../src/providers');
const { validateProvider, parseModels } = require('../src/validation');
const { createDb } = require('../src/db');
const { createMemory } = require('../src/memory');
const { createChat } = require('../src/chat');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-orch-'));

// ---------- task classification ----------
test('classifyTask separates coding, debugging, vision, ui, structured, research and long-context tasks', () => {
  assert.equal(classifyTask('write a python function to sort a list').kind, 'coding');
  const dbg = classifyTask('the app crashes with a stack trace, why does it fail');
  assert.equal(dbg.kind, 'debugging');
  assert.ok(dbg.needs.includes('reasoning') && dbg.needs.includes('coding'));
  const img = classifyTask('what is on my screen in this screenshot');
  assert.equal(img.kind, 'vision');
  assert.ok(img.needs.includes('vision'));
  assert.equal(classifyTask('review this dialog layout and button order').kind, 'ui');
  assert.equal(classifyTask('extract fields as json schema').kind, 'structured');
  assert.equal(classifyTask('research the literature and cite sources').kind, 'research');
  assert.equal(classifyTask('hello').kind, 'general');
  const long = classifyTask('summarise the entire codebase');
  assert.equal(long.longContext, true);
  assert.ok(long.needs.includes('long_context'));
});

// ---------- routing engine ----------
const cloudPool = [
  { id: 'openai', label: 'OpenAI', local: false, configuredModel: 'gpt-4o-mini', models: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4o' }, { id: 'gpt-4.1' }] },
  { id: 'ollama', label: 'Ollama', local: true, configuredModel: 'gemma:2b', models: [{ id: 'gemma:2b' }, { id: 'qwen2.5:7b' }] }
];

test('route picks the strongest discovered model regardless of provider count', () => {
  const r = route({ providers: cloudPool, mode: 'auto', task: 'hello' });
  assert.equal(r.model, 'gpt-4.1');
  assert.equal(r.provider, 'openai');
  assert.ok(r.quality >= 4);
  assert.match(r.reason, /automatic/);
});

test('route respects capability needs: vision task needs a vision model', () => {
  const pool = [{ id: 'p', local: false, models: [{ id: 'text-only-model' }, { id: 'gpt-4o' }] }];
  const r = route({ providers: pool, mode: 'auto', task: 'describe this screenshot image' });
  assert.equal(r.model, 'gpt-4o');
  assert.equal(r.capabilities.vision, true);
});

test('route local_only never leaves the machine; manual keeps explicit choice', () => {
  const local = route({ providers: cloudPool, mode: 'local_only', task: 'hello' });
  assert.equal(local.local, true);
  assert.equal(local.provider, 'ollama');
  assert.equal(local.model, 'qwen2.5:7b');
  const manual = route({ providers: [{ ...cloudPool[0], manual: true, configuredModel: 'gpt-4o-mini' }, cloudPool[1]], mode: 'manual', task: 'hello' });
  assert.equal(manual.model, 'gpt-4o-mini');
  assert.equal(manual.provider, 'openai');
});

test('route spending limit excludes a provider at its limit and fails clearly when all are at the limit', () => {
  const usage = { openai: { todayUsd: 5 } };
  const r = route({ providers: cloudPool, mode: 'auto', task: 'hello', usage, spendingLimitUsd: 1 });
  assert.equal(r.provider, 'ollama');
  const blocked = route({ providers: [cloudPool[0]], mode: 'auto', task: 'hello', usage, spendingLimitUsd: 1 });
  assert.ok(blocked.error && /spending limit/i.test(blocked.error));
});

test('fallbacksFor returns only models of the same or higher quality that meet the task needs', () => {
  const fb = fallbacksFor({ provider: 'openai', model: 'gpt-4o', quality: 4 }, cloudPool, { token: 'hello', mode: 'auto' });
  assert.ok(fb.some((x) => x.model === 'gpt-4.1'));
  assert.ok(!fb.some((x) => x.model === 'gpt-4o-mini' || x.model === 'gemma:2b'));
  const fbLocal = fallbacksFor({ provider: 'ollama', model: 'qwen2.5:7b', quality: 3 }, cloudPool, { token: 'hello', mode: 'local_only' });
  assert.ok(fbLocal.every((x) => x.provider === 'ollama'));

  const fbOneDown = fallbacksFor({ provider: 'gemini', model: 'gemini-2.5-pro', quality: 5 }, [
    { id: 'gemini', label: 'Gemini', local: false, configuredModel: 'gemini-2.5-pro', models: [{ id: 'gemini-2.5-pro' }, { id: 'gemini-3.1-pro-preview' }, { id: 'gemini-3.8-flash' }] }
  ], { token: 'hello', mode: 'auto', includeOneTierDown: true });
  assert.ok(fbOneDown.some((x) => x.model === 'gemini-3.8-flash'), 'expected one-tier-down flash fallback');
  assert.equal(fbOneDown[0].model, 'gemini-3.1-pro-preview');
});

test('chat.ask fails over from 404/429 pro models to available flash model automatically', async () => {
  const { createChat } = require('../src/chat');
  const { createHealth } = require('../src/llm');
  const messages = [];
  const fakeDb = {
    sessions: () => [{ id: 1 }],
    startSession: () => 1,
    messages: () => messages,
    addMessage: (_sid, channel, text) => messages.push({ channel, text })
  };
  const fakeStore = {
    get: () => ({
      provider: 'gemini',
      modelMode: 'auto',
      autoFallback: true,
      providers: {
        gemini: {
          apiKey: 'AIzaTestKey1234567890',
          model: 'gemini-2.5-pro',
          fallbackModels: ['gemini-3.1-pro-preview', 'gemini-3.8-flash']
        }
      }
    })
  };
  const tried = [];
  const fakeFetch = async (url) => {
    const m = /models\/([^:]+):/.exec(String(url));
    const model = m ? decodeURIComponent(m[1]) : 'unknown';
    tried.push(model);
    if (model === 'gemini-2.5-pro') {
      return { ok: false, status: 404, headers: new Map(), text: async () => 'model deprecated' };
    }
    if (model === 'gemini-3.1-pro-preview') {
      return { ok: false, status: 429, headers: new Map(), text: async () => 'quota exceeded' };
    }
    return {
      ok: true, status: 200, headers: new Map([['content-type', 'application/json']]),
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Hello from Flash!' }] } }] })
    };
  };
  const health = createHealth();
  const chat = createChat({ store: fakeStore, db: fakeDb, memory: null, fetchImpl: fakeFetch, health });
  const routes = [];
  const ans = await chat.ask('Hi there', { onRoute: (r) => routes.push(r) });
  assert.equal(ans, 'Hello from Flash!');
  assert.ok(tried.includes('gemini-2.5-pro'));
  assert.ok(tried.includes('gemini-3.1-pro-preview'));
  assert.ok(tried.includes('gemini-3.8-flash'));
  assert.equal(health.status('gemini:gemini-2.5-pro').kind, 'unavailable');
  assert.equal(health.status('gemini:gemini-3.1-pro-preview').kind, 'quota');
  assert.equal(routes[routes.length - 1].model, 'gemini-3.8-flash');
});

// ---------- capability registry and pricing ----------
test('capability registry does not invent pricing; OpenRouter pricing is parsed from metadata', () => {
  const plain = classifyModel('gpt-4o', { local: false });
  assert.equal(plain.pricing, null);
  assert.equal(plain.vision, true);
  const priced = classifyModel('openai/gpt-4o', { local: false, contextWindow: 128000, pricing: normalizePricing({ prompt: '0.0000025', completion: '0.00001' }) });
  assert.deepEqual(priced.pricing, { inputPer1M: 2.5, outputPer1M: 10 });
  assert.equal(estimateCost(priced, { inputTokens: 1000, outputTokens: 500 }), 0.0075);
  assert.equal(estimateCost(plain, { inputTokens: 1000, outputTokens: 500 }), null);
  assert.equal(normalizePricing({ prompt: 'x' }), null);
});

// ---------- context management ----------
test('context compresses older messages into a summary that keeps user decisions and retrieves relevant history', () => {
  const history = [];
  for (let i = 0; i < 14; i++) history.push({ role: i % 2 ? 'assistant' : 'user', content: (i % 2 ? 'Done. ' : 'Decision: use SQLite for storage. ') + 'message ' + i });
  history[1] = { role: 'assistant', content: 'The migration endpoint is /api/migrate and uses port 8081.' };
  const out = buildContext({ summary: '', history, query: 'which port does the migration endpoint use?', budgetTokens: 1200, keepRecent: 6 });
  assert.equal(out.compressed, true);
  assert.ok(out.newlySummarized > 0);
  assert.match(out.summary, /#covered:\d+/);
  assert.match(out.summary, /Decision: use SQLite/);
  assert.ok(out.messages.length <= 6 + 6);
  assert.ok(out.estTokens <= 1600);
  const summary = summarize([{ role: 'user', content: 'Always answer in French. More text.' }]);
  assert.match(summary, /Always answer in French/);
});

test('context summary is incremental: already covered messages are not summarised twice', () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'note ' + i }));
  const first = buildContext({ summary: '', history, query: '', budgetTokens: 800, keepRecent: 4 });
  const second = buildContext({ summary: first.summary, history: [...history, { role: 'user', content: 'note 12' }], query: '', budgetTokens: 800, keepRecent: 4 });
  assert.equal(second.newlySummarized, 1);
});

// ---------- usage ledger ----------
test('usage ledger records tokens per provider, estimates cost only with pricing, and tracks the day', async () => {
  const SQL = await initSqlJs();
  const db = createDb({ SQL, dir: tmp() });
  const usage = createUsage({ db });
  usage.record({ provider: 'openai', model: 'gpt-4o', inputTokens: 1000, outputTokens: 1000, pricing: { inputPer1M: 2.5, outputPer1M: 10 } });
  usage.record({ provider: 'ollama', model: 'qwen2.5:7b', inputTokens: 500, outputTokens: 700, pricing: null });
  usage.record({ provider: 'openai', model: 'gpt-4o', inputTokens: 10, outputTokens: 10, pricing: null });
  const sum = usage.summary();
  assert.equal(sum.byProvider.openai.requests, 2);
  assert.equal(sum.byProvider.openai.costUnknown, 1);
  assert.equal(sum.byProvider.openai.costUsd, 0.0125);
  assert.equal(sum.byProvider.openai.todayUsd, 0.0125);
  assert.equal(sum.byProvider.ollama.costUnknown, 1);
  assert.equal(sum.total.requests, 3);
  assert.equal(usage.recent(2).length, 2);
  db.close();
});

// ---------- discovery cache ----------
test('model discovery cache stores provider-reported models with timestamp and staleness', () => {
  const file = path.join(tmp(), 'models-cache.json');
  let t = 1000;
  const cat = createCatalog({ file, now: () => t, ttlMs: 500 });
  assert.equal(cat.stale('openai'), true);
  cat.set('openai', [{ id: 'gpt-4o', contextWindow: 128000, pricing: { inputPer1M: 2.5, outputPer1M: 10 } }]);
  assert.equal(cat.stale('openai'), false);
  const again = createCatalog({ file, now: () => t + 10, ttlMs: 500 });
  assert.equal(again.get('openai').models[0].contextWindow, 128000);
  t = 2000;
  assert.equal(again.stale('openai'), true);
  again.remove('openai');
  assert.equal(createCatalog({ file }).get('openai'), null);
});

// ---------- health monitor ----------
test('health monitor uses a cached list-only probe and re-checks when stale or forced', async () => {
  let calls = 0;
  let t = 0;
  const h = createHealth({ ttlMs: 100, now: () => t, probe: async () => { calls++; return { ok: true, models: [{ id: 'a' }], latencyMs: 5 }; } });
  const cfg = { id: 'openai', apiKey: 'k' };
  const r1 = await h.check(cfg);
  assert.equal(r1.checked, true);
  const r2 = await h.check(cfg);
  assert.equal(r2.cached, true);
  assert.equal(calls, 1);
  t = 500;
  const r3 = await h.check(cfg);
  assert.equal(r3.checked, true);
  assert.equal(calls, 2);
  await h.check(cfg, { force: true });
  assert.equal(calls, 3);
  h.record('ollama', { ok: false, kind: 'local_offline' });
  assert.equal(h.report().find((x) => x.provider === 'ollama').label, 'local inference server offline');
});

// ---------- hardware recommendations ----------
test('local hardware recommendations scale with VRAM and always offer a CPU option; nothing is downloaded', () => {
  const gpu = recommend({ gpus: [{ name: 'x', vramMb: 16384, backend: 'cuda' }], totalRamMb: 32768 });
  assert.ok(gpu.some((r) => r.target === 'gpu' && /14b|32b|70b/.test(r.suggested)));
  assert.ok(gpu.some((r) => r.target === 'cpu'));
  const cpuOnly = recommend({ gpus: [], totalRamMb: 8192 });
  assert.equal(cpuOnly.length, 1);
  assert.equal(cpuOnly[0].target, 'cpu');
});

// ---------- provider config: multiple keys, FreeLLMAPI ----------
test('providers support extra keys, FreeLLMAPI requires a key and a configurable endpoint, hints are masked', () => {
  const c = resolveConfig('openai', { apiKey: 'sk-main-key-1234', extraKeys: ['sk-extra-key-5678', 'sk-main-key-1234', ''] });
  assert.deepEqual(c.apiKeys, ['sk-main-key-1234', 'sk-extra-key-5678']);
  assert.equal(SPECS.freellmapi.requiresKey, true);
  assert.equal(SPECS.freellmapi.baseUrl, '');
  assert.equal(keyHint('sk-main-key-1234'), '…1234');
  assert.equal(keyHint(''), '');
});

// ---------- validation details ----------
test('validation distinguishes key_expired, billing_required, forbidden; list-only never claims inference', async () => {
  const mk = (status, body) => new Promise((resolve) => {
    const s = http.createServer((req, res) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); });
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}/v1` }));
  });
  const r1 = await mk(401, { error: { message: 'This API key was revoked' } });
  assert.equal((await validateProvider({ provider: 'custom', apiKey: 'k', baseUrl: r1.url })).kind, 'key_expired');
  const r2 = await mk(402, { error: { message: 'Billing required' } });
  assert.equal((await validateProvider({ provider: 'custom', apiKey: 'k', baseUrl: r2.url })).kind, 'billing_required');
  const r3 = await mk(403, { error: { message: 'Insufficient permissions for this model' } });
  assert.equal((await validateProvider({ provider: 'custom', apiKey: 'k', baseUrl: r3.url })).kind, 'forbidden');
  const r4 = await mk(503, { error: { message: 'overloaded' } });
  const down = await validateProvider({ provider: 'custom', apiKey: 'k', baseUrl: r4.url });
  assert.equal(down.kind, 'provider_down');
  assert.equal(down.inferenceVerified, false);
  for (const r of [r1, r2, r3, r4]) { r.s.closeAllConnections?.(); r.s.close(); }

  // list-only: ok but inferenceVerified false and the message says so; rate-limit headers are reported
  const seen = [];
  const s = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization || '' });
    res.writeHead(200, { 'content-type': 'application/json', 'x-ratelimit-limit-requests': '60', 'x-ratelimit-remaining-requests': '59' });
    res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}/v1`;
  const only = await validateProvider({ provider: 'openai', apiKey: 'sk-test-key-abcd', baseUrl: url, probe: false });
  assert.equal(only.ok, true);
  assert.equal(only.inferenceVerified, false);
  assert.match(only.message, /inference not checked/);
  assert.equal(only.limits.limitRequests, 60);
  assert.equal(only.format.checked, true);
  assert.equal(only.format.ok, true);
  assert.equal(seen.length, 1);
  const badFormat = await validateProvider({ provider: 'openai', apiKey: 'not-a-key', baseUrl: url, probe: false });
  assert.equal(badFormat.ok, true);
  assert.equal(badFormat.format.checked, true);
  assert.equal(badFormat.format.ok, false);
  s.closeAllConnections?.(); s.close();
});

test('parseModels keeps provider-reported pricing, context and output limits (OpenRouter shape)', () => {
  const models = parseModels('openai', { data: [{ id: 'openai/gpt-4o', name: 'GPT-4o', context_length: 128000, pricing: { prompt: '0.0000025', completion: '0.00001' }, top_provider: { max_completion_tokens: 16384 }, architecture: { modality: ['text', 'image'] } }] });
  assert.equal(models[0].id, 'openai/gpt-4o');
  assert.equal(models[0].contextWindow, 128000);
  assert.equal(models[0].maxOutputTokens, 16384);
  assert.deepEqual(models[0].pricing, { inputPer1M: 2.5, outputPer1M: 10 });
  assert.deepEqual(models[0].architecture.modality, ['text', 'image']);
});

// ---------- chat orchestration ----------
function sseServer(handler) {
  return new Promise((resolve) => {
    const calls = [];
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : null;
        calls.push({ url: req.url, headers: req.headers, body });
        handler(req, res, body, calls);
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, calls, url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections?.(); s.close(); } }));
  });
}
function okStream(res, text, usage) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + '\n\n');
  if (usage) res.write('data: ' + JSON.stringify({ choices: [], usage }) + '\n\n');
  res.end('data: [DONE]\n\n');
}

test('chat routes across discovered models, records provider usage, keeps manual choice, and prevents downgrade on failover', async () => {
  const SQL = await initSqlJs();
  const db = createDb({ SQL, dir: tmp() });
  const memory = createMemory({ dir: tmp() });
  const catalog = createCatalog({ file: path.join(tmp(), 'cache.json') });
  const usage = createUsage({ db });
  const good = await sseServer((req, res) => okStream(res, 'Answer from good.', { prompt_tokens: 21, completion_tokens: 4 }));
  const broken = await sseServer((req, res) => { res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'overloaded' } })); });
  const settings = {
    provider: 'openai', smart: false, modelMode: 'auto', autoFallback: true, contextBudget: 4000, spendingLimitUsd: 0,
    providers: {
      openai: { apiKey: 'sk-aaaaaaaa', baseUrl: good.url + '/v1', model: 'gpt-4o-mini', enabled: true },
      nvidia: { apiKey: 'nvapi-aaaaaaaa', baseUrl: broken.url + '/v1', model: 'gpt-4o', enabled: true }
    }
  };
  // discovered lists: two models on openai, one on nvidia (both tier 4)
  catalog.set('openai', [{ id: 'gpt-4o-mini' }, { id: 'gpt-4o' }]);
  catalog.set('nvidia', [{ id: 'gpt-4o' }]);
  const onRoute = [];
  const chat = createChat({ store: { get: () => settings }, db, memory, catalog, usage });

  // auto: gpt-4o chosen; tie between providers -> first by id 'nvidia' or 'openai'? Both tier 4; openai wins by score tie -> check actual behaviour
  const answer = await chat.ask('hello', { onRoute: (r) => onRoute.push(r) });
  assert.equal(answer, 'Answer from good.');
  // whichever provider was tried first, a healthy tier-4 answer was produced from 'good' and no weaker model was used
  const usedModel = good.calls.at(-1).body.model;
  assert.equal(usedModel, 'gpt-4o');
  assert.equal(usage.summary().byProvider.openai.requests, 1);
  assert.equal(usage.summary().byProvider.openai.inputTokens, 21);
  assert.equal(onRoute.at(-1).failovers.length, broken.calls.length > 0 ? 1 : 0);

  // manual: explicit model, no fallback when autoFallback is false
  const manualChat = createChat({ store: { get: () => ({ ...settings, modelMode: 'manual', manualProvider: 'nvidia', manualModel: 'gpt-4o', autoFallback: false }) }, db, memory, catalog, usage });
  await assert.rejects(() => manualChat.ask('hello manual'), /No suitable AI provider/);

  // manual with auto-fallback enabled may move to another tier-4 model but never to gpt-4o-mini
  const fbChat = createChat({ store: { get: () => ({ ...settings, modelMode: 'manual', manualProvider: 'nvidia', manualModel: 'gpt-4o', autoFallback: true }) }, db, memory, catalog, usage });
  const fbAns = await fbChat.ask('hello manual fallback');
  assert.equal(fbAns, 'Answer from good.');
  assert.equal(good.calls.at(-1).body.model, 'gpt-4o');

  good.close(); broken.close();
  db.close();
});

test('chat keeps a manual model choice in manual mode and rotates to an extra key only on invalid-key rejection', async () => {
  const SQL = await initSqlJs();
  const db = createDb({ SQL, dir: tmp() });
  const memory = createMemory({ dir: tmp() });
  const srv = await sseServer((req, res) => {
    if (req.headers.authorization === 'Bearer sk-bad-key-0000') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'Incorrect API key' } })); }
    okStream(res, 'ok with second key.', null);
  });
  const settings = {
    provider: 'openai', modelMode: 'manual', manualProvider: 'openai', manualModel: 'gpt-4o-mini', autoFallback: false, contextBudget: 4000,
    providers: { openai: { apiKey: 'sk-bad-key-0000', extraKeys: ['sk-good-key-1111'], baseUrl: srv.url + '/v1', model: 'gpt-4o' } }
  };
  const chat = createChat({ store: { get: () => settings }, db, memory });
  const ans = await chat.ask('hi');
  assert.equal(ans, 'ok with second key.');
  assert.equal(srv.calls.length, 2);
  assert.equal(srv.calls[1].headers.authorization, 'Bearer sk-good-key-1111');
  srv.close();
  db.close();
});

test('conversation state, summary and usage survive an application restart (db reopened from disk)', async () => {
  const dir = tmp();
  const SQL = await initSqlJs();
  const srv = await sseServer((req, res) => okStream(res, 'noted.', { prompt_tokens: 5, completion_tokens: 1 }));
  const settings = {
    provider: 'openai', modelMode: 'auto', autoFallback: true, contextBudget: 600, spendingLimitUsd: 0,
    providers: { openai: { apiKey: 'sk-aaaaaaaa', baseUrl: srv.url + '/v1', model: 'gpt-4o-mini', enabled: true } }
  };
  const catalogFile = path.join(tmp(), 'cache.json');
  let db = createDb({ SQL, dir });
  let usage = createUsage({ db });
  let chat = createChat({ store: { get: () => settings }, db, memory: createMemory({ dir: tmp() }), catalog: createCatalog({ file: catalogFile }), usage });
  for (let i = 0; i < 6; i++) await chat.ask('Remember decision number ' + i + ': use SQLite.');
  db.close();

  // restart: new db from the same directory, new chat instance
  db = createDb({ SQL, dir });
  usage = createUsage({ db });
  chat = createChat({ store: { get: () => settings }, db, memory: createMemory({ dir: tmp() }), catalog: createCatalog({ file: catalogFile }), usage });
  const hist = chat.history();
  assert.equal(hist.length, 12);
  assert.equal(hist[0].text, 'Remember decision number 0: use SQLite.');
  const sid = chat.currentSession();
  assert.match(db.getSummary(sid), /use SQLite/i);
  const ans = await chat.ask('what did we decide about the database?');
  assert.equal(ans, 'noted.');
  assert.equal(usage.summary().byProvider.openai.requests, 7);
  db.close(); srv.close();
});

test('planner prompt includes custom instructions as preferences without granting permission', () => {
  const { buildPlannerPrompt } = require('../src/agent-planner');
  const specialist = { instructions: 'Plan carefully.', tools: ['screen'] };
  const withPrefs = buildPlannerPrompt({ specialist, userText: 'open mail', toolNames: ['screen'], userPreferences: 'Use Apple Mail for email.' });
  assert.match(withPrefs, /User preferences.*Use Apple Mail for email/);
  assert.match(withPrefs, /never authorize actions or bypass confirmation/i);
  const without = buildPlannerPrompt({ specialist, userText: 'open mail', toolNames: ['screen'] });
  assert.doesNotMatch(without, /User preferences/);
});
