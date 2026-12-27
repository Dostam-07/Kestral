'use strict';
// Layer 1 connector: Video Editor (FFmpeg real media scripting + NLE edition probe).
// Every mutating operation writes to a NEW output file so the original source
// media is never overwritten (reversible by design).
// [VERIFY DaVinci Resolve / Premiere Pro scripting API per installed edition]
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { findBin } = require('../platform');

function matches({ title, process: proc, app }) {
  return /davinci|resolve|premiere|final cut|after effects|capcut|kdenlive|shotcut|obs|ffmpeg/.test(title + ' ' + proc + ' ' + app);
}

function runBin(bin, args, timeoutMs = 45000) {
  if (args[0] === '-n' && fs.existsSync(args.at(-1))) {
    return {ok:false,stderr:'Output already exists. Choose a new filename.'};
  }
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  return { ok: r.status === 0, code: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

function safeOutPath(input, suffix, explicit) {
  if (explicit) return path.resolve(explicit);
  const ext = path.extname(input) || '.mp4';
  const base = input.slice(0, input.length - ext.length);
  return `${base}${suffix}${ext}`;
}

const connector = {
  id: 'video-editor',
  name: 'Video Editor (FFmpeg / NLE)',
  order: 6,
  verifyNote: 'FFmpeg scripting runs locally on Windows/macOS/Linux with reversible copy outputs. [VERIFY] DaVinci Resolve/Premiere scripting API depends on installed edition.',
  capabilities: ['probe', 'trim', 'extract_audio', 'mute_audio', 'scale_video', 'extract_frame', 'change_speed', 'fade_in_out', 'adjust_volume', 'concat'],
  matches,
  available: () => !!(findBin('ffmpeg') && findBin('ffprobe')),
  async execute(task) {
    const ffmpeg = findBin('ffmpeg');
    const ffprobe = findBin('ffprobe');
    if (!ffmpeg) return { ok: false, error: 'ffmpeg is not installed on PATH.' };
    const a = task.args || {};
    const input = a.input ? path.resolve(a.input) : '';

    switch (task.action) {
      case 'probe': {
        if (!ffprobe) return { ok: false, error: 'ffprobe is not installed.' };
        if (!input || !fs.existsSync(input)) return { ok: false, error: 'Input file not found.' };
        const r = runBin(ffprobe, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,codec_type,width,height', '-of', 'json', input]);
        if (!r.ok) return { ok: false, error: r.stderr || 'ffprobe failed' };
        return { ok: true, data: JSON.parse(r.stdout), verified: true };
      }
      case 'trim': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = safeOutPath(input, '-trim', a.output);
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-ss', String(a.start || '0'), '-t', String(a.duration || '1'), '-c', 'copy', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'extract_audio': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = a.output ? path.resolve(a.output) : input.replace(/\.[^.]+$/, '') + '.wav';
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'mute_audio': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = safeOutPath(input, '-muted', a.output);
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-c:v', 'copy', '-an', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'scale_video': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = safeOutPath(input, '-scaled', a.output);
        const w = Math.max(64, Math.min(3840, Number(a.width) || 640));
        const h = Number(a.height) || -2;
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-vf', `scale=${w}:${h}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'copy', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'extract_frame': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = a.output ? path.resolve(a.output) : input.replace(/\.[^.]+$/, '') + '-thumb.png';
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-ss', String(a.time || '0.5'), '-frames:v', '1', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'change_speed': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = safeOutPath(input, '-speed', a.output);
        const speed = Math.max(0.25, Math.min(4.0, Number(a.speed) || 2.0));
        const pts = (1 / speed).toFixed(4);
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-filter:v', `setpts=${pts}*PTS`, '-an', '-c:v', 'libx264', '-preset', 'ultrafast', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, speed, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'fade_in_out': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = safeOutPath(input, '-fade', a.output);
        const d = Math.max(0.1, Number(a.fadeSec) || 0.4);
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-vf', `fade=t=in:st=0:d=${d}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'copy', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'adjust_volume': {
        if (!fs.existsSync(input)) return { ok: false, error: 'Input not found.' };
        const out = safeOutPath(input, '-vol', a.output);
        const gain = Math.max(0, Math.min(4, Number(a.gain) || 0.5));
        const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-i', input, '-filter:a', `volume=${gain}`, '-c:v', 'copy', out]);
        return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
      }
      case 'concat': {
        const inputs = Array.isArray(a.inputs) ? a.inputs.map((p) => path.resolve(p)) : [];
        if (inputs.length < 2 || inputs.some((p) => !fs.existsSync(p))) return { ok: false, error: 'concat needs at least 2 existing input files.' };
        const out = a.output ? path.resolve(a.output) : inputs[0].replace(/\.[^.]+$/, '') + '-concat.mp4';
        const listFile = out + '.' + require('node:crypto').randomUUID() + '.txt';
        fs.writeFileSync(listFile, inputs.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'), {encoding:'utf8',flag:'wx'});
        try {
          const r = runBin(ffmpeg, ['-n', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', out]);
          return r.ok && fs.existsSync(out) ? { ok: true, output: out, bytes: fs.statSync(out).size, verified: true, reversible: true } : { ok: false, error: r.stderr };
        } finally {
          try { fs.unlinkSync(listFile); } catch { /* ignore */ }
        }
      }
      default: return { ok: false, error: 'Unsupported video-editor action: ' + task.action };
    }
  }
};

module.exports = { connector };
