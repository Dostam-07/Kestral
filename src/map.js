'use strict';
// Map: the user's conversations, routines, folders and keeps as a small graph.
// Node positions the user drags are saved in local preferences ('map.positions').

function createMap({ db, memory, workflows, folders, prefs = null, now = () => Date.now() }) {
  const getPref = (key) => {
    try {
      if (prefs && typeof prefs.get === 'function') return prefs.get(key);
      const r = db.get('SELECT value_json FROM preferences WHERE key = ?', ['map.' + key]);
      return r ? JSON.parse(r.value_json) : null;
    } catch { return null; }
  };
  const setPref = (key, value) => {
    if (!/^[a-z][a-z0-9_.-]{0,30}$/i.test(String(key || ''))) throw new Error('invalid map key');
    const clean = value && typeof value === 'object' && !Array.isArray(value) ? value : value;
    if (JSON.stringify(clean || null).length > 20000) throw new Error('map data is too large');
    if (prefs && typeof prefs.set === 'function') prefs.set(key, clean);
    else db.setPref('map.' + key, clean);
    return true;
  };

  function get() {
    const nodes = [];
    const edges = [];
    nodes.push({ id: 'home', type: 'home', label: 'Kestrel', sub: 'this computer', view: 'chat' });

    let sessions = [];
    try { sessions = db.all('SELECT s.id, s.title, s.started_at AS startedAt, (SELECT COUNT(*) FROM companion_messages m WHERE m.session_id = s.id) AS messages FROM companion_sessions s ORDER BY s.id DESC LIMIT 12') || []; } catch { sessions = []; }
    for (const s of sessions) {
      nodes.push({ id: 'session:' + s.id, type: 'session', label: s.title ? String(s.title) : 'Conversation ' + s.id, sub: (Number(s.messages) || 0) + ' messages', view: 'saved', savedTab: 'history', sessionId: s.id });
    }

    let routs = [];
    try { routs = (workflows && workflows.list ? workflows.list() : []) || []; } catch { routs = []; }
    for (const w of routs) nodes.push({ id: 'routine:' + w.id, type: 'routine', label: w.name || 'Routine', sub: ((w.steps || []).length) + ' steps', view: 'workflows', routineId: w.id });

    let flds = [];
    try { flds = (folders && folders.list ? folders.list() : []) || []; } catch { flds = []; }
    for (const f of flds) nodes.push({ id: 'folder:' + f.id, type: 'folder', label: f.name, sub: f.files + ' files' + (f.enabled ? '' : ' (off)'), view: 'folders', folderId: f.id });

    let facts = [];
    try { facts = (memory && memory.list ? memory.list() : []) || []; } catch { facts = []; }
    const keeps = facts.filter((f) => !/^note\s/i.test(String(f.key || ''))).slice(0, 12);
    for (const f of keeps) nodes.push({ id: 'keep:' + f.id, type: 'keep', label: String(f.key || 'fact'), sub: String(f.value || '').slice(0, 48), view: 'memory', factId: f.id });

    // The hub connects to everything; routines that mention the same words as a
    // folder or keep get a thin link so related things sit together.
    for (const n of nodes.slice(1)) edges.push({ from: 'home', to: n.id });
    const wordsOf = (s) => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
    for (const r of routs) {
      const rw = wordsOf((r.name || '') + ' ' + (r.description || ''));
      for (const f of flds) if ([...wordsOf(f.name)].some((w) => rw.has(w))) edges.push({ from: 'routine:' + r.id, to: 'folder:' + f.id, kind: 'related' });
    }

    // Positions: saved ones win; the others sit on a ring around the hub.
    const saved = getPref('positions') || {};
    const ring = nodes.slice(1);
    const R = ring.length <= 6 ? 150 : 230;
    nodes.forEach((n, i) => {
      const p = saved[n.id];
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) { n.x = Math.max(-1200, Math.min(1200, Math.round(p.x))); n.y = Math.max(-900, Math.min(900, Math.round(p.y))); }
      else if (i === 0) { n.x = 0; n.y = 0; }
      else {
        const k = i - 1, total = Math.max(1, ring.length);
        const angle = (Math.PI * 2 * k) / total - Math.PI / 2;
        const jitter = 18 * Math.sin(k * 2.3);
        n.x = Math.round(Math.cos(angle) * (R + jitter));
        n.y = Math.round(Math.sin(angle) * (R * 0.72 + jitter));
      }
    });
    return { nodes, edges, zoom: Number(getPref('zoom')) || 1, generatedAt: new Date(now()).toISOString() };
  }

  return { get, set: setPref };
}

module.exports = { createMap };
