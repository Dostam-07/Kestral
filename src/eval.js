'use strict';
// Reproducible local model evaluation / smoke benchmark.
// Measures real wall latency, approximate tokens/sec, and simple instruction/JSON
// compliance against configured providers without fabricating scores.

const EVAL_PROMPTS = [
  { id: 'ping', prompt: 'Reply with exactly the word OK.', check: (t) => /\bok\b/i.test(t) },
  { id: 'json', prompt: 'Return valid JSON only: {"sum": 7}', check: (t) => { try { const j = JSON.parse(t.replace(/```json|```/gi, '').trim()); return j.sum === 7; } catch { return false; } } },
  { id: 'extract', prompt: 'Extract the email from "Reach Ada at ada@example.org today." Reply with only the email.', check: (t) => t.trim().includes('ada@example.org') }
];

async function runEval({ complete, prompts = EVAL_PROMPTS } = {}) {
  if (typeof complete !== 'function') throw new Error('complete function is required');
  const results = [];
  for (const p of prompts) {
    const t0 = Date.now();
    try {
      const text = await complete(p.prompt);
      const ms = Date.now() - t0;
      const outTokens = Math.max(1, Math.ceil(String(text || '').length / 4));
      results.push({
        id: p.id, ok: true, passed: !!p.check(String(text || '')),
        latencyMs: ms, approxTokensPerSec: ms > 0 ? Math.round((outTokens / (ms / 1000)) * 10) / 10 : null,
        output: String(text || '').slice(0, 120)
      });
    } catch (e) {
      results.push({ id: p.id, ok: false, passed: false, latencyMs: Date.now() - t0, error: String((e && e.message) || e) });
    }
  }
  const passed = results.filter((r) => r.passed).length;
  const avgMs = Math.round(results.reduce((a, r) => a + r.latencyMs, 0) / Math.max(1, results.length));
  return { total: results.length, passed, avgLatencyMs: avgMs, results, ranAt: new Date().toISOString() };
}

module.exports = { runEval, EVAL_PROMPTS };
