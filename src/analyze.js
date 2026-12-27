'use strict';
// Analyze Anything engine for Kestrel.
// Supports: PDF, DOCX, PPTX (text, layout, visuals, speaker notes slide-by-slide),
// XLSX, CSV, images, code/text, video (transcript + timestamped sampled frames),
// audio, and Figma designs (URL or open window).
// Zero external npm dependencies: uses Node built-in zlib for OOXML ZIP parsing
// and system ffmpeg/ffprobe for video/audio when present. Always reports honestly
// what was analyzed, truncated, or skipped. Never pretends to have seen content.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { findBin } = require('./platform');

const MAX_FILE_BYTES = 80 * 1024 * 1024; // 80 MB hard cap (with clear skip message)
const MAX_TEXT_CHARS = 60000;
const MAX_VIDEO_FRAMES = 18;
const MAX_SHEET_ROWS = 200;
const AUDIO_CHUNK_SEC = 180;
const MAX_AUDIO_CHUNKS = 10; // 30 minutes of transcript per video
const FIGMA_URL_RE = /https?:\/\/(?:www\.)?figma\.com\/(?:file|design|proto|board)\/([A-Za-z0-9]+)/i;

const EXT_KIND = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.pptx': 'pptx',
  '.xlsx': 'xlsx',
  '.csv': 'csv', '.tsv': 'csv',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image', '.bmp': 'image',
  '.mp4': 'video', '.mov': 'video', '.mkv': 'video', '.webm': 'video', '.avi': 'video',
  '.mp3': 'audio', '.wav': 'audio', '.m4a': 'audio', '.ogg': 'audio', '.flac': 'audio',
  '.js': 'code', '.ts': 'code', '.jsx': 'code', '.tsx': 'code', '.py': 'code', '.java': 'code',
  '.go': 'code', '.rs': 'code', '.c': 'code', '.cpp': 'code', '.cs': 'code', '.css': 'code',
  '.html': 'code', '.json': 'code', '.yaml': 'code', '.yml': 'code', '.sql': 'code', '.sh': 'code',
  '.ps1': 'code', '.md': 'text', '.txt': 'text', '.log': 'text', '.xml': 'text'
};

const DESIGN_PROMPT = [
  'Analyze this design with concrete, specific findings covering:',
  '1. Visual hierarchy (what leads the eye first and whether it is clear)',
  '2. Spacing and alignment (rhythm, crowding, edge margins)',
  '3. Typography (scale contrast, readability, line height, wrapping)',
  '4. Color contrast (readability issues and WCAG concerns you visibly notice)',
  '5. Consistency (buttons, borders, radii, alignment across elements)',
  '6. Specific prioritized fixes (concise and actionable).'
].join('\n');

function decodeXml(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const c = Number(n);
      return Number.isFinite(c) && c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '';
    });
}

// Pure-JS minimal ZIP reader (handles stored=0 and deflate=8 OOXML entries).
function readZipEntries(buf) {
  const entries = new Map();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('Not a valid ZIP/OOXML archive.');
  const count = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count && ptr + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOff = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, Math.min(buf.length, dataStart + compSize));
    entries.set(name, { method, raw });
  }
  return {
    names: () => [...entries.keys()],
    readText: (name) => {
      const e = entries.get(name);
      if (!e) return '';
      if (e.method === 0) return e.raw.toString('utf8');
      if (e.method === 8) return zlib.inflateRawSync(e.raw).toString('utf8');
      throw new Error('Unsupported ZIP compression method: ' + e.method);
    }
  };
}

function xmlTagsText(xml, tagRegex) {
  const out = [];
  let m;
  while ((m = tagRegex.exec(xml)) !== null) {
    const t = decodeXml(m[1]).trim();
    if (t) out.push(t);
  }
  return out;
}

// Slide-by-slide PPTX extractor: text, layout hints, visual counts/alt-text, and speaker notes.
function extractPptx(buf) {
  const zip = readZipEntries(buf);
  const slideNames = zip.names()
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));

  const slides = [];
  for (const name of slideNames) {
    const num = Number(/(\d+)\.xml$/.exec(name)[1]);
    const xml = zip.readText(name);
    const paras = [];
    const pMatches = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) || [];
    for (const pm of pMatches) {
      const line = xmlTagsText(pm, /<a:t[^>]*>([\s\S]*?)<\/a:t>/g).join('');
      if (line.trim()) paras.push(line.trim());
    }
    const shapeCount = (xml.match(/<p:sp\b/g) || []).length;
    const picCount = (xml.match(/<p:pic\b/g) || []).length;
    const chartCount = (xml.match(/<c:chart\b|chart\d+\.xml/gi) || []).length;
    const tableCount = (xml.match(/<a:tbl\b/g) || []).length;
    const altTexts = [];
    let dm;
    const descRe = /descr="([^"]+)"/g;
    while ((dm = descRe.exec(xml)) !== null) {
      const d = decodeXml(dm[1]).trim();
      if (d) altTexts.push(d);
    }

    let layoutName = 'default';
    const relPath = `ppt/slides/_rels/slide${num}.xml.rels`;
    const relXml = zip.readText(relPath);
    const lm = /slideLayouts\/(slideLayout\d+\.xml)/i.exec(relXml || '');
    if (lm) {
      const layXml = zip.readText('ppt/slideLayouts/' + lm[1]);
      const nm = /<p:cSld[^>]*\bname="([^"]+)"/i.exec(layXml || '');
      layoutName = nm ? decodeXml(nm[1]) : lm[1].replace('.xml', '');
    }

    let notes = '';
    const nMatch = /notesSlides\/(notesSlide\d+\.xml)/i.exec(relXml || '');
    if (nMatch) {
      const nXml = zip.readText('ppt/notesSlides/' + nMatch[1]);
      const nParas = [];
      for (const pm of (nXml.match(/<a:p\b[\s\S]*?<\/a:p>/g) || [])) {
        const line = xmlTagsText(pm, /<a:t[^>]*>([\s\S]*?)<\/a:t>/g).join('');
        if (line.trim() && !/^\d+$/.test(line.trim())) nParas.push(line.trim());
      }
      notes = nParas.join(' ').trim();
    }

    slides.push({
      slide: num,
      layout: layoutName,
      text: paras.join('\n'),
      visuals: { shapes: shapeCount, images: picCount, charts: chartCount, tables: tableCount, altTexts },
      notes
    });
  }

  const formatted = slides.map((s) => {
    const vis = [];
    if (s.visuals.images) vis.push(`${s.visuals.images} image(s)`);
    if (s.visuals.charts) vis.push(`${s.visuals.charts} chart(s)`);
    if (s.visuals.tables) vis.push(`${s.visuals.tables} table(s)`);
    if (s.visuals.shapes) vis.push(`${s.visuals.shapes} shape(s)`);
    const parts = [`Slide ${s.slide} [layout: ${s.layout}]`];
    if (vis.length) parts.push(`Visuals: ${vis.join(', ')}${s.visuals.altTexts.length ? ' (alt: ' + s.visuals.altTexts.join('; ') + ')' : ''}`);
    parts.push(s.text ? s.text : '(no text)');
    if (s.notes) parts.push(`Speaker notes: ${s.notes}`);
    return parts.join('\n');
  }).join('\n\n---\n\n');

  return { slides, text: formatted.slice(0, MAX_TEXT_CHARS), truncated: formatted.length > MAX_TEXT_CHARS };
}

function extractDocx(buf) {
  const zip = readZipEntries(buf);
  const xml = zip.readText('word/document.xml');
  if (!xml) throw new Error('DOCX is missing word/document.xml.');
  const paras = [];
  for (const pm of (xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [])) {
    const line = xmlTagsText(pm, /<w:t[^>]*>([\s\S]*?)<\/w:t>/g).join('');
    if (line.trim()) paras.push(line.trim());
  }
  const full = paras.join('\n');
  return { text: full.slice(0, MAX_TEXT_CHARS), truncated: full.length > MAX_TEXT_CHARS, paragraphs: paras.length };
}

function extractXlsx(buf) {
  const zip = readZipEntries(buf);
  const ssXml = zip.readText('xl/sharedStrings.xml');
  const shared = [];
  if (ssXml) {
    for (const si of (ssXml.match(/<si\b[\s\S]*?<\/si>/g) || [])) {
      shared.push(xmlTagsText(si, /<t[^>]*>([\s\S]*?)<\/t>/g).join(''));
    }
  }
  const sheetNames = zip.names()
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));
  const sections = [];
  const coverage = { sheets: [], rowsRead: 0, rowsTotal: 0 };
  for (const sName of sheetNames) {
    const sXml = zip.readText(sName);
    const rows = [];
    const allRows = (sXml.match(/<row\b[\s\S]*?<\/row>/g) || []);
    for (const rXml of allRows.slice(0, MAX_SHEET_ROWS)) {
      const cells = [];
      let cm;
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      while ((cm = cellRe.exec(rXml)) !== null) {
        const attrs = cm[1] || '';
        const body = cm[2] || '';
        const vm = /<v>([\s\S]*?)<\/v>/.exec(body);
        const isInline = /\bt="inlineStr"/.test(attrs);
        const isShared = /\bt="s"/.test(attrs);
        if (isInline) cells.push(xmlTagsText(body, /<t[^>]*>([\s\S]*?)<\/t>/g).join(''));
        else if (vm) cells.push(isShared ? (shared[Number(vm[1])] || '') : decodeXml(vm[1]));
      }
      if (cells.some((c) => String(c).trim())) rows.push(cells.join(' | '));
    }
    coverage.sheets.push({ name: path.basename(sName, '.xml'), rows: rows.length, total: allRows.length });
    coverage.rowsRead += rows.length;
    coverage.rowsTotal += allRows.length;
    sections.push(`${path.basename(sName, '.xml')} (${rows.length} of ${allRows.length} rows read):\n${rows.join('\n')}`);
  }
  const full = sections.join('\n\n');
  return { text: full.slice(0, MAX_TEXT_CHARS), truncated: full.length > MAX_TEXT_CHARS, sheets: sheetNames.length, coverage };
}

function runProcess(exe, args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try { child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ code: -1, stdout: '', stderr: e.message, timedOut: false }); }
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    if (timer.unref) timer.unref();
    if (child.stdout) child.stdout.on('data', (d) => { stdout += String(d).slice(0, 64000); });
    if (child.stderr) child.stderr.on('data', (d) => { stderr += String(d).slice(0, 16000); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: e.message, timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code === null ? -1 : code, stdout, stderr, timedOut }); });
  });
}

async function extractPdf(filePath) {
  const py = findBin('python') || findBin('python3');
  if (py) {
    const code = 'import sys; p=sys.argv[1];\ntry:\n import pypdf; r=pypdf.PdfReader(p); print("\\n\\n".join([f"Page {i+1}:\\n"+(pg.extract_text() or "") for i,pg in enumerate(r.pages[:30])]))\nexcept Exception:\n try:\n  import fitz; d=fitz.open(p); print("\\n\\n".join([f"Page {i+1}:\\n"+d[i].get_text() for i in range(min(30,len(d)))]))\n except Exception as e:\n  print("NO_PDF_LIB", file=sys.stderr); sys.exit(2)';
    const r = await runProcess(py, ['-c', code, filePath], 15000);
    if (r.code === 0 && r.stdout.trim()) {
      const full = r.stdout.trim();
      return { ok: true, text: full.slice(0, MAX_TEXT_CHARS), truncated: full.length > MAX_TEXT_CHARS };
    }
  }
  return { ok: false, text: '', skipped: 'PDF text extraction requires Python pypdf or pymupdf (not installed); skipped unreadable PDF content.' };
}

function fmtTimestamp(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return String(m).padStart(2, '0') + ':' + String(rem).padStart(2, '0');
}

async function sampleVideo(filePath, { transcribeFn = null } = {}) {
  const ffmpeg = findBin('ffmpeg');
  const ffprobe = findBin('ffprobe');
  if (!ffmpeg) return { ok: false, skipped: 'ffmpeg not found; could not sample video frames or extract audio.' };
  const tmpDir = path.join(os.tmpdir(), 'kestrel-analyze-' + crypto.randomUUID());
  fs.mkdirSync(tmpDir, { recursive: true });
  const frames = [];
  let durationSec = 0;
  let transcript = '';
  const skipped = [];
  try {
    if (ffprobe) {
      const pr = await runProcess(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath], 10000);
      durationSec = parseFloat(String(pr.stdout || '').trim()) || 0;
    }
    const count = durationSec > 0 ? Math.min(MAX_VIDEO_FRAMES, Math.max(2, Math.ceil(durationSec / 20))) : 3;
    const step = durationSec > 0 ? durationSec / (count + 1) : 5;
    for (let i = 1; i <= count; i++) {
      const ts = Math.round(step * i);
      const outJpg = path.join(tmpDir, `frame-${i}.jpg`);
      const r = await runProcess(ffmpeg, ['-y', '-ss', String(ts), '-i', filePath, '-frames:v', '1', '-q:v', '6', '-vf', 'scale=640:-2', outJpg], 12000);
      if (r.code === 0 && fs.existsSync(outJpg)) {
        const b = fs.readFileSync(outJpg);
        frames.push({ timestamp: fmtTimestamp(ts), seconds: ts, dataUrl: 'data:image/jpeg;base64,' + b.toString('base64'), bytes: b.length });
      }
    }
    if (!frames.length) skipped.push('No video frames could be decoded.');
    if (typeof transcribeFn === 'function') {
      // Transcribe the whole audio in 3-minute chunks, not only the first 180 s.
      const totalChunks = durationSec > 0 ? Math.ceil(durationSec / AUDIO_CHUNK_SEC) : 1;
      const chunks = Math.min(totalChunks, MAX_AUDIO_CHUNKS);
      const parts = [];
      let lastErr = '';
      for (let i = 0; i < chunks; i++) {
        const wavPath = path.join(tmpDir, 'audio-' + i + '.wav');
        const ar = await runProcess(ffmpeg, ['-y', '-ss', String(i * AUDIO_CHUNK_SEC), '-i', filePath, '-vn', '-ac', '1', '-ar', '16000', '-t', String(AUDIO_CHUNK_SEC), wavPath], 30000);
        if (ar.code === 0 && fs.existsSync(wavPath)) {
          const tr = await transcribeFn(fs.readFileSync(wavPath), 'audio/wav');
          if (tr && tr.ok && tr.text) parts.push(tr.text);
          else lastErr = (tr && tr.error) || 'no speech detected';
        } else { skipped.push('Audio segment ' + (i + 1) + ' could not be extracted.'); }
      }
      transcript = parts.join(' ').trim();
      if (!transcript) skipped.push('Audio transcript unavailable: ' + (lastErr || 'no speech detected'));
      const covered = Math.min(durationSec || chunks * AUDIO_CHUNK_SEC, chunks * AUDIO_CHUNK_SEC);
      if (durationSec > 0 && covered < durationSec) skipped.push(`Transcript covers ${fmtTimestamp(covered)} of ${fmtTimestamp(durationSec)}; the rest was not transcribed.`);
    } else {
      skipped.push('Audio transcription callback not provided.');
    }
    return { ok: frames.length > 0 || !!transcript, durationSec, frames, transcript, skipped };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

// Parse "analyze <file|figma link|screen>" / "review this design" / "analyze video.mp4".
function parseAnalyzeCommand(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const figmaM = FIGMA_URL_RE.exec(s);
  if (figmaM && /\b(analy[sz]e|review|check|critique|inspect|look\s+at)\b/i.test(s)) {
    return { target: 'figma_url', url: figmaM[0], fileKey: figmaM[1], question: s };
  }
  // English lead verb + Hindi/Hinglish variants ("is ppt ko analyze karo", "ye file analyze karo").
  let m = /^(?:please\s+)?(?:analy[sz]e|review|critique|inspect|summari[sz]e|check)\s+(?:this\s+|the\s+|my\s+|is\s+|ye\s+|yah\s+)?(.+)$/i.exec(s);
  if (!m) {
    m = /^(?:please\s+)?(?:is|ye|yah|this|the|my)?\s*(.+?)\s+(?:ko\s+)?(?:analy[sz]e|review|critique)\s*(?:karo|kar\s*do|karein|करो|करें|कर\s*दो)?$/i.exec(s);
    if (m && /^(?:what|who|how|why|when|where|can|could|do|does)\b/i.test(m[1].trim())) m = null;
  }
  if (!m) {
    m = /^(?:please\s+)?(.+?)\s+(?:का\s+)?(?:विश्लेषण|विश्लेषण\s*करो|एनालाइज़\s*करो|एनालिसिस\s*करो)(?:\s*करो|\s*करें)?[।!?\s]*$/.exec(s);
  }
  if (!m) return null;
  const rest = m[1].trim().replace(/[।!?.]+$/, '').trim();
  if (/^(?:screen|current\s+screen|my\s+screen|design|this\s+design|ui|layout|page|figma|figma\s+window)(?:\s+design)?$/i.test(rest)) {
    return { target: /design|ui|layout|figma/i.test(rest) ? 'design_screen' : 'screen', question: s };
  }
  const unquoted = rest.replace(/^["']|["']$/g, '').trim();
  // "analyze this file", "analyse the selected file", "is file ko analyze karo"
  if (/^(?:(?:this|the\s+selected|selected|current|is|ye|yah|यह|ये|वह|इस)\s+)?(?:file|फ़ाइल|फाइल|it)$/i.test(unquoted)) {
    return { target: 'selected_file', question: s };
  }
  if (unquoted && (/[\\/]/.test(unquoted) || /\.[a-z0-9]{2,5}$/i.test(unquoted))) {
    return { target: 'file', filePath: unquoted, question: s };
  }
  const kindMap = [
    [/^(?:ppt|pptx|power\s*point|powerpoint|presentation|slides?|slide\s*deck|deck)$/i, 'pptx'],
    [/^(?:pdf)$/i, 'pdf'],
    [/^(?:docx?|word|word\s+doc|document)$/i, 'doc'],
    [/^(?:xlsx?|excel|spreadsheet|sheet|workbook)$/i, 'xlsx'],
    [/^csv$/i, 'csv'],
    [/^(?:image|photo|picture|screenshot|png|jpe?g)$/i, 'image'],
    [/^(?:video|clip|movie|mp4|recording)$/i, 'video'],
    [/^(?:audio|voice\s*note|voice\s*memo|mp3|wav|song)$/i, 'audio'],
    [/^(?:code|script|source\s*file)$/i, 'code'],
    [/^(?:file|dropped\s*file|attachment|it)$/i, 'any'],
    [/^(?:design|ui|ux|layout|mockup|figma|screen)$/i, 'design']
  ];
  for (const [re, kindHint] of kindMap) {
    if (re.test(unquoted)) {
      if (kindHint === 'design') return { target: 'design_screen', question: s };
      return { target: 'kind', kindHint, question: s };
    }
  }
  return null;
}

const ANALYZE_EXTS = {
  pptx: ['.pptx', '.ppt'],
  pdf: ['.pdf'],
  doc: ['.docx', '.doc', '.pdf'],
  xlsx: ['.xlsx', '.xls'],
  csv: ['.csv'],
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'],
  video: ['.mp4', '.mov', '.mkv', '.webm', '.avi'],
  audio: ['.mp3', '.wav', '.m4a', '.ogg', '.flac'],
  code: ['.js', '.ts', '.py', '.json', '.html', '.css', '.java', '.c', '.cpp', '.rs', '.go', '.md', '.txt']
};
// "any" accepts every extension listed above.
ANALYZE_EXTS.any = [...new Set(Object.values(ANALYZE_EXTS).flat())];

function extractFileFromTitle(title) {
  const m = /([A-Za-z0-9_~()\[\] .&+-]+\.(?:pptx?|pdf|docx?|xlsx?|csv|png|jpe?g|webp|gif|mp4|mov|mkv|webm|avi|mp3|wav|m4a|ogg|flac|js|ts|py|json|html?|css|md|txt))\b/i.exec(String(title || ''));
  return m ? m[1].trim() : '';
}

// Resolve "this PPT / this PDF / this file" from the foreground window title or
// the newest matching file in common folders. Returns { ok, path, error }.
function resolveAnalyzePath(req = {}, { foregroundTitle = '', dirs = [] } = {}) {
  if (req && req.filePath) return { ok: true, path: req.filePath };
  const hint = String((req && req.kindHint) || 'any');
  const wanted = ANALYZE_EXTS[hint] || ANALYZE_EXTS.any;
  const titleFile = extractFileFromTitle(foregroundTitle);
  if (titleFile && wanted.some((e) => titleFile.toLowerCase().endsWith(e))) {
    for (const d of dirs) {
      const candidate = path.join(d, titleFile);
      if (fs.existsSync(candidate)) return { ok: true, path: candidate, source: 'window' };
    }
    return { ok: false, error: `I saw "${titleFile}" in the window title, but I could not find it in Downloads, Desktop or Documents. Tell me its full path.` };
  }
  let best = null;
  for (const d of dirs) {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isFile() || e.name.startsWith('.') || e.name.startsWith('~$')) continue;
      if (!wanted.some((ext) => e.name.toLowerCase().endsWith(ext))) continue;
      const full = path.join(d, e.name);
      let mtimeMs = 0; try { mtimeMs = fs.statSync(full).mtimeMs; } catch { continue; }
      if (!best || mtimeMs > best.mtimeMs) best = { path: full, name: e.name, mtimeMs };
    }
  }
  if (best) return { ok: true, path: best.path, source: 'latest' };
  const label = hint === 'any' ? 'file' : hint.toUpperCase();
  return { ok: false, error: `I could not find a recent ${label} file in Downloads, Desktop or Documents. Tell me the file path, or open the file and say "analyze this ${label}" again.` };
}

async function analyzeFile(filePath, { question = '', transcribeFn = null, figmaToken = '' } = {}) {
  if (FIGMA_URL_RE.test(String(filePath || ''))) {
    const m = FIGMA_URL_RE.exec(String(filePath));
    if (figmaToken) {
      try {
        const res = await fetch('https://api.figma.com/v1/files/' + encodeURIComponent(m[1]) + '?depth=2', { headers: { 'X-Figma-Token': figmaToken } });
        if (res.ok) {
          const data = await res.json();
          const pages = (data.document && data.document.children || []).map((p) => `- ${p.name}: ${(p.children || []).length} top-level frames`);
          return { ok: true, kind: 'figma', name: data.name || m[1], text: `Figma file "${data.name}" (${m[1]}):\nPages:\n${pages.join('\n')}`, designMode: true, skipped: [] };
        }
        return { ok: false, kind: 'figma', error: 'Figma API returned HTTP ' + res.status + '. Open the Figma window and say "analyze this design" to critique it visually.' };
      } catch (e) {
        return { ok: false, kind: 'figma', error: 'Figma API failed: ' + e.message };
      }
    }
    return { ok: false, kind: 'figma', error: 'No Figma token configured. Open the Figma design on screen and say "analyze this design" to inspect it visually.' };
  }

  const resolved = path.resolve(String(filePath || ''));
  if (!fs.existsSync(resolved)) return { ok: false, error: 'File not found: ' + resolved };
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) return { ok: false, error: 'Path is not a file: ' + resolved };
  const ext = path.extname(resolved).toLowerCase();
  const kind = EXT_KIND[ext];
  const baseName = path.basename(resolved);
  if (!kind) {
    return { ok: false, kind: 'unsupported', name: baseName, error: `Unsupported file type (${ext || 'unknown'}). Supported: PDF, DOCX, PPTX, XLSX, CSV, images, code/text, video, audio, and Figma.` };
  }
  if (stat.size > MAX_FILE_BYTES) {
    return { ok: false, kind, name: baseName, error: `File is too large (${(stat.size / (1024 * 1024)).toFixed(1)} MB > ${MAX_FILE_BYTES / (1024 * 1024)} MB limit). Skipped without claiming to read it.` };
  }

  const skipped = [];
  if (kind === 'image') {
    const buf = fs.readFileSync(resolved);
    const mime = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : (ext === '.gif' ? 'image/gif' : 'image/jpeg'));
    return { ok: true, kind, name: baseName, designMode: true, imageDataUrl: `data:${mime};base64,${buf.toString('base64')}`, text: `Image file: ${baseName} (${Math.round(stat.size / 1024)} KB).`, skipped };
  }
  if (kind === 'pptx') {
    const out = extractPptx(fs.readFileSync(resolved));
    if (out.truncated) skipped.push(`Text truncated at ${MAX_TEXT_CHARS} chars.`);
    return { ok: true, kind, name: baseName, slidesCount: out.slides.length, text: out.text, skipped };
  }
  if (kind === 'docx') {
    const out = extractDocx(fs.readFileSync(resolved));
    if (out.truncated) skipped.push(`Text truncated at ${MAX_TEXT_CHARS} chars.`);
    return { ok: true, kind, name: baseName, text: out.text, skipped };
  }
  if (kind === 'xlsx') {
    const out = extractXlsx(fs.readFileSync(resolved));
    const cov = out.coverage || { sheets: [], rowsRead: 0, rowsTotal: 0 };
    const partialRows = cov.sheets.filter((s) => s.rows < s.total);
    const sheetNote = `Read ${cov.sheets.length} of ${out.sheets} sheets; ${cov.rowsRead} of ${cov.rowsTotal} rows` +
      (partialRows.length ? ` (first ${MAX_SHEET_ROWS} rows of: ${partialRows.map((s) => s.name).join(', ')})` : '') + '.';
    if (partialRows.length || out.truncated) skipped.push(sheetNote);
    if (out.truncated) skipped.push(`Workbook text cut at ${MAX_TEXT_CHARS} of ${out.text.length ? 'more' : '0'} characters after the rows above.`);
    return { ok: true, kind, name: baseName, sheets: out.sheets, text: out.text, skipped, coverage: sheetNote };
  }
  if (kind === 'pdf') {
    const out = await extractPdf(resolved);
    if (!out.ok) return { ok: false, kind, name: baseName, error: out.skipped };
    if (out.truncated) skipped.push(`Text truncated at ${MAX_TEXT_CHARS} chars.`);
    return { ok: true, kind, name: baseName, text: out.text, skipped };
  }
  if (kind === 'video') {
    const out = await sampleVideo(resolved, { transcribeFn });
    if (!out.ok) return { ok: false, kind, name: baseName, error: (out.skipped || []).join(' ') || 'Video analysis unavailable.' };
    const tsList = out.frames.map((f) => f.timestamp).join(', ');
    const text = [
      `Video: ${baseName} (${out.durationSec ? fmtTimestamp(out.durationSec) : 'unknown duration'})`,
      out.frames.length ? `Sampled ${out.frames.length} frame(s) across ${out.durationSec ? fmtTimestamp(out.durationSec) : 'unknown duration'} at: ${tsList}` : 'No frames sampled.',
      out.transcript ? `Transcript:\n${out.transcript}` : 'Transcript: (none)'
    ].join('\n\n');
    return { ok: true, kind, name: baseName, durationSec: out.durationSec, frames: out.frames, imageDataUrl: out.frames[0] ? out.frames[0].dataUrl : '', text, skipped: out.skipped };
  }
  if (kind === 'audio') {
    if (typeof transcribeFn !== 'function') return { ok: false, kind, name: baseName, error: 'Audio transcription engine is unavailable.' };
    const mime = ext === '.wav' ? 'audio/wav' : (ext === '.mp3' ? 'audio/mpeg' : 'audio/' + ext.slice(1));
    const tr = await transcribeFn(fs.readFileSync(resolved), mime);
    if (!tr || !tr.ok) return { ok: false, kind, name: baseName, error: (tr && tr.error) || 'Audio transcription failed.' };
    return { ok: true, kind, name: baseName, text: `Audio transcript (${baseName}):\n${tr.text || '(no speech detected)'}`, skipped };
  }
  // CSV / TSV / code / text
  const raw = fs.readFileSync(resolved, 'utf8');
  if (raw.length > MAX_TEXT_CHARS) skipped.push(`Text truncated at ${MAX_TEXT_CHARS} of ${raw.length} chars.`);
  return { ok: true, kind, name: baseName, text: raw.slice(0, MAX_TEXT_CHARS), skipped };
}

module.exports = {
  DESIGN_PROMPT,
  EXT_KIND,
  MAX_FILE_BYTES,
  readZipEntries,
  extractPptx,
  extractDocx,
  extractXlsx,
  extractPdf,
  sampleVideo,
  parseAnalyzeCommand,
  resolveAnalyzePath,
  extractFileFromTitle,
  analyzeFile,
  fmtTimestamp
};
