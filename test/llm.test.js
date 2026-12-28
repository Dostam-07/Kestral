'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { buildRequest, parseSseLine, stream, complete, createLLM } = require('../src/llm');

const PNG = 'data:image/png;base64,AAAA';

test('openai-compatible request shape', () => {
  const r = buildRequest('openai', { apiKey: 'k', model: 'gpt-4o-mini', system: 'sys', turns: [{ role: 'user', text: 'hi' }], maxTokens: 100 });
  assert.equal(r.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(r.headers.authorization, 'Bearer k');
  assert.deepEqual(r.body.messages, [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }]);
  assert.equal(r.body.stream, true);
});

test('nvidia request adds reasoning_effort none, image on last user turn', () => {
  const r = buildRequest('nvidia', { apiKey: 'k', model: 'm', system: 's', turns: [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }], imageDataUrl: PNG });
  assert.equal(r.url, 'https://integrate.api.nvidia.com/v1/chat/completions');
  assert.equal(r.body.reasoning_effort, 'none');
  assert.equal(r.body.messages[1].content, 'a');
  assert.equal(r.body.messages[2].content[1].image_url.url, PNG);
});

test('anthropic request shape with cached system and image', () => {
  const r = buildRequest('anthropic', { apiKey: 'k', model: 'claude-haiku-4-5', system: 'sys', turns: [{ role: 'user', text: 'look' }], imageDataUrl: PNG });
  assert.equal(r.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(r.headers['x-api-key'], 'k');
  assert.equal(r.headers['anthropic-version'], '2023-06-01');
  assert.equal(r.body.system[0].cache_control.type, 'ephemeral');
  assert.deepEqual(r.body.messages[0].content[0], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } });
  assert.deepEqual(r.body.messages[0].content[1], { type: 'text', text: 'look' });
});

test('gemini request shape with stream endpoint and api key header', () => {
  const r = buildRequest('gemini', { apiKey: 'g', model: 'gemini-3.6-flash', system: 'sys', turns: [{ role: 'assistant', text: 'a' }, { role: 'user', text: 'b' }] });
  assert.equal(r.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:streamGenerateContent?alt=sse');
  assert.equal(r.headers['x-goog-api-key'], 'g');
  assert.equal(r.body.contents[0].role, 'model');
  assert.equal(r.body.contents[1].role, 'user');
});

test('custom provider uses custom base URL', () => {
  const r = buildRequest('custom', { apiKey: 'ck', model: 'm', system: 's', turns: [{ role: 'user', text: 'hi' }], baseURL: 'https://custom.example/api/v1' });
  assert.equal(r.url, 'https://custom.example/api/v1/chat/completions');
});

test('unknown provider throws', () => {
  assert.throws(() => buildRequest('nope', { apiKey: 'k', model: 'm', system: 's', turns: [] }), /unknown provider/);
});

test('parseSseLine extracts deltas per provider', () => {
  assert.equal(parseSseLine('openai', 'data: {"choices":[{"delta":{"content":"Hi"}}]}'), 'Hi');
  assert.equal(parseSseLine('anthropic', 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Yo"}}'), 'Yo');
  assert.equal(parseSseLine('gemini', 'data: {"candidates":[{"content":{"parts":[{"text":"G"}]}}]}'), 'G');
  assert.equal(parseSseLine('openai', 'data: [DONE]'), '');
  assert.equal(parseSseLine('openai', ': keep-alive'), '');
  assert.equal(parseSseLine('openai', 'data: not-json'), '');
});

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

test('stream parses chunked SSE and calls onToken', async () => {
  let seenAuth = '';
  let seenBody = null;
  const { s, url } = await server((req, res) => {
    seenAuth = req.headers.authorization;
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      seenBody = JSON.parse(raw);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n');
      res.end('data: [DONE]\n\n');
    });
  });
  const tokens = [];
  const out = await stream({ provider: 'custom', apiKey: 'k1', model: 'm', system: 's', turns: [{ role: 'user', text: 'hi' }], baseURL: url, onToken: (d) => tokens.push(d) });
  s.closeAllConnections?.(); s.close();
  assert.equal(out, 'Hello');
  assert.deepEqual(tokens, ['Hel', 'lo']);
  assert.equal(seenAuth, 'Bearer k1');
  assert.equal(seenBody.model, 'm');
});

test('stream throws a readable error on HTTP failure', async () => {
  const { s, url } = await server((req, res) => { res.writeHead(401); res.end('bad key'); });
  await assert.rejects(() => stream({ provider: 'custom', apiKey: 'bad', model: 'm', system: 's', turns: [], baseURL: url }), /request failed \(401\)/);
  s.closeAllConnections?.(); s.close();
});

test('complete returns non-stream text', async () => {
  const { s, url } = await server((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'done' } }] })); });
  });
  const out = await complete({ provider: 'custom', apiKey: 'k', model: 'm', system: 's', turns: [], baseURL: url });
  s.closeAllConnections?.(); s.close();
  assert.equal(out, 'done');
});

test('createLLM picks tier model and reports readiness', () => {
  const s = { provider: 'anthropic', smart: true, apiKeys: { anthropic: 'k' }, models: { anthropic: { fast: 'f', smart: 'sm' } } };
  const llm = createLLM({ settings: s });
  assert.equal(llm.ready, true);
  assert.equal(llm.model, 'sm');
  assert.equal(createLLM({ settings: { ...s, apiKeys: {} } }).ready, false);
});

test('local email drafting requires one string field without changing ordinary JSON requests', () => {
  const opts={model:'qwen2.5:1.5b',baseURL:'http://127.0.0.1:11500/v1',json:'email_draft'};
  for(const provider of ['custom','ollama']){
    const format=buildRequest(provider,opts).body.response_format;
    assert.equal(format.type,'json_schema');
    assert.deepEqual(format.json_schema.schema.required,['draft']);
    assert.equal(format.json_schema.schema.properties.draft.type,'string');
    assert.equal(format.json_schema.schema.additionalProperties,false);
  }
  assert.equal(buildRequest('custom',{...opts,json:true}).body.response_format.type,'json_object');
  assert.equal(buildRequest('openai',opts).body.response_format.type,'json_object');
  assert.equal(buildRequest('custom',{...opts,baseURL:'https://example.org/v1'}).body.response_format.type,'json_object');
  assert.equal(buildRequest('custom',{...opts,json:false}).body.response_format,undefined);
});

test('draft schema downgrade is confined to a local format rejection and never retries authentication', async () => {
  const bodies=[];
  const options={provider:'custom',baseURL:'http://localhost:32123/v1',model:'draft',json:'email_draft'};
  const answer=await stream({...options,fetchImpl:async (_url,req)=>{
    bodies.push(JSON.parse(req.body));
    if(bodies.length===1) return new Response('unsupported response_format',{status:400});
    return Response.json({choices:[{message:{content:'{"draft":"Thank you."}'}}]});
  }});
  assert.equal(JSON.parse(answer).draft,'Thank you.');
  assert.deepEqual(bodies.map(b=>b.response_format.type),['json_schema','json_object']);
  let count=0;
  await assert.rejects(stream({...options,fetchImpl:async()=>{
    count++;
    return new Response('invalid credentials',{status:401});
  }}),e=>e.status===401);
  assert.equal(count,1);
});
