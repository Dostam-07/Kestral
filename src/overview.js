'use strict';
// Weekly overview: local summary metrics calculated strictly from on-device data.
const fs = require('fs');

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const sqliteUtc = (d) => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds());

function createOverview({ db, memory = null, workflows = null, folders = null, tasks = null, recall = null, screenshotsDir = '', now = () => Date.now(), fsImpl = fs }) {
  function stats() {
    const end = new Date(now());
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6, 0, 0, 0, 0);
    const since = sqliteUtc(start);
    const sinceIso = start.toISOString();
    const one = (sql, params) => Number((db.get(sql, params) || {}).n) || 0;

    const sessions = db.get('SELECT COUNT(*) AS n FROM companion_sessions WHERE started_at >= ?', [since]);
    const sessionsWeek = Number(sessions && sessions.n) || 0;
    const userMsgs = one("SELECT COUNT(*) AS n FROM companion_messages WHERE channel = 'user' AND ts >= ?", [sinceIso]);
    const replies = one("SELECT COUNT(*) AS n FROM companion_messages WHERE channel = 'assistant' AND mode IS NULL AND text NOT LIKE '[error]%' AND ts >= ?", [sinceIso]);
    const errors = one("SELECT COUNT(*) AS n FROM companion_messages WHERE mode = 'error' AND ts >= ?", [sinceIso]);

    let usageWeek = { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costUnknown: 0 };
    try {
      const u = db.get('SELECT COUNT(*) AS n, COALESCE(SUM(input_tokens), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o, COALESCE(SUM(cost_usd), 0) AS c, SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS k FROM usage WHERE ts >= ?', [start.getTime()]);
      usageWeek = { requests: Number(u.n) || 0, inputTokens: Number(u.i) || 0, outputTokens: Number(u.o) || 0, costUsd: Math.round((Number(u.c) || 0) * 1e6) / 1e6, costUnknown: Number(u.k) || 0 };
    } catch { /* usage table missing */ }

    // Group messages by LOCAL calendar day (stored timestamps are UTC ISO strings).
    const msgRows = db.all('SELECT ts, channel FROM companion_messages WHERE ts >= ?', [sinceIso]);
    const dayMap = {};
    const activeDaySet = new Set();
    for (const r of msgRows) {
      const t = new Date(r.ts);
      if (Number.isNaN(t.getTime())) continue;
      const d = localDate(t);
      activeDaySet.add(d);
      if (!dayMap[d]) dayMap[d] = { asks: 0, total: 0 };
      dayMap[d].total += 1;
      if (r.channel === 'user') dayMap[d].asks += 1;
    }
    const activeDays = activeDaySet.size;
    const week = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = localDate(d);
      const row = dayMap[key] || {};
      week.push({ date: key, label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()], asks: Number(row.asks) || 0, messages: Number(row.total) || 0 });
    }

    const facts = memory && memory.list ? memory.list() : [];
    const notes = facts.filter((f) => /^note\s/i.test(String(f.key || '')));
    const routines = workflows && workflows.list ? workflows.list() : [];
    const folderStats = folders && folders.stats ? folders.stats() : { folders: 0, files: 0, chars: 0 };
    const recallStats = recall && recall.stats ? recall.stats() : { sources: 0, chunks: 0 };
    const taskCount = tasks && tasks.list ? tasks.list(100).length : 0;
    let screenshots = 0;
    if (screenshotsDir) { try { screenshots = fsImpl.readdirSync(screenshotsDir).filter((f) => /\.png$/i.test(f)).length; } catch { screenshots = 0; } }

    const act = db.all('SELECT action_type AS type, COUNT(*) AS n FROM activity WHERE created_at >= ? GROUP BY action_type ORDER BY n DESC', [since]);
    const workflowRuns = one("SELECT COUNT(*) AS n FROM activity WHERE action_type IN ('workflow', 'workflow_run', 'routine') AND created_at >= ?", [since]);

    const kept = [
      { label: 'Facts in memory', value: facts.length },
      { label: 'Saved notes', value: notes.length },
      { label: 'Saved workflows', value: routines.length },
      { label: 'Tracked tasks', value: taskCount },
      { label: 'Indexed folders', value: folderStats.folders },
      { label: 'Vault sources', value: recallStats.sources }
    ];
    const uses = act.map((r) => ({ label: String(r.type), count: Number(r.n) || 0 }));
    const result = {
      range: { from: localDate(start), to: localDate(end), days: 7 },
      sessions: sessionsWeek, asks: userMsgs, replies, errors, activeDays,
      usage: usageWeek, workflowRuns,
      week, uses, kept,
      totals: { memoryFacts: facts.length, notes: notes.length, routines: routines.length, folders: folderStats.folders, files: folderStats.files, screenshots, sources: recallStats.sources },
      localOnly: true
    };
    result.shareText = [
      'Kestrel weekly summary (' + result.range.from + ' to ' + result.range.to + ')',
      'Sessions: ' + result.sessions,
      'Messages sent: ' + result.asks,
      'Replies: ' + result.replies,
      'Active days: ' + result.activeDays + ' of 7',
      'AI requests: ' + usageWeek.requests + (usageWeek.requests ? ' (estimated cost $' + usageWeek.costUsd.toFixed(4) + ')' : ''),
      'Workflows: ' + routines.length + ', folders: ' + folderStats.folders + ' (' + folderStats.files + ' files)',
      'Calculated locally on this computer.'
    ].join('\n');
    return result;
  }
  return { stats };
}

module.exports = { createOverview };
