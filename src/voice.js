'use strict';
// Local speech-to-text. All audio stays on this computer: the buffer is written
// to a temporary file, converted with ffmpeg when needed, transcribed by the
// installed faster-whisper package with a locally cached model (no download),
// and the temporary files are deleted afterwards.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'voice_transcribe.py').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const WORKER_SCRIPT = path.join(__dirname, 'voice_worker.py').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const EXT_BY_MIME = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/flac': 'flac', 'audio/aac': 'aac' };

function offlinePythonEnv() {
  return { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' };
}

function findOnPath(name) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  try {
    const out = spawnSync(probe, [name], { timeout: 3000, encoding: 'utf8' });
    if (out.status !== 0) return null;
    return (out.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
  } catch { return null; }
}

function run(cmd, args, { timeoutMs = 15000, env, input } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { env: env || process.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e) { resolve({ code: -1, stdout: '', stderr: String(e.message || e), timedOut: false }); return; }
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(e.message || e), timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
    if (input !== undefined) { try { child.stdin.end(input); } catch { /* ignore */ } } else { try { child.stdin.end(); } catch { /* ignore */ } }
  });
}

function hfCacheDirs() {
  const out = [];
  if (process.env.HUGGINGFACE_HUB_CACHE) out.push(process.env.HUGGINGFACE_HUB_CACHE);
  if (process.env.HF_HOME) out.push(path.join(process.env.HF_HOME, 'hub'));
  out.push(path.join(os.homedir(), '.cache', 'huggingface', 'hub'));
  return out;
}

// ---- model pins for the auto-install ----------------------------------------
// Every file of a pinned model is checked against its SHA-256 after download.
// The hashes are the upstream files of Systran/faster-whisper-tiny on Hugging
// Face (model.bin matches the repository's X-Linked-ETag; the small files are
// the SHA-256 of the downloaded files). A model without a pin is never
// downloaded automatically.
const MODEL_REPO = 'https://huggingface.co/Systran/faster-whisper-';
const MODEL_PINS = {
  tiny: {
    repo: 'https://huggingface.co/Systran/faster-whisper-tiny',
    files: {
      'config.json': { sha256: 'a73a28cdfe1c43ccc7202fa333d1f89c202477271407ae9a7f19afa52039cac8', bytes: 2249 },
      'tokenizer.json': { sha256: 'fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab', bytes: 2203239 },
      'vocabulary.txt': { sha256: '34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913', bytes: 459861 },
      'model.bin': { sha256: 'dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1', bytes: 75538270 },
    },
  },
  // base understands Hindi and Hinglish noticeably better than tiny; small is
  // better again on a strong machine. Hashes come from the upstream repo files.
  base: {
    repo: 'https://huggingface.co/Systran/faster-whisper-base',
    files: {
      'config.json': { sha256: '56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a', bytes: 2309 },
      'tokenizer.json': { sha256: 'fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab', bytes: 2203239 },
      'vocabulary.txt': { sha256: '34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913', bytes: 459861 },
      'model.bin': { sha256: 'd01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9', bytes: 145217532 },
    },
  },
  small: {
    repo: 'https://huggingface.co/Systran/faster-whisper-small',
    files: {
      'config.json': { sha256: 'b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828', bytes: 2370 },
      'tokenizer.json': { sha256: 'fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab', bytes: 2203239 },
      'vocabulary.txt': { sha256: '34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913', bytes: 459861 },
      'model.bin': { sha256: '3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671', bytes: 483546902 },
    },
  },
};

// Hardware-based local speech model: small on a strong machine, base on a
// typical one, tiny on a small one. Every choice is pinned for auto-download.
function recommendedModel({ cpus = (os.cpus() || []).length, ramMb = os.totalmem() / 1048576 } = {}) {
  const want = (ramMb >= 16000 && cpus >= 8) ? 'small' : (ramMb >= 7000 && cpus >= 4) ? 'base' : 'tiny';
  return MODEL_PINS[want] ? want : 'tiny';
}
const HASH_NOTE_NAME = 'auto-install-hash-failed.json';
const inflightInstalls = new Map();

function isValidModelName(model) {
  return /^[a-z0-9][a-z0-9._-]{0,40}$/i.test(String(model || '').trim()) && !String(model || '').includes('..');
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

// The directory where an auto-installed model lives.
function installedModelDir(home, model) {
  const clean = String(model || '').trim();
  if (!isValidModelName(clean)) throw new Error('Invalid speech model name: ' + clean);
  return path.join(home, 'whisper-models', 'faster-whisper-' + clean);
}

// The pin fingerprint stored in the failure note: the big model file's hash.
function pinFingerprint(pin) {
  const main = pin.files['model.bin'] || Object.values(pin.files)[0];
  return main.sha256;
}

function hashNoteFile(home) { return path.join(home, 'speech', HASH_NOTE_NAME); }

function clearHashNote(home) {
  try {
    const f = hashNoteFile(home);
    if (fs.existsSync(f)) fs.unlinkSync(f);
  } catch { /* best effort */ }
}

// True when an automatic install of this exact pin already failed its hash
// check. The Settings button still retries; a new pin clears the note.
function hashFailedBefore(home, pin) {
  try { return JSON.parse(fs.readFileSync(hashNoteFile(home), 'utf8')).sha256 === pinFingerprint(pin); } catch { return false; }
}

async function allFilesPinned(dir, pin) {
  for (const [name, meta] of Object.entries(pin.files)) {
    const f = path.join(dir, name);
    try {
      if (!fs.existsSync(f)) return false;
      if (fs.statSync(f).size !== meta.bytes) return false;
      if ((await sha256File(f)) !== meta.sha256) return false;
    } catch { return false; }
  }
  return true;
}

async function downloadFile(url, dest, fetchImpl, { maxBytes = 0, timeoutMs = 120000 } = {}) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  if (timer && timer.unref) timer.unref();
  try {
    const res = await fetchImpl(url, ctrl ? { redirect: 'follow', signal: ctrl.signal } : { redirect: 'follow' });
    if (!res || !res.ok) throw new Error('download failed (' + ((res && res.status) || 'no response') + ')');
    if (res.url && /^http:\/\//i.test(res.url)) throw new Error('refused insecure HTTP redirect during model download');
    const contentLen = res.headers && typeof res.headers.get === 'function' ? Number(res.headers.get('content-length')) : 0;
    if (maxBytes > 0 && contentLen > maxBytes) throw new Error('download exceeded expected maximum size');
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const fd = fs.openSync(dest, 'w');
      let written = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.length) continue;
          written += value.length;
          if (maxBytes > 0 && written > maxBytes) {
            try { await reader.cancel(); } catch { /* ignore */ }
            throw new Error('download exceeded expected maximum size');
          }
          fs.writeSync(fd, value);
        }
      } finally {
        fs.closeSync(fd);
      }
      return written;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (maxBytes > 0 && buf.length > maxBytes) throw new Error('download exceeded expected maximum size');
    fs.writeFileSync(dest, buf);
    return buf.length;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// One-time model download with a hash check per file and concurrency guard.
// Resolves to { ok, dir, downloaded, skipped, bytes } or throws with 'expected hash'
// when a downloaded file does not match its pin (the bad .part file is deleted and
// any existing verified file is preserved until replacement succeeds).
async function installModel({ home, model = 'tiny', fetchImpl = fetch, pins = MODEL_PINS, log = () => {} } = {}) {
  if (!isValidModelName(model)) throw new Error('Invalid speech model name: ' + model);
  if (isEnglishOnlyModel(model)) throw new Error('English-only Whisper model "' + model + '" is disabled for multilingual support.');
  const pin = pins[model];
  if (!pin) throw new Error('No pinned download is known for speech model "' + model + '"; install it yourself or set the model folder in Settings.');
  if (!home) throw new Error('a data folder is needed for the speech model download');
  const lockKey = path.resolve(home) + '|' + model;
  if (inflightInstalls.has(lockKey)) return inflightInstalls.get(lockKey);

  const task = (async () => {
    fs.mkdirSync(home, { recursive: true });
    const dir = installedModelDir(home, model);
    fs.mkdirSync(dir, { recursive: true });
    if (await allFilesPinned(dir, pin)) {
      clearHashNote(home);
      return { ok: true, dir, already: true, downloaded: 0, skipped: Object.keys(pin.files).length, bytes: 0 };
    }
    const base = pin.repo || (MODEL_REPO + model);
    let downloaded = 0, skipped = 0, bytes = 0;
    for (const [name, meta] of Object.entries(pin.files)) {
      const finalFile = path.join(dir, name);
      const partFile = finalFile + '.part';
      try {
        if (fs.existsSync(finalFile) && fs.statSync(finalFile).size === meta.bytes && (await sha256File(finalFile)) === meta.sha256) {
          skipped++;
          continue;
        }
      } catch { /* re-download below */ }
      const resumed = fs.existsSync(partFile);
      const fetchOnce = async () => {
        try { if (fs.existsSync(partFile)) fs.unlinkSync(partFile); } catch { /* ignore */ }
        const n = await downloadFile(base + '/resolve/main/' + name, partFile, fetchImpl, { maxBytes: Math.max(meta.bytes * 2, 1024 * 1024) });
        const sum = await sha256File(partFile);
        return { n, sum };
      };
      log('[voice] downloading ' + name + ' (' + Math.round(meta.bytes / 1048576 * 10) / 10 + ' MB)');
      let got = await fetchOnce();
      // A file picked up from a kept .part that does not check out is fetched
      // once more from the start before it counts as a bad download.
      if (got.sum !== meta.sha256 && resumed) {
        log('[voice] the resumed download of ' + name + ' did not match; fetching it again from the start');
        got = await fetchOnce();
      }
      if (got.sum !== meta.sha256) {
        try { fs.unlinkSync(partFile); } catch { /* ignore */ }
        throw new Error('the downloaded speech model did not match its expected hash; try again');
      }
      fs.renameSync(partFile, finalFile);
      downloaded++; bytes += got.n;
    }
    // Final check over the whole folder: nothing half-written counts as installed.
    if (!(await allFilesPinned(dir, pin))) throw new Error('the speech model files are incomplete after installing');
    clearHashNote(home);
    return { ok: true, dir, already: false, downloaded, skipped, bytes };
  })();

  inflightInstalls.set(lockKey, task);
  try { return await task; }
  finally { inflightInstalls.delete(lockKey); }
}

// Background install used at start when no model is installed. Never throws.
// A pin whose download failed its hash is not fetched again by itself; the
// Settings button (installModel) still tries.
async function autoInstallModel({ home, model = 'tiny', fetchImpl = fetch, pins = MODEL_PINS, log = () => {}, now = () => Date.now() } = {}) {
  if (!isValidModelName(model) || isEnglishOnlyModel(model)) return { ok: false, skipped: true, reason: 'invalid_model' };
  const pin = pins[model];
  if (!pin || !home) return { ok: false, skipped: true, reason: 'no_pin' };
  const dir = installedModelDir(home, model);
  if (await allFilesPinned(dir, pin)) { clearHashNote(home); return { ok: true, already: true, dir }; }
  if (hashFailedBefore(home, pin)) {
    log('[voice] not downloading by itself: this pin failed its hash before (Settings can retry)');
    return { ok: false, skipped: true, reason: 'hash_failed_before', dir };
  }
  try { return await installModel({ home, model, fetchImpl, pins, log }); }
  catch (e) {
    log('[voice] background model download failed: ' + e.message);
    if (/expected hash/.test(e.message)) {
      try { fs.mkdirSync(path.dirname(hashNoteFile(home)), { recursive: true }); fs.writeFileSync(hashNoteFile(home), JSON.stringify({ sha256: pinFingerprint(pin), model, at: new Date(now()).toISOString() })); } catch { /* best effort */ }
    }
    return { ok: false, error: e.message, dir };
  }
}

// Find a locally cached faster-whisper model directory (Systran conversion).
function findModelDir(model, extraDir, home) {
  if (extraDir && fs.existsSync(path.join(extraDir, 'model.bin'))) return extraDir;
  if (home) { const own = installedModelDir(home, model); if (fs.existsSync(path.join(own, 'model.bin')) && fs.existsSync(path.join(own, 'config.json'))) return own; }
  for (const root of hfCacheDirs()) {
    const base = path.join(root, 'models--Systran--faster-whisper-' + model, 'snapshots');
    try {
      for (const snap of fs.readdirSync(base)) {
        const dir = path.join(base, snap);
        if (fs.existsSync(path.join(dir, 'model.bin')) && fs.existsSync(path.join(dir, 'config.json'))) return dir;
      }
    } catch { /* not here */ }
  }
  return null;
}

// Resolve a Python interpreter that has faster-whisper and numpy. Result is cached.
let pythonCache;
async function findPython(preferred) {
  const key = String(preferred || '');
  if (pythonCache && pythonCache.key === key) return pythonCache.value;
  const candidates = [];
  if (preferred) candidates.push(preferred);
  if (process.env.KESTREL_VOICE_PYTHON) candidates.push(process.env.KESTREL_VOICE_PYTHON);
  for (const c of ['python', 'python3', 'py']) { const p = findOnPath(c); if (p) candidates.push(p); }
  let found = null, probeError = '';
  const seen = new Set();
  for (const c of candidates) {
    if (seen.has(c)) continue; seen.add(c);
    const r = await run(c, ['-c', 'import faster_whisper, numpy, sys; sys.stdout.write("ok")'], { timeoutMs: 20000 });
    if (r.code === 0 && /ok/.test(r.stdout)) { found = c; break; }
    probeError = (r.stderr || r.stdout || '').split(/\r?\n/).filter(Boolean).pop() || probeError;
  }
  // Cache only successful probes so installing faster-whisper mid-session works without restart.
  if (found) pythonCache = { key, value: { python: found, error: '' } };
  return { python: found, error: found ? '' : (probeError || 'python with faster-whisper and numpy was not found') };
}

function isEnglishOnlyModel(model) {
  const m = String(model || '').trim().toLowerCase();
  return /\.en$/.test(m) || /-en$/.test(m);
}

async function detectVoice({ model = 'tiny', python = '', modelDir = '', home = '' } = {}) {
  if (isEnglishOnlyModel(model)) {
    return {
      available: false, engine: 'faster-whisper', model, modelDir: '', python: '', ffmpeg: '',
      ffmpegAvailable: false, localOnly: true, englishOnlyRejected: true,
      note: 'English-only Whisper model "' + model + '" is disabled for multilingual support. Use a multilingual model such as "base", "tiny", or "small".',
      pinned: false, autoInstallPossible: false, hashFailedBefore: false,
      installDir: '', hashNote: home ? hashNoteFile(home) : '',
      shortcut: 'CommandOrControl+Shift+Space', maxSeconds: 120, maxBytes: 25 * 1024 * 1024
    };
  }
  const py = await findPython(python);
  const dir = findModelDir(model, modelDir, home);
  const ffmpeg = findOnPath(process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const available = !!(py.python && dir);
  const pin = MODEL_PINS[model] || null;
  let note = '';
  if (!py.python) {
    note = 'Python with the faster-whisper package was not found. Install it with: pip install faster-whisper';
    if (!dir && !pin) note += ' Also, model "' + model + '" has no pinned download.';
  }
  else if (!dir) {
    if (!pin) note = 'No local faster-whisper model "' + model + '" is cached, and this model has no pinned download. Place it in the Hugging Face cache or set the model folder in Settings.';
    else if (home && hashFailedBefore(home, pin)) note = 'The automatic download of the "' + model + '" model failed its hash check before. Use "Install speech model" in Settings to try again, or place the model in the Hugging Face cache.';
    else note = 'No local faster-whisper model "' + model + '" is cached. It can be installed once with a hash-checked download (Settings: Install speech model) into the app data folder; nothing is downloaded for other models.';
  }
  return {
    available, engine: 'faster-whisper', model, modelDir: dir || '', python: py.python || '', ffmpeg: ffmpeg || '',
    ffmpegAvailable: !!ffmpeg, localOnly: true, note,
    pinned: !!pin, autoInstallPossible: !!(pin && home && !dir && !(home && pin && hashFailedBefore(home, pin))),
    hashFailedBefore: !!(home && pin && hashFailedBefore(home, pin)),
    installDir: home ? installedModelDir(home, model) : '',
    hashNote: home ? hashNoteFile(home) : '',
    shortcut: 'CommandOrControl+Shift+Space', maxSeconds: 120, maxBytes: 25 * 1024 * 1024
  };
}

function readWavInfo(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(44);
    if (fs.readSync(fd, buf, 0, 44, 0) < 44) return null;
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
    const fileSize = fs.fstatSync(fd).size;
    let off = 12, fmt = null, dataSize = null;
    while (off + 8 <= fileSize) {
      const h = Buffer.alloc(8);
      if (fs.readSync(fd, h, 0, 8, off) < 8) break;
      const id = h.toString('ascii', 0, 4), size = h.readUInt32LE(4);
      if (id === 'fmt ' && size >= 16) {
        const f = Buffer.alloc(16);
        if (fs.readSync(fd, f, 0, 16, off + 8) < 16) break;
        fmt = { format: f.readUInt16LE(0), channels: f.readUInt16LE(2), sampleRate: f.readUInt32LE(4), bits: f.readUInt16LE(14) };
      }
      if (id === 'data') { dataSize = Math.min(size, Math.max(0, fileSize - (off + 8))); break; }
      const step = 8 + size + (size % 2);
      if (!Number.isFinite(step) || step <= 0 || off + step <= off) break;
      off += step;
    }
    if (!fmt || dataSize === null) return null;
    const bytesPerSec = fmt.sampleRate * fmt.channels * (fmt.bits / 8);
    if (!bytesPerSec || !Number.isFinite(bytesPerSec)) return null;
    return { ...fmt, dataSize, durationMs: Math.round((dataSize / bytesPerSec) * 1000) };
  } catch { return null; } finally { fs.closeSync(fd); }
}

// Transcribe an audio buffer (webm/opus from MediaRecorder, or WAV).
// Returns { ok, text, engine, model, language, durationMs, loadMs, transcribeMs, bytes }
// or { ok: false, kind, error } with kind: 'config' | 'audio' | 'too_long' | 'engine'.
async function transcribeBuffer(buffer, { mime = 'audio/webm', language = 'auto', model = 'tiny', python = '', modelDir = '', home = '', settings = {}, log = () => {} } = {}) {
  if (isEnglishOnlyModel(model)) {
    return { ok: false, kind: 'config', error: 'English-only Whisper model "' + model + '" is disabled for multilingual support. Use a multilingual model such as "base", "tiny", or "small".' };
  }
  if (!buffer || buffer.length < 200) return { ok: false, kind: 'audio', error: 'The recording is empty.' };
  if (buffer.length > (settings.maxBytes || 25 * 1024 * 1024)) return { ok: false, kind: 'too_long', error: 'The recording is too large.' };
  const info = await detectVoice({ model, python, modelDir, home });
  if (!info.python) return { ok: false, kind: 'config', error: 'Local speech engine not available. ' + info.note };
  if (!info.modelDir) return { ok: false, kind: 'config', error: info.note };
  const ext = EXT_BY_MIME[String(mime).split(';')[0].trim().toLowerCase()] || 'bin';
  const tmpDir = path.join(os.tmpdir(), 'kestrel-voice-' + process.pid + '-' + crypto.randomUUID());
  fs.mkdirSync(tmpDir, { recursive: true });
  const inFile = path.join(tmpDir, 'input.' + ext);
  const wavFile = path.join(tmpDir, 'audio16k.wav');
  try {
    fs.writeFileSync(inFile, buffer);
    let wavPath = null;
    if (ext === 'wav') {
      const wi = readWavInfo(inFile);
      if (wi && wi.format === 1 && wi.sampleRate === 16000 && wi.channels === 1 && wi.bits === 16) { wavPath = inFile; }
    }
    if (!wavPath) {
      if (!info.ffmpeg) return { ok: false, kind: 'engine', error: 'ffmpeg is needed to convert this audio format but it was not found. WAV 16 kHz mono still works.' };
      const conv = await run(info.ffmpeg, ['-y', '-loglevel', 'error', '-i', inFile, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavFile], { timeoutMs: 30000 });
      if (conv.code !== 0 || !fs.existsSync(wavFile)) return { ok: false, kind: 'audio', error: 'The audio could not be decoded. ' + String(conv.stderr || '').split(/\r?\n/).filter(Boolean).pop() };
      wavPath = wavFile;
    }
    const wi = readWavInfo(wavPath);
    if (!wi) return { ok: false, kind: 'audio', error: 'The audio file is not a valid WAV recording.' };
    if (wi.durationMs > (settings.maxSeconds || 120) * 1000) return { ok: false, kind: 'too_long', error: 'The recording is longer than ' + (settings.maxSeconds || 120) + ' seconds.' };
    if ((wi.durationMs || 0) < 100) return { ok: false, kind: 'audio', error: 'The recording is too short.' };
    const lang = !language || language === 'auto' ? '' : String(language);
    const threads = Math.max(1, Math.min(8, os.cpus().length || 4));
    const t0 = Date.now();
    // Offline environment: the helper also passes local_files_only=True.
    const env = offlinePythonEnv();
    let r;
    if (settings.worker && typeof settings.worker.transcribe === 'function') {
      r = await settings.worker.transcribe(wavPath, lang, { info, model, threads });
    } else {
      r = await runOneShot(info.python, wavPath, model, lang, threads, env);
    }
    if (r.timedOut) return { ok: false, kind: 'engine', error: 'Local transcription timed out after 180 seconds.' };
    let parsed = r.parsed || null;
    if (!parsed) {
      const line = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).pop() || '';
      try { parsed = JSON.parse(line); } catch { parsed = null; }
    }
    if (!parsed || !parsed.ok) {
      const msg = parsed && parsed.error ? parsed.error : (String(r.stderr || '').split(/\r?\n/).filter(Boolean).pop() || 'Local transcription failed.');
      return { ok: false, kind: 'engine', error: 'Local transcription failed: ' + msg };
    }
    log('[voice] transcribed ' + wi.durationMs + ' ms audio in ' + (Date.now() - t0) + ' ms (load ' + parsed.loadMs + ' ms, decode ' + parsed.transcribeMs + ' ms)');
    const text = String(parsed.text || '').replace(/\s+/g, ' ').trim();
    return {
      ok: true, text, engine: 'faster-whisper', model, language: parsed.language || (lang || 'auto'),
      languageProbability: parsed.languageProbability || null,
      durationMs: wi.durationMs,
      loadMs: typeof parsed.loadMs === 'number' ? parsed.loadMs : null,
      transcribeMs: typeof parsed.transcribeMs === 'number' ? parsed.transcribeMs : null,
      wallMs: Date.now() - t0, bytes: buffer.length, localOnly: true
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

async function runOneShot(python, wavPath, model, lang, threads, env) {
  return run(python, [SCRIPT, wavPath, model, lang, String(threads)], { timeoutMs: 180000, env });
}

// Resident worker keeps faster-whisper loaded in memory across utterances, with
// idle shutdown and clean fallback to one-shot transcription on error.
function createVoiceWorker({ idleShutdownMs = 5 * 60 * 1000, spawnImpl = spawn, scriptPath = WORKER_SCRIPT } = {}) {
  let child = null;
  let readyKey = '';
  let seq = 0;
  let buf = '';
  let idleTimer = null;
  const inflight = new Map();

  function touchIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    // Only the per-request timeout may interrupt a busy recognizer.
    if (child && inflight.size === 0 && idleShutdownMs > 0) {
      idleTimer = setTimeout(() => stop(), idleShutdownMs);
      if (idleTimer.unref) idleTimer.unref();
    }
  }

  function failAll(msg) {
    for (const [, p] of inflight.entries()) { clearTimeout(p.timer); p.resolve({ ok: false, error: msg }); }
    inflight.clear();
  }

  function stop() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (!child) return;
    const old = child;
    child = null;
    readyKey = '';
    failAll('voice worker stopped');
    try { if (old.stdin && !old.stdin.destroyed) old.stdin.end(JSON.stringify({ id: 0, cmd: 'quit' }) + '\n'); } catch { /* ignore */ }
    setTimeout(() => { try { old.kill(); } catch { /* gone */ } }, 150).unref?.();
  }

  function ensure(python, model, threads) {
    const key = python + '|' + model + '|' + threads;
    if (child && readyKey === key) { touchIdle(); return Promise.resolve(true); }
    stop();
    return new Promise((resolve) => {
      const env = offlinePythonEnv();
      let proc;
      try { proc = spawnImpl(python, [scriptPath, model, String(threads)], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
      catch { return resolve(false); }
      child = proc;
      buf = '';
      let resolved = false;
      const startTimer = setTimeout(() => {
        if (!resolved) { resolved = true; stop(); resolve(false); }
      }, 45000);
      if (startTimer.unref) startTimer.unref();
      proc.stdout.on('data', (chunk) => {
        buf += String(chunk);
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let obj;
          try { obj = JSON.parse(line); } catch { continue; }
          if (!resolved && obj.ready !== undefined) {
            resolved = true;
            clearTimeout(startTimer);
            if (obj.ready) { readyKey = key; touchIdle(); resolve(true); }
            else { stop(); resolve(false); }
            continue;
          }
          if (obj.id !== undefined && inflight.has(obj.id)) {
            const p = inflight.get(obj.id);
            inflight.delete(obj.id);
            clearTimeout(p.timer);
            p.resolve(obj);
          }
        }
      });
      proc.on('error', () => {
        if (!resolved) { resolved = true; clearTimeout(startTimer); resolve(false); }
        stop();
      });
      proc.on('close', () => {
        if (!resolved) { resolved = true; clearTimeout(startTimer); resolve(false); }
        if (child === proc) { child = null; readyKey = ''; failAll('voice worker exited'); }
      });
    });
  }

  async function transcribe(wavPath, lang, { info, model, threads }) {
    const ok = await ensure(info.python, model, threads);
    if (!ok || !child) {
      const env = offlinePythonEnv();
      return runOneShot(info.python, wavPath, model, lang, threads, env);
    }
    const id = ++seq;
    const parsed = await new Promise((resolve) => {
      const timer = setTimeout(() => { inflight.delete(id); stop(); resolve({ ok: false, timedOut: true, error: 'worker timeout' }); }, 180000);
      if (timer.unref) timer.unref();
      inflight.set(id, { resolve, timer });
      touchIdle();
      try { child.stdin.write(JSON.stringify({ id, cmd: 'transcribe', wav: wavPath, language: lang }) + '\n'); }
      catch (e) { clearTimeout(timer); inflight.delete(id); resolve({ ok: false, error: e.message }); }
    });
    touchIdle();
    return { code: parsed.ok ? 0 : 1, timedOut: !!parsed.timedOut, parsed, stdout: '', stderr: parsed.error || '' };
  }

  return { transcribe, stop, isRunning: () => !!child };
}

module.exports = { recommendedModel, detectVoice, transcribeBuffer, createVoiceWorker, readWavInfo, findModelDir, findOnPath, isEnglishOnlyModel, isValidModelName, clearHashNote, EXT_BY_MIME, MODEL_PINS, MODEL_REPO, sha256File, installedModelDir, pinFingerprint, hashNoteFile, hashFailedBefore, allFilesPinned, installModel, autoInstallModel };
