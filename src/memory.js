'use strict';
// Local memory store ("keeps"): small facts saved on this computer.
// File format: { schema_version, facts[], imports{} }.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORGET_RE = /\b(?:forget|delete|erase)\b.*\b(?:remember|memory|saved|you know|everything)\b/i;
const FORGET_ALL_RE = /\b(?:forget|delete|erase|clear)\b.*\b(?:everything|all\s+(?:facts|memories|keeps|notes))\b/i;

const EXTRACT_RULES = [
  { key: 'user.name', re: /\b(?:my name is|call me)\s+([a-zA-Z][a-zA-Z' -]{1,40}?)(?:[.!,?]|$)/i },
  { key: 'user.location', re: /\b(?:i live in|i am based in|i'm based in)\s+([A-Za-z][a-zA-Z ,.-]{1,50}?)(?:[.!,?]|$)/i },
  { key: 'user.work', re: /\b(?:i work at|i work for)\s+([A-Za-z0-9][a-zA-Z0-9 &.,'-]{1,50}?)(?:[.!,?]|$)/i },
  { key: 'user.role', re: /\b(?:i am a|i'm a)\s+([a-zA-Z][a-zA-Z -]{2,40}?)(?:\s+(?:at|in|for)\b|[.!,?]|$)/i },
  { key: 'user.timezone', re: /\b(?:my timezone is|i'm in)\s+(UTC[+-]\d{1,2}|[A-Z]{2,4}T|[A-Za-z]+\/[A-Za-z_]+)\b/i },
  { key: 'user.preference', re: /\b(?:i prefer|always answer in)\s+([^.!?\n]{3,80})(?:[.!?]|$)/i }
];

function extractFacts(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  const found = [];
  for (const r of EXTRACT_RULES) {
    const m = r.re.exec(s);
    if (!m) continue;
    const val = m[1].trim();
    if (!val || val.length < 2) continue;
    // Do not auto-extract obvious secret-like text.
    if (/(sk-|AIza|password|secret|token|bearer|\d{13,19})/i.test(val)) continue;
    found.push({ key: r.key, value: val });
  }
  return found;
}

function createMemory({ dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'memory.json');
  let data = { schema_version: 1, facts: [], imports: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && Array.isArray(raw.facts)) data = { schema_version: 1, facts: raw.facts, imports: raw.imports || {} };
  } catch { /* new store */ }

  const save = () => {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, file);
  };
  const makeId = (key) => crypto.createHash('sha256').update(key + ':' + Date.now() + ':' + data.facts.length).digest('hex').slice(0, 10);

  function add({ key, value, source = 'typed', sensitive = false, project = '' }) {
    if (!key || !value) throw new Error('key and value are required');
    const cleanKey = String(key).trim();
    const cleanVal = String(value).trim();
    const cleanProj = String(project || '').trim();
    const existing = data.facts.find((f) => f.key === cleanKey && (f.project || '') === cleanProj);
    if (existing) {
      existing.value = cleanVal;
      existing.sensitive = !!sensitive;
      if (!existing.sources) existing.sources = [];
      if (!existing.sources.includes(source)) existing.sources.push(source);
      existing.at = Date.now();
      save();
      return existing;
    }
    const fact = { id: makeId(cleanKey), key: cleanKey, value: cleanVal, project: cleanProj, sources: [source], sensitive: !!sensitive, at: Date.now() };
    data.facts.push(fact);
    save();
    return fact;
  }

  function remove(byId) {
    const before = data.facts.length;
    data.facts = data.facts.filter((f) => f.id !== byId);
    if (before !== data.facts.length) save();
    return before !== data.facts.length;
  }

  function clearAll() {
    const n = data.facts.length;
    data.facts = [];
    save();
    return n;
  }

  function forgetMatching(text) {
    const s = String(text || '').toLowerCase();
    if (FORGET_ALL_RE.test(s)) return { all: true, matched: data.facts.length };
    const m = /\b(?:forget|delete|erase)\s+(?:my\s+|that\s+|about\s+)?(.+?)(?:[.!?]|$)/i.exec(text || '');
    if (!m) return { all: false, removed: 0 };
    const term = m[1].trim().toLowerCase();
    if (term.length < 2) return { all: false, removed: 0 };
    const before = data.facts.length;
    data.facts = data.facts.filter((f) => !f.key.toLowerCase().includes(term) && !String(f.value).toLowerCase().includes(term));
    const removed = before - data.facts.length;
    if (removed) save();
    return { all: false, removed, term };
  }

  function list({ project = null } = {}) {
    if (project === null || project === undefined) return data.facts.slice();
    return data.facts.filter((f) => !f.project || f.project === project);
  }

  function byKey(key) { return data.facts.find((f) => f.key === key) || null; }

  function context({ project = null } = {}) {
    const facts = list({ project }).filter((f) => !f.sensitive);
    return facts.length ? facts.map((f) => `${f.key}: ${f.value}`).join('\n') : '';
  }

  function importFacts(entries = [], source = 'import') {
    let count = 0;
    for (const e of entries) {
      if (!e || !e.key || !e.value) continue;
      add({ key: e.key, value: e.value, source, sensitive: !!e.sensitive, project: e.project || '' });
      count++;
    }
    data.imports[source] = { at: Date.now(), count };
    save();
    return count;
  }

  function exportFacts({ includeSensitive = false } = {}) {
    return data.facts.filter((f) => includeSensitive || !f.sensitive).map((f) => ({ ...f }));
  }

  return {
    file, add, remove, clearAll, forgetMatching, list, byKey, context,
    extractFacts, importFacts, exportFacts,
    saidToForget: (text) => FORGET_RE.test(String(text || ''))
  };
}

module.exports = { createMemory, extractFacts, FORGET_RE, FORGET_ALL_RE };
