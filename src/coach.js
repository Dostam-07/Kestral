'use strict';
// Local Speaking Coach: practice prompts, deterministic speech metrics
// (WPM, filler words, sentence variety, transparent clarity heuristic),
// optional AI coaching feedback, and trend history stored in SQLite.

const PROMPTS = [
  { id: 'intro', title: '60-second introduction', prompt: 'Introduce yourself and what you are building this week in under one minute.' },
  { id: 'standup', title: 'Daily standup update', prompt: 'Explain what you finished yesterday, what you are tackling today, and any blocker.' },
  { id: 'explain', title: 'Explain simply', prompt: 'Explain a technical idea from your work as if speaking to a curious friend outside your field.' },
  { id: 'decision', title: 'Make a recommendation', prompt: 'State a decision you think your team should make, give two reasons, and note one risk.' },
  { id: 'story', title: 'Short story arc', prompt: 'Tell a brief story about a problem you solved: setup, obstacle, action, and outcome.' }
];

const FILLERS = ['um', 'uh', 'er', 'ah', 'like', 'basically', 'actually', 'literally', 'you know', 'sort of', 'kind of'];

function analyzeTranscript(transcript, durationMs = 0) {
  const clean = String(transcript || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return { wordCount: 0, wpm: 0, fillerCount: 0, fillers: {}, sentenceCount: 0, avgSentenceWords: 0, clarityScore: 0, notes: ['No speech detected in the transcript.'] };
  }
  const words = clean.match(/[A-Za-z0-9'-]+/g) || [];
  const wordCount = words.length;
  const minutes = durationMs > 0 ? durationMs / 60000 : wordCount / 140;
  const wpm = minutes > 0 ? Math.round(wordCount / minutes) : 0;

  const lower = clean.toLowerCase();
  const fillers = {};
  let fillerCount = 0;
  for (const f of FILLERS) {
    const escaped = f.replace(/\s+/g, '\\s+');
    const re = new RegExp('\\b' + escaped + '\\b', 'gi');
    const matches = lower.match(re);
    if (matches && matches.length) {
      fillers[f] = matches.length;
      fillerCount += matches.length;
    }
  }

  const sentences = clean.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const sentenceCount = Math.max(1, sentences.length);
  const avgSentenceWords = Math.round((wordCount / sentenceCount) * 10) / 10;

  // Transparent deterministic scoring (0-100): starts at 100, deducts for
  // high filler ratio, rushed/slow pacing (when measured), and run-on sentences.
  let score = 100;
  const notes = [];
  const fillerRatio = fillerCount / Math.max(1, wordCount);
  if (fillerCount > 0) {
    score -= Math.min(35, Math.round(fillerRatio * 220));
    notes.push('Filler words: ' + fillerCount + ' (' + Object.entries(fillers).map(([k, v]) => k + ' x' + v).join(', ') + ').');
  } else {
    notes.push('No filler words detected.');
  }
  if (durationMs > 0) {
    if (wpm > 175) { score -= Math.min(20, Math.round((wpm - 175) * 0.4)); notes.push('Pace is brisk (' + wpm + ' WPM); try brief pauses between points.'); }
    else if (wpm < 105 && wordCount >= 12) { score -= Math.min(15, Math.round((105 - wpm) * 0.3)); notes.push('Pace is slow (' + wpm + ' WPM); aim for 120-160 WPM.'); }
    else notes.push('Pace is comfortable (' + wpm + ' WPM).');
  }
  if (avgSentenceWords > 26) {
    score -= 10;
    notes.push('Average sentence length is ' + avgSentenceWords + ' words; shorter sentences improve clarity.');
  }
  return {
    wordCount, wpm, fillerCount, fillers, sentenceCount, avgSentenceWords,
    clarityScore: Math.max(0, Math.min(100, score)),
    notes
  };
}

function createCoach({ db, now = () => new Date().toISOString() } = {}) {
  function prompts() { return PROMPTS.slice(); }

  async function submitPractice({ promptId = '', promptText = '', transcript = '', durationMs = 0, aiFeedback = null }) {
    const p = PROMPTS.find((x) => x.id === promptId);
    const pText = String(promptText || (p && p.prompt) || 'Free practice');
    const metrics = analyzeTranscript(transcript, durationMs);
    let feedback = metrics.notes.join(' ');
    if (typeof aiFeedback === 'function' && metrics.wordCount >= 5) {
      try {
        const extra = await aiFeedback({ prompt: pText, transcript, metrics });
        if (extra && String(extra).trim()) feedback = String(extra).trim().slice(0, 1500);
      } catch { /* keep deterministic feedback */ }
    }
    const ts = now();
    db.run(
      'INSERT INTO coach_sessions (prompt_id, prompt_text, transcript, duration_ms, word_count, wpm, filler_count, clarity_score, feedback, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [String(promptId || ''), pText.slice(0, 300), String(transcript || '').slice(0, 8000), Number(durationMs) || 0, metrics.wordCount, metrics.wpm, metrics.fillerCount, metrics.clarityScore, feedback, ts]
    );
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.logActivity('coach', 'Practice session #' + id + ' (score ' + metrics.clarityScore + ')');
    db.schedulePersist();
    return { id, promptText: pText, ...metrics, feedback, createdAt: ts };
  }

  function history(limit = 30) {
    return db.all('SELECT id, prompt_id AS promptId, prompt_text AS promptText, transcript, duration_ms AS durationMs, word_count AS wordCount, wpm, filler_count AS fillerCount, clarity_score AS clarityScore, feedback, created_at AS createdAt FROM coach_sessions ORDER BY id DESC LIMIT ?', [limit]);
  }

  function trend() {
    const rows = history(20).reverse();
    if (!rows.length) return { count: 0, avgScore: 0, avgWpm: 0, totalFillers: 0, recent: [] };
    const avgScore = Math.round(rows.reduce((a, r) => a + Number(r.clarityScore || 0), 0) / rows.length);
    const avgWpm = Math.round(rows.reduce((a, r) => a + Number(r.wpm || 0), 0) / rows.length);
    const totalFillers = rows.reduce((a, r) => a + Number(r.fillerCount || 0), 0);
    return { count: rows.length, avgScore, avgWpm, totalFillers, recent: rows.map((r) => ({ id: r.id, clarityScore: r.clarityScore, wpm: r.wpm, fillerCount: r.fillerCount, createdAt: r.createdAt })) };
  }

  return { prompts, analyzeTranscript, submitPractice, history, trend };
}

module.exports = { createCoach, analyzeTranscript, PROMPTS, FILLERS };
