'use strict';
// Reusable workflows: named, parameterised sequences of deterministic steps.
// Independent design inspired by Opensky's workflow model: commands are parsed
// first, values only fill designated text fields, state is verified before a
// dependent step runs, progress is checkpointed and resumable, and any run can
// be cancelled at once with an AbortSignal.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseCommand } = require('./commands');

const MAX_STEPS = 20;
const MAX_INPUT = 5000;
const OPS = new Set(['layout', 'open', 'wait', 'screenshot', 'copy', 'ask', 'expect']);
const PLACEHOLDER = /\{\{([a-z][a-z0-9_]{0,31})\}\}/gi;

function validateSteps(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) throw new Error('A workflow needs 1 to ' + MAX_STEPS + ' steps.');
  for (const step of steps) {
    if (!step || typeof step !== 'object' || !OPS.has(step.op)) throw new Error('Unknown workflow step: ' + (step && step.op));
    if (step.op === 'open') {
      if (typeof step.target !== 'string' || !step.target.trim() || step.target.length > 500) throw new Error('open needs a target.');
      const probe = parseCommand('open ' + step.target);
      if (!PLACEHOLDER.test(step.target) && (!probe || probe.action === 'invalid')) throw new Error('open target is not a URL or app name: ' + step.target);
      PLACEHOLDER.lastIndex = 0;
    }
    if(step.op==='layout' && (!/^[\p{L}\p{N}_. -]{1,80}$/u.test(step.app)||!['left','right'].includes(step.side)||step.caption!==undefined)) throw Error('Invalid window layout.');
    if (step.op === 'wait') {
      const ms = Number(step.ms);
      if (!Number.isFinite(ms) || ms < 0 || ms > 30000) throw new Error('wait needs 0 to 30000 ms.');
    }
    if (step.op === 'copy' && (typeof step.text !== 'string' || step.text.length > MAX_INPUT)) throw new Error('copy needs text (max ' + MAX_INPUT + ' characters).');
    if (step.op === 'ask' && (typeof step.prompt !== 'string' || !step.prompt.trim() || step.prompt.length > 4000)) throw new Error('ask needs a prompt.');
    if (step.op === 'expect') {
      if (!['result', 'file', 'clipboard'].includes(step.kind)) throw new Error('expect kind must be result, file or clipboard.');
      if (step.kind === 'clipboard' && (typeof step.contains !== 'string' || !step.contains)) throw new Error('expect clipboard needs "contains".');
    }
    if (step.op === 'screenshot' || step.op === 'wait' || step.op === 'expect') continue;
  }
  // Placeholders are only allowed in open, copy and ask text fields.
  for (const step of steps) {
    const fields = step.op === 'open' ? ['target'] : step.op === 'copy' ? ['text'] : step.op === 'ask' ? ['prompt'] : [];
    for (const k of Object.keys(step)) if (!fields.includes(k) && /\{\{/.test(String(step[k]))) throw new Error('Placeholders are only allowed in open, copy and ask fields.');
  }
  return steps;
}

function extractInputs(steps) {
  const names = [];
  for (const step of steps) {
    for (const k of ['target', 'text', 'prompt']) {
      const v = step[k];
      if (typeof v !== 'string') continue;
      for (const m of v.matchAll(PLACEHOLDER)) if (!names.includes(m[1])) names.push(m[1]);
    }
  }
  return names;
}

// Parse first, then substitute values. A value can never introduce a new step.
function bind(workflow, inputs = {}) {
  const names = extractInputs(workflow.steps);
  for (const n of names) {
    const v = inputs[n];
    if (typeof v !== 'string' || !v.trim() || v.length > MAX_INPUT) throw new Error('Missing input: ' + n);
  }
  const extra = Object.keys(inputs).filter((k) => !names.includes(k));
  if (extra.length) throw new Error('Unexpected input(s): ' + extra.join(', ') + '. Expected: ' + (names.join(', ') || 'none'));
  return workflow.steps.map((step) => {
    const out = { ...step };
    for (const k of ['target', 'text', 'prompt']) {
      if (typeof out[k] === 'string') out[k] = out[k].replace(PLACEHOLDER, (_, n) => inputs[n]);
    }
    if (out.op === 'open') {
      const cmd = parseCommand('open ' + out.target);
      if (!cmd || cmd.action === 'invalid') throw new Error('open target is not a URL or app name: ' + out.target);
    }
    return out;
  });
}

function createWorkflows({ file, stateFile, system, ask, now = () => Date.now() }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const load = () => { try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(d) ? d : []; } catch { return []; } };
  const saveAll = (list) => { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(list, null, 1)); fs.renameSync(tmp, file); };
  const loadState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const saveState = (state) => { const tmp = stateFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(state, null, 1)); fs.renameSync(tmp, stateFile); };

  function list() { return load(); }
  function save({ id, name, description = '', steps }) {
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9 -]{0,47}$/i.test(name.trim())) throw new Error('Workflow name: letters, digits, spaces, hyphens (max 48).');
    const clean = validateSteps(steps.map((s) => ({ ...s })));
    const slug = name.trim().toLowerCase().replace(/ +/g, '-');
    const all = load();
    const existing = id ? all.find((w) => w.id === id) : all.find((w) => w.name === slug);
    const rec = { id: existing ? existing.id : crypto.randomUUID(), name: slug, description: String(description || '').slice(0, 300), steps: clean, inputs: extractInputs(clean), updatedAt: now() };
    saveAll(existing ? all.map((w) => (w.id === existing.id ? rec : w)) : [...all, rec]);
    return rec;
  }
  function remove(id) { const all = load(); const next = all.filter((w) => w.id !== id); saveAll(next); return next.length !== all.length; }
  function get(idOrName) { return load().find((w) => w.id === idOrName || w.name === idOrName) || null; }

  function waitAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
      const t = setTimeout(resolve, ms);
      const onAbort = () => { clearTimeout(t); reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })); };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  // Execute bound steps from index; checkpoint after each step.
  async function execute(runId, workflow, steps, startIndex, { signal, events, authorize, steering } = {}) {
    const state = loadState();
    const cp = state[runId] || { runId, workflowId: workflow.id, index: startIndex, results: [], status: 'running', startedAt: now() };
    cp.steps = steps;
    const emit = (e) => { if (events) events(e); };
    let lastResult = cp.results[cp.results.length - 1] || null;
    for (let i = startIndex; i < steps.length; i++) {
      if (signal && signal.aborted) {
        cp.status = 'cancelled'; cp.index = i; cp.updatedAt = now(); state[runId] = cp; saveState(state);
        return { ok: false, cancelled: true, runId, error: 'Cancelled at step ' + (i + 1), results: cp.results };
      }
      if (steering) steering.edit = edit => {
        const at=edit.number===undefined ? i+1 : edit.number-1;
        if (signal?.aborted || at<=i || at>=steps.length) throw Error('Choose a step that has not started yet.');
        if (steps[at].op==='expect' || steps[at+1]?.op==='expect') throw Error('Leave the verification and its step together.');
        const next=steps.slice();
        if (edit.kind==='skip') next.splice(at,1);
        else next[at]=require('./task-edits').workflowStep(edit.body);
        validateSteps(next);
        // Persist this run's changed steps before acknowledging the edit.
        saveState({...state,[runId]:{...cp,steps:next,index:i,status:'running',updatedAt:now()}});
        cp.steps=steps=next;
        emit({type:'edited',runId,index:at,change:edit.kind,total:steps.length});
        return (edit.kind==='skip'?'Skipped':'Updated')+' step '+(at+1)+' for this run.';
      };
      const step = steps[i];
      emit({ type: 'step', runId, index: i, op: step.op });
      let res;
      try {
        if (authorize && !(await authorize(step.op)).allowed) throw new Error('Workflow step cancelled.');
        signal?.throwIfAborted();
        if (step.op === 'open') {
          // Policy lives in consent.js: open never asks; executeCommand/executor logs it.
          const openCmd = parseCommand('open ' + step.target);
          res = await require('./commands').executeCommand(openCmd, system, {});
        }
        else if (step.op === 'wait') { await waitAbortable(Number(step.ms), signal); res = { ok: true, action: 'wait' }; }
        else if (step.op === 'layout') res=await require('./shortcuts').arrange(step,signal);
        else if (step.op === 'screenshot') res = await require('./commands').executeCommand({ action: 'screenshot' }, system, {});
        else if (step.op === 'copy') {
          res = await require('./commands').executeCommand({ action: 'copy', text: step.text }, system, {});
        } else if (step.op === 'ask') {
          if (!ask) res = { ok: false, error: 'AI is not available' };
          else { const text = await ask(step.prompt, { signal }); res = { ok: typeof text === 'string' && text.length > 0, action: 'ask', text }; }
        } else if (step.op === 'expect') {
          res = await verify(step, lastResult);
        }
      } catch (e) {
        if (signal?.aborted || e?.name === 'AbortError') {
          cp.status = 'cancelled'; cp.index = i; cp.updatedAt = now(); state[runId] = cp; saveState(state);
          return { ok: false, cancelled: true, runId, error: 'Cancelled at step ' + (i + 1), results: cp.results };
        }
        res = { ok: false, error: String((e && e.message) || e) };
      }
      if (signal?.aborted) {
        cp.status='cancelled'; cp.index=i+(res?.ok?1:0); cp.updatedAt=now();
        if (res?.ok) cp.results.push({index:i,op:step.op,...res});
        state[runId]=cp; saveState(state);
        return {ok:false,cancelled:true,runId,error:'Workflow stopped.',results:cp.results};
      }
      cp.results.push({ index: i, op: step.op, ...res });
      cp.index = i + 1;
      cp.updatedAt = now();
      lastResult = res;
      if (!res.ok) {
        cp.status = (res.cancelled) ? 'cancelled' : 'failed';
        state[runId] = cp; saveState(state);
        emit({ type: 'failed', runId, index: i, error: res.error || 'step failed' });
        return { ok: false, runId, cancelled: !!res.cancelled, error: 'Step ' + (i + 1) + ' (' + step.op + ') failed: ' + (res.error || 'unknown'), results: cp.results, checkpoint: { index: cp.index } };
      }
      state[runId] = cp; saveState(state);
      emit({ type: 'step-done', runId, index: i, result: res });
    }
    cp.status = 'done'; cp.updatedAt = now(); state[runId] = cp; saveState(state);
    emit({ type: 'done', runId });
    return { ok: true, runId, results: cp.results };
  }

  async function verify(step, last) {
    if (step.kind === 'result') {
      if (!last) return { ok: false, action: 'expect', error: 'expect result: no earlier result to check' };
      if (step.ok === false && last.ok === false) return { ok: true, action: 'expect' };
      if (last.ok !== true) return { ok: false, action: 'expect', error: 'expect result: previous step did not succeed' };
      return { ok: true, action: 'expect', detail: 'Previous step result verified' };
    }
    if (step.kind === 'file') {
      if (!last || !last.file) return { ok: false, action: 'expect', error: 'expect file: no file was produced by an earlier step' };
      const exists = system.fileExists ? await system.fileExists(last.file) : fs.existsSync(last.file);
      return exists ? { ok: true, action: 'expect', detail: 'File exists: ' + last.file } : { ok: false, action: 'expect', error: 'Expected file is missing: ' + last.file };
    }
    if (step.kind === 'clipboard') {
      if (!system.readClipboard) return { ok: false, action: 'expect', error: 'clipboard cannot be read on this system' };
      const text = await system.readClipboard();
      const ok = typeof text === 'string' && text.includes(step.contains);
      return ok ? { ok: true, action: 'expect', detail: 'Clipboard contains the expected text' } : { ok: false, action: 'expect', error: 'Clipboard does not contain the expected text' };
    }
    return { ok: false, action: 'expect', error: 'unknown expect kind' };
  }

  async function run(idOrName, inputs = {}, opts = {}) {
    const wf = get(idOrName);
    if (!wf) return { ok: false, error: 'Workflow not found: ' + idOrName };
    let bound;
    try { bound = bind(wf, inputs); } catch (e) { return { ok: false, error: e.message }; }
    const runId = crypto.randomUUID();
    return execute(runId, wf, bound, 0, opts);
  }

  // Resume a failed/cancelled run from its checkpoint. Done runs return their result.
  async function resume(runId, opts = {}) {
    const state = loadState();
    const cp = state[runId];
    if (!cp) return { ok: false, error: 'No checkpoint for run ' + runId };
    if (cp.status === 'done') return { ok: true, runId, results: cp.results, alreadyDone: true };
    const wf = get(cp.workflowId);
    if (!wf) return { ok: false, error: 'Workflow for this run no longer exists' };
    const steps = Array.isArray(cp.steps) && cp.steps.length ? cp.steps : wf.steps;
    return execute(runId, wf, steps, cp.index, opts);
  }

  function runState(runId) { return loadState()[runId] || null; }

  return { file, stateFile, list, save, remove, get, run, resume, runState };
}

module.exports = { createWorkflows, validateSteps, extractInputs, bind, MAX_STEPS };
