'use strict';
// Focus Guard: opt-in local session timer and distraction app watcher.
// Foreground window checks stay strictly on this computer and never upload data.

function createFocusGuard({ db, getForeground = null, onNudge = () => {}, now = () => Date.now() } = {}) {
  let active = null; // { id, goal, startedAt, endsAt, timer, nudgedAt }

  function listRules() {
    return db.all('SELECT id, app_pattern AS pattern, label, enabled FROM focus_rules ORDER BY app_pattern');
  }

  function addRule(pattern, label = '') {
    const clean = String(pattern || '').trim().toLowerCase().slice(0, 80);
    if (!clean) throw new Error('Enter an app or window title keyword.');
    db.run('INSERT OR IGNORE INTO focus_rules (app_pattern, label, enabled, created_at) VALUES (?, ?, 1, ?)', [clean, String(label || clean).slice(0, 80), new Date(now()).toISOString()]);
    db.schedulePersist();
    return listRules();
  }

  function removeRule(id) {
    db.run('DELETE FROM focus_rules WHERE id = ?', [Number(id)]);
    db.schedulePersist();
    return true;
  }

  function startSession({ taskId=null, goal = 'Deep work', minutes = 25 } = {}) {
    if (active) stopSession(false);
    const dur = Math.max(1, Math.min(240, Number(minutes) || 25));
    const started = now();
    const ts = new Date(started).toISOString();
    db.run('INSERT INTO focus_sessions (goal, started_at, planned_minutes) VALUES (?, ?, ?)', [String(goal || 'Deep work').slice(0, 120), ts, dur]);
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    active = { id, taskId, goal: String(goal || 'Deep work'), startedAt: started, endsAt: started + dur * 60000, nudges: 0, lastNudgeAt: 0 };
    db.logActivity('focus', 'Started focus session (' + dur + 'm): ' + active.goal);
    db.schedulePersist();
    return status();
  }

  function stopSession(completed = true) {
    if (!active) return null;
    const ended = new Date(now()).toISOString();
    db.run('UPDATE focus_sessions SET ended_at = ?, nudges = ?, completed = ? WHERE id = ?', [ended, active.nudges, completed ? 1 : 0, active.id]);
    const out = { id: active.id, goal: active.goal, nudges: active.nudges, completed };
    active = null;
    db.schedulePersist();
    return out;
  }

  async function checkWindow() {
    if (!active) return null;
    if (now() >= active.endsAt) {
      const done = stopSession(true);
      onNudge({ kind: 'complete', message: 'Focus session complete: ' + done.goal });
      return { completed: true, session: done };
    }
    if (!getForeground) return null;
    const rules = listRules().filter((r) => r.enabled);
    if (!rules.length) return null;
    const fg = await getForeground();
    if (!fg) return null;
    const hay = (String(fg.process || '') + ' ' + String(fg.title || '')).toLowerCase();
    const hit = rules.find((r) => hay.includes(r.pattern));
    if (hit && now() - active.lastNudgeAt > 120000) {
      active.nudges++;
      active.lastNudgeAt = now();
      const msg = 'Focus check: "' + (hit.label || hit.pattern) + '" is open during "' + active.goal + '".';
      onNudge({ kind: 'drift', message: msg, pattern: hit.pattern });
      return { nudged: true, message: msg };
    }
    return null;
  }

  function status() {
    if (!active) return { active: false, rules: listRules() };
    return {
      active: true, taskId:active.taskId, id: active.id, goal: active.goal,
      remainingMs: Math.max(0, active.endsAt - now()),
      nudges: active.nudges, rules: listRules()
    };
  }

  function history(limit = 20) {
    return db.all('SELECT id, goal, started_at AS startedAt, ended_at AS endedAt, planned_minutes AS plannedMinutes, nudges, completed FROM focus_sessions ORDER BY id DESC LIMIT ?', [limit]);
  }

  return { listRules, addRule, removeRule, startSession, stopSession, checkWindow, status, history };
}

module.exports = { createFocusGuard };
