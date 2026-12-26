'use strict';
// SQLite store using sql.js (WASM, no native module).
// Recovery ladder: main DB, pending `.new` file, and rolling `.bak` backup are
// all checked with PRAGMA quick_check; the highest save generation wins.
// Atomic saves write `.new`, verify, rotate current good DB to `.bak`, rename.
// Supports idempotent schema migrations (tracked in app_meta.schema_version) and
// a configurable database size cap (default 512 MB) with oldest-log pruning.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;
const DB_FILENAME = 'assistant.db';

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS companion_sessions (
  id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, ended_at TEXT,
  pack TEXT DEFAULT '', title TEXT DEFAULT '', audio_path TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS companion_messages (
  id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES companion_sessions(id),
  ts TEXT NOT NULL, channel TEXT NOT NULL, text TEXT NOT NULL, mode TEXT,
  used_screenshot INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_companion_messages_session ON companion_messages(session_id);
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY, task_id INTEGER, fire_at TEXT NOT NULL,
  fired INTEGER DEFAULT 0, text TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, action_type TEXT NOT NULL, summary TEXT NOT NULL,
  detail TEXT, status TEXT DEFAULT 'done', created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value_text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS session_summaries (session_id INTEGER PRIMARY KEY, summary TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  enabled INTEGER DEFAULT 1, created_at TEXT NOT NULL, indexed_at TEXT
);
CREATE TABLE IF NOT EXISTS source_files (
  id INTEGER PRIMARY KEY, folder_id INTEGER NOT NULL REFERENCES folders(id),
  rel TEXT NOT NULL, size INTEGER DEFAULT 0, chars INTEGER DEFAULT 0,
  content_file TEXT, indexed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_files_folder ON source_files(folder_id);
`;

const MIGRATIONS = [
  {
    version: 1,
    name: 'baseline',
    up: (db) => { db.run(SCHEMA_V1); }
  },
  {
    version: 2,
    name: 'tasks-routines-diary-focus-coach-recall-proactive-consent',
    up: (db) => {
      try { db.run("ALTER TABLE reminders ADD COLUMN recurrence TEXT DEFAULT ''"); } catch { /* exists */ }
      try { db.run('ALTER TABLE reminders ADD COLUMN completed_at TEXT'); } catch { /* exists */ }
      db.run(`
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'queued', current_step INTEGER DEFAULT 0,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, error TEXT DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS task_steps (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          step_index INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL,
          payload_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending',
          requires_consent INTEGER DEFAULT 0, result_text TEXT DEFAULT '',
          started_at TEXT, finished_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_task_steps_task ON task_steps(task_id, step_index);
        CREATE TABLE IF NOT EXISTS routines (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, workflow_id TEXT NOT NULL,
          schedule_type TEXT NOT NULL DEFAULT 'daily', time_hm TEXT NOT NULL DEFAULT '09:00',
          days_json TEXT NOT NULL DEFAULT '[1,2,3,4,5]', enabled INTEGER DEFAULT 1,
          auto_approve INTEGER DEFAULT 0, last_run_at TEXT, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS diary_entries (
          date TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '',
          mood TEXT DEFAULT '', generated INTEGER DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS focus_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT, app_pattern TEXT NOT NULL UNIQUE,
          label TEXT DEFAULT '', enabled INTEGER DEFAULT 1, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS focus_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT, goal TEXT DEFAULT '',
          started_at TEXT NOT NULL, ended_at TEXT, planned_minutes INTEGER DEFAULT 25,
          nudges INTEGER DEFAULT 0, completed INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS coach_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT, prompt_id TEXT DEFAULT '',
          prompt_text TEXT NOT NULL, transcript TEXT NOT NULL,
          duration_ms INTEGER DEFAULT 0, word_count INTEGER DEFAULT 0,
          wpm REAL DEFAULT 0, filler_count INTEGER DEFAULT 0,
          clarity_score REAL DEFAULT 0, feedback TEXT DEFAULT '',
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sources (
          id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL,
          origin_path TEXT DEFAULT '', mime TEXT DEFAULT '', size INTEGER DEFAULT 0,
          topics_json TEXT NOT NULL DEFAULT '[]', chunk_count INTEGER DEFAULT 0,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS source_chunks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
          chunk_index INTEGER NOT NULL, text TEXT NOT NULL,
          terms_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE INDEX IF NOT EXISTS idx_source_chunks_source ON source_chunks(source_id);
        CREATE TABLE IF NOT EXISTS proactive_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
          title TEXT NOT NULL, body TEXT NOT NULL,
          dismissed INTEGER DEFAULT 0, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS consent_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL,
          summary TEXT NOT NULL, decision TEXT NOT NULL,
          risk TEXT DEFAULT 'normal', created_at TEXT NOT NULL
        );
      `);
    }
  },
  {
    version: 3,
    name: 'perch-clipboard-shelf-calendar-meetings-scripts-agents',
    up: (db) => {
      db.run(`
        CREATE TABLE IF NOT EXISTS clipboard_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL DEFAULT 'text',
          content_enc TEXT NOT NULL DEFAULT '',
          meta_enc TEXT NOT NULL DEFAULT '',
          ocr_enc TEXT NOT NULL DEFAULT '',
          source_app TEXT NOT NULL DEFAULT '',
          preview TEXT NOT NULL DEFAULT '',
          hash TEXT NOT NULL DEFAULT '',
          pinned INTEGER NOT NULL DEFAULT 0,
          bytes INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_clipboard_created ON clipboard_items(created_at);
        CREATE TABLE IF NOT EXISTS shelf_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          path TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '',
          added_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS calendar_feeds (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL DEFAULT '',
          provider TEXT NOT NULL DEFAULT 'ics',
          url_enc TEXT NOT NULL DEFAULT '',
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS meeting_notes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL DEFAULT '',
          started_at TEXT NOT NULL,
          ended_at TEXT,
          status TEXT NOT NULL DEFAULT 'recording',
          transcript_enc TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL DEFAULT '',
          decisions_json TEXT NOT NULL DEFAULT '[]',
          actions_json TEXT NOT NULL DEFAULT '[]',
          audio_deleted INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS scripts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL DEFAULT '',
          body_enc TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS agent_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tool TEXT NOT NULL DEFAULT '',
          session_id TEXT NOT NULL DEFAULT '',
          kind TEXT NOT NULL DEFAULT 'status',
          summary TEXT NOT NULL DEFAULT '',
          command TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'seen',
          created_at TEXT NOT NULL
        );
      `);
    }
  },
  {
    version: 4,
    name: 'kestrel-meetings-v4-meta-speakers-visuals',
    up: (db) => {
      db.run(`
        CREATE TABLE IF NOT EXISTS meeting_meta (
          meeting_id INTEGER PRIMARY KEY,
          template TEXT NOT NULL DEFAULT 'standup',
          attendees_json TEXT NOT NULL DEFAULT '[]',
          agenda_enc TEXT NOT NULL DEFAULT '',
          typed_notes_enc TEXT NOT NULL DEFAULT '',
          minutes_enc TEXT NOT NULL DEFAULT '',
          audio_dir TEXT NOT NULL DEFAULT '',
          audio_retained INTEGER NOT NULL DEFAULT 0,
          cloud_tx INTEGER NOT NULL DEFAULT 0,
          cloud_sum INTEGER NOT NULL DEFAULT 0,
          capture_visuals INTEGER NOT NULL DEFAULT 0,
          full_video_opt_in INTEGER NOT NULL DEFAULT 0,
          post_meeting_mode INTEGER NOT NULL DEFAULT 0,
          source_app TEXT NOT NULL DEFAULT '',
          vocab_json TEXT NOT NULL DEFAULT '[]',
          emphasis_phrases_json TEXT NOT NULL DEFAULT '[]',
          off_record_log_json TEXT NOT NULL DEFAULT '[]',
          disk_bytes INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS meeting_speakers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          meeting_id INTEGER NOT NULL,
          speaker_key TEXT NOT NULL,
          display_name TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT 'track',
          UNIQUE(meeting_id, speaker_key)
        );
        CREATE TABLE IF NOT EXISTS meeting_visuals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          meeting_id INTEGER NOT NULL,
          kind TEXT NOT NULL DEFAULT 'screenshot',
          trigger_kind TEXT NOT NULL DEFAULT 'manual',
          ts TEXT NOT NULL,
          offset_ms INTEGER NOT NULL DEFAULT 0,
          file_enc_path TEXT NOT NULL DEFAULT '',
          phash TEXT NOT NULL DEFAULT '',
          ocr_enc TEXT NOT NULL DEFAULT '',
          width INTEGER NOT NULL DEFAULT 0,
          height INTEGER NOT NULL DEFAULT 0,
          bytes INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_meeting_visuals_mid ON meeting_visuals(meeting_id);
        CREATE INDEX IF NOT EXISTS idx_meeting_speakers_mid ON meeting_speakers(meeting_id);
      `);
    }
  }
];

const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

function verifiedDatabase(SQL, bytes) {
  if (!bytes || !bytes.length) throw new Error('SQLite database file is empty (0 bytes).');
  const candidate = new SQL.Database(bytes);
  try {
    const result = candidate.exec('PRAGMA quick_check');
    const value = result && result[0] && result[0].values && result[0].values[0] && result[0].values[0][0];
    if (value !== 'ok') {
      throw new Error('SQLite integrity check failed: ' + (value || 'no result'));
    }
    return candidate;
  } catch (err) {
    try { candidate.close(); } catch { /* ignore */ }
    throw err;
  }
}

function readMetaInt(candidate, key) {
  try {
    const result = candidate.exec("SELECT value_text FROM app_meta WHERE key = '" + key + "'");
    return Number(result && result[0] && result[0].values && result[0].values[0] && result[0].values[0][0]) || 0;
  } catch { return 0; }
}

function databaseGeneration(candidate) { return readMetaInt(candidate, 'save_generation'); }

function getSchemaVersion(candidate) { return readMetaInt(candidate, 'schema_version'); }

function applyMigrations(db, log = () => {}) {
  db.run('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value_text TEXT NOT NULL)');
  const current = getSchemaVersion(db);
  if (current > LATEST_SCHEMA_VERSION) {
    throw new Error('Database schema v' + current + ' is newer than supported v' + LATEST_SCHEMA_VERSION + '; refusing to downgrade.');
  }
  let applied = 0;
  for (const m of MIGRATIONS) {
    if (m.version > current) {
      db.run('BEGIN TRANSACTION');
      try {
        m.up(db);
        db.run(
          "INSERT INTO app_meta (key, value_text) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value_text = excluded.value_text",
          [String(m.version)]
        );
        db.run('COMMIT');
        applied++;
        log('[db] applied migration v' + m.version + ' (' + m.name + ')');
      } catch (err) {
        try { db.run('ROLLBACK'); } catch { /* ignore */ }
        throw new Error('Migration v' + m.version + ' (' + m.name + ') failed and was rolled back: ' + String((err && err.message) || err));
      }
    }
  }
  return { from: current, to: LATEST_SCHEMA_VERSION, applied };
}

function renameReplace(source, target) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try { fs.renameSync(source, target); return; }
    catch (error) {
      lastError = error;
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
    }
  }
  throw lastError;
}

function atomicReplace(target, bytes) {
  const temp = target + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
  let fd = null;
  try {
    fd = fs.openSync(temp, 'w', 0o600);
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    renameReplace(temp, target);
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* closed */ } }
    if (fs.existsSync(temp)) { try { fs.unlinkSync(temp); } catch { /* gone */ } }
  }
}

function loadDatabaseWithRecovery(SQL, file, log = () => {}) {
  const backupFile = file + '.bak';
  const candidatePaths = [file, file + '.new', backupFile];
  const valid = [];
  const failures = [];
  for (const candidatePath of candidatePaths) {
    if (!fs.existsSync(candidatePath)) continue;
    try {
      const candidate = verifiedDatabase(SQL, fs.readFileSync(candidatePath));
      valid.push({ path: candidatePath, db: candidate, generation: databaseGeneration(candidate) });
    } catch (error) {
      failures.push({ path: candidatePath, error: error.message });
    }
  }
  if (!valid.length) {
    if (!candidatePaths.some((p) => fs.existsSync(p))) return { db: new SQL.Database(), recoveredFrom: '', generation: 0, failures };
    throw new AggregateError(failures.map((f) => new Error(f.path + ': ' + f.error)), 'The database, recovery candidate, and backup are all unreadable.');
  }
  const priority = (p) => (p === file ? 2 : p.endsWith('.new') ? 1 : 0);
  valid.sort((a, b) => b.generation - a.generation || priority(b.path) - priority(a.path));
  const selected = valid[0];
  for (const item of valid.slice(1)) item.db.close();
  let recoveredFrom = '';
  if (selected.path !== file) {
    recoveredFrom = selected.path.endsWith('.new') ? 'pending' : 'backup';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (fs.existsSync(file)) { try { renameReplace(file, file + '.replaced-' + stamp); } catch { /* keep going */ } }
    log('[db] recovered database generation ' + selected.generation + ' from ' + path.basename(selected.path));
  }
  return { db: selected.db, recoveredFrom, generation: selected.generation, failures };
}

function createDb({ SQL, dir, filename = DB_FILENAME, maxBytes = DEFAULT_MAX_BYTES, log = () => {} }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, filename);
  const backupFile = file + '.bak';
  const loaded = loadDatabaseWithRecovery(SQL, file, log);
  const db = loaded.db;
  db.run('PRAGMA foreign_keys = ON');
  const migration = applyMigrations(db, log);

  const all = (sql, params = []) => {
    const st = db.prepare(sql);
    st.bind(params);
    const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    st.free();
    return rows;
  };
  const get = (sql, params = []) => all(sql, params)[0] || null;
  const run = (sql, params = []) => db.run(sql, params);
  let timer = null;
  let lastPersistError = null;
  let lastBytes = 0;
  let sizeWarning = '';

  function pruneOldLogs() {
    run('DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY id DESC LIMIT 500)');
    run('DELETE FROM proactive_events WHERE id NOT IN (SELECT id FROM proactive_events ORDER BY id DESC LIMIT 200)');
    run('DELETE FROM consent_log WHERE id NOT IN (SELECT id FROM consent_log ORDER BY id DESC LIMIT 500)');
    try { db.run('VACUUM'); } catch { /* ignore */ }
  }

  const persist = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    try {
      const current = Number((get("SELECT value_text FROM app_meta WHERE key = 'save_generation'") || {}).value_text) || 0;
      const next = current + 1;
      run("INSERT INTO app_meta (key, value_text) VALUES ('save_generation', ?) ON CONFLICT(key) DO UPDATE SET value_text = excluded.value_text", [String(next)]);
      let exported = Buffer.from(db.export());
      if (exported.length > maxBytes) {
        log('[db] database exceeded ' + maxBytes + ' bytes; pruning old logs');
        pruneOldLogs();
        exported = Buffer.from(db.export());
      }
      if (exported.length > maxBytes) {
        throw new Error('Database size cap reached (' + exported.length + ' / ' + maxBytes + ' bytes). Export or remove old data.');
      }
      sizeWarning = exported.length > maxBytes * 0.85
        ? 'Database is above 85% of the configured size cap (' + Math.round(exported.length / 1048576) + ' MB).'
        : '';
      lastBytes = exported.length;
      const candidateFile = file + '.new';
      atomicReplace(candidateFile, exported);
      const candidate = verifiedDatabase(SQL, fs.readFileSync(candidateFile));
      const candidateGeneration = databaseGeneration(candidate);
      candidate.close();
      if (candidateGeneration !== next) throw new Error('Database save generation did not survive export.');
      if (fs.existsSync(file)) {
        try {
          const prevBytes = fs.readFileSync(file);
          const installed = verifiedDatabase(SQL, prevBytes);
          installed.close();
          atomicReplace(backupFile, prevBytes);
        } catch { /* keep last good backup */ }
      }
      renameReplace(candidateFile, file);
      const installed = verifiedDatabase(SQL, fs.readFileSync(file));
      installed.close();
      lastPersistError = null;
      return { ok: true, bytes: lastBytes, sizeWarning };
    } catch (e) {
      lastPersistError = String((e && e.message) || e);
      log('[db] save failed: ' + lastPersistError);
      return { ok: false, error: lastPersistError };
    }
  };

  const schedulePersist = () => {
    if (!timer) {
      timer = setTimeout(persist, 100);
      if (timer.unref) timer.unref();
    }
  };

  if (loaded.recoveredFrom || migration.applied > 0) {
    const initSave = persist();
    if (!initSave.ok) log('[db] warning: initial post-recovery/migration save failed: ' + initSave.error);
  }

  return {
    file,
    backupFile,
    maxBytes,
    schemaVersion: LATEST_SCHEMA_VERSION,
    migration,
    recoveredFrom: loaded.recoveredFrom,
    recoveryFailures: loaded.failures,
    lastPersistError: () => lastPersistError,
    stats() {
      let fileBytes = lastBytes;
      try { fileBytes = fs.statSync(file).size; } catch { /* not saved yet */ }
      return {
        file, bytes: fileBytes, maxBytes, schemaVersion: getSchemaVersion(db),
        sizeWarning, recoveredFrom: loaded.recoveredFrom, lastPersistError,
        backupExists: fs.existsSync(backupFile),
        sessions: (get('SELECT COUNT(*) AS n FROM companion_sessions') || {}).n || 0,
        messages: (get('SELECT COUNT(*) AS n FROM companion_messages') || {}).n || 0,
        reminders: (get('SELECT COUNT(*) AS n FROM reminders') || {}).n || 0,
        tasks: (get('SELECT COUNT(*) AS n FROM tasks') || {}).n || 0,
        sources: (get('SELECT COUNT(*) AS n FROM sources') || {}).n || 0
      };
    },
    all, get, run, persist, schedulePersist, pruneOldLogs,
    close: () => {
      try {
        const res = persist();
        if (!res.ok) log('[db] close save failed: ' + res.error);
      } finally { db.close(); }
    },
    startSession(channel = 'typed', title = '') {
      run("INSERT INTO companion_sessions (started_at, pack, title) VALUES (datetime('now'), ?, ?)", [String(channel), String(title || '')]);
      const id = get('SELECT last_insert_rowid() AS id').id;
      run('INSERT INTO activity (action_type, summary) VALUES (?, ?)', ['session', 'session ' + id]);
      schedulePersist();
      return id;
    },
    endSession(id, title) {
      if (title !== undefined) run("UPDATE companion_sessions SET ended_at = datetime('now'), title = ? WHERE id = ?", [String(title).slice(0, 120), id]);
      else run("UPDATE companion_sessions SET ended_at = datetime('now') WHERE id = ?", [id]);
      schedulePersist();
    },
    addMessage(sessionId, channel, text, mode = null) {
      run('INSERT INTO companion_messages (session_id, ts, channel, text, mode) VALUES (?, ?, ?, ?, ?)',
        [sessionId, new Date().toISOString(), channel, String(text), mode]);
      schedulePersist();
    },
    messages(sessionId) {
      return all('SELECT id, ts, channel, text, mode FROM companion_messages WHERE session_id = ? ORDER BY id', [sessionId]);
    },
    searchMessages(query, limit = 30) {
      const q = '%' + String(query || '').trim() + '%';
      if (q.length < 3) return [];
      return all('SELECT id, session_id, ts, channel, text FROM companion_messages WHERE text LIKE ? ORDER BY id DESC LIMIT ?', [q, limit]);
    },
    sessions() { return all('SELECT id, started_at, ended_at, title FROM companion_sessions ORDER BY id DESC LIMIT 100'); },
    deleteSession(id) {
      const sid = Number(id);
      run('DELETE FROM companion_messages WHERE session_id = ?', [sid]);
      run('DELETE FROM session_summaries WHERE session_id = ?', [sid]);
      run('DELETE FROM companion_sessions WHERE id = ?', [sid]);
      schedulePersist();
    },
    addReminder(text, fireAt, recurrence = '') {
      run('INSERT INTO reminders (fire_at, text, recurrence) VALUES (?, ?, ?)', [String(fireAt), String(text), String(recurrence || '')]);
      const id = get('SELECT last_insert_rowid() AS id').id;
      schedulePersist();
      return id;
    },
    dueReminders(nowIso) {
      return all('SELECT id, fire_at, text, recurrence FROM reminders WHERE fired = 0 AND fire_at <= ? ORDER BY fire_at', [String(nowIso)]);
    },
    markReminderFired(id) { run('UPDATE reminders SET fired = 1 WHERE id = ?', [id]); schedulePersist(); },
    completeReminder(id) { run("UPDATE reminders SET fired = 1, completed_at = datetime('now') WHERE id = ?", [id]); schedulePersist(); },
    updateReminderTime(id, fireAt) { run('UPDATE reminders SET fire_at = ?, fired = 0 WHERE id = ?', [String(fireAt), id]); schedulePersist(); },
    reminders() { return all('SELECT id, fire_at, text, fired, recurrence, completed_at FROM reminders ORDER BY fire_at'); },
    removeReminder(id) { run('DELETE FROM reminders WHERE id = ?', [id]); schedulePersist(); },
    getPref(key) { const r = get('SELECT value_json FROM preferences WHERE key = ?', [key]); return r ? JSON.parse(r.value_json) : null; },
    setPref(key, value) {
      run('INSERT INTO preferences (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json', [key, JSON.stringify(value)]);
      schedulePersist();
    },
    activity() { return all('SELECT id, action_type, summary, detail, status, created_at FROM activity ORDER BY id DESC LIMIT 200'); },
    logActivity(actionType, summary, detail = '', status = 'done') {
      run('INSERT INTO activity (action_type, summary, detail, status) VALUES (?, ?, ?, ?)', [String(actionType), String(summary), String(detail || ''), String(status)]);
      schedulePersist();
    },
    logConsent(action, summary, decision, risk = 'normal') {
      run('INSERT INTO consent_log (action, summary, decision, risk, created_at) VALUES (?, ?, ?, ?, ?)',
        [String(action), String(summary).slice(0, 300), String(decision), String(risk), new Date().toISOString()]);
      schedulePersist();
    },
    consentLog(limit = 100) {
      return all('SELECT id, action, summary, decision, risk, created_at FROM consent_log ORDER BY id DESC LIMIT ?', [limit]);
    },
    getSummary(sessionId) { const r = get('SELECT summary FROM session_summaries WHERE session_id = ?', [sessionId]); return r ? r.summary : ''; },
    setSummary(sessionId, summary) {
      run('INSERT INTO session_summaries (session_id, summary, updated_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET summary = excluded.summary, updated_at = excluded.updated_at', [sessionId, String(summary), new Date().toISOString()]);
      schedulePersist();
    }
  };
}

module.exports = {
  SCHEMA: SCHEMA_V1, MIGRATIONS, LATEST_SCHEMA_VERSION, DEFAULT_MAX_BYTES, DB_FILENAME,
  createDb, verifiedDatabase, databaseGeneration, getSchemaVersion, applyMigrations, loadDatabaseWithRecovery
};
