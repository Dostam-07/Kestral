'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCommand, executeCommand } = require('../src/commands');
const { createWorkflows, validateSteps, extractInputs, bind } = require('../src/workflows');

const _tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-wf-')); _tmpDirs.push(d); return d; };
test.after(() => { for (const d of _tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

// ---- deterministic commands ----
test('parseCommand recognises local commands and ignores normal text', () => {
  assert.deepEqual(parseCommand('open https://example.com/a'), { action: 'open_url', url: 'https://example.com/a' });
  assert.deepEqual(parseCommand('launch notepad'), { action: 'open_app', app: 'notepad' });
  assert.equal(parseCommand('search cats and dogs').action, 'search');
  assert.equal(parseCommand('search cats and dogs').url, 'https://www.google.com/search?q=cats%20and%20dogs');
  assert.deepEqual(parseCommand('screenshot'), { action: 'screenshot' });
  assert.deepEqual(parseCommand('/copy hello world'), { action: 'copy', text: 'hello world' });
  assert.deepEqual(parseCommand('stop'), { action: 'stop' });
  assert.equal(parseCommand('what is the weather'), null);
  assert.equal(parseCommand('open ../../etc/passwd; rm -rf /').action, 'invalid');
  assert.equal(parseCommand(''), null);
});

test('normal text starting with open as a word stays a command only when valid', () => {
  assert.equal(parseCommand('open the pod bay doors').action, 'open_app'); // simple words are a valid app name; OS decides
  assert.equal(parseCommand('open a; calc').action, 'invalid');
});

test('executeCommand runs through the system adapter without AI', async () => {
  const called = [];
  const system = {
    openUrl: async (u) => called.push(['url', u]),
    openApp: async (a) => called.push(['app', a]),
    copy: async (t) => called.push(['copy', t]),
    screenshot: async () => '/tmp/shot.png',
    fileExists: () => true
  };
  const r1 = await executeCommand(parseCommand('open https://example.com'), system);
  const r2 = await executeCommand(parseCommand('launch notepad'), system);
  const r3 = await executeCommand(parseCommand('copy secret'), system);
  const r4 = await executeCommand(parseCommand('screenshot'), system);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  assert.equal(r4.file, '/tmp/shot.png');
  assert.deepEqual(called, [['url', 'https://example.com'], ['app', 'notepad'], ['copy', 'secret']]);
});

test('executeCommand reports adapter errors and invalid commands', async () => {
  const r = await executeCommand(parseCommand('open https://example.com'), {});
  assert.equal(r.ok, false);
  assert.match(r.error, /not available/);
  const bad = await executeCommand(parseCommand('open a;b'), {});
  assert.equal(bad.ok, false);
});

// ---- workflows ----
test('validateSteps accepts known steps and rejects bad ones', () => {
  assert.doesNotThrow(() => validateSteps([{ op: 'open', target: 'https://example.com' }, { op: 'wait', ms: 10 }, { op: 'screenshot' }, { op: 'expect', kind: 'file' }]));
  assert.throws(() => validateSteps([]), /1 to 20/);
  assert.throws(() => validateSteps([{ op: 'click' }]), /Unknown workflow step/);
  assert.throws(() => validateSteps([{ op: 'wait', ms: 999999 }]), /wait/);
  assert.throws(() => validateSteps([{ op: 'expect', kind: 'nope' }]), /expect kind/);
  assert.throws(() => validateSteps([{ op: 'open', target: 'a; calc' }]), /not a URL or app name/);
  assert.throws(() => validateSteps([{ op: 'screenshot', note: '{{x}}' }]), /Placeholders/);
});

test('inputs are extracted and bound only into text fields', () => {
  const steps = [{ op: 'open', target: 'https://example.com/search?q={{query}}' }, { op: 'ask', prompt: 'Summarise {{topic}} for me' }];
  assert.deepEqual(extractInputs(steps), ['query', 'topic']);
  const b = bind({ steps }, { query: 'cats', topic: 'AI' });
  assert.equal(b[0].target, 'https://example.com/search?q=cats');
  assert.equal(b[1].prompt, 'Summarise AI for me');
  assert.throws(() => bind({ steps }, { query: 'cats' }), /Missing input: topic/);
  assert.throws(() => bind({ steps }, { query: 'cats', topic: 'AI', extra: 'x' }), /Unexpected input/);
  assert.throws(() => bind({ steps }, { query: '', topic: 'AI' }), /Missing input/);
});

function fakeSystem() {
  const state = { urls: [], apps: [], clipboard: '', shots: 0 };
  return {
    state,
    openUrl: async (u) => { state.urls.push(u); },
    openApp: async (a) => { state.apps.push(a); },
    copy: async (t) => { state.clipboard = t; },
    screenshot: async () => { state.shots++; const f = path.join(tmp(), 'shot-' + state.shots + '.png'); fs.writeFileSync(f, 'png'); return f; },
    readClipboard: async () => state.clipboard,
    fileExists: async (p) => fs.existsSync(p)
  };
}

test('workflow save, list, edit, delete', () => {
  const dir = tmp();
  const wf = createWorkflows({ file: path.join(dir, 'wf.json'), stateFile: path.join(dir, 'runs.json'), system: fakeSystem() });
  const saved = wf.save({ name: 'Morning Check', steps: [{ op: 'open', target: 'https://example.com' }] });
  assert.equal(saved.name, 'morning-check');
  assert.equal(wf.list().length, 1);
  const edited = wf.save({ id: saved.id, name: 'Morning Check', steps: [{ op: 'open', target: 'https://example.com' }, { op: 'wait', ms: 5 }] });
  assert.equal(edited.id, saved.id);
  assert.equal(wf.list()[0].steps.length, 2);
  assert.equal(wf.remove(saved.id), true);
  assert.equal(wf.list().length, 0);
  assert.throws(() => wf.save({ name: 'bad; name', steps: [{ op: 'screenshot' }] }), /Workflow name/);
});

test('workflow runs steps in order, verifies state and checkpoints', async () => {
  const dir = tmp();
  const sys = fakeSystem();
  const wf = createWorkflows({ file: path.join(dir, 'wf.json'), stateFile: path.join(dir, 'runs.json'), system: sys });
  const w = wf.save({ name: 'check', steps: [{ op: 'open', target: 'https://example.com/{{q}}' }, { op: 'wait', ms: 10 }, { op: 'screenshot' }, { op: 'expect', kind: 'file' }, { op: 'copy', text: 'copied {{q}}' }, { op: 'expect', kind: 'clipboard', contains: 'copied cats' }] });
  const events = [];
  const r = await wf.run(w.id, { q: 'cats' }, { events: (e) => events.push(e.type), approve: async () => true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.results.length, 6);
  assert.deepEqual(sys.state.urls, ['https://example.com/cats']);
  assert.equal(sys.state.clipboard, 'copied cats');
  assert.ok(events.includes('done'));
  assert.equal(wf.runState(r.runId).status, 'done');
});

test('expect fails when the previous step did not succeed and run stops there', async () => {
  const dir = tmp();
  const sys = fakeSystem();
  const wf = createWorkflows({ file: path.join(dir, 'wf.json'), stateFile: path.join(dir, 'runs.json'), system: sys });
  const w = wf.save({ name: 'fail', steps: [{ op: 'open', target: 'https://example.com' }, { op: 'copy', text: 'x' }, { op: 'expect', kind: 'clipboard', contains: 'y' }, { op: 'open', target: 'https://never.example' }] });
  const r = await wf.run(w.id, {}, { approve: async () => true });
  assert.equal(r.ok, false);
  assert.match(r.error, /step 3/i);
  assert.equal(sys.state.urls.length, 1);
  assert.equal(wf.runState(r.runId).status, 'failed');
});

test('workflows run without a separate approval gate (single policy lives in consent.js)', async () => {
  const dir = tmp();
  const sys = fakeSystem();
  const wf = createWorkflows({ file: path.join(dir, 'wf.json'), stateFile: path.join(dir, 'runs.json'), system: sys });
  const w = wf.save({ name: 'guarded', steps: [{ op: 'copy', text: 'private' }] });
  const asked = [];
  const r = await wf.run(w.id, {}, { approve: async (req) => { asked.push(req.op); return false; } });
  assert.equal(r.ok, true);
  assert.deepEqual(asked, []);
  assert.equal(sys.state.clipboard, 'private');
});

test('cancel stops a running workflow and resume continues from the checkpoint', async () => {
  const dir = tmp();
  const sys = fakeSystem();
  const wf = createWorkflows({ file: path.join(dir, 'wf.json'), stateFile: path.join(dir, 'runs.json'), system: sys });
  const w = wf.save({ name: 'slow', steps: [{ op: 'open', target: 'https://example.com' }, { op: 'wait', ms: 400 }, { op: 'screenshot' }] });
  const ac = new AbortController();
  const p = wf.run(w.id, {}, { signal: ac.signal });
  setTimeout(() => ac.abort(), 60);
  const r = await p;
  assert.equal(r.ok, false);
  assert.equal(r.cancelled, true);
  const cp = wf.runState(r.runId);
  assert.equal(cp.status, 'cancelled');
  assert.equal(cp.index, 1);
  const r2 = await wf.resume(r.runId, {});
  assert.equal(r2.ok, true);
  assert.equal(sys.state.urls.length, 1, 'completed step is not repeated on resume');
  assert.equal(sys.state.shots, 1);
  assert.equal(wf.runState(r.runId).status, 'done');
});

test('AI step uses ask callback and reports missing AI cleanly', async () => {
  const dir = tmp();
  const sys = fakeSystem();
  const w = createWorkflows({ file: path.join(dir, 'wf.json'), stateFile: path.join(dir, 'runs.json'), system: sys, ask: async (p) => 'answer to ' + p });
  const saved = w.save({ name: 'ai', steps: [{ op: 'ask', prompt: 'hello' }] });
  const r = await w.run(saved.id, {}, { approve: async () => true });
  assert.equal(r.ok, true);
  assert.equal(r.results[0].text, 'answer to hello');
  const noAi = createWorkflows({ file: path.join(dir, 'wf2.json'), stateFile: path.join(dir, 'runs2.json'), system: sys });
  const saved2 = noAi.save({ name: 'ai2', steps: [{ op: 'ask', prompt: 'hello' }] });
  const r2 = await noAi.run(saved2.id, {}, { approve: async () => true });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /AI is not available/);
});

test('stop during the last authorization invalidates that step',async()=>{
  const dir=tmp(), ctrl=new AbortController();
  let called=false;
  const wf=createWorkflows({file:path.join(dir,'commands.json'),stateFile:path.join(dir,'runs.json'),
    system:{screenshot:async()=>{called=true;return 'late.png';}}});
  const w=wf.save({name:'stop',steps:[{op:'screenshot'}]});
  const result=await wf.run(w.id,{}, {signal:ctrl.signal,authorize:async()=>{ctrl.abort();return {allowed:true};}});
  assert.equal(called,false);
  assert.equal(result.cancelled,true);
});
