'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { createDb } = require('../src/db');
const { createTasks } = require('../src/tasks');
const { splitClauses, routeTypedIntent, executeIntent } = require('../src/intents');
const { parseCommand, executeCommand } = require('../src/commands');
const { runEval } = require('../src/eval');
const { createConsentManager } = require('../src/consent');

let SQL;
test.before(async () => { SQL = await initSqlJs(); });

test('splitClauses separates chained commands while preserving dictation and notes', () => {
  assert.deepEqual(splitClauses('open youtube and turn the volume up'), ['open youtube', 'turn the volume up']);
  assert.deepEqual(splitClauses('mute and then lock the computer'), ['mute', 'lock the computer']);
  assert.deepEqual(splitClauses('type hello and mute please'), ['type hello and mute please']);
  assert.deepEqual(splitClauses('add a note milk and eggs and turn off lights'), ['add a note milk and eggs and turn off lights']);
});

test('automation intents route through hands when present and lock requires consent', async () => {
  const ran = [];
  const res = await executeIntent(routeTypedIntent('new tab'), {
    hands: { execute: async (op) => { ran.push(op); return { ok: true }; } }
  });
  assert.equal(res.ok, true);
  assert.equal(res.executed, true);
  assert.deepEqual(ran[0], { op: 'keys.chord', keys: ['ctrl', 't'] });

  const deniedLock = await executeIntent(routeTypedIntent('lock the computer'), {
    systemAction: async () => { ran.push('LOCKED'); }
  }, { confirm: async () => false });
  assert.equal(deniedLock.ok, false);
  assert.equal(deniedLock.cancelled, true);
  assert.ok(!ran.includes('LOCKED'));

  // Secret filter blocks copy command
  const secCopy = await executeCommand(parseCommand('copy sk-1234567890abcdefghijklmnop'), { copy: async () => {} });
  assert.equal(secCopy.ok, false);
  assert.equal(secCopy.reason, 'secret_detected');
});

test('tasks supervisor creates, runs with per-step consent, pauses, and cancels cleanly', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'app-tasks-'));
  const db = createDb({ SQL, dir: d });
  const events = [];
  const cm = createConsentManager({
    notify: (e) => { if (e.type === 'request') setImmediate(() => cm.respond(e.id, true)); }
  });
  const tasks = createTasks({
    db, consent: cm, onEvent: (e) => events.push(e),
    system: { copy: async () => {} },
    ask: async (p) => 'Answer for: ' + p
  });
  const t = tasks.create({
    title: 'Morning check',
    steps: [
      { kind: 'note', label: 'Start' },
      { kind: 'copy', label: 'Copy greeting', payload: { text: 'good morning' } },
      { kind: 'ask', label: 'Plan day', payload: { prompt: 'List 2 priorities' } }
    ]
  });
  const done = await tasks.run(t.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.steps.every((s) => s.status === 'completed'), true);
  assert.ok(events.some((e) => e.type === 'step' && e.status === 'completed'));

  // Cancel mid-wait
  const t2 = tasks.create({ title: 'Slow', steps: [{ kind: 'wait', label: 'Wait', payload: { ms: 2000 } }] });
  const runP = tasks.run(t2.id);
  setTimeout(() => tasks.cancel(t2.id), 30);
  const cancelled = await runP;
  assert.equal(cancelled.status, 'cancelled');
  db.close();
});

test('runEval measures real checks and never fabricates passes', async () => {
  const r = await runEval({
    complete: async (prompt) => prompt.includes('JSON') ? '{"sum": 7}' : prompt.includes('email') ? 'ada@example.org' : 'OK'
  });
  assert.equal(r.passed, 3);
  assert.equal(r.total, 3);
  const fail = await runEval({ complete: async () => 'wrong' });
  assert.equal(fail.passed, 0);
});
