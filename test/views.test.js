'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { createDb } = require('../src/db');
const { createFolders } = require('../src/folders');
const { createFeedback } = require('../src/feedback');
const { createOverview } = require('../src/overview');
const { createMap } = require('../src/map');
const { createMemory } = require('../src/memory');
const { createUsage } = require('../src/usage');

let SQL;
test.before(async () => { SQL = await initSqlJs(); });
const _tmpDirs = [];
const tmp = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-' + tag + '-')); _tmpDirs.push(d); return d; };
test.after(() => { for (const d of _tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

function setup() {
  const base = tmp('views');
  const db = createDb({ SQL, dir: path.join(base, 'data') });
  return { base, db };
}

// ---- Folders ----------------------------------------------------------------
test('folders: add, index text files, search, toggle, reindex and remove', () => {
  const { base, db } = setup();
  const docs = path.join(base, 'docs');
  fs.mkdirSync(path.join(docs, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(docs, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(docs, 'notes.md'), '# Plans\nThe needle is in the first file.\nSecond line.');
  fs.writeFileSync(path.join(docs, 'sub', 'list.txt'), 'alpha\nbeta needle\n');
  fs.writeFileSync(path.join(docs, 'image.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));
  fs.writeFileSync(path.join(docs, 'disguised.txt'), Buffer.from([0, 0, 1, 2, 0]));
  fs.writeFileSync(path.join(docs, 'node_modules', 'skip.txt'), 'needle should be skipped');
  fs.writeFileSync(path.join(docs, '.hidden.txt'), 'hidden');
  const folders = createFolders({ db, contentDir: path.join(base, 'data', 'source-content') });

  const r = folders.add(docs);
  assert.equal(r.ok, true);
  assert.equal(r.stats.files, 2, 'only the two text files are indexed');
  assert.ok(r.stats.skipped >= 3, 'binary, disguised binary, skipped directory and hidden files are skipped');
  const list = folders.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'docs');
  assert.equal(list[0].enabled, true);
  assert.equal(list[0].files, 2);
  assert.ok(list[0].indexedAt);
  // Stored content files exist next to the DB.
  assert.equal(fs.readdirSync(path.join(base, 'data', 'source-content')).length, 2);

  const s = folders.search('NEEDLE');
  assert.equal(s.ok, true);
  assert.equal(s.total, 2);
  assert.equal(s.results.length, 2);
  assert.ok(s.results.some((x) => x.rel === 'notes.md' && x.line === 2 && /needle/.test(x.snippet)));
  assert.ok(s.results.some((x) => x.rel === 'sub/list.txt'));
  assert.equal(folders.search('x').ok, false, 'too short');
  assert.equal(folders.search('needle', { folderId: 999 }).total, 0);

  // Toggle off: results mark the folder as disabled; reindex picks up edits.
  folders.toggle(list[0].id, false);
  assert.equal(folders.get(list[0].id).enabled, false);
  assert.equal(folders.search('needle').results[0].enabled, false);
  fs.writeFileSync(path.join(docs, 'new.txt'), 'fresh needle here');
  const re = folders.reindex(list[0].id);
  assert.equal(re.stats.files, 3);
  assert.equal(folders.search('needle').total, 3);
  // Duplicate and invalid paths are refused with clear messages.
  assert.throws(() => folders.add(docs), /already in the list/);
  assert.throws(() => folders.add(path.join(base, 'missing')), /does not exist/);
  fs.writeFileSync(path.join(base, 'afile.txt'), 'x');
  assert.throws(() => folders.add(path.join(base, 'afile.txt')), /not a folder/);
  // Remove deletes rows and content files.
  assert.equal(folders.remove(list[0].id), true);
  assert.equal(folders.list().length, 0);
  assert.equal(fs.readdirSync(path.join(base, 'data', 'source-content')).length, 0);
  db.close();
});

test('folders: file count and size limits are enforced', () => {
  const { base, db } = setup();
  const docs = path.join(base, 'many');
  fs.mkdirSync(docs);
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(docs, 'f' + i + '.txt'), 'word '.repeat(50));
  fs.writeFileSync(path.join(docs, 'big.txt'), 'x'.repeat(500));
  const folders = createFolders({ db, contentDir: path.join(base, 'c'), limits: { maxFiles: 3, maxFileBytes: 400, maxDepth: 2, maxCharsPerFile: 1000 } });
  const r = folders.add(docs);
  assert.equal(r.stats.files, 3);
  assert.equal(r.stats.truncated, true);
  db.close();
});

// ---- Feedback ---------------------------------------------------------------
test('feedback: notes are stored in a local outbox and never sent', () => {
  const dir = tmp('fb');
  let t = 1798230000000;
  const fb = createFeedback({ dir, appVersion: '9.9.9', platform: 'win32', osRelease: '10.0', now: () => new Date(t++).toISOString() });
  assert.throws(() => fb.send({ text: '   ' }), /Write a short note/);
  assert.throws(() => fb.send({ text: 'x'.repeat(4001) }), /too long/);
  const r = fb.send({ text: '  The Map view is slow.\r\nSecond line.  ' });
  assert.equal(r.ok, true);
  assert.equal(r.sent, false);
  assert.match(r.message, /Saved on this computer/);
  assert.equal(r.entry.text, 'The Map view is slow.\nSecond line.');
  assert.equal(r.entry.appVersion, '9.9.9');
  const r2 = fb.send({ text: 'Second note' });
  const st = fb.status();
  assert.equal(st.count, 2);
  assert.equal(st.unsent, 2);
  assert.equal(st.sendsOverNetwork, false);
  assert.equal(st.file, path.join(dir, 'feedback-outbox.json'));
  const list = fb.list();
  assert.equal(list[0].text, 'Second note', 'newest first');
  const disk = JSON.parse(fs.readFileSync(st.file, 'utf8'));
  assert.equal(disk.length, 2);
  assert.equal(fb.remove(r.entry.id), true);
  assert.equal(fb.list().length, 1);
  assert.equal(fb.remove('missing'), false);
});

// ---- Overview ----------------------------------------------------------------
test('overview: weekly numbers come from local data only', () => {
  const { base, db } = setup();
  const memory = createMemory({ dir: path.join(base, 'companion') });
  memory.add({ key: 'name', value: 'Dosta' });
  memory.add({ key: 'note 2026-12-26', value: 'buy milk', source: 'intent' });
  const usage = createUsage({ db });
  usage.record({ provider: 'custom', model: 'gpt-4o', inputTokens: 1000, outputTokens: 500, pricing: { inputPer1M: 2, outputPer1M: 4 } });
  const s = db.startSession('typed');
  db.addMessage(s, 'user', 'hello');
  db.addMessage(s, 'assistant', 'hi there');
  db.addMessage(s, 'user', 'broken please');
  db.addMessage(s, 'assistant', '[error] nope', 'error');
  db.logActivity('workflow_run', 'ran morning');
  const shotDir = path.join(base, 'screenshots'); fs.mkdirSync(shotDir); fs.writeFileSync(path.join(shotDir, 'a.png'), 'x'); fs.writeFileSync(path.join(shotDir, 'b.png'), 'x'); fs.writeFileSync(path.join(shotDir, 'c.txt'), 'x');
  const my = createOverview({
    db, memory, screenshotsDir: shotDir,
    workflows: { list: () => [{ id: 'w1', name: 'morning' }] },
    folders: { stats: () => ({ folders: 1, enabled: 1, files: 4, chars: 100 }) }
  });
  const st = my.stats();
  assert.equal(st.range.days, 7);
  assert.match(st.range.from, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(st.week.length, 7);
  assert.equal(st.sessions, 1);
  assert.equal(st.asks, 2);
  assert.equal(st.replies, 1, 'error messages are not counted as replies');
  assert.equal(st.errors, 1);
  assert.equal(st.activeDays, 1);
  assert.equal(st.usage.requests, 1);
  assert.equal(st.usage.inputTokens, 1000);
  assert.ok(st.usage.costUsd > 0);
  assert.equal(st.totals.memoryFacts, 2);
  assert.equal(st.totals.notes, 1);
  assert.equal(st.totals.routines, 1);
  assert.equal(st.totals.files, 4);
  assert.equal(st.totals.screenshots, 2);
  assert.equal(st.localOnly, true);
  const kept = Object.fromEntries(st.kept.map((k) => [k.label, k.value]));
  assert.equal(kept['Indexed folders'], 1);
  assert.equal(kept['Saved notes'], 1);
  assert.ok(st.uses.some((u) => u.label === 'workflow_run' && u.count === 1));
  assert.match(st.shareText, /Kestrel weekly summary/);
  assert.match(st.shareText, /Sessions: 1/);
  assert.match(st.shareText, /Calculated locally/);
  db.close();
});

// ---- Map ---------------------------------------------------------------------
test('map: nodes, edges, saved positions and related links', () => {
  const { base, db } = setup();
  const memory = createMemory({ dir: path.join(base, 'companion') });
  memory.add({ key: 'name', value: 'Dosta' });
  memory.add({ key: 'note x', value: 'a saved note', source: 'intent' });
  const s = db.startSession('typed');
  db.addMessage(s, 'user', 'hello');
  db.addMessage(s, 'assistant', 'hi');
  const workflows = { list: () => [{ id: 'w1', name: 'Tax papers morning', description: 'tax papers', steps: [{ op: 'wait', ms: 1 }] }] };
  const folders = { list: () => [{ id: 3, name: 'tax papers', files: 2, enabled: true }] };
  const map = createMap({ db, memory, workflows, folders });
  const g = map.get();
  const types = (t) => g.nodes.filter((n) => n.type === t);
  assert.equal(g.nodes[0].id, 'home');
  assert.equal(types('session').length, 1);
  assert.equal(types('routine').length, 1);
  assert.equal(types('folder').length, 1);
  assert.equal(types('keep').length, 1, 'the note key is not a keep node');
  assert.equal(types('keep')[0].label, 'name');
  assert.ok(g.edges.some((e) => e.from === 'home' && e.to === 'routine:w1'));
  assert.ok(g.edges.some((e) => e.from === 'routine:w1' && e.to === 'folder:3' && e.kind === 'related'), 'shared words link routine and folder');
  for (const n of g.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  // Saved positions win and survive a new map instance.
  assert.equal(map.set('positions', { ['session:' + s]: { x: 120, y: -40 } }), true);
  const again = createMap({ db, memory, workflows, folders }).get();
  const node = again.nodes.find((n) => n.id === 'session:' + s);
  assert.deepEqual([node.x, node.y], [120, -40]);
  assert.throws(() => map.set('bad key!', 1), /invalid map key/);
  assert.equal(map.set('positions', { ['session:' + s]: { x: 99999, y: -99999 } }), true);
  const clamped = createMap({ db, memory, workflows, folders }).get().nodes.find((n) => n.id === 'session:' + s);
  assert.deepEqual([clamped.x, clamped.y], [1200, -900]);
  db.close();
});
