'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const initSqlJs = require('sql.js');
const { createDb } = require('../src/db');
const { createMemory } = require('../src/memory');
const { createChat } = require('../src/chat');

const _tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-chat-')); _tmpDirs.push(d); return d; };
test.after(() => { for (const d of _tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

function fakeStore(settings) {
  return {
    get: () => ({
      provider: 'openai', smart: false,
      apiKeys: { openai: 'k' }, models: { openai: { fast: 'm1', smart: 'm2' } },
      ...settings
    })
  };
}

test('chat sends memory context and history, streams tokens, stores both messages', async () => {
  const bodies = [];
  const s = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      bodies.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"Paris."}}]}\n\n');
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;

  const SQL = await initSqlJs();
  const db = createDb({ SQL, dir: tmp() });
  const memory = createMemory({ dir: tmp() });
  memory.add({ key: 'name.full', value: 'Dole' });
  const chat = createChat({ store: fakeStore({ baseURLs: { openai: url },customInstructions:'Use metric units.' }), db, memory });

  const tokens = [];
  const answer = await chat.ask('What is the capital of France?', { onToken: (d) => tokens.push(d) });
  await chat.ask('Plan an action', { isolated: true });
  s.closeAllConnections?.(); s.close();

  assert.equal(answer, 'Paris.');
  assert.deepEqual(tokens, ['Paris.']);
  assert.equal(bodies.length, 2);
  assert.match(bodies[0].messages[0].content,/Use metric units/);
  assert.doesNotMatch(JSON.stringify(bodies[1].messages), /Dole|France|Paris|metric units/);
  assert.equal(bodies[1].messages.at(-1).content, 'Plan an action');
  assert.match(bodies[0].messages[0].content, /name\.full: Dole/);
  assert.equal(bodies[0].messages.at(-1).content, 'What is the capital of France?');
  assert.equal(bodies[0].stream, true);
  const hist = chat.history();
  assert.equal(hist.length, 2);
  assert.equal(hist[0].channel, 'user');
  assert.equal(hist[1].channel, 'assistant');
  db.close();
});

test('chat without a key fails with a clear error', async () => {
  const SQL = await initSqlJs();
  const db = createDb({ SQL, dir: tmp() });
  const memory = createMemory({ dir: tmp() });
  const chat = createChat({ store: { get: () => ({ provider: 'gemini', smart: false, apiKeys: {}, models: {} }) }, db, memory });
  await assert.rejects(() => chat.ask('hi'), /no API key for gemini/);
  db.close();
});

test('auto uses the selected loopback model for short text, retaining the catalog for other tasks', () => {
  const config = {provider:'custom',modelMode:'auto', providers:{
    custom:{baseUrl:'http://127.0.0.1:33003/v1',model:'qwen2.5:1.5b',apiKey:'local'}
  }};
  const chat=createChat({store:{get:()=>config},catalog:{get:()=>({models:[{id:'deepseek-r1:70b'},{id:'qwen2.5:1.5b'}]})}});
  for(const request of ['Write a one sentence greeting','Write a thank you letter']){
    const result=chat.computeRoute(config,request);
    assert.equal(result.model,'qwen2.5:1.5b');
    assert.equal(result.pool[0].models.length,2);
  }
  assert.equal(chat.computeRoute({...config,modelMode:'max_quality'},'Write a greeting').model,'deepseek-r1:70b');
});

test('a private request with no visible model text cannot succeed or leave a saved answer', async () => {
  const SQL=await initSqlJs();
  const db=createDb({SQL,dir:tmp()});
  try {
    const chat=createChat({
      store:fakeStore({baseURLs:{openai:'http://localhost:11122'}}),db,
      fetchImpl:async()=>Response.json({choices:[{message:{content:''}}]})
    });
    await assert.rejects(chat.ask('Write a greeting',{isolated:true}),/no visible text/);
    assert.deepEqual(chat.history(),[]);
  } finally { db.close(); }
});
