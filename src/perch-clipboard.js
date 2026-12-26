'use strict';
// Clipboard history for the Perch. Stores text, rich text, links, images and
// file references encrypted at rest, filters secrets / password-manager windows
// / excluded apps, supports pause, forget-last, clear-all and voice lookup.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

function parseVoiceQuery(text) {
  const s = String(text || '').toLowerCase();
  if (!/(paste|lao|lagao|do|दो|लगाओ|paste karo|paste kar do)/i.test(s)) return null;
  if (!/(link|copied|copy|clipboard|क्लिपबोर्ड|कॉपी)/i.test(s)) return null;
  let kind = 'any';
  if (/\blink\b|url|लिंक/.test(s)) kind = 'link';
  else if (/\bimage\b|photo|picture|तस्वीर|फोटो/.test(s)) kind = 'image';
  else if (/\btext\b|note|टेक्स्ट/.test(s)) kind = 'text';
  let from = 0;
  let to = Infinity;
  const now = new Date();
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  if (/this morning|subah|सुबह/.test(s)) {
    from = startOfDay(now);
    const noon = new Date(now); noon.setHours(12, 0, 0, 0);
    to = noon.getTime();
  } else if (/afternoon|dopahar|दोपहर/.test(s)) {
    const t = new Date(now); t.setHours(12, 0, 0, 0); from = t.getTime();
    const e = new Date(now); e.setHours(17, 0, 0, 0); to = e.getTime();
  } else if (/evening|shaam|शाम/.test(s)) {
    const t = new Date(now); t.setHours(17, 0, 0, 0); from = t.getTime();
    const e = new Date(now); e.setHours(23, 59, 59, 999); to = e.getTime();
  } else if (/yesterday|kal|कल/.test(s)) {
    const y = new Date(now); y.setDate(y.getDate() - 1);
    from = startOfDay(y); to = from + 86400e3;
  } else if (/today|aaj|आज|morning/.test(s)) {
    from = startOfDay(now);
  }
  return { kind, from, to };
}

function createClipboardManager({ clipboard, perchStore, secrets, sensitive, platformAdapter, getSettings, getSourceApp, onItemsChanged, log = () => {} }) {
  let timer = null;
  let lastSignature = '';
  let paused = false;
  let tempDir = path.join(os.tmpdir(), 'kestrel-perch');
  const intervalMs = 750;

  function cfg() {
    const s = getSettings() || {};
    const p = (s.perch && s.perch.clipboard) || {};
    return {
      enabled: p.enabled === true,
      paused: p.paused === true || paused,
      retentionDays: Math.max(1, Number(p.retentionDays) || 7),
      maxItems: Math.max(10, Number(p.maxItems) || 500),
      exclusions: Array.isArray(p.exclusions) ? p.exclusions.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean) : []
    };
  }

  function readClipboardFiles() {
    const files = [];
    try {
      const raw = clipboard.readBuffer('FileNameW');
      if (raw && raw.length) {
        const text = Buffer.from(raw).toString('utf16le').replace(/\0+$/g, '');
        for (const p of text.split('\0').map((x) => x.trim()).filter(Boolean)) {
          if (fs.existsSync(p)) files.push(p);
        }
      }
    } catch { /* format not provided by this OS */ }
    try {
      const list = clipboard.read('public.file-url');
      if (list && typeof list === 'string') {
        for (const line of list.split(/\r?\n/)) {
          const m = /^file:\/\/(.+)$/i.exec(line.trim());
          if (m) {
            const p = decodeURIComponent(m[1]);
            if (fs.existsSync(p) && !files.includes(p)) files.push(p);
          }
        }
      }
    } catch { /* ignore */ }
    return files;
  }

  function isConcealed() {
    for (const fmt of ['ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory']) {
      try {
        const b = clipboard.readBuffer(fmt);
        if (b && b.length) {
          // Windows writes a single 0 byte for "exclude" (CanIncludeInClipboardHistory = 0).
          if (fmt === 'ExcludeClipboardContentFromMonitorProcessing' || (b.length === 1 && b[0] === 0)) return true;
        }
      } catch { /* format absent */ }
    }
    return false;
  }

  async function ocrImage(imageBuffer, itemId) {
    if (!platformAdapter || typeof platformAdapter.runOcr !== 'function') return;
    try {
      fs.mkdirSync(tempDir, { recursive: true });
      const file = path.join(tempDir, 'clip-' + crypto.randomUUID() + '.png');
      fs.writeFileSync(file, imageBuffer, { mode: 0o600 });
      const r = await platformAdapter.runOcr(file, { timeoutMs: 15000 });
      try { fs.unlinkSync(file); } catch { /* gone */ }
      if (r && r.ok && r.text) {
        perchStore.setClipboardOcr(itemId, r.text);
        if (onItemsChanged) onItemsChanged();
      }
    } catch (e) { log('[perch] clipboard OCR failed: ' + ((e && e.message) || e)); }
  }

  function signatureFor(text, html, image, files) {
    let imgSig = '';
    if (image) {
      const sz = typeof image.getSize === 'function' ? image.getSize() : { width: 0, height: 0 };
      const bm = typeof image.getBitmap === 'function' ? image.getBitmap() : Buffer.alloc(0);
      imgSig = sz.width + 'x' + sz.height + ':' + bm.length + ':' + crypto.createHash('sha1').update(bm.subarray(0, 4096)).digest('hex');
    }
    return crypto.createHash('sha1')
      .update(String(text || '') + '\n' + String(html || '') + '\n' + imgSig + '\n' + files.join('|'))
      .digest('hex');
  }

  async function ingest() {
    const c = cfg();
    if (!c.enabled || c.paused) return null;
    if (isConcealed()) return null;
    let text = '';
    let html = '';
    try { text = String(clipboard.readText() || ''); } catch { text = ''; }
    try { html = String(clipboard.readHTML() || ''); } catch { html = ''; }
    let image = null;
    try { image = clipboard.readImage(); } catch { image = null; }
    const hasImage = !!(image && !image.isEmpty());
    const files = readClipboardFiles();
    if (!text && !html && !hasImage && !files.length) return null;

    // Fast signature check before expensive PNG encoding on unchanged images.
    const sig = signatureFor(text, html, hasImage ? image : null, files);
    if (sig === lastSignature) return null;

    let imgBuf = null;
    let imgData = '';
    if (hasImage) {
      imgBuf = image.toPNG();
      if (imgBuf.length > MAX_IMAGE_BYTES) {
        lastSignature = sig;
        log('[perch] clipboard image skipped: exceeds ' + MAX_IMAGE_BYTES + ' bytes');
        return null;
      }
      imgData = 'data:image/png;base64,' + imgBuf.toString('base64');
    }

    // Filter 1: anything that looks like a credential.
    if (text && secrets && typeof secrets.scanSecrets === 'function' && !secrets.scanSecrets(text).clean) {
      lastSignature = sig;
      log('[perch] clipboard item skipped by secret filter');
      return null;
    }

    // Filter 2: active app on the exclusion list or a known password manager.
    let sourceApp = '';
    try { sourceApp = String((await (getSourceApp && getSourceApp())) || ''); } catch { sourceApp = ''; }
    const lowerApp = sourceApp.toLowerCase();
    if (lowerApp) {
      if (c.exclusions.some((ex) => lowerApp.includes(ex))) { lastSignature = sig; return null; }
      if (sensitive && sensitive.SENSITIVE_PROCESS_RE && sensitive.SENSITIVE_PROCESS_RE.test(lowerApp)) {
        lastSignature = sig;
        log('[perch] clipboard item skipped from password-manager app ' + sourceApp);
        return null;
      }
    }

    lastSignature = sig;
    let kind = 'text';
    if (files.length) kind = 'files';
    else if (hasImage) kind = 'image';
    else if (html && /<[a-z]/i.test(html) && html.replace(/<[^>]+>/g, '').trim() !== text.trim()) kind = 'rich';
    else if (/^https?:\/\/\S+$/i.test(text.trim())) kind = 'link';

    const content = {
      text,
      html: kind === 'rich' ? html : '',
      image: kind === 'image' ? imgData : '',
      files,
      preview: kind === 'image' ? '[image]' : kind === 'files' ? files.map((f) => path.basename(f)).join(', ') : text.slice(0, 200)
    };
    const bytes = text.length + (imgBuf ? imgBuf.length : 0) + files.reduce((n, f) => n + 60, 0);
    const id = perchStore.addClipboard({ kind, content, sourceApp, bytes });
    if (kind === 'image' && imgBuf) ocrImage(imgBuf, id).catch(() => {});
    perchStore.trimClipboard({ days: c.retentionDays, maxItems: c.maxItems });
    if (onItemsChanged) onItemsChanged();
    return id;
  }

  let busy = false;
  async function poll() {
    if (busy) return;
    busy = true;
    try { await ingest(); } catch (e) { log('[perch] clipboard poll error: ' + ((e && e.message) || e)); }
    finally { busy = false; }
  }

  function start() {
    const c = cfg();
    if (!c.enabled || c.paused) { stop(); return; }
    if (timer) return;
    timer = setInterval(poll, intervalMs);
    if (timer.unref) timer.unref();
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function restart() { stop(); start(); }
  function setPaused(v) { paused = !!v; restart(); }
  function isPaused() { return paused || cfg().paused; }

  function queryForVoice(text, now = new Date()) {
    const parsed = parseVoiceQuery(text);
    if (!parsed) return null;
    const items = perchStore.listClipboard({ limit: 500 }).filter((it) => {
      const ts = new Date(it.createdAt).getTime();
      if (ts < parsed.from || ts > parsed.to) return false;
      if (parsed.kind === 'link') return it.kind === 'link' || /^https?:\/\//i.test((it.content && it.content.text) || '');
      if (parsed.kind === 'image') return it.kind === 'image';
      if (parsed.kind === 'text') return it.kind === 'text' || it.kind === 'rich' || it.kind === 'files';
      return true;
    });
    const q = String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 4 && !['paste', 'copied', 'morning', 'link'].includes(w));
    const scored = items.map((it) => {
      const hay = ((it.content && it.content.text) || '') + ' ' + it.preview + ' ' + (it.ocr || '');
      const score = q.reduce((n, w) => n + (hay.toLowerCase().includes(w) ? 1 : 0), 0);
      return { it, score };
    }).sort((a, b) => b.score - a.score || new Date(b.it.createdAt) - new Date(a.it.createdAt));
    if (!scored.length) return { found: false, candidates: [] };
    if (scored.length === 1 || scored[0].score > 0 || items.length === 1) return { found: true, item: scored[0].it, candidates: [] };
    return { found: false, candidates: scored.slice(0, 5).map((x) => x.it) };
  }

  return {
    start, stop, restart, poll, ingest, setPaused, isPaused, queryForVoice,
    cfg,
    status() {
      const c = cfg();
      return { enabled: c.enabled, paused: c.paused, retentionDays: c.retentionDays, maxItems: c.maxItems, count: perchStore.clipboardCount(), exclusions: c.exclusions };
    }
  };
}

module.exports = { createClipboardManager, parseVoiceQuery, MAX_IMAGE_BYTES };
