'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SPECS, PROVIDER_IDS, resolveConfig, configuredProviders, normalizeBaseUrl, isLoopback, isPrivateHost } = require('../src/providers');

test('all required providers are present in the registry', () => {
  for (const id of ['gemini', 'anthropic', 'openai', 'nvidia', 'openrouter', 'freellmapi', 'ollama', 'lmstudio', 'llamacpp', 'vllm', 'custom']) {
    assert.ok(PROVIDER_IDS.includes(id), id + ' missing');
    assert.ok(SPECS[id].label);
  }
  assert.equal(SPECS.ollama.local, true);
  assert.equal(SPECS.gemini.requiresKey, true);
  assert.equal(SPECS.lmstudio.requiresKey, false);
  assert.equal(SPECS.openrouter.baseUrl, 'https://openrouter.ai/api/v1');
});

test('normalizeBaseUrl strips trailing slash and pasted chat/completions', () => {
  assert.equal(normalizeBaseUrl('https://api.openai.com/v1/'), 'https://api.openai.com/v1');
  assert.equal(normalizeBaseUrl('https://host.example/v1/chat/completions'), 'https://host.example/v1');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434/v1');
  assert.equal(normalizeBaseUrl('http://192.168.1.20:8080/v1'), 'http://192.168.1.20:8080/v1');
});

test('normalizeBaseUrl rejects unsafe or malformed URLs', () => {
  assert.throws(() => normalizeBaseUrl('http://example.com/v1'), /https/);
  assert.throws(() => normalizeBaseUrl('https://user:pass@example.com/v1'), /credentials/);
  assert.throws(() => normalizeBaseUrl('https://example.com/v1?x=1'), /query/);
  assert.throws(() => normalizeBaseUrl('not a url'), /base URL/);
  assert.throws(() => normalizeBaseUrl(''), /base URL/);
});

test('loopback and private host detection', () => {
  assert.ok(isLoopback('127.0.0.1') && isLoopback('localhost') && isLoopback('[::1]'));
  assert.ok(isPrivateHost('10.1.2.3') && isPrivateHost('172.20.0.1') && isPrivateHost('192.168.0.5') && isPrivateHost('box.local'));
  assert.ok(!isPrivateHost('8.8.8.8') && !isPrivateHost('example.com'));
});

test('resolveConfig applies defaults, saved values and provider extra', () => {
  const cfg = resolveConfig('nvidia', { apiKey: 'k' });
  assert.equal(cfg.baseUrl, 'https://integrate.api.nvidia.com/v1');
  assert.deepEqual(cfg.extra, { reasoning_effort: 'none' });
  const o = resolveConfig('ollama', { baseUrl: 'http://127.0.0.1:11435/v1', model: 'qwen2.5:7b' });
  assert.equal(o.local, true);
  assert.equal(o.requiresKey, false);
  assert.equal(o.model, 'qwen2.5:7b');
  assert.equal(resolveConfig('ollama', {}).model, '');
  assert.throws(() => resolveConfig('nope', {}), /unknown provider/);
});

test('configuredProviders lists only enabled providers with keys (or keyless) and valid URL', () => {
  const list = configuredProviders({
    gemini: { apiKey: 'k' },
    ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
    openai: { apiKey: '', enabled: true },
    custom: { baseUrl: 'http://example.com/v1' }
  });
  assert.deepEqual(list.map(p => p.id).sort(), ['gemini', 'ollama']);
});
