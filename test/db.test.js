'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { createDb, verifiedDatabase } = require('../src/db');

let SQL;
test.before(async () => { SQL = await initSqlJs(); });

const _tmpDirs = [];
const dir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-db-')); _tmpDirs.push(d); return d; };
test.after(() => { for (const d of _tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } });

test('sessions and messages persist and reload', () => {
  const d = dir();
  const db = createDb({ SQL, dir: d });
  const s = db.startSession('typed');
  db.addMessage(s, 'user', 'hello', null);
  db.addMessage(s, 'assistant', 'hi', null);
  assert.equal(db.messages(s).length, 2);
  assert.equal(db.messages(s)[0].text, 'hello');
  db.close();

  const again = createDb({ SQL, dir: d });
  const sessions = again.sessions();
  assert.equal(sessions.length, 1);
  assert.equal(again.messages(sessions[0].id).length, 2);
  assert.ok(again.activity().length >= 1, 'session start is logged to activity');
  again.close();
});

test('reminders due query and firing', () => {
  const db = createDb({ SQL, dir: dir() });
  const id = db.addReminder('stretch', '2026-12-25T10:00:00.000Z');
  db.addReminder('later', '2099-01-01T00:00:00.000Z');
  const due = db.dueReminders('2026-12-25T10:00:01.000Z');
  assert.equal(due.length, 1);
  assert.equal(due[0].id, id);
  db.markReminderFired(id);
  assert.equal(db.dueReminders('2026-12-25T10:00:02.000Z').length, 0);
  db.removeReminder(id);
  assert.equal(db.reminders().length, 1);
  db.close();
});

test('preferences upsert as JSON', () => {
  const db = createDb({ SQL, dir: dir() });
  db.setPref('tour', { step: 2 });
  db.setPref('tour', { step: 3 });
  assert.deepEqual(db.getPref('tour'), { step: 3 });
  assert.equal(db.getPref('missing'), null);
  db.close();
});

test('every save rotates the previous good file to assistant.db.bak and keeps a generation', () => {
  const d = dir();
  const db = createDb({ SQL, dir: d });
  db.setPref('gen', 1);
  assert.equal(db.persist().ok, true);
  assert.ok(fs.existsSync(path.join(d, 'assistant.db')));
  // Migration persisted generation 1 during init, so gen 2 rotates generation 1 into .bak.
  db.setPref('gen', 2);
  assert.equal(db.persist().ok, true);
  assert.equal(db.lastPersistError(), null);
  const backup = verifiedDatabase(SQL, fs.readFileSync(path.join(d, 'assistant.db.bak')));
  const main = verifiedDatabase(SQL, fs.readFileSync(path.join(d, 'assistant.db')));
  const gen = (cand) => cand.exec("SELECT value_text FROM app_meta WHERE key = 'save_generation'")[0].values[0][0];
  assert.ok(Number(gen(main)) > Number(gen(backup)));
  backup.close(); main.close();
  assert.ok(!fs.existsSync(path.join(d, 'assistant.db.new')), 'the pending file is renamed into place');
  db.close();
});

test('a corrupt assistant.db is recovered from assistant.db.bak and the bad file is kept aside', () => {
  const d = dir();
  const first = createDb({ SQL, dir: d });
  first.setPref('keep', 'from-backup');
  first.persist();
  first.setPref('keep', 'newer');
  first.persist();
  fs.writeFileSync(path.join(d, 'assistant.db'), Buffer.from('this is not a sqlite database at all'));
  const logs = [];
  const db = createDb({ SQL, dir: d, log: (m) => logs.push(m) });
  assert.equal(db.recoveredFrom, 'backup');
  assert.equal(db.getPref('keep'), 'from-backup');
  assert.ok(logs.some((m) => /recovered database generation/.test(m)));
  const aside = fs.readdirSync(d).filter((f) => f.startsWith('assistant.db.replaced-'));
  assert.equal(aside.length, 1, 'the corrupt main file is kept, not deleted');
  db.close();
  const again = createDb({ SQL, dir: d });
  assert.equal(again.recoveredFrom, '');
  assert.equal(again.getPref('keep'), 'from-backup');
  again.close();
});

test('a valid assistant.db.new with a higher generation wins over main and backup', () => {
  const d = dir();
  let db = createDb({ SQL, dir: d });
  db.setPref('where', 'old');
  db.persist();
  db.persist();
  db.close();
  const tmp = verifiedDatabase(SQL, fs.readFileSync(path.join(d, 'assistant.db')));
  tmp.run("UPDATE preferences SET value_json = '\"pending\"' WHERE key = 'where'");
  tmp.run("INSERT INTO app_meta (key, value_text) VALUES ('save_generation', '99') ON CONFLICT(key) DO UPDATE SET value_text = excluded.value_text");
  fs.writeFileSync(path.join(d, 'assistant.db.new'), Buffer.from(tmp.export()));
  tmp.close();
  const rec = createDb({ SQL, dir: d });
  assert.equal(rec.recoveredFrom, 'pending');
  assert.equal(rec.getPref('where'), 'pending');
  rec.close();
});

test('all corrupt candidate files raise an error instead of silently starting empty', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, 'assistant.db'), 'broken-main');
  fs.writeFileSync(path.join(d, 'assistant.db.bak'), 'broken-backup');
  assert.throws(() => createDb({ SQL, dir: d }), (e) => e instanceof AggregateError && /unreadable/.test(e.message));
  const fresh = createDb({ SQL, dir: dir() });
  assert.equal(fresh.recoveredFrom, '');
  assert.deepEqual(fresh.sessions(), []);
  fresh.close();
});

test('schema migrations upgrade a v1 database to v2 and size cap prunes old logs', () => {
  const d = dir();
  // Create a v1 assistant.db without v2 tables
  const leg = new SQL.Database();
  leg.run(require('../src/db').SCHEMA);
  leg.run("INSERT INTO companion_sessions (started_at, title) VALUES (datetime('now'), 'legacy')");
  fs.writeFileSync(path.join(d, 'assistant.db'), Buffer.from(leg.export()));
  leg.close();

  const db = createDb({ SQL, dir: d });
  assert.equal(db.schemaVersion, 4);
  assert.equal(db.stats().schemaVersion, 4);
  assert.equal(db.sessions()[0].title, 'legacy');
  // Verify v2 tables exist
  assert.equal(db.all('SELECT * FROM tasks').length, 0);
  assert.equal(db.all('SELECT * FROM routines').length, 0);
  assert.equal(db.all('SELECT * FROM diary_entries').length, 0);
  assert.equal(db.all('SELECT * FROM sources').length, 0);
  // Verify v3 Perch tables exist
  assert.equal(db.all('SELECT * FROM clipboard_items').length, 0);
  assert.equal(db.all('SELECT * FROM shelf_items').length, 0);
  assert.equal(db.all('SELECT * FROM calendar_feeds').length, 0);
  assert.equal(db.all('SELECT * FROM meeting_notes').length, 0);
  assert.equal(db.all('SELECT * FROM scripts').length, 0);
  assert.equal(db.all('SELECT * FROM agent_events').length, 0);
  // Verify v4 Kestrel Meetings tables exist
  assert.equal(db.all('SELECT * FROM meeting_meta').length, 0);
  assert.equal(db.all('SELECT * FROM meeting_speakers').length, 0);
  assert.equal(db.all('SELECT * FROM meeting_visuals').length, 0);
  db.close();

  // Verify size cap refuses impossible save after pruning
  const d2 = dir();
  const capped = createDb({ SQL, dir: d2, maxBytes: 1024 });
  const res = capped.persist();
  assert.equal(res.ok, false);
  assert.match(res.error, /size cap/i);
  capped.close();
});

test('folders and indexed source files persist', () => {
  const d = dir();
  let db = createDb({ SQL, dir: d });
  db.run("INSERT INTO folders (path, name, enabled, created_at) VALUES ('C:/notes', 'notes', 1, '2026-12-26T00:00:00Z')");
  const fid = db.get('SELECT last_insert_rowid() AS id').id;
  db.run("INSERT INTO source_files (folder_id, rel, size, chars, content_file, indexed_at) VALUES (?, 'a.txt', 3, 3, 'f1-a.txt', '2026-12-26T00:00:00Z')", [fid]);
  db.close();
  db = createDb({ SQL, dir: d });
  assert.equal(db.all('SELECT * FROM folders').length, 1);
  assert.equal(db.all('SELECT * FROM source_files')[0].rel, 'a.txt');
  db.close();
});

test('Phase 2: 0-byte main, corrupt .new, newer schema downgrade refusal, transactional rollback, and stats diagnostics', () => {
  const { verifiedDatabase, applyMigrations, MIGRATIONS } = require('../src/db');

  // 0-byte rejected by verifiedDatabase cleanly
  assert.throws(() => verifiedDatabase(SQL, Buffer.alloc(0)), /empty/);

  // 0-byte main + corrupt .new recovers cleanly from .bak
  const d1 = dir();
  let db1 = createDb({ SQL, dir: d1 });
  const s1 = db1.startSession('typed', 'keep-me');
  db1.addMessage(s1, 'user', 'saved before truncation');
  db1.persist();
  db1.addMessage(s1, 'assistant', 'backup baseline');
  db1.persist();
  db1.close();
  fs.writeFileSync(path.join(d1, 'assistant.db'), Buffer.alloc(0));
  fs.writeFileSync(path.join(d1, 'assistant.db.new'), 'corrupt-pending');
  const rec = createDb({ SQL, dir: d1 });
  assert.equal(rec.recoveredFrom, 'backup');
  assert.equal(rec.stats().recoveredFrom, 'backup');
  assert.equal(rec.stats().backupExists, true);
  assert.equal(rec.stats().lastPersistError, null);
  assert.ok(rec.messages(s1).length >= 1);
  rec.close();

  // Corrupt .new ignored when main is valid
  const d2 = dir();
  let db2 = createDb({ SQL, dir: d2 });
  db2.startSession('typed', 'valid-main');
  db2.close();
  fs.writeFileSync(path.join(d2, 'assistant.db.new'), 'partial-write-garbage');
  const okMain = createDb({ SQL, dir: d2 });
  assert.equal(okMain.recoveredFrom, '');
  assert.equal(okMain.sessions()[0].title, 'valid-main');
  okMain.close();

  // Newer schema version refuses silent downgrade
  const d3 = dir();
  const futureDb = new SQL.Database();
  futureDb.run("CREATE TABLE app_meta (key TEXT PRIMARY KEY, value_text TEXT NOT NULL)");
  futureDb.run("INSERT INTO app_meta (key, value_text) VALUES ('schema_version', '999')");
  fs.writeFileSync(path.join(d3, 'assistant.db'), Buffer.from(futureDb.export()));
  futureDb.close();
  assert.throws(() => createDb({ SQL, dir: d3 }), /newer than supported/);

  // Failed migration rolls back atomically (no partial table left behind)
  const mem = new SQL.Database();
  applyMigrations(mem);
  const badVer = MIGRATIONS[MIGRATIONS.length - 1].version + 1;
  MIGRATIONS.push({
    version: badVer,
    name: 'intentional-fail',
    up: (inner) => {
      inner.run('CREATE TABLE should_rollback (id INTEGER PRIMARY KEY)');
      throw new Error('simulated mid-migration failure');
    }
  });
  try {
    assert.throws(() => applyMigrations(mem), /rolled back/);
    const check = mem.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='should_rollback'");
    assert.equal(check.length, 0, 'partial table must be rolled back');
  } finally {
    MIGRATIONS.pop();
    mem.close();
  }
});
