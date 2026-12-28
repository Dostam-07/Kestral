'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, deepMerge, retireDeadModels, DEFAULTS } = require('../src/store');

const _tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-store-')); _tmpDirs.push(d); return d; };
test.after(() => { for (const d of _tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });
const fakeSafe = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from('ENC:' + s, 'utf8'),
  decryptString: (b) => b.toString('utf8').replace(/^ENC:/, '')
};

test('deepMerge merges nested objects and replaces arrays', () => {
  const out = deepMerge({ a: { b: 1, c: 2 }, list: [1] }, { a: { b: 3 }, list: [2, 3] });
  assert.deepEqual(out, { a: { b: 3, c: 2 }, list: [2, 3] });
});

test('retired model ids are rewritten to current defaults', () => {
  const s = { models: { anthropic: { fast: 'claude-3-5-haiku-latest', smart: 'claude-3-5-sonnet-latest' }, nvidia: { fast: 'meta/llama-3.2-11b-vision-instruct', smart: 'meta/llama-3.2-90b-vision-instruct' } } };
  assert.equal(retireDeadModels(s), true);
  assert.equal(s.models.anthropic.fast, 'claude-haiku-4-5');
  assert.equal(s.models.anthropic.smart, 'claude-sonnet-4-5');
  assert.equal(s.models.nvidia.fast, 'meta/llama-3.3-70b-instruct');
});

test('store encrypts settings at rest and round-trips', () => {
  const dir = tmp();
  const store = createStore({ userData: dir, safeStorage: fakeSafe });
  store.set({ provider: 'openai', apiKeys: { openai: 'sk-test-123' } });
  const onDisk = JSON.parse(fs.readFileSync(store.file, 'utf8'));
  assert.equal(onDisk.encrypted, true);
  assert.ok(!JSON.stringify(onDisk).includes('sk-test-123'), 'key must not be plaintext on disk');
  const again = createStore({ userData: dir, safeStorage: fakeSafe });
  assert.equal(again.get().apiKeys.openai, 'sk-test-123');
  assert.equal(again.get().provider, 'openai');
});

test('publicSettings never returns key values', () => {
  const store = createStore({ userData: tmp(), safeStorage: fakeSafe });
  store.set({ apiKeys: { gemini: 'secret-key' } });
  const pub = store.publicSettings();
  assert.equal(pub.keyState.gemini, 'set');
  assert.ok(!JSON.stringify(pub).includes('secret-key'));
});

test('plaintext fallback when OS encryption is unavailable', () => {
  const dir = tmp();
  const store = createStore({ userData: dir, safeStorage: { isEncryptionAvailable: () => false } });
  store.set({ provider: 'anthropic' });
  const onDisk = JSON.parse(fs.readFileSync(store.file, 'utf8'));
  assert.equal(onDisk.encrypted, false);
  assert.equal(onDisk.provider, 'anthropic');
  assert.equal(store.get().models.openai.fast, DEFAULTS.models.openai.fast);
});

test('corrupt settings file falls back to defaults and reports state', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{not json');
  const store = createStore({ userData: dir, safeStorage: fakeSafe });
  assert.equal(store.get().provider, 'gemini');
  assert.equal(store.publicSettings().readState, 'failed');
  assert.equal(store.publicSettings().readError, 'not valid JSON');
  // Corrupt file must NOT be overwritten during startup.
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), '{not json');
});

test('legacy wake words migrate cleanly to hey kestrel and default mouseWiggle exists', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    encrypted: false,
    alwaysOn: { enabled: true, wakeWords: ['hey dost', 'dost', 'yo dawg'] }
  }));
  const store = createStore({ userData: dir, safeStorage: { isEncryptionAvailable: () => false } });
  const pub = store.publicSettings();
  assert.deepEqual(pub.alwaysOn.wakeWords, ['hey kestrel']);
  assert.equal(pub.alwaysOn.mouseWiggle.enabled, true);
  assert.equal(pub.alwaysOn.mouseWiggle.sensitivity, 5);
  const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.deepEqual(persisted.alwaysOn.wakeWords, ['hey kestrel']);
});

test('paired legacy defaults upgrade once, respecting mute and subsequent preferences', () => {
  for (const muted of [true, false]) {
    const userData = tmp();
    const load = () => createStore({ userData, safeStorage: null });
    fs.writeFileSync(load().file, JSON.stringify({tts:{enabled:false},alwaysOn:{enabled:false,muted}}));
    const store = load();
    assert.equal(store.get().tts.enabled, !muted);
    assert.equal(store.get().alwaysOn.enabled, !muted);
    store.set({tts:{enabled:false},alwaysOn:{enabled:false}});
    assert.equal(load().get().alwaysOn.enabled, false);
    assert.equal(load().get().tts.enabled, false);
  }
});

test('Electron 45 async decryption returns a result object on reopen',async()=>{
  const userData=tmp();
  const safeStorage={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async text=>Buffer.from(text),
    decryptStringAsync:async bytes=>({result:bytes.toString(),shouldReEncrypt:false})};
  const first=createStore({userData,safeStorage});
  await first.init();
  first.set({userName:'Reopen test',voiceDefaultsVersion:2,alwaysOn:{enabled:false}});
  await first.flush();
  const next=createStore({userData,safeStorage});
  await next.init();
  assert.equal(next.publicSettings().readState,'ok');
  assert.equal(next.get().userName,'Reopen test');
  assert.equal(next.get().alwaysOn.enabled,false);
});

test('first edit after damaged settings preserves the original bytes for recovery', async()=>{
  const userData=tmp();
  const store=createStore({userData,safeStorage:fakeSafe});
  fs.writeFileSync(store.file,'{broken');
  assert.equal(store.publicSettings().readState,'failed');
  store.set({userName:'New'});
  assert.equal(fs.readFileSync(store.file+'.recovery','utf8'),'{broken');
  assert.equal(store.get().userName,'New');
});

test('continuous voice setting persists across partial updates and reopen', () => {
  const userData = tmp();
  const plain = { isEncryptionAvailable: () => false };
  const first = createStore({ userData, safeStorage: plain });
  assert.equal(first.publicSettings().alwaysOn.continuous, false, 'off by default');
  first.set({ alwaysOn: { enabled: false, continuous: true } });
  assert.equal(first.publicSettings().alwaysOn.continuous, true);
  assert.equal(JSON.parse(fs.readFileSync(first.file, 'utf8')).alwaysOn.continuous, true);
  const reopened = createStore({ userData, safeStorage: plain });
  assert.equal(reopened.publicSettings().alwaysOn.continuous, true, 'survives restart');
  reopened.set({ alwaysOn: { wakeWords: ['hey kestrel'] } });
  assert.equal(reopened.publicSettings().alwaysOn.continuous, true, 'other alwaysOn saves preserve continuous');
  reopened.set({ alwaysOn: { continuous: false } });
  assert.equal(JSON.parse(fs.readFileSync(reopened.file, 'utf8')).alwaysOn.continuous, false);
});
