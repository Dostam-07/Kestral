'use strict';
// Context management: token budget, recent-window + relevant-history retrieval,
// and incremental extractive summarisation. Deterministic and local; no model
// call is needed to compress history, so critical facts are never lost to a
// failed or fabricated summary.

const STOP = new Set('the a an and or of to in on for with is are was were be been this that it as at by from not but if then than so we you i he she they do does did have has had will would can could should'.split(' '));
function tokens(s) { return String(s || '').toLowerCase().match(/[a-z0-9_./-]{2,}/g) || []; }
function estTokens(s) { return Math.ceil(String(s || '').length / 4); }

// BM25-style scoring of previous messages against the current request.
function scoreHistory(query, messages) {
  const q = [...new Set(tokens(query).filter((w) => !STOP.has(w)))];
  if (!q.length) return messages.map(() => 0);
  const docs = messages.map((m) => tokens(m.content));
  const df = new Map();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const avg = docs.reduce((a, d) => a + d.length, 0) / (docs.length || 1) || 1;
  const N = messages.length;
  return docs.map((d) => {
    const tf = new Map();
    for (const w of d) tf.set(w, (tf.get(w) || 0) + 1);
    let s = 0;
    for (const w of q) {
      const f = tf.get(w) || 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5));
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));
    }
    return s;
  });
}

// Extractive summary of older messages: keeps first sentence of user messages
// (instructions and decisions) and short outcomes of assistant messages.
function summarize(messages, maxChars = 1200) {
  const lines = [];
  for (const m of messages) {
    const text = String(m.content || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const first = (text.match(/^.{0,220}?(?:[.!?](\s|$)|$)/) || [text])[0].trim().slice(0, 220);
    lines.push((m.role === 'user' ? '- User: ' : '- Assistant: ') + first);
  }
  // Keep newest facts if too long.
  let out = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    if (out.length + lines[i].length + 1 > maxChars) break;
    out = lines[i] + (out ? '\n' + out : '');
  }
  return out;
}

// build({ summary, history, query, budgetTokens, keepRecent })
// Returns { summary, messages, included, retrieved, estTokens, compressed }.
function buildContext({ summary = '', history = [], query = '', budgetTokens = 6000, keepRecent = 8 } = {}) {
  const all = history.filter((m) => m && m.role && m.content);
  const recent = all.slice(-keepRecent);
  const older = all.slice(0, Math.max(0, all.length - keepRecent));
  let sum = String(summary || '').trim();
  let newlySummarized = 0;
  let compressed = false;

  // If older messages are not yet in the summary, fold the oldest ones in.
  // A stored summary keeps the count of messages already covered in `covered`
  // through the marker line "#covered:N" (internal, stripped before prompts).
  let covered = 0;
  const cm = sum.match(/^#covered:(\d+)\n?/);
  if (cm) { covered = Math.min(older.length, Math.max(0, Number(cm[1]) || 0)); sum = sum.slice(cm[0].length); }
  const uncovered = older.slice(covered);
  if (uncovered.length) {
    const add = summarize(uncovered, Math.max(200, Math.floor((budgetTokens * 0.25) * 4)));
    sum = (sum ? sum + '\n' : '') + add;
    // Trim oldest summary lines to keep summary within 25% of the budget.
    const maxSum = Math.floor(budgetTokens * 0.25) * 4;
    if (sum.length > maxSum) {
      const lines = sum.split('\n');
      let acc = '';
      for (let i = lines.length - 1; i >= 0; i--) { if (acc.length + lines[i].length + 1 > maxSum) break; acc = lines[i] + (acc ? '\n' + acc : ''); }
      sum = acc;
    }
    covered = older.length;
    compressed = true;
    newlySummarized = uncovered.length;
  }

  // Pick relevant older messages not represented by the summary. Only when a
  // query exists and there is budget left.
  let retrieved = [];
  let used = estTokens(sum) + estTokens(query);
  const recentCost = recent.reduce((a, m) => a + estTokens(m.content) + 4, 0);
  const left = Math.max(0, budgetTokens - used - recentCost - 200);
  if (older.length && !newlySummarized && query) {
    const scores = scoreHistory(query, older);
    const ranked = older.map((m, i) => ({ m, s: scores[i] })).filter((x) => x.s > 0.6).sort((a, b) => b.s - a.s);
    const picked = new Set();
    for (const r of ranked) {
      const cost = estTokens(r.m.content) + 4;
      if (cost > left - used) break;
      used += cost; picked.add(r.m);
    }
    retrieved = older.filter((m) => picked.has(m)).slice(-6);
  }

  const messages = [...retrieved.map((m) => ({ role: m.role, content: m.content })), ...recent.map((m) => ({ role: m.role, content: m.content }))];
  const withMarker = covered ? '#covered:' + covered + '\n' + sum : sum;
  return { summary: withMarker, messages, retrievedCount: retrieved.length, compressed, newlySummarized, estTokens: estTokens(withMarker) + messages.reduce((a, m) => a + estTokens(m.content) + 4, 0) };
}

module.exports = { buildContext, summarize, scoreHistory, estTokens };
