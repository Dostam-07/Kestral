'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyModel, selectModel, failoverOrder, needsFor, MODES } = require('../src/selection');
const { createHealth, streamWithFailover } = require('../src/llm');

test('classifyModel separates quality tiers and capabilities', () => {
  const frontier = classifyModel('claude-sonnet-4-5');
  assert.equal(frontier.quality, 5);
  assert.equal(frontier.reasoning, true);
  const good = classifyModel('gpt-4o-mini');
  assert.equal(good.quality, 3);
  const tiny = classifyModel('gemma:2b');
  assert.equal(tiny.quality, 2);
  const local = classifyModel('qwen2.5:7b', { local: true, contextWindow: 32000 });
  assert.equal(local.local, true);
  assert.equal(local.cost, 0);
  assert.equal(local.context, 32000);
  const unknown = classifyModel('my-weird-model');
  assert.equal(unknown.quality, 3);
  assert.equal(unknown.qualityHeuristic, false);
  const free = classifyModel('deepseek-r1:free');
  assert.equal(free.cost, 0);
});

test('selectModel filters by task needs', () => {
  const providers = [{ id: 'p1', local: false, models: ['gpt-4o-mini', 'claude-sonnet-4-5'] }];
  const r = selectModel({ mode: 'auto', task: { kind: 'coding' }, providers });
  assert.equal(r.model, 'claude-sonnet-4-5');
  const none = selectModel({ mode: 'auto', task: { needs: ['audio'] }, providers });
  assert.match(none.error, /No available model/);
  assert.deepEqual(needsFor({ kind: 'screenshot' }), ['vision']);
});

test('selection modes', () => {
  const providers = [
    { id: 'cloud', local: false, models: ['gpt-4o-mini', 'claude-sonnet-4-5'] },
    { id: 'local', local: true, models: ['qwen2.5:7b'] }
  ];
  assert.equal(selectModel({ mode: 'max_quality', providers }).model, 'claude-sonnet-4-5');
  assert.equal(selectModel({ mode: 'local_only', providers }).provider, 'local');
  const auto = selectModel({ mode: 'auto', providers });
  assert.equal(auto.model, 'claude-sonnet-4-5');
  assert.match(auto.reason, /automatic/);
  assert.throws(() => selectModel({ mode: 'bogus', providers }), /unknown selection mode/);
  assert.ok(MODES.includes('balanced'));
});

test('balanced mode never drops more than one quality tier to save cost', () => {
  const providers = [{ id: 'p', local: false, models: ['claude-sonnet-4-5', 'gpt-4o-mini', 'gemma:2b'] }];
  const r = selectModel({ mode: 'balanced', providers });
  assert.ok(r.quality >= 4, 'picked quality ' + r.quality);
});

test('long_session prefers large context over raw quality', () => {
  const providers = [
    { id: 'a', local: false, models: [{ id: 'gpt-4o-mini', contextWindow: 128000 }] },
    { id: 'b', local: false, models: [{ id: 'claude-sonnet-4-5', contextWindow: 200000 }] }
  ];
  const r = selectModel({ mode: 'long_session', providers });
  assert.equal(r.model, 'claude-sonnet-4-5');
});

test('manual mode uses the configured model and fails when it is unavailable', () => {
  const providers = [{ id: 'a', local: false, configuredModel: 'gpt-4o-mini', models: ['gpt-4o-mini', 'claude-sonnet-4-5'] }];
  const r = selectModel({ mode: 'manual', providers });
  assert.equal(r.model, 'gpt-4o-mini');
  const none = selectModel({ mode: 'manual', providers: [{ id: 'a', models: ['gpt-4o-mini'] }] });
  assert.match(none.error, /Manual mode/);
});

test('failoverOrder drops weaker models', () => {
  const selected = { quality: 4 };
  const providers = [{ id: 'a', local: false, models: ['gpt-4o-mini', 'claude-sonnet-4-5'] }, { id: 'b', local: true, models: ['gemma:2b'] }];
  const order = failoverOrder(selected, providers);
  assert.deepEqual(order.map(o => o.model), ['claude-sonnet-4-5']);
});

test('streamWithFailover skips a failing provider and never uses a weaker one', async () => {
  const health = createHealth({ cooldownMs: 60000 });
  const calls = [];
  const mk = (id, quality, ok) => ({ id, quality, stream: async ({ onToken }) => { calls.push(id); if (!ok) { const e = new Error('down'); e.status = 503; throw e; } onToken('hi'); return 'hi'; } });
  const r = await streamWithFailover([mk('a', 4, false), mk('weak', 2, true), mk('b', 4, true)], {}, { health, minQuality: 4 });
  assert.equal(r.provider, 'b');
  assert.equal(r.text, 'hi');
  assert.deepEqual(calls, ['a', 'b'], 'weak model must not be called');
  assert.equal(health.healthy('a'), false);
  assert.equal(health.healthy('b'), true);
  assert.equal(r.failovers[0].id, 'a');
});

test('streamWithFailover prefers a healthy provider on the next call', async () => {
  const health = createHealth({ cooldownMs: 60000 });
  const calls = [];
  const mk = (id, ok) => ({ id, quality: 4, stream: async () => { calls.push(id); if (!ok) { const e = new Error('down'); e.status = 500; throw e; } return 'ok'; } });
  await streamWithFailover([mk('a', false), mk('b', true)], {}, { health, minQuality: 4 });
  await streamWithFailover([mk('a', false), mk('b', true)], {}, { health, minQuality: 4 });
  assert.deepEqual(calls, ['a', 'b', 'b']);
});

test('streamWithFailover reports clearly when nothing suitable is available', async () => {
  const mk = (id, status) => ({ id, quality: 4, stream: async () => { const e = new Error('fail ' + status); e.status = status; throw e; } });
  await assert.rejects(() => streamWithFailover([mk('a', 401), mk('b', 503)], {}, { minQuality: 4 }), /No suitable AI provider/);
});

test('streamWithFailover does not restart after text was already streamed', async () => {
  const broken = { id: 'a', quality: 4, stream: async ({ onToken }) => { onToken('part'); throw new Error('socket closed'); } };
  const backup = { id: 'b', quality: 4, stream: async () => 'should-not-run' };
  await assert.rejects(() => streamWithFailover([broken, backup], {}, { minQuality: 4 }), /broke mid-answer/);
});

test('cancellation is not recorded as a provider failure', async () => {
  const health = createHealth();
  const abortErr = Object.assign(new Error('cancelled'), { name: 'AbortError' });
  const c = { id: 'a', quality: 4, stream: async () => { throw abortErr; } };
  await assert.rejects(() => streamWithFailover([c], {}, { health, minQuality: 4 }), /cancelled/);
  assert.equal(health.healthy('a'), true);
});
