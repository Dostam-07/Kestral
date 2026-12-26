'use strict';
// Local proactive engine: quiet-hours-aware, rate-limited checks for upcoming
// reminders, overdue tasks, morning plan window, and low-quota warnings.
// Zero network calls.

function inQuietHours(date, quiet = { start: 22, end: 8 }) {
  const h = date.getHours();
  const s = Number(quiet.start);
  const e = Number(quiet.end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || s === e) return false;
  if (s < e) return h >= s && h < e;
  return h >= s || h < e;
}

function createProactive({
  db,
  store,
  reminders = null,
  tasks = null,
  routines = null,
  healthMonitor = null,
  onEvent = () => {},
  now = () => new Date()
} = {}) {
  const lastFired = new Map();
  let muted = false;

  function emit(kind, title, body, cooldownMs = 60 * 60 * 1000) {
    const t = now().getTime();
    const prev = lastFired.get(kind) || 0;
    if (t - prev < cooldownMs) return null;
    lastFired.set(kind, t);
    const ts = new Date(t).toISOString();
    db.run('INSERT INTO proactive_events (kind, title, body, dismissed, created_at) VALUES (?, ?, ?, 0, ?)', [kind, title, body, ts]);
    const ev = { id: db.get('SELECT last_insert_rowid() AS id').id, kind, title, body, createdAt: ts };
    db.schedulePersist();
    try { onEvent(ev); } catch { /* ignore */ }
    return ev;
  }

  function tick(at = now()) {
    const s = store ? store.get() : {};
    if (muted || s.proactive === false || s.examMode === true) return [];
    if (inQuietHours(at, s.proactiveQuietHours || { start: 22, end: 8 })) return [];
    const emitted = [];

    // Morning plan window (08:00 - 10:59) once per day.
    if (routines && at.getHours() >= 8 && at.getHours() <= 10) {
      const plan = routines.morningPlan(at);
      if (plan.reminders.length || plan.tasks.length || plan.routines.length) {
        const ev = emit('morning_plan:' + plan.date, 'Morning Plan', plan.text, 20 * 3600e3);
        if (ev) emitted.push(ev);
      }
    }

    // Upcoming reminder within 15 minutes.
    if (reminders) {
      const soon = at.getTime() + 15 * 60e3;
      for (const r of (reminders.list() || [])) {
        if (r.fired) continue;
        const ft = new Date(r.fire_at).getTime();
        if (ft > at.getTime() && ft <= soon) {
          const ev = emit('reminder_soon:' + r.id, 'Upcoming Reminder', r.text, 30 * 60e3);
          if (ev) emitted.push(ev);
        }
      }
    }

    // Low quota warning from health monitor.
    if (healthMonitor && typeof healthMonitor.quotaWarnings === 'function') {
      const warns = healthMonitor.quotaWarnings(Number(s.quotaWarningPct) || 15);
      for (const w of warns) {
        const ev = emit('quota:' + w.provider + ':' + w.kind, 'Low Quota Warning', w.provider + ' ' + w.kind + ' remaining: ' + w.remaining + ' of ' + w.limit + ' (' + w.pct + '%)', 60 * 60e3);
        if (ev) emitted.push(ev);
      }
    }

    // Failed tasks needing attention.
    if (tasks) {
      const failed = (tasks.list(10) || []).filter((t) => t.status === 'failed');
      if (failed.length) {
        const ev = emit('task_failed:' + failed[0].id, 'Task Needs Attention', 'Task "' + failed[0].title + '" failed: ' + (failed[0].error || 'check log'), 2 * 3600e3);
        if (ev) emitted.push(ev);
      }
    }
    return emitted;
  }

  function list(limit = 30) {
    return db.all('SELECT id, kind, title, body, dismissed, created_at AS createdAt FROM proactive_events ORDER BY id DESC LIMIT ?', [limit]);
  }

  function dismiss(id) {
    db.run('UPDATE proactive_events SET dismissed = 1 WHERE id = ?', [Number(id)]);
    db.schedulePersist();
    return true;
  }

  return { tick, list, dismiss, setMuted: (v) => { muted = !!v; }, isMuted: () => muted, inQuietHours };
}

module.exports = { createProactive, inQuietHours };
