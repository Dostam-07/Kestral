'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCatalog } = require('../src/discovery');
const { createChat } = require('../src/chat');
const { createHealth } = require('../src/llm');

test('catalog.removeModel prunes a model that returned 404 for the account', () => {
  const file = path.join(os.tmpdir(), 'kestrel-cat-' + process.pid + '-' + Date.now() + '.json');
  const c = createCatalog({ file });
  c.set('nvidia', [{ id: 'good-model' }, { id: 'bad-model' }], {});
  assert.equal(c.removeModel('nvidia', 'bad-model'), true);
  assert.deepEqual(c.get('nvidia').models.map((m) => m.id), ['good-model']);
  assert.equal(c.removeModel('nvidia', 'missing-model'), false);
  fs.rmSync(file, { force: true });
});

test('chat.ask prunes a 404 model from the catalog and falls over to the next model', async () => {
  const file = path.join(os.tmpdir(), 'kestrel-cat-chat-' + process.pid + '-' + Date.now() + '.json');
  const catalog = createCatalog({ file });
  catalog.set('nvidia', [{ id: 'google/gemma-3-12b-it' }, { id: 'meta/llama-3.3-70b-instruct' }], {});

  const tried = [];
  const fetchImpl = async (u, init) => {
    const b = JSON.parse(init.body || '{}');
    tried.push(b.model);
    if (b.model === 'google/gemma-3-12b-it') {
      return { ok: false, status: 404, headers: new Map(), text: async () => '{"status":404}' };
    }
    return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => ({ choices: [{ message: { content: 'ok from llama' } }] }) };
  };

  const messages = [];
  const fakeDb = { sessions: () => [{ id: 1 }], startSession: () => 1, messages: () => messages, addMessage: (_s, ch, t) => messages.push({ channel: ch, text: t }) };
  const fakeStore = {
    get: () => ({
      provider: 'nvidia',
      modelMode: 'manual',
      manualProvider: 'nvidia',
      manualModel: 'google/gemma-3-12b-it',
      autoFallback: true,
      providers: { nvidia: { apiKey: '«FREEPI_SECRET:API_KEY_128»', model: 'google/gemma-3-12b-it' } }
    })
  };
  const chat = createChat({ store: fakeStore, db: fakeDb, memory: null, fetchImpl, health: createHealth(), catalog });
  const ans = await chat.ask('hello');
  assert.match(ans, /ok from llama/);
  assert.ok(tried.includes('google/gemma-3-12b-it'));
  assert.ok(!catalog.get('nvidia').models.some((m) => m.id === 'google/gemma-3-12b-it'), '404 model should be pruned from the catalog');
  fs.rmSync(file, { force: true });
});
