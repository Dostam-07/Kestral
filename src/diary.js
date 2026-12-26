'use strict';
// Local Diary: daily journal entries stored in SQLite, with an offline draft
// generator summarizing the day's tasks, activity, and notes.

function createDiary({ db, memory = null, tasks = null, now = () => new Date() } = {}) {
  const todayKey = (d = now()) => {
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };

  function get(date = todayKey()) {
    return db.get('SELECT date, content, mood, generated, updated_at AS updatedAt FROM diary_entries WHERE date = ?', [String(date)]);
  }

  function save({ date = todayKey(), content = '', mood = '', generated = false }) {
    const d = String(date || todayKey()).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('Date must be YYYY-MM-DD.');
    const ts = now().toISOString();
    db.run(
      'INSERT INTO diary_entries (date, content, mood, generated, updated_at) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(date) DO UPDATE SET content = excluded.content, mood = excluded.mood, generated = excluded.generated, updated_at = excluded.updated_at',
      [d, String(content || '').slice(0, 20000), String(mood || '').slice(0, 40), generated ? 1 : 0, ts]
    );
    db.schedulePersist();
    return get(d);
  }

  function list(limit = 30) {
    return db.all('SELECT date, content, mood, generated, updated_at AS updatedAt FROM diary_entries ORDER BY date DESC LIMIT ?', [limit]);
  }

  function search(query, limit = 20) {
    const q = '%' + String(query || '').trim() + '%';
    if (q.length < 3) return [];
    return db.all('SELECT date, content, mood, updated_at AS updatedAt FROM diary_entries WHERE content LIKE ? ORDER BY date DESC LIMIT ?', [q, limit]);
  }

  function remove(date) {
    db.run('DELETE FROM diary_entries WHERE date = ?', [String(date)]);
    db.schedulePersist();
    return true;
  }

  function draftToday(date = todayKey()) {
    const acts = db.all('SELECT action_type, summary, created_at FROM activity WHERE created_at LIKE ? ORDER BY id DESC LIMIT 30', [date + '%']);
    const doneTasks = (tasks ? tasks.list(30) : []).filter((t) => String(t.updated_at || '').startsWith(date));
    const notes = (memory ? memory.list() : []).filter((f) => /^note\s/i.test(f.key)).slice(-5);
    const lines = ['Journal draft for ' + date, ''];
    if (doneTasks.length) {
      lines.push('Tasks:');
      for (const t of doneTasks) lines.push('- [' + t.status + '] ' + t.title);
      lines.push('');
    }
    if (notes.length) {
      lines.push('Notes saved:');
      for (const n of notes) lines.push('- ' + String(n.value).slice(0, 140));
      lines.push('');
    }
    lines.push('Activity count: ' + acts.length);
    return { date, draft: lines.join('\n') };
  }

  return { todayKey, get, save, list, search, remove, draftToday };
}

module.exports = { createDiary };
