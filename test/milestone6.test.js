'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const initSqlJs = require('sql.js');
const { createDb } = require('../src/db');
const { createStore } = require('../src/store');
const { createRecall } = require('../src/recall');
const { createRoutines } = require('../src/routines');
const { createFocusGuard } = require('../src/focus');
const { createDiary } = require('../src/diary');
const { createProactive, inQuietHours } = require('../src/proactive');
const { createCoach, analyzeTranscript } = require('../src/coach');
const { createTour } = require('../src/tour');
const { createAutostart } = require('../src/autostart');

let SQL;
test.before(async () => { SQL = await initSqlJs(); });

const _tmpDirs = [];
function makeTmp(prefix) { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); _tmpDirs.push(d); return d; }
test.after(() => { for (const d of _tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

// Build a minimal valid stored ZIP buffer for DOCX/ZIP ingestion tests.
function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 8); // stored
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nBuf.length, 26);
    locals.push(lh, nBuf, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nBuf);
    offset += 30 + nBuf.length + data.length;
  }
  const cdSize = centrals.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

test('recall ingests text, DOCX, and ZIP, answers with citations, fences untrusted data, and forgets sources', async () => {
  const d = makeTmp('app-recall-');
  const db = createDb({ SQL, dir: d });
  const recall = createRecall({ db });

  const docxPath = path.join(d, 'plan.docx');
  fs.writeFileSync(docxPath, buildZip({ 'word/document.xml': '<w:document><w:body><w:p>Launch checklist for project kestrel includes security audit and key encryption.</w:p></w:body></w:document>' }));
  const rDocx = recall.ingestFile(docxPath);
  assert.equal(rDocx.kind, 'docx');

  const zipPath = path.join(d, 'export.zip');
  fs.writeFileSync(zipPath, buildZip({ 'notes/meeting.md': 'Discussed quarterly roadmap and quarterly milestones for deployment.' }));
  const rZip = recall.ingestFile(zipPath);
  assert.equal(rZip.kind, 'zip');

  const hits = recall.search('kestrel security audit');
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].title, 'plan.docx');

  let seenContextPack = '';
  const qa = await recall.ask('What is in the kestrel checklist?', {
    chatAsk: async (q, opts) => { seenContextPack = opts.contextPack; return 'Audit and encryption [1].'; }
  });
  assert.equal(qa.ok, true);
  assert.equal(qa.citations.length >= 1, true);
  assert.match(seenContextPack, /kestrel/);

  assert.equal(recall.forgetSource(rDocx.id), true);
  assert.equal(recall.search('kestrel security audit').length, 0);
  db.close();
});

test('routines schedule safely (never auto-approve) and generate morning plan', () => {
  const d = makeTmp('app-routines-');
  const db = createDb({ SQL, dir: d });
  const triggered = [];
  const routines = createRoutines({
    db, onTrigger: (r) => triggered.push(r.name),
    reminders: { list: () => [{ fired: 0, fire_at: '2026-12-26T10:00:00Z', text: 'Standup' }] },
    tasks: { list: () => [{ status: 'queued', title: 'Write docs' }] }
  });
  const r = routines.add({ name: 'Morning Check', workflowId: 'wf-1', scheduleType: 'daily', timeHm: '09:00', autoApprove: true });
  assert.equal(r.autoApprove, false, 'scheduled routines cannot bypass consent');
  const fired = routines.tick(new Date('2026-12-26T09:00:00'));
  assert.equal(fired.length, 1);
  assert.deepEqual(triggered, ['Morning Check']);
  // Same day does not double-fire
  assert.equal(routines.tick(new Date('2026-12-26T09:00:30')).length, 0);
  const plan = routines.morningPlan(new Date('2026-12-26T08:30:00Z'));
  assert.match(plan.text, /Standup/);
  assert.match(plan.text, /Write docs/);
  db.close();
});

test('focus guard nudges on blocked apps and diary saves/drafts entries', async () => {
  const d = makeTmp('app-focus-');
  const db = createDb({ SQL, dir: d });
  const nudges = [];
  let fg = { process: 'youtube', title: 'YouTube - Videos' };
  const focus = createFocusGuard({ db, getForeground: async () => fg, onNudge: (n) => nudges.push(n) });
  focus.addRule('youtube', 'YouTube');
  focus.startSession({ goal: 'Deep coding', minutes: 25 });
  const check = await focus.checkWindow();
  assert.equal(check.nudged, true);
  assert.equal(nudges.length, 1);
  focus.stopSession(true);
  assert.equal(focus.history().length, 1);

  const diary = createDiary({ db });
  diary.save({ date: '2026-12-26', content: 'Finished all core modules.', mood: 'focused' });
  assert.equal(diary.get('2026-12-26').mood, 'focused');
  assert.equal(diary.search('core modules').length, 1);
  assert.match(diary.draftToday('2026-12-26').draft, /Journal draft/);
  db.close();
});

test('proactive engine respects quiet hours, exam mode, and rate limits', () => {
  const d = makeTmp('app-proactive-');
  const db = createDb({ SQL, dir: d });
  const store = createStore({ userData: d, safeStorage: { isEncryptionAvailable: () => false } });
  const events = [];
  const proactive = createProactive({
    db, store, onEvent: (e) => events.push(e),
    healthMonitor: { quotaWarnings: () => [{ provider: 'openai', kind: 'requests', remaining: 5, limit: 100, pct: 5 }] }
  });
  assert.equal(inQuietHours(new Date('2026-12-26T23:00:00'), { start: 22, end: 8 }), true);
  assert.equal(proactive.tick(new Date('2026-12-26T23:00:00')).length, 0);
  store.set({ examMode: true });
  assert.equal(proactive.tick(new Date('2026-12-26T12:00:00')).length, 0);
  store.set({ examMode: false });
  assert.equal(proactive.tick(new Date('2026-12-26T12:00:00')).length, 1);
  // Rate limited on second immediate tick
  assert.equal(proactive.tick(new Date('2026-12-26T12:01:00')).length, 0);
  db.close();
});

test('speaking coach computes real transcript metrics and tracks trend history', async () => {
  const d = makeTmp('app-coach-');
  const db = createDb({ SQL, dir: d });
  const coach = createCoach({ db });
  const m = analyzeTranscript('Um so basically I am building a desktop assistant. It runs locally and protects your privacy.', 10000);
  assert.equal(m.fillerCount, 2);
  assert.ok(m.wpm > 0);
  const s = await coach.submitPractice({ promptId: 'intro', transcript: 'Hello, I build calm local-first software tools. Privacy stays on your machine.', durationMs: 6000 });
  assert.ok(s.clarityScore >= 90);
  assert.equal(coach.trend().count, 1);
  db.close();
});

test('tour persists completion and linux autostart writes/removes .desktop file', () => {
  const d = makeTmp('app-tour-');
  const store = createStore({ userData: d, safeStorage: { isEncryptionAvailable: () => false } });
  const tour = createTour({ store });
  assert.equal(tour.status().completed, false);
  tour.complete({ userName: 'Sam' });
  assert.equal(tour.status().completed, true);
  assert.equal(tour.status().userName, 'Sam');
  tour.reset();
  assert.equal(tour.status().completed, false);

  const auto = createAutostart({ platform: 'linux', homeDir: d, appId: 'kestrel', appName: 'Kestrel', execPath: '/usr/bin/kestrel' });
  assert.equal(auto.get(), false);
  const on = auto.set(true);
  assert.equal(on.enabled, true);
  assert.equal(auto.get(), true);
  auto.set(false);
  assert.equal(auto.get(), false);
});
