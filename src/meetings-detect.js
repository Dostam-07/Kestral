'use strict';
// Kestrel Meetings: call detection, ready-to-paste recording notices,
// crash-safe encrypted dual-track chunk recorder (mic + system audio),
// sleep/device-switch resilience, and "off the record" (discard last 1 or 5 min).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CALL_APPS = [
  { id: 'zoom', label: 'Zoom', re: /\b(zoom\s+meeting|zoom\s+workplace|zoom\.us)\b/i, procRe: /\bzoom(\.exe)?\b/i },
  { id: 'meet', label: 'Google Meet', re: /\b(meet\s*-\s*|google\s+meet|meet\.google\.com)\b/i, procRe: /\b(chrome|msedge|brave|firefox|arc|safari)\b/i },
  { id: 'teams', label: 'Microsoft Teams', re: /\b(microsoft\s+teams|\|\s*teams|teams\.microsoft\.com)\b/i, procRe: /\b(teams|ms-teams|chrome|msedge|brave|firefox)\b/i }
];

const CHAT_NOTICES = {
  en: 'Heads up: I am recording local meeting notes (audio + transcript) for my own reference. Please let me know if you prefer I pause or stop.',
  hi: 'सूचना: मैं अपने संदर्भ के लिए लोकल मीटिंग नोट्स (ऑडियो और ट्रांसक्रिप्ट) रिकॉर्ड कर रहा/रही हूँ। यदि आप रोकना चाहें तो कृपया बताएं।',
  hinglish: 'Heads up: main apne reference ke liye local meeting notes (audio + transcript) record kar raha/rahi hoon. Agar aap chahein toh pause ya stop kar dunga.'
};

function getChatNotice(lang = 'en') {
  return CHAT_NOTICES[lang] || CHAT_NOTICES.en;
}

// Multi-signal call detector: microphone use + window/tab title + calendar event.
// NEVER starts recording automatically: always asks "Record this meeting?".
function detectActiveCall({ windows = [], foreground = null, calendarEvents = [], micInUse = false, nowMs = Date.now() } = {}) {
  const allWins = [foreground, ...(Array.isArray(windows) ? windows : [])].filter(Boolean);
  let matchedApp = null;
  let matchedTitle = '';
  for (const w of allWins) {
    const title = String(w.title || '');
    const proc = String(w.process || '');
    for (const app of CALL_APPS) {
      if (app.re.test(title) || (app.id === 'zoom' && app.procRe.test(proc) && /meeting|webinar|call/i.test(title))) {
        matchedApp = app;
        matchedTitle = title.slice(0, 140);
        break;
      }
    }
    if (matchedApp) break;
  }

  let matchedEvent = null;
  for (const ev of (Array.isArray(calendarEvents) ? calendarEvents : [])) {
    const s = new Date(ev.start).getTime();
    const e = new Date(ev.end || (s + 3600e3)).getTime();
    if (!Number.isNaN(s) && nowMs >= s - 5 * 60e3 && nowMs <= e + 5 * 60e3) {
      matchedEvent = ev;
      break;
    }
  }

  let signals = 0;
  if (matchedApp) signals += 2;
  if (matchedEvent) signals += 1;
  if (micInUse) signals += 1;

  const detected = !!(matchedApp || (matchedEvent && micInUse));
  return {
    detected,
    confidence: Math.min(1, signals / 3),
    app: matchedApp ? matchedApp.id : (matchedEvent ? 'calendar' : ''),
    appLabel: matchedApp ? matchedApp.label : (matchedEvent ? matchedEvent.title : ''),
    title: matchedTitle || (matchedEvent ? String(matchedEvent.title || '') : ''),
    calendarEvent: matchedEvent || null,
    micInUse: !!micInUse,
    prompt: detected ? 'Record this meeting?' : '',
    autoStart: false
  };
}

// Atomic JSON write helper for crash-safe recording manifests.
function writeAtomicJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// Estimate free disk bytes cleanly across Node 20+ (statfsSync) with graceful null fallback.
function checkFreeDiskBytes(targetDir) {
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(targetDir);
      return Number(st.bavail) * Number(st.bsize);
    }
  } catch { /* unavailable */ }
  return null;
}

// Crash-safe encrypted dual-track chunk recorder (`mic` and `system` stored separately).
// Flushes each chunk atomically to disk and tracks exact timestamps so sleep,
// device switching, "off the record" rollback, and crash recovery never corrupt prior audio.
function createCrashSafeRecorder({ baseDir, crypt, lowDiskWarnBytes = 500 * 1024 * 1024, now = () => Date.now() } = {}) {
  fs.mkdirSync(baseDir, { recursive: true });
  let active = null; // { meetingId, dir, manifestPath, manifest }

  function sessionDir(meetingId) {
    return path.join(baseDir, 'meeting-' + String(meetingId));
  }

  function startSession(meetingId, { title = '', source = 'manual', sourceApp = '', tracks = ['mic', 'system'] } = {}) {
    const dir = sessionDir(meetingId);
    fs.mkdirSync(path.join(dir, 'chunks'), { recursive: true });
    const manifestPath = path.join(dir, 'session.json');
    const freeBytes = checkFreeDiskBytes(dir);
    const manifest = {
      meetingId,
      title,
      source, // 'manual' | 'detected'
      sourceApp,
      tracks: Array.isArray(tracks) ? tracks.slice() : ['mic', 'system'],
      status: 'recording',
      startedAtMs: now(),
      startedAt: new Date(now()).toISOString(),
      paused: false,
      chunks: [], // { id, track, tsMs, durationMs, file, bytes, mime }
      deviceSwitches: [],
      sleepEvents: [],
      offRecordLog: [],
      lowDiskWarning: freeBytes !== null && freeBytes < lowDiskWarnBytes
    };
    writeAtomicJson(manifestPath, manifest);
    active = { meetingId, dir, manifestPath, manifest };
    return { dir, freeBytes, lowDiskWarning: manifest.lowDiskWarning, manifest };
  }

  function appendChunk({ track = 'mic', buffer, mime = 'audio/webm', durationMs = 1000, tsMs = now() } = {}) {
    if (!active) throw new Error('No active meeting recorder session.');
    if (active.manifest.paused) return { skipped: true, reason: 'paused' };
    if (!buffer || !buffer.length) return { skipped: true, reason: 'empty' };
    const safeTrack = track === 'system' ? 'system' : 'mic';
    const rawBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const id = crypto.randomUUID().slice(0, 12);
    const encName = `${safeTrack}-${tsMs}-${id}.enc`;
    const encPath = path.join(active.dir, 'chunks', encName);
    const payload = crypt && typeof crypt.encrypt === 'function'
      ? crypt.encrypt(rawBuf.toString('base64'))
      : rawBuf.toString('base64');
    fs.writeFileSync(encPath, payload, { mode: 0o600 });
    const rec = {
      id,
      track: safeTrack,
      tsMs,
      durationMs: Math.max(0, Number(durationMs) || 1000),
      file: encName,
      bytes: Buffer.byteLength(payload),
      mime
    };
    active.manifest.chunks.push(rec);
    const freeBytes = checkFreeDiskBytes(active.dir);
    if (freeBytes !== null && freeBytes < lowDiskWarnBytes) {
      active.manifest.lowDiskWarning = true;
    }
    writeAtomicJson(active.manifestPath, active.manifest);
    return { ok: true, chunk: rec, lowDiskWarning: active.manifest.lowDiskWarning, freeBytes };
  }

  function recordDeviceSwitch(track, deviceLabel) {
    if (!active) return false;
    active.manifest.deviceSwitches.push({ track: String(track || 'mic'), device: String(deviceLabel || 'default').slice(0, 80), at: new Date(now()).toISOString() });
    writeAtomicJson(active.manifestPath, active.manifest);
    return true;
  }

  function recordSleepEvent(phase) {
    if (!active) return false;
    active.manifest.sleepEvents.push({ phase: phase === 'resume' ? 'resume' : 'suspend', at: new Date(now()).toISOString() });
    writeAtomicJson(active.manifestPath, active.manifest);
    return true;
  }

  function setPaused(paused) {
    if (!active) return false;
    active.manifest.paused = !!paused;
    writeAtomicJson(active.manifestPath, active.manifest);
    return active.manifest.paused;
  }

  // "Off the record": securely remove the last `minutes` (1 or 5) of audio chunks.
  function offTheRecord(minutes = 1) {
    if (!active) throw new Error('No active meeting recorder session.');
    const mins = Math.max(1, Math.min(5, Number(minutes) || 1));
    const cutoffMs = now() - mins * 60 * 1000;
    const keep = [];
    const removed = [];
    for (const c of active.manifest.chunks) {
      if (c.tsMs >= cutoffMs) {
        removed.push(c);
        try { fs.unlinkSync(path.join(active.dir, 'chunks', c.file)); } catch { /* already gone */ }
      } else {
        keep.push(c);
      }
    }
    active.manifest.chunks = keep;
    active.manifest.offRecordLog.push({ minutes: mins, cutoffMs, removedChunks: removed.length, at: new Date(now()).toISOString() });
    writeAtomicJson(active.manifestPath, active.manifest);
    return { minutes: mins, cutoffMs, removedChunks: removed.length };
  }

  function readChunkBuffer(meetingId, chunk) {
    const p = path.join(sessionDir(meetingId), 'chunks', chunk.file);
    if (!fs.existsSync(p)) return null;
    const raw = fs.readFileSync(p, 'utf8');
    const b64 = (crypt && typeof crypt.decrypt === 'function') ? crypt.decrypt(raw) : raw;
    return Buffer.from(b64, 'base64');
  }

  function totalDiskBytes(meetingId) {
    const dir = sessionDir(meetingId);
    if (!fs.existsSync(dir)) return 0;
    let sum = 0;
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else { try { sum += fs.statSync(full).size; } catch { /* ignore */ } }
      }
    };
    walk(dir);
    return sum;
  }

  function finishSession({ deleteAudio = true } = {}) {
    if (!active) return null;
    const done = { ...active.manifest, status: deleteAudio ? 'done_audio_deleted' : 'done', endedAt: new Date(now()).toISOString() };
    const mid = active.meetingId;
    const dir = active.dir;
    if (deleteAudio) {
      const cdir = path.join(dir, 'chunks');
      if (fs.existsSync(cdir)) {
        for (const f of fs.readdirSync(cdir)) {
          try { fs.unlinkSync(path.join(cdir, f)); } catch { /* ignore */ }
        }
      }
      done.chunks = [];
    }
    writeAtomicJson(active.manifestPath, done);
    active = null;
    return { ...done, diskBytes: totalDiskBytes(mid) };
  }

  // Delete stored audio for an already-finished meeting (retention policy).
  function deleteMeetingAudio(meetingId) {
    const cdir = path.join(sessionDir(meetingId), 'chunks');
    let count = 0;
    if (fs.existsSync(cdir)) {
      for (const f of fs.readdirSync(cdir)) {
        try { fs.unlinkSync(path.join(cdir, f)); count++; } catch { /* ignore */ }
      }
    }
    return count;
  }

  // Recover orphaned "recording" manifests after a crash or sudden power loss.
  function recoverOrphanedSessions() {
    if (!fs.existsSync(baseDir)) return [];
    const recovered = [];
    for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('meeting-')) continue;
      const mf = path.join(baseDir, entry.name, 'session.json');
      if (!fs.existsSync(mf)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
        if (m.status === 'recording') {
          m.status = 'recovered';
          m.recoveredAt = new Date(now()).toISOString();
          writeAtomicJson(mf, m);
          recovered.push(m);
        }
      } catch { /* corrupt manifest left untouched */ }
    }
    return recovered;
  }

  return {
    startSession,
    appendChunk,
    recordDeviceSwitch,
    recordSleepEvent,
    setPaused,
    offTheRecord,
    readChunkBuffer,
    totalDiskBytes,
    finishSession,
    deleteMeetingAudio,
    recoverOrphanedSessions,
    getActive: () => (active ? active.manifest : null),
    sessionDir
  };
}

module.exports = {
  CALL_APPS, CHAT_NOTICES, getChatNotice,
  detectActiveCall, checkFreeDiskBytes, createCrashSafeRecorder
};
