'use strict';
// Scheduled local routines & Morning Plan generator.
const crypto = require('crypto');

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function createRoutines({
  db,
  workflows = null,
  reminders = null,
  tasks = null,
  memory = null,
  onTrigger = () => {},
  intervalMs = 60000,
  now = () => new Date()
} = {}) {
  let timer = null;

  function list() {
    return db.all('SELECT * FROM routines ORDER BY time_hm, name').map((r) => ({
      id: r.id, name: r.name, workflowId: r.workflow_id,
      scheduleType: r.schedule_type, timeHm: r.time_hm,
      days: safeDays(r.days_json), enabled: !!r.enabled,
      autoApprove: !!r.auto_approve, lastRunAt: r.last_run_at || '', createdAt: r.created_at
    }));
  }

  function safeDays(json) {
    try { const a = JSON.parse(json); return Array.isArray(a) ? a : [1, 2, 3, 4, 5]; } catch { return [1, 2, 3, 4, 5]; }
  }

  function add({ name, workflowId, scheduleType = 'daily', timeHm = '09:00', days = [1, 2, 3, 4, 5] }) {
    const cleanName = String(name || '').trim().slice(0, 80);
    if (!cleanName) throw new Error('Routine name is required.');
    if (!workflowId) throw new Error('Choose a workflow for this routine.');
    if (!TIME_RE.test(String(timeHm))) throw new Error('Time must be HH:MM (24-hour format).');
    if (!['daily', 'weekdays', 'weekly'].includes(scheduleType)) throw new Error('Invalid schedule type.');
    const id = crypto.randomUUID();
    const ts = now().toISOString();
    // Auto-approve is always stored false for safety: scheduled runs cannot bypass per-action consent.
    db.run(
      'INSERT INTO routines (id, name, workflow_id, schedule_type, time_hm, days_json, enabled, auto_approve, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)',
      [id, cleanName, String(workflowId), scheduleType, String(timeHm), JSON.stringify(days), ts]
    );
    db.schedulePersist();
    return list().find((r) => r.id === id);
  }

  function toggle(id, enabled) {
    db.run('UPDATE routines SET enabled = ? WHERE id = ?', [enabled ? 1 : 0, String(id)]);
    db.schedulePersist();
    return list().find((r) => r.id === id) || null;
  }

  function remove(id) {
    db.run('DELETE FROM routines WHERE id = ?', [String(id)]);
    db.schedulePersist();
    return true;
  }

  function isDue(r, d) {
    if (!r.enabled) return false;
    const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (r.timeHm !== hm) return false;
    const dow = d.getDay();
    if (r.scheduleType === 'weekdays' && (dow === 0 || dow === 6)) return false;
    if (r.scheduleType === 'weekly' && !r.days.includes(dow)) return false;
    if (r.lastRunAt) {
      const last = new Date(r.lastRunAt);
      if (last.getFullYear() === d.getFullYear() && last.getMonth() === d.getMonth() && last.getDate() === d.getDate()) {
        return false;
      }
    }
    return true;
  }

  function tick(at = now()) {
    const fired = [];
    for (const r of list()) {
      if (!isDue(r, at)) continue;
      db.run('UPDATE routines SET last_run_at = ? WHERE id = ?', [at.toISOString(), r.id]);
      db.logActivity('routine', 'Triggered routine: ' + r.name);
      fired.push(r);
      try { onTrigger(r); } catch { /* ignore */ }
    }
    if (fired.length) db.schedulePersist();
    return fired;
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => tick(), intervalMs);
    if (timer.unref) timer.unref();
  }

  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  function morningPlan(at = now()) {
    const today = at.toISOString().slice(0, 10);
    const pendingRem = (reminders ? reminders.list() : []).filter((r) => !r.fired);
    const todayRem = pendingRem.filter((r) => String(r.fire_at || '').startsWith(today));
    const openTasks = (tasks ? tasks.list(20) : []).filter((t) => !['completed', 'cancelled'].includes(t.status));
    const activeRoutines = list().filter((r) => r.enabled);
    const notes = (memory ? memory.list() : []).filter((f) => /^note\s/i.test(f.key)).slice(-5);
    const lines = [
      'Morning Plan (' + today + ')',
      '- Reminders due today: ' + todayRem.length + ' (' + pendingRem.length + ' total pending)'
    ];
    for (const r of todayRem.slice(0, 5)) lines.push('  * ' + String(r.fire_at).slice(11, 16) + ' ' + r.text);
    lines.push('- Open tasks: ' + openTasks.length);
    for (const t of openTasks.slice(0, 5)) lines.push('  * [' + t.status + '] ' + t.title);
    lines.push('- Scheduled routines: ' + activeRoutines.length);
    for (const r of activeRoutines.slice(0, 5)) lines.push('  * ' + r.timeHm + ' ' + r.name);
    if (notes.length) {
      lines.push('- Recent notes:');
      for (const n of notes) lines.push('  * ' + String(n.value).slice(0, 80));
    }
    return { date: today, text: lines.join('\n'), reminders: todayRem, tasks: openTasks, routines: activeRoutines };
  }

  return { list, add, toggle, remove, isDue, tick, start, stop, morningPlan };
}

module.exports = { createRoutines };
