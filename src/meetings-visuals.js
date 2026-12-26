'use strict';
// Kestrel Meetings: visual capture helpers (perceptual dHash slide-change detection,
// near-duplicate deduplication, editable emphasis phrase triggers, experimental
// vocal emphasis detector, privacy/password-field guard, and rolling 30s clip buffer).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_EMPHASIS_PHRASES = [
  'this is important',
  'please note',
  'deadline',
  'key takeaway',
  'make sure',
  'remember this',
  'yeh important hai',
  'dhyan se suno',
  'note kar lo',
  'जरूरी है',
  'ध्यान से सुनो',
  'नोट कर लो'
];

// Compute a 64-bit difference hash (dHash) as a 16-char hex string from RGBA bytes.
// Downsamples to 9x8 grayscale and compares adjacent horizontal pixels, ignoring small
// cursor movements, video-tile noise, and subtle animations.
function computeDHash64(rgba, width, height) {
  if (!rgba || !width || !height || width < 9 || height < 8) return '0000000000000000';
  const grid = new Float32Array(9 * 8);
  for (let gy = 0; gy < 8; gy++) {
    const y0 = Math.floor((gy * height) / 8);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * height) / 8));
    for (let gx = 0; gx < 9; gx++) {
      const x0 = Math.floor((gx * width) / 9);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * width) / 9));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y += Math.max(1, Math.floor((y1 - y0) / 4))) {
        for (let x = x0; x < x1; x += Math.max(1, Math.floor((x1 - x0) / 4))) {
          const i = (y * width + x) * 4;
          sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
          count++;
        }
      }
      grid[gy * 9 + gx] = count ? sum / count : 0;
    }
  }
  let bits = '';
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      bits += grid[gy * 9 + gx] > grid[gy * 9 + gx + 1] ? '1' : '0';
    }
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

function hammingDistance(hexA, hexB) {
  const a = String(hexA || '').padStart(16, '0');
  const b = String(hexB || '').padStart(16, '0');
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) { dist += x & 1; x >>= 1; }
  }
  return dist;
}

// Match editable emphasis phrases in English, Hindi Devanagari, and Hinglish.
function findEmphasisPhrase(text, customPhrases = DEFAULT_EMPHASIS_PHRASES) {
  const s = String(text || '').toLowerCase();
  if (!s) return null;
  const list = Array.isArray(customPhrases) && customPhrases.length ? customPhrases : DEFAULT_EMPHASIS_PHRASES;
  for (const p of list) {
    const clean = String(p || '').trim().toLowerCase();
    if (clean && s.includes(clean)) return clean;
  }
  return null;
}

// Experimental (off by default) raised vocal emphasis detector [VERIFY reliability].
function detectVocalEmphasis(rmsHistory, currentRms, { multiplier = 2.4, minRms = 0.08 } = {}) {
  const hist = (Array.isArray(rmsHistory) ? rmsHistory : []).filter((v) => Number.isFinite(v) && v > 0);
  if (hist.length < 5) return false;
  const avg = hist.reduce((a, b) => a + b, 0) / hist.length;
  return Number(currentRms) >= Math.max(minRms, avg * multiplier);
}

// Check whether visual capture must pause for privacy (private window list,
// password field, or banking / password-manager window).
function shouldPauseVisualCapture({ title = '', processName = '', privateWindows = [], sensitiveCheck = null } = {}) {
  const t = String(title || '').toLowerCase();
  const p = String(processName || '').toLowerCase();
  const excl = Array.isArray(privateWindows) ? privateWindows : [];
  for (const item of excl) {
    const needle = String(item || '').trim().toLowerCase();
    if (needle && (t.includes(needle) || p.includes(needle))) {
      return { pause: true, reason: 'private_window' };
    }
  }
  if (typeof sensitiveCheck === 'function') {
    const res = sensitiveCheck({ foreground: { title, process: processName }, windows: [] });
    if (res && res.sensitive) {
      return { pause: true, reason: (res.reasons && res.reasons[0]) || 'sensitive_screen' };
    }
  }
  return { pause: false, reason: '' };
}

// Rolling in-memory circular buffer keeping the last 30 seconds of encoded frames.
// Discarded cleanly if nothing triggers it; on mark or continuous-motion demo,
// saves 30 s before + up to 30 s after as an encrypted clip file.
function createRollingClipBuffer({ preMs = 30000, postMs = 30000, maxBytes = 25 * 1024 * 1024, now = () => Date.now() } = {}) {
  let frames = []; // { tsMs, data: Buffer, mime, phash }
  let totalBytes = 0;
  let pendingClip = null; // { trigger, markTsMs, endAtMs, frames, onReady }

  function prune(t) {
    const cutoff = t - preMs;
    while (frames.length && (frames[0].tsMs < cutoff || totalBytes > maxBytes)) {
      const old = frames.shift();
      totalBytes -= old.data.length;
    }
  }

  function pushFrame(buffer, { mime = 'image/jpeg', phash = '', tsMs = now() } = {}) {
    const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
    if (!data.length) return { buffered: false };
    frames.push({ tsMs, data, mime, phash });
    totalBytes += data.length;
    prune(tsMs);

    if (pendingClip) {
      pendingClip.frames.push({ tsMs, data, mime, phash });
      if (tsMs >= pendingClip.endAtMs) {
        const finished = pendingClip;
        pendingClip = null;
        return { buffered: true, clipReady: finished };
      }
    }
    return { buffered: true, clipReady: null };
  }

  function triggerClip(trigger = 'manual', { tsMs = now() } = {}) {
    prune(tsMs);
    pendingClip = {
      id: crypto.randomUUID().slice(0, 12),
      trigger,
      markTsMs: tsMs,
      endAtMs: tsMs + postMs,
      frames: frames.slice()
    };
    return pendingClip;
  }

  function discard() {
    frames = [];
    totalBytes = 0;
    pendingClip = null;
  }

  function status() {
    return {
      bufferedFrames: frames.length,
      bufferedBytes: totalBytes,
      recordingPostClip: !!pendingClip
    };
  }

  return { pushFrame, triggerClip, discard, status };
}

// Manage deduplicated visual captures per meeting with encrypted disk storage.
function createVisualCaptureManager({ baseDir, crypt, dedupHammingMax = 6, slideChangeHammingMin = 10, now = () => Date.now() } = {}) {
  fs.mkdirSync(baseDir, { recursive: true });
  let lastSeenHash = '';
  let storedHashes = [];
  let recentChanges = []; // timestamps of consecutive slide/frame changes (continuous-motion demo detection)

  function resetMeeting() {
    lastSeenHash = '';
    storedHashes = [];
    recentChanges = [];
  }

  function isDuplicate(phash) {
    return storedHashes.some((h) => hammingDistance(h, phash) <= dedupHammingMax);
  }

  // Evaluate whether a new frame represents a meaningful slide/screen change (vs cursor/noise).
  function evaluateFrameChange(phash, tsMs = now()) {
    if (!lastSeenHash) {
      lastSeenHash = phash;
      return { changed: true, continuousMotion: false, distance: 64 };
    }
    const dist = hammingDistance(lastSeenHash, phash);
    if (dist < slideChangeHammingMin) {
      return { changed: false, continuousMotion: false, distance: dist };
    }
    lastSeenHash = phash;
    recentChanges.push(tsMs);
    recentChanges = recentChanges.filter((t) => tsMs - t <= 15000);
    const continuousMotion = recentChanges.length >= 4;
    return { changed: true, continuousMotion, distance: dist };
  }

  function saveEncryptedAsset(meetingId, kind, buffer) {
    const dir = path.join(baseDir, 'meeting-' + String(meetingId), 'visuals');
    fs.mkdirSync(dir, { recursive: true });
    const rawBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
    const fname = `${kind}-${now()}-${crypto.randomUUID().slice(0, 8)}.enc`;
    const full = path.join(dir, fname);
    const payload = crypt && typeof crypt.encrypt === 'function'
      ? crypt.encrypt(rawBuf.toString('base64'))
      : rawBuf.toString('base64');
    fs.writeFileSync(full, payload, { mode: 0o600 });
    return { path: full, bytes: Buffer.byteLength(payload) };
  }

  function saveScreenshot(meetingId, { buffer, phash, width = 0, height = 0, trigger = 'slide_change', force = false } = {}) {
    if (!force && phash && isDuplicate(phash)) {
      return { saved: false, reason: 'duplicate' };
    }
    const asset = saveEncryptedAsset(meetingId, 'shot', buffer);
    if (phash) storedHashes.push(phash);
    return { saved: true, ...asset, phash: phash || '', width, height, trigger };
  }

  function saveClip(meetingId, clipPayload) {
    const serialized = JSON.stringify({
      trigger: clipPayload.trigger,
      markTsMs: clipPayload.markTsMs,
      frameCount: (clipPayload.frames || []).length,
      frames: (clipPayload.frames || []).map((f) => ({ tsMs: f.tsMs, mime: f.mime, b64: f.data.toString('base64') }))
    });
    const asset = saveEncryptedAsset(meetingId, 'clip', Buffer.from(serialized, 'utf8'));
    return { saved: true, ...asset, frameCount: (clipPayload.frames || []).length, trigger: clipPayload.trigger };
  }

  function readAssetBase64(encPath) {
    if (!encPath || !fs.existsSync(encPath)) return '';
    const raw = fs.readFileSync(encPath, 'utf8');
    return crypt && typeof crypt.decrypt === 'function' ? crypt.decrypt(raw) : raw;
  }

  function deleteAsset(encPath) {
    try { if (encPath && fs.existsSync(encPath)) fs.unlinkSync(encPath); return true; } catch { return false; }
  }

  return {
    resetMeeting,
    isDuplicate,
    evaluateFrameChange,
    saveScreenshot,
    saveClip,
    readAssetBase64,
    deleteAsset
  };
}

module.exports = {
  DEFAULT_EMPHASIS_PHRASES,
  computeDHash64,
  hammingDistance,
  findEmphasisPhrase,
  detectVocalEmphasis,
  shouldPauseVisualCapture,
  createRollingClipBuffer,
  createVisualCaptureManager
};
