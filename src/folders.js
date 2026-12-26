'use strict';
// Folders: index the text of a local folder into SQLite so it can be listed and
// searched on this computer. Only plain-text files are indexed; nothing is
// uploaded, and no AI is called. Original supports more formats (PDF, DOCX);
// this build indexes text, markdown, code and data files.
const fs = require('fs');
const path = require('path');

const TEXT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.rst', '.json', '.csv', '.tsv', '.log', '.yml', '.yaml', '.xml',
  '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.ini', '.cfg', '.toml', '.sql', '.sh', '.ps1'
]);
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.cache', 'dist', 'build', 'AppData']);
const LIMITS = { maxFiles: 500, maxFileBytes: 1024 * 1024, maxDepth: 6, maxCharsPerFile: 200000 };

function looksText(buf) {
  if (buf.includes(0)) return false;
  let bad = 0;
  const n = Math.min(buf.length, 4096);
  for (let i = 0; i < n; i++) { const b = buf[i]; if (b < 7 || (b > 13 && b < 32)) bad++; }
  return bad / Math.max(1, n) < 0.05;
}

function createFolders({ db, contentDir, fsImpl = fs, limits = LIMITS, now = () => new Date().toISOString() }) {
  fsImpl.mkdirSync(contentDir, { recursive: true });

  function rows() {
    return db.all(`SELECT f.id, f.path, f.name, f.enabled, f.created_at AS createdAt, f.indexed_at AS indexedAt,
      (SELECT COUNT(*) FROM source_files s WHERE s.folder_id = f.id) AS files,
      (SELECT COALESCE(SUM(s.chars), 0) FROM source_files s WHERE s.folder_id = f.id) AS chars
      FROM folders f ORDER BY f.name COLLATE NOCASE, f.id`);
  }
  const shape = (r) => ({ id: r.id, path: r.path, name: r.name, enabled: !!r.enabled, createdAt: r.createdAt, indexedAt: r.indexedAt || '', files: Number(r.files) || 0, chars: Number(r.chars) || 0 });
  function list() { return rows().map(shape); }
  function get(id) { return list().find((f) => f.id === Number(id)) || null; }

  function clearFiles(folderId) {
    for (const row of db.all('SELECT content_file FROM source_files WHERE folder_id = ?', [folderId])) {
      if (row.content_file) { try { fsImpl.unlinkSync(path.join(contentDir, row.content_file)); } catch { /* gone */ } }
    }
    db.run('DELETE FROM source_files WHERE folder_id = ?', [folderId]);
  }

  function indexFolder(id, { log = () => {} } = {}) {
    const folder = db.get('SELECT id, path, name, enabled FROM folders WHERE id = ?', [Number(id)]);
    if (!folder) throw new Error('Folder not found.');
    clearFiles(folder.id);
    const stats = { files: 0, skipped: 0, bytes: 0, truncated: false };
    let counter = 0;
    const walk = (dir, depth, relBase) => {
      let entries;
      try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { stats.skipped++; return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (stats.files >= limits.maxFiles) { stats.truncated = true; return; }
        const full = path.join(dir, e.name);
        const rel = relBase ? relBase + '/' + e.name : e.name;
        if (e.isSymbolicLink()) { stats.skipped++; continue; }
        if (e.isDirectory()) {
          if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) { stats.skipped++; continue; }
          if (depth >= limits.maxDepth) { stats.skipped++; continue; }
          walk(full, depth + 1, rel);
          continue;
        }
        if (!e.isFile()) continue;
        if (e.name.startsWith('.')) { stats.skipped++; continue; }
        if (!TEXT_EXTS.has(path.extname(e.name).toLowerCase())) { stats.skipped++; continue; }
        let buf;
        try { buf = fsImpl.readFileSync(full); } catch { stats.skipped++; continue; }
        if (!buf.length || buf.length > limits.maxFileBytes || !looksText(buf)) { stats.skipped++; continue; }
        let text = buf.toString('utf8').replace(/\r\n/g, '\n');
        if (text.length > limits.maxCharsPerFile) text = text.slice(0, limits.maxCharsPerFile);
        const contentFile = folder.id + '-' + (++counter) + '.txt';
        try { fsImpl.writeFileSync(path.join(contentDir, contentFile), text, 'utf8'); } catch { stats.skipped++; continue; }
        db.run('INSERT INTO source_files (folder_id, rel, size, chars, content_file, indexed_at) VALUES (?, ?, ?, ?, ?, ?)', [folder.id, rel, buf.length, text.length, contentFile, now()]);
        stats.files++; stats.bytes += buf.length;
      }
    };
    walk(folder.path, 0, '');
    db.run('UPDATE folders SET indexed_at = ? WHERE id = ?', [now(), folder.id]);
    db.schedulePersist();
    log('[folders] indexed ' + folder.name + ': ' + stats.files + ' files, ' + stats.skipped + ' skipped');
    return { ok: true, folder: get(folder.id), stats };
  }

  function add(folderPath, opts = {}) {
    const raw = String(folderPath || '').trim().replace(/^"|"$/g, '');
    if (!raw) throw new Error('Type the path of a folder to add.');
    if (raw.length > 400) throw new Error('That folder path is too long.');
    const resolved = path.resolve(raw);
    let st;
    try { st = fsImpl.statSync(resolved); } catch { throw new Error('That folder does not exist: ' + resolved); }
    if (!st.isDirectory()) throw new Error('That path is not a folder: ' + resolved);
    const existing = db.get('SELECT id FROM folders WHERE path = ?', [resolved]);
    if (existing) throw new Error('That folder is already in the list.');
    const name = path.basename(resolved) || resolved;
    db.run('INSERT INTO folders (path, name, enabled, created_at) VALUES (?, ?, 1, ?)', [resolved, name, now()]);
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return indexFolder(id, opts);
  }

  function remove(id) {
    const fid = Number(id);
    if (!db.get('SELECT id FROM folders WHERE id = ?', [fid])) return false;
    clearFiles(fid);
    db.run('DELETE FROM folders WHERE id = ?', [fid]);
    db.schedulePersist();
    return true;
  }

  function toggle(id, enabled) {
    const fid = Number(id);
    if (!db.get('SELECT id FROM folders WHERE id = ?', [fid])) return null;
    db.run('UPDATE folders SET enabled = ? WHERE id = ?', [enabled ? 1 : 0, fid]);
    db.schedulePersist();
    return get(fid);
  }

  // Local substring search over the indexed text (case-insensitive).
  function search(query, { limit = 20, folderId = null } = {}) {
    const q = String(query || '').trim().toLowerCase();
    if (q.length < 2) return { ok: false, error: 'Type at least 2 characters to search.', results: [] };
    if (q.length > 200) return { ok: false, error: 'The search text is too long.', results: [] };
    const files = db.all(`SELECT s.id, s.folder_id AS folderId, s.rel, s.content_file AS contentFile, f.name AS folder, f.enabled
      FROM source_files s JOIN folders f ON f.id = s.folder_id ${folderId ? 'WHERE s.folder_id = ?' : ''} ORDER BY f.name, s.rel`, folderId ? [Number(folderId)] : []);
    const results = [];
    let total = 0;
    for (const f of files) {
      let text = '';
      try { text = fsImpl.readFileSync(path.join(contentDir, f.contentFile), 'utf8'); } catch { continue; }
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const at = lines[i].toLowerCase().indexOf(q);
        if (at < 0) continue;
        total++;
        if (results.length < limit) {
          const line = lines[i].trim();
          const start = Math.max(0, at - 40);
          results.push({ folder: f.folder, folderId: f.folderId, enabled: !!f.enabled, rel: f.rel, line: i + 1, snippet: (start > 0 ? '…' : '') + line.slice(start, at + q.length + 80) });
        }
      }
    }
    return { ok: true, total, results, truncated: total > results.length };
  }

  function stats() {
    const f = list();
    return { folders: f.length, enabled: f.filter((x) => x.enabled).length, files: f.reduce((a, x) => a + x.files, 0), chars: f.reduce((a, x) => a + x.chars, 0) };
  }

  return { list, get, add, remove, toggle, reindex: (id, opts) => indexFolder(id, opts), search, stats, TEXT_EXTS };
}

module.exports = { createFolders, TEXT_EXTS, LIMITS };
