'use strict';
// Persistent Tasks supervisor: plans, executes, pauses, resumes, and cancels
// multi-step tasks with a SQLite journal and per-action consent for mutating steps.
const crypto = require('crypto');

const CONSEQUENTIAL_KINDS = new Set(['hands', 'open_app', 'copy', 'system']);

function createTasks({
  db,
  hands = null,
  system = null,
  consent = null,
  ask = null,
  onEvent = () => {},
  now = () => new Date().toISOString()
} = {}) {
  const controllers = new Map();
  let pausedTasks = new Set();

  function get(id) {
    const t = db.get('SELECT * FROM tasks WHERE id = ?', [String(id || '')]);
    if (!t) return null;
    const steps = db.all('SELECT * FROM task_steps WHERE task_id = ? ORDER BY step_index', [t.id]).map((s) => ({
      ...s,
      payload: safeJson(s.payload_json, {}),
      requiresConsent: !!s.requires_consent
    }));
    return { ...t, steps, plan:t.goal==='todo' ? steps[0]?.payload.plan || {} : null };
  }

  function safeJson(str, fallback) {
    try { return JSON.parse(str); } catch { return fallback; }
  }

  function list(limit = 50) {
    return db.all('SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?', [limit]).map((t) => ({
      ...t,
      plan:t.goal==='todo' ? get(t.id).plan : null,
      stepCount: (db.get('SELECT COUNT(*) AS n FROM task_steps WHERE task_id = ?', [t.id]) || {}).n || 0
    }));
  }

  function create({ title, goal = '', steps = [] } = {}) {
    const cleanTitle = String(title || '').trim().slice(0, 120);
    if (!cleanTitle) throw new Error('Task title is required.');
    if (!Array.isArray(steps) || !steps.length || steps.length > 30) {
      throw new Error('A task needs 1 to 30 steps.');
    }
    const id = crypto.randomUUID();
    const ts = now();
    db.run(
      'INSERT INTO tasks (id, title, goal, status, current_step, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
      [id, cleanTitle, String(goal || '').slice(0, 500), 'queued', ts, ts]
    );
    steps.forEach((s, i) => {
      const kind = String(s.kind || 'note');
      const label = String(s.label || kind).slice(0, 200);
      const reqConsent = s.requiresConsent !== undefined ? !!s.requiresConsent : CONSEQUENTIAL_KINDS.has(kind);
      db.run(
        'INSERT INTO task_steps (task_id, step_index, kind, label, payload_json, status, requires_consent) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, i, kind, label, JSON.stringify(s.payload || {}), 'pending', reqConsent ? 1 : 0]
      );
    });
    db.logActivity('task', 'Created task: ' + cleanTitle);
    db.schedulePersist();
    const task = get(id);
    onEvent({ type: 'created', task });
    return task;
  }

  function updatePlan({id,title,project='',due='',repeat=''}) {
    if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0,10)!==due)) throw Error('Choose a valid date.');
    if (!['','daily','weekly'].includes(repeat)) throw Error('Invalid recurrence.');
    const plan={project:String(project).trim().slice(0,60),due,repeat};
    if (!id) return create({title,goal:'todo',steps:[{kind:'note',label:title,payload:{plan}}]});
    const task=get(id);
    if (task?.goal!=='todo' || task.status==='completed') throw Error('Select an open to-do.');
    db.run('UPDATE task_steps SET payload_json=? WHERE id=?',[JSON.stringify({...task.steps[0].payload,plan}),task.steps[0].id]);
    db.run('UPDATE tasks SET updated_at=? WHERE id=?',[now(),id]);
    db.schedulePersist();
    return get(id);
  }

  function setStatus(id, status, error = '') {
    db.run('UPDATE tasks SET status = ?, error = ?, updated_at = ? WHERE id = ?', [status, String(error || '').slice(0, 400), now(), id]);
    db.schedulePersist();
    onEvent({ type: 'status', taskId: id, status, error });
  }

  async function runStep(taskId, step, signal) {
    const p = step.payload || {};
    // No task-level approval gate: hands and system adapters apply the single
    // consent.js needsApproval policy (browser close / message send only).
    switch (step.kind) {
      case 'ask': {
        if (!ask) return { ok: false, text: 'AI is not configured.' };
        const text = await ask(String(p.prompt || step.label), { signal });
        return { ok: typeof text === 'string' && text.length > 0, text: String(text || '').slice(0, 2000) };
      }
      case 'wait': {
        const ms = Math.max(0, Math.min(30000, Number(p.ms) || 0));
        await new Promise((resolve, reject) => {
          if (signal.aborted) return reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
          const t = setTimeout(resolve, ms);
          const onAbort = () => { clearTimeout(t); reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })); };
          signal.addEventListener('abort', onAbort, { once: true });
        });
        return { ok: true, text: 'Waited ' + ms + ' ms' };
      }
      case 'screenshot': {
        if (!system || !system.screenshot) return { ok: false, text: 'Screenshot unavailable.' };
        const file = await system.screenshot();
        return { ok: true, text: 'Saved screenshot ' + file };
      }
      case 'open_url': {
        if (!system || !system.openUrl) return { ok: false, text: 'openUrl unavailable.' };
        const r = await system.openUrl(String(p.url || ''));
        if (r && r.ok === false) return { ok: false, text: r.error || ('Could not open ' + p.url) };
        return { ok: true, verified: r && r.verified, text: (r && r.message) || ('Opened ' + p.url) };
      }
      case 'open_app': {
        if (!system || !system.openApp) return { ok: false, text: 'openApp unavailable.' };
        const r = await system.openApp(String(p.app || ''));
        if (r && r.ok === false) return { ok: false, cancelled: !!r.cancelled, text: r.error || r.message || ('Could not open ' + p.app) };
        return { ok: true, verified: r && r.verified, text: (r && r.message) || ('Opened ' + p.app) };
      }
      case 'copy': {
        if (!system || !system.copy) return { ok: false, text: 'copy unavailable.' };
        await system.copy(String(p.text || ''));
        return { ok: true, text: 'Copied ' + String(p.text || '').length + ' characters' };
      }
      case 'hands': {
        if (!hands) return { ok: false, text: 'Automation engine unavailable.' };
        const res = await hands.execute(p.op || p, { signal, targetWindowTitle: p.targetWindowTitle || '' });
        return { ok: !!res.ok, verified: res.verified !== false, cancelled: res.reason === 'kill_switch' || res.reason === 'denied', text: res.ok ? 'Completed ' + (p.op?.op || p.op) : (res.error || 'Refused') };
      }
      case 'note':
        return { ok: true, text: String(p.text || step.label) };
      default:
        return { ok: false, text: 'Unknown task step kind: ' + step.kind };
    }
  }

  async function run(id) {
    const task = get(id);
    if (!task) throw new Error('Task not found.');
    if (controllers.has(id)) throw new Error('Task is already running.');
    if (task.status === 'completed') return task;

    const ctrl = new AbortController();
    controllers.set(id, ctrl);
    pausedTasks.delete(id);
    setStatus(id, 'running');

    try {
      for (let i = task.current_step; i < task.steps.length; i++) {
        if (ctrl.signal.aborted) {
          setStatus(id, 'cancelled', 'Cancelled by user');
          return get(id);
        }
        if (pausedTasks.has(id)) {
          setStatus(id, 'paused');
          return get(id);
        }
        const step = task.steps[i];
        db.run('UPDATE tasks SET current_step = ?, updated_at = ? WHERE id = ?', [i, now(), id]);
        db.run('UPDATE task_steps SET status = ?, started_at = ? WHERE id = ?', ['running', now(), step.id]);
        onEvent({ type: 'step', taskId: id, index: i, label: step.label, status: 'running' });

        let res;
        try {
          res = await runStep(id, step, ctrl.signal);
        } catch (e) {
          if (e && e.name === 'AbortError') {
            db.run('UPDATE task_steps SET status = ?, result_text = ?, finished_at = ? WHERE id = ?', ['cancelled', 'Cancelled', now(), step.id]);
            setStatus(id, 'cancelled', 'Cancelled');
            return get(id);
          }
          res = { ok: false, text: String((e && e.message) || e) };
        }

        const st = res.ok ? 'completed' : (res.cancelled ? 'cancelled' : 'failed');
        db.run('UPDATE task_steps SET status = ?, result_text = ?, finished_at = ? WHERE id = ?', [st, String(res.text || '').slice(0, 2000), now(), step.id]);
        db.run('UPDATE tasks SET current_step = ?, updated_at = ? WHERE id = ?', [res.ok ? i + 1 : i, now(), id]);
        db.schedulePersist();
        onEvent({ type: 'step', taskId: id, index: i, label: step.label, status: st, result: res.text });

        if (!res.ok) {
          setStatus(id, res.cancelled ? 'cancelled' : 'failed', res.text);
          return get(id);
        }
      }
      setStatus(id, 'completed');
      if (task.plan?.repeat) {
        const due=task.plan.due ? new Date(task.plan.due+'T12:00:00') : new Date(now());
        const today=new Date(now()); today.setHours(0,0,0,0);
        do { due.setDate(due.getDate()+(task.plan.repeat==='weekly'?7:1)); } while (due<=today);
        const next=[due.getFullYear(),String(due.getMonth()+1).padStart(2,'0'),String(due.getDate()).padStart(2,'0')].join('-');
        updatePlan({...task.plan,title:task.title,due:next});
      }
      db.logActivity('task', 'Completed task: ' + task.title);
      return get(id);
    } finally {
      controllers.delete(id);
      pausedTasks.delete(id);
    }
  }

  function pause(id) {
    if (!controllers.has(id)) return false;
    pausedTasks.add(id);
    return true;
  }

  function cancel(id) {
    const ctrl = controllers.get(id);
    if (ctrl) { ctrl.abort(); return true; }
    const t = get(id);
    if (t && t.status !== 'completed') { setStatus(id, 'cancelled', 'Cancelled'); return true; }
    return false;
  }

  function cancelAll() {
    let count = 0;
    for (const [id, ctrl] of controllers.entries()) {
      ctrl.abort();
      count++;
      setStatus(id, 'cancelled', 'Kill switch');
    }
    return count;
  }

  function remove(id) {
    cancel(id);
    db.run('DELETE FROM task_steps WHERE task_id = ?', [id]);
    db.run('DELETE FROM tasks WHERE id = ?', [id]);
    db.schedulePersist();
    return true;
  }

  return { updatePlan, create, get, list, run, pause, cancel, cancelAll, remove };
}

module.exports = { createTasks, CONSEQUENTIAL_KINDS };
