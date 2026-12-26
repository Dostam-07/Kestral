'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { createMemory, extractFacts, FORGET_RE } = require('../src/memory');
const { parseWhen, parseRecurrence, findReminderCommand, createReminders } = require('../src/reminders');
const { createDb } = require('../src/db');

const _tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-mem-')); _tmpDirs.push(d); return d; };
test.after(() => { for (const d of _tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

test('memory add, update, remove and context excludes sensitive facts', () => {
  const m = createMemory({ dir: tmp() });
  const f = m.add({ key: 'name.full', value: 'Dole', source: 'tour' });
  assert.match(f.id, /^[0-9a-f]{10}$/);
  assert.deepEqual(f.sources, ['tour']);
  m.add({ key: 'name.full', value: 'Dole A.' });
  assert.equal(m.list().length, 1);
  assert.equal(m.byKey('name.full').value, 'Dole A.');
  m.add({ key: 'card.number', value: '4111', sensitive: true });
  assert.ok(!m.context().includes('4111'));
  assert.ok(m.context().includes('name.full: Dole A.'));
  assert.equal(m.remove(f.id), true);
  assert.equal(m.remove('nope'), false);
  // persists across instances
  const again = createMemory({ dir: path.dirname(m.file) });
  assert.equal(again.list().length, 1);
});

test('saidToForget matches forget phrases only', () => {
  assert.ok(FORGET_RE.test('forget what you remember about me'));
  assert.ok(!FORGET_RE.test('remember my name is Dole'));
});

test('parseWhen handles durations and clock times', () => {
  const now = new Date('2026-12-25T12:00:00');
  assert.equal(parseWhen('in 10 minutes take a break', now).toISOString(), new Date('2026-12-25T12:10:00').toISOString());
  assert.equal(parseWhen('remind me in 2 hours', now).toISOString(), new Date('2026-12-25T14:00:00').toISOString());
  assert.equal(parseWhen('at 5:30 pm call mom', now).toISOString(), new Date('2026-12-25T17:30:00').toISOString());
  assert.equal(parseWhen('at 9am standup', now).toISOString(), new Date('2026-12-26T09:00:00').toISOString(), 'past time rolls to tomorrow');
  assert.equal(parseWhen('no time here', now), null);
});

test('reminders fire once when due and recurring reminders reschedule', async () => {
  const SQL = await initSqlJs();
  const db = createDb({ SQL, dir: tmp() });
  const fired = [];
  const r = createReminders({ db, notify: (text) => fired.push(text) });
  r.add('in 5 minutes stretch', new Date('2026-12-25T12:05:00'));
  r.tick(new Date('2026-12-25T12:00:00'));
  assert.equal(fired.length, 0);
  r.tick(new Date('2026-12-25T12:06:00'));
  assert.deepEqual(fired, ['in 5 minutes stretch']);
  r.tick(new Date('2026-12-25T12:07:00'));
  assert.equal(fired.length, 1, 'a fired reminder is not repeated');
  assert.throws(() => r.add('no time here'), /Could not tell when/i);

  const rec = r.add('every day at 9am water plants', new Date('2026-12-26T09:00:00.000Z'));
  assert.equal(rec.recurrence, 'daily');
  r.tick(new Date('2026-12-26T09:01:00.000Z'));
  const pending = r.list().filter((x) => !x.fired);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].recurrence, 'daily');
  assert.equal(pending[0].fire_at, '2026-12-27T09:00:00.000Z');
  db.close();
});

test('richer reminder parsing and memory auto-extraction work safely', () => {
  const now = new Date('2026-12-26T10:00:00');
  assert.equal(parseWhen('in half an hour walk', now).getTime(), now.getTime() + 30 * 60e3);
  assert.equal(parseWhen('tomorrow at 8:15 am meeting', now).getHours(), 8);
  assert.equal(parseWhen('tomorrow at 8:15 am meeting', now).getDate(), 27);
  assert.equal(parseRecurrence('every weekday at 9am standup'), 'weekdays');
  assert.ok(findReminderCommand('remind me in 15 minutes to check oven').when);

  const facts = extractFacts('My name is Alex. I work at Acme Corp. My password is secretpassword.');
  assert.ok(facts.some((f) => f.key === 'user.name' && f.value === 'Alex'));
  assert.ok(facts.some((f) => f.key === 'user.work' && f.value === 'Acme Corp'));
  assert.ok(!facts.some((f) => /secretpassword/i.test(f.value)));
});
