'use strict';
// Usage ledger: tokens per provider/model, estimated cost where pricing is
// known, and spend limits. Stored in the SQLite database (table `usage`).
const { estimateCost } = require('./models');

function createUsage({ db, now = () => Date.now() }) {
  db.run(`CREATE TABLE IF NOT EXISTS usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL, source TEXT
  )`);
  db.run('CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage(ts)');

  // row: { provider, model, inputTokens, outputTokens, pricing (optional), source }
  function record(row) {
    const input = Math.max(0, Number(row.inputTokens) || 0);
    const output = Math.max(0, Number(row.outputTokens) || 0);
    let cost = null;
    if (row.pricing) cost = estimateCost({ pricing: row.pricing }, { inputTokens: input, outputTokens: output });
    db.run('INSERT INTO usage (ts, provider, model, input_tokens, output_tokens, cost_usd, source) VALUES (?,?,?,?,?,?,?)',
      [now(), String(row.provider || ''), String(row.model || ''), input, output, cost, String(row.source || 'chat')]);
    return { inputTokens: input, outputTokens: output, costUsd: cost };
  }

  function rows() {
    return db.all('SELECT ts, provider, model, input_tokens AS inputTokens, output_tokens AS outputTokens, cost_usd AS costUsd, source FROM usage ORDER BY ts DESC');
  }

  // Per provider: all-time totals and today totals (local calendar day).
  function summary() {
    const dayStart = new Date(now()); dayStart.setHours(0, 0, 0, 0);
    const start = dayStart.getTime();
    const by = {};
    for (const r of rows()) {
      const u = by[r.provider] || (by[r.provider] = { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costUnknown: 0, todayUsd: 0, todayRequests: 0 });
      u.requests++; u.inputTokens += r.inputTokens; u.outputTokens += r.outputTokens;
      if (r.costUsd === null || r.costUsd === undefined) u.costUnknown++; else { u.costUsd += r.costUsd; if (r.ts >= start) u.todayUsd += r.costUsd; }
      if (r.ts >= start) u.todayRequests++;
    }
    for (const k of Object.keys(by)) { by[k].costUsd = Math.round(by[k].costUsd * 1e6) / 1e6; by[k].todayUsd = Math.round(by[k].todayUsd * 1e6) / 1e6; }
    const total = { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costUnknown: 0 };
    for (const u of Object.values(by)) { total.requests += u.requests; total.inputTokens += u.inputTokens; total.outputTokens += u.outputTokens; total.costUsd += u.costUsd; total.costUnknown += u.costUnknown; }
    total.costUsd = Math.round(total.costUsd * 1e6) / 1e6;
    return { byProvider: by, total };
  }

  function recent(limit = 30) { return rows().slice(0, Math.max(0, limit)); }

  return { record, summary, recent };
}

module.exports = { createUsage };
