'use strict';
// Local Recall / Vault engine (zero external dependencies).
// Ingests plain text, markdown, code, JSON/CSV, DOCX (ZIP + XML), ZIP archives,
// and basic PDF text streams (honestly reporting scanned/encrypted PDFs).
// Hybrid BM25 + TF-IDF cosine search with topics, citations, forget-source, and
// untrusted-data prompt-injection fencing for Q&A.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const STOP = new Set('the a an and or of to in on for with is are was were be been this that it as at by from not but if then than so we you i he she they do does did have has had will would can could should about into over after before what which who when where why how'.split(' '));
const TEXT_EXTS = new Set(['.txt', '.md', '.markdown', '.rst', '.json', '.csv', '.tsv', '.log', '.yml', '.yaml', '.xml', '.html', '.htm', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.sql', '.ini', '.cfg', '.toml', '.sh', '.ps1']);

function tokenize(s) {
  return (String(s || '').toLowerCase().match(/[a-z0-9]{2,}/g) || []).filter((w) => !STOP.has(w));
}

function termFreqMap(tokens) {
  const m = {};
  for (const t of tokens) m[t] = (m[t] || 0) + 1;
  return m;
}

function topTopics(text, limit = 6) {
  const tf = termFreqMap(tokenize(text));
  return Object.entries(tf)
    .filter(([w, c]) => w.length >= 4 && c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

// Minimal ZIP reader using Node built-in zlib (supports stored and deflated entries).
function readZipEntries(buf, maxEntries = 100, maxEntryBytes = 4 * 1024 * 1024) {
  const entries = [];
  let eocd = -1;
  const searchStart = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= searchStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid ZIP archive.');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const total = Math.min(maxEntries, buf.readUInt16LE(eocd + 10));
  let pos = cdOffset;
  for (let i = 0; i < total && pos + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (uncompSize > maxEntryBytes || compSize > maxEntryBytes) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lnLen = buf.readUInt16LE(localOffset + 26);
    const leLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lnLen + leLen;
    const slice = buf.subarray(dataStart, dataStart + compSize);
    try {
      const content = method === 0 ? slice : (method === 8 ? zlib.inflateRawSync(slice) : null);
      if (content) entries.push({ name, data: content });
    } catch { /* skip corrupt entry */ }
  }
  return entries;
}

function stripXml(xml) {
  return String(xml || '')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<w:br[^>]*\/>/gi, '\n')
    .replace(/<w:tab[^>]*\/>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractPdfText(buf) {
  const raw = buf.toString('latin1');
  if (/\/Encrypt\b/.test(raw)) return { ok: false, error: 'Encrypted PDFs cannot be extracted locally.' };
  const chunks = [];
  const decodeLiteral = (s) => s
    .replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\');
  const pullTextOps = (content) => {
    const btRe = /BT([\s\S]*?)ET/g;
    let m;
    while ((m = btRe.exec(content)) !== null) {
      const block = m[1];
      const strRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|\[((?:[^[\]]|\([^)]*\))*)\]\s*TJ/g;
      let sm;
      while ((sm = strRe.exec(block)) !== null) {
        if (sm[1] !== undefined) chunks.push(decodeLiteral(sm[1]));
        else if (sm[2] !== undefined) {
          const inner = sm[2].match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g) || [];
          chunks.push(inner.map((x) => decodeLiteral(x.slice(1, -1))).join(''));
        }
      }
      chunks.push('\n');
    }
  };
  pullTextOps(raw);
  // Attempt FlateDecode streams as well.
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let s;
  while ((s = streamRe.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(s[1], 'latin1')).toString('latin1');
      if (inflated.includes('BT') && inflated.includes('ET')) pullTextOps(inflated);
    } catch { /* non-flate or binary image stream */ }
  }
  const text = chunks.join(' ').replace(/\s+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
  if (!text) return { ok: false, error: 'No selectable text found in PDF (it may be scanned; run OCR instead).' };
  return { ok: true, text };
}

function extractFileText(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const stat = fs.statSync(filePath);
  if (stat.size > 12 * 1024 * 1024) throw new Error('File exceeds the 12 MB import limit.');
  const buf = fs.readFileSync(filePath);
  if (ext === '.docx') {
    const entries = readZipEntries(buf);
    const doc = entries.find((e) => e.name === 'word/document.xml');
    if (!doc) throw new Error('DOCX archive is missing word/document.xml.');
    return { text: stripXml(doc.data.toString('utf8')), kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: stat.size };
  }
  if (ext === '.zip') {
    const entries = readZipEntries(buf, 80);
    const parts = [];
    for (const e of entries) {
      if (e.name.endsWith('/')) continue;
      if (!TEXT_EXTS.has(path.extname(e.name).toLowerCase())) continue;
      parts.push('--- ' + e.name + ' ---\n' + e.data.toString('utf8').slice(0, 60000));
    }
    if (!parts.length) throw new Error('ZIP archive contains no supported text files.');
    return { text: parts.join('\n\n'), kind: 'zip', mime: 'application/zip', size: stat.size };
  }
  if (ext === '.pdf') {
    const r = extractPdfText(buf);
    if (!r.ok) throw new Error(r.error);
    return { text: r.text, kind: 'pdf', mime: 'application/pdf', size: stat.size };
  }
  if (TEXT_EXTS.has(ext) || !buf.includes(0)) {
    return { text: buf.toString('utf8').replace(/\r\n/g, '\n'), kind: ext.slice(1) || 'text', mime: 'text/plain', size: stat.size };
  }
  throw new Error('Unsupported binary file type: ' + ext);
}

function chunkText(text, chunkSize = 700, overlap = 120) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const chunks = [];
  let i = 0;
  while (i < clean.length) {
    const end = Math.min(clean.length, i + chunkSize);
    let cut = end;
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      const sp = clean.lastIndexOf(' ', end);
      if (nl > i + chunkSize * 0.5) cut = nl;
      else if (sp > i + chunkSize * 0.5) cut = sp;
    }
    const piece = clean.slice(i, cut).trim();
    if (piece) chunks.push(piece);
    if (cut >= clean.length) break;
    i = Math.max(cut - overlap, i + 1);
  }
  return chunks.slice(0, 500);
}

function cosineSim(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [k, va] of Object.entries(a)) {
    na += va * va;
    if (b[k]) dot += va * b[k];
  }
  for (const vb of Object.values(b)) nb += vb * vb;
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function createRecall({ db, now = () => new Date().toISOString() }) {
  function ingestText({ title, text, kind = 'note', originPath = '', mime = 'text/plain', size = 0 }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) throw new Error('Cannot index empty content.');
    const id = crypto.createHash('sha256').update((originPath || title) + ':' + cleanText.slice(0, 200)).digest('hex').slice(0, 16);
    const ts = now();
    const chunks = chunkText(cleanText);
    const topics = topTopics(cleanText);
    db.run('DELETE FROM source_chunks WHERE source_id = ?', [id]);
    db.run(
      'INSERT INTO sources (id, kind, title, origin_path, mime, size, topics_json, chunk_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(id) DO UPDATE SET title=excluded.title, topics_json=excluded.topics_json, chunk_count=excluded.chunk_count, updated_at=excluded.updated_at',
      [id, kind, String(title || 'Untitled').slice(0, 160), String(originPath || ''), mime, size || cleanText.length, JSON.stringify(topics), chunks.length, ts, ts]
    );
    chunks.forEach((c, idx) => {
      const terms = termFreqMap(tokenize(c));
      db.run('INSERT INTO source_chunks (source_id, chunk_index, text, terms_json) VALUES (?, ?, ?, ?)', [id, idx, c, JSON.stringify(terms)]);
    });
    db.logActivity('recall', 'Indexed source: ' + title + ' (' + chunks.length + ' chunks)');
    db.schedulePersist();
    return { id, title, kind, topics, chunks: chunks.length };
  }

  function ingestFile(filePath) {
    const resolved = path.resolve(String(filePath || ''));
    const extracted = extractFileText(resolved);
    return ingestText({
      title: path.basename(resolved),
      text: extracted.text,
      kind: extracted.kind,
      originPath: resolved,
      mime: extracted.mime,
      size: extracted.size
    });
  }

  function listSources() {
    return db.all('SELECT id, kind, title, origin_path AS originPath, mime, size, topics_json AS topicsJson, chunk_count AS chunkCount, created_at AS createdAt, updated_at AS updatedAt FROM sources ORDER BY updated_at DESC').map((r) => {
      let topics = [];
      try { topics = JSON.parse(r.topicsJson || '[]'); } catch { topics = []; }
      return { id: r.id, kind: r.kind, title: r.title, originPath: r.originPath, size: r.size, topics, chunkCount: r.chunkCount, createdAt: r.createdAt };
    });
  }

  function forgetSource(id) {
    const row = db.get('SELECT id, title FROM sources WHERE id = ?', [String(id || '')]);
    if (!row) return false;
    db.run('DELETE FROM source_chunks WHERE source_id = ?', [row.id]);
    db.run('DELETE FROM sources WHERE id = ?', [row.id]);
    db.logActivity('recall', 'Forgot source: ' + row.title);
    db.schedulePersist();
    return true;
  }

  // Hybrid BM25 + TF-IDF cosine retrieval across all indexed chunks.
  function search(query, { limit = 6 } = {}) {
    const qTokens = tokenize(query);
    if (!qTokens.length) return [];
    const qTf = termFreqMap(qTokens);
    const rows = db.all('SELECT c.id, c.source_id AS sourceId, c.chunk_index AS chunkIndex, c.text, c.terms_json AS termsJson, s.title, s.kind FROM source_chunks c JOIN sources s ON s.id = c.source_id');
    if (!rows.length) return [];
    const docs = rows.map((r) => {
      let terms = {};
      try { terms = JSON.parse(r.termsJson || '{}'); } catch { terms = {}; }
      const len = Object.values(terms).reduce((a, b) => a + b, 0) || 1;
      return { r, terms, len };
    });
    const N = docs.length;
    const avgLen = docs.reduce((a, d) => a + d.len, 0) / N || 1;
    const df = {};
    for (const d of docs) for (const k of Object.keys(d.terms)) df[k] = (df[k] || 0) + 1;

    const scored = [];
    for (const d of docs) {
      let bm25 = 0;
      for (const q of Object.keys(qTf)) {
        const f = d.terms[q] || 0;
        if (!f) continue;
        const idf = Math.log(1 + (N - (df[q] || 0) + 0.5) / ((df[q] || 0) + 0.5));
        bm25 += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.len / avgLen));
      }
      const cos = cosineSim(qTf, d.terms);
      const score = bm25 * 0.75 + cos * 1.5;
      if (score > 0.05) {
        scored.push({
          sourceId: d.r.sourceId, title: d.r.title, kind: d.r.kind,
          chunkIndex: d.r.chunkIndex, score: Math.round(score * 1000) / 1000,
          text: d.r.text
        });
      }
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  async function ask(question, { chatAsk, limit = 5 } = {}) {
    const q = String(question || '').trim();
    if (!q) throw new Error('Enter a question for Recall.');
    const hits = search(q, { limit });
    if (!hits.length) {
      return { ok: true, answer: 'No matching passages were found in your local vault.', citations: [] };
    }
    const citations = hits.map((h, i) => ({
      index: i + 1, sourceId: h.sourceId, title: h.title, chunkIndex: h.chunkIndex, score: h.score, snippet: h.text.slice(0, 180)
    }));
    if (!chatAsk) {
      return {
        ok: true,
        answer: hits.map((h, i) => `[${i + 1}] ${h.title}: ${h.text.slice(0, 220)}`).join('\n\n'),
        citations
      };
    }
    const contextPack = hits.map((h, i) => `[Source ${i + 1}: ${h.title} #${h.chunkIndex}]\n${h.text}`).join('\n\n');
    const answer = await chatAsk(q, {
      contextPack,
      storedText: q,
      promptMode: 'general'
    });
    return { ok: true, answer, citations };
  }

  function stats() {
    const srcs = listSources();
    const topics = [...new Set(srcs.flatMap((s) => s.topics || []))].slice(0, 20);
    return { sources: srcs.length, chunks: srcs.reduce((a, s) => a + s.chunkCount, 0), topics };
  }

  return { ingestText, ingestFile, listSources, forgetSource, search, ask, stats, extractFileText, chunkText, topTopics };
}

module.exports = { createRecall, extractFileText, chunkText, topTopics, readZipEntries, extractPdfText, tokenize };
