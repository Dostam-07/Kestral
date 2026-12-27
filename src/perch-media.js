'use strict';
// Perch media + system module: focus timer, stopwatch, now-playing controls,
// volume/brightness/battery where the OS exposes them, CPU/memory usage and a
// keep-awake toggle. Timers are timestamp-based (no drift, survive sleep).
const os = require('os');
const fs = require('fs');
const { runCmd } = require('./platform');

function createMediaSystem({ platformAdapter, platform = process.platform, runCmdImpl = runCmd, powerMonitor, powerSaveBlocker, shell } = {}) {
  let timer = null; // { kind:'timer'|'stopwatch', startedAt, durationMs, pausedAt, elapsedBeforePause }
  let awakeId = null;
  let lastCpu = null;

  function startTimer(minutes) {
    const mins = Math.max(1/60, Number(minutes) || 25);
    timer = { kind: 'timer', startedAt: Date.now(), durationMs: mins * 60e3, pausedAt: 0 };
    return timerState();
  }
  function startStopwatch() {
    timer = { kind: 'stopwatch', startedAt: Date.now(), durationMs: 0, pausedAt: 0 };
    return timerState();
  }
  function pauseTimer() {
    if (!timer || timer.pausedAt) return timerState();
    timer.pausedAt = Date.now();
    return timerState();
  }
  function resumeTimer() {
    if (!timer || !timer.pausedAt) return timerState();
    const pausedFor = Date.now() - timer.pausedAt;
    timer.startedAt += pausedFor;
    timer.pausedAt = 0;
    return timerState();
  }
  function resetTimer() { timer = null; return timerState(); }
  function timerState(now = Date.now()) {
    if (!timer) return { active: false };
    const nowMs = timer.pausedAt || now;
    const elapsed = nowMs - timer.startedAt;
    if (timer.kind === 'stopwatch') return { active: true, kind: 'stopwatch', elapsedMs: elapsed, paused: !!timer.pausedAt };
    const remaining = Math.max(0, timer.durationMs - elapsed);
    return { active: true, kind: 'timer', remainingMs: remaining, elapsedMs: elapsed, durationMs: timer.durationMs, finished: remaining <= 0, paused: !!timer.pausedAt };
  }

  function stats() {
    const cpus = os.cpus();
    const idle = cpus.reduce((n, c) => n + c.times.idle, 0);
    const total = cpus.reduce((n, c) => n + c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq, 0);
    let cpuPct = 0;
    if (lastCpu) {
      const dIdle = idle - lastCpu.idle;
      const dTotal = total - lastCpu.total;
      cpuPct = dTotal > 0 ? Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 100))) : 0;
    }
    lastCpu = { idle, total };
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    return {
      cpuPercent: cpuPct,
      cpuCount: cpus.length,
      processCpuPercent: (() => { const u = process.cpuUsage(); return Math.round(((u.user + u.system) / 1000) / Math.max(1, process.uptime() * 1000) * 1000) / 10; })(),
      memoryUsedBytes: totalMem - freeMem,
      memoryTotalBytes: totalMem,
      processMemoryBytes: process.memoryUsage().rss,
      uptimeSec: Math.round(os.uptime())
    };
  }

  async function battery() {
    if (platform === 'darwin') {
      const r = await runCmdImpl('pmset', ['-g', 'batt'], { timeoutMs: 3000 });
      const m = /(\d+)%/.exec(r.stdout || '');
      const charging = /charging|charged/i.test(r.stdout || '');
      if (m) return { available: true, percent: Number(m[1]), charging };
      return { available: false, reason: 'No battery reported by pmset.' };
    }
    if (platform === 'linux') {
      try {
        const base = '/sys/class/power_supply';
        const dirs = fs.existsSync(base) ? fs.readdirSync(base).filter((d) => /^BAT/i.test(d)) : [];
        if (!dirs.length) return { available: false, reason: 'No battery device found.' };
        const cap = fs.readFileSync('/sys/class/power_supply/' + dirs[0] + '/capacity', 'utf8').trim();
        let charging = false;
        try { charging = fs.readFileSync('/sys/class/power_supply/' + dirs[0] + '/status', 'utf8').trim() === 'Charging'; } catch { /* ignore */ }
        return { available: true, percent: Number(cap), charging };
      } catch { return { available: false, reason: 'Could not read battery information.' }; }
    }
    if (platform === 'win32') {
      const ps = 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress';
      const r = await runCmdImpl(process.env.KESTREL_POWERSHELL || 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 5000 });
      try {
        const j = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop());
        if (j && typeof j.EstimatedChargeRemaining === 'number') {
          return { available: true, percent: j.EstimatedChargeRemaining, charging: j.BatteryStatus === 2 || j.BatteryStatus === 6 || j.BatteryStatus === 7 || j.BatteryStatus === 8 || j.BatteryStatus === 9 };
        }
      } catch { /* fall through */ }
      return { available: false, reason: 'No battery reported by Windows (desktop or unsupported).' };
    }
    return { available: false, reason: 'Battery not supported on ' + platform };
  }

  async function mediaAction(action) {
    if (action === 'play_pause' || action === 'next' || action === 'previous') {
      if (platform === 'win32') {
        const key = action === 'play_pause' ? '0xB3' : action === 'next' ? '0xB0' : '0xB1';
        const ps = "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name KestrelMedia -Namespace Win32 -ErrorAction Stop; [Win32.KestrelMedia]::keybd_event(" + key + ",0,0,[UIntPtr]::Zero); [Win32.KestrelMedia]::keybd_event(" + key + ",0,2,[UIntPtr]::Zero)";
        const r = await runCmdImpl(process.env.KESTREL_POWERSHELL || 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 5000 });
        return { ok: r.code === 0, error: r.code === 0 ? '' : (r.stderr || '').trim().slice(0, 120) };
      }
      if (platform === 'darwin') {
        const cmd = action === 'play_pause' ? 'playpause' : action === 'next' ? 'next track' : 'previous track';
        const r = await runCmdImpl('osascript', ['-e', 'tell application "Music" to ' + cmd], { timeoutMs: 4000 });
        return { ok: r.code === 0, error: r.code === 0 ? '' : (r.stderr || '').trim().slice(0, 120) };
      }
      const playerctl = platformAdapter && platformAdapter.findBin ? platformAdapter.findBin('playerctl') : null;
      if (!playerctl) return { ok: false, error: 'Install playerctl to control media on Linux.' };
      const map = { play_pause: 'play-pause', next: 'next', previous: 'previous' };
      const r = await runCmdImpl(playerctl, [map[action]], { timeoutMs: 4000 });
      return { ok: r.code === 0, error: r.code === 0 ? '' : (r.stderr || '').trim().slice(0, 120) };
    }
    return { ok: false, error: 'Unknown media action.' };
  }

  async function nowPlaying() {
    if (platform === 'linux') {
      const playerctl = platformAdapter && platformAdapter.findBin ? platformAdapter.findBin('playerctl') : null;
      if (!playerctl) return { available: false, reason: 'Install playerctl to read now-playing metadata on Linux.' };
      const meta = await runCmdImpl(playerctl, ['metadata', '--format', '{{status}}|{{title}}|{{artist}}|{{mpris:artUrl}}'], { timeoutMs: 3000 });
      if (meta.code !== 0 || !meta.stdout.trim()) return { available: false, reason: 'No active media player.' };
      const [status, title, artist, art] = meta.stdout.trim().split('|');
      return { available: true, status, title, artist, artwork: art || '' };
    }
    // Metadata APIs on Windows (SMTC) and macOS require per-app scripting; we expose transport controls only.
    return { available: false, reason: 'Track title and artwork are not exposed by the OS on ' + platform + '; transport controls still work.' };
  }

  async function volume(action) {
    if (!platformAdapter || typeof platformAdapter.systemAction !== 'function') return { ok: false, error: 'Volume unavailable.' };
    if (!['volume_up', 'volume_down', 'mute'].includes(action)) return { ok: false, error: 'Unknown volume action.' };
    const r = await platformAdapter.systemAction(action);
    return { ok: !!(r && r.ok), error: r && r.error ? String(r.error) : '' };
  }

  async function brightness(delta) {
    const step = Number(delta) > 0 ? 1 : -1;
    if (platform === 'win32') {
      const ps = '$m = Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1; $b = [Math]::Max(10, [Math]::Min(100, $m.CurrentBrightness + (' + step * 10 + '))); $obj=Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1; $r=Invoke-CimMethod -InputObject $obj -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]1;Brightness=[byte]$b} -ErrorAction Stop; if ($r.ReturnValue -ne 0) {exit 1}; $b';
      const r = await runCmdImpl(process.env.KESTREL_POWERSHELL || 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 5000 });
      if (r.code === 0 && String(r.stdout || '').trim()) return { ok: true, percent: Number(String(r.stdout).trim()) };
      return { ok: false, error: 'Brightness control is not exposed on this display.' };
    }
    if (platform === 'darwin') {
      const r = await runCmdImpl('osascript', ['-e', 'tell application "System Settings" to activate'], { timeoutMs: 1500 });
      return { ok: false, error: 'Brightness control on macOS needs a native helper; unavailable.' };
    }
    const bc = platformAdapter && platformAdapter.findBin ? platformAdapter.findBin('brightnessctl') : null;
    if (!bc) return { ok: false, error: 'Install brightnessctl to control brightness on Linux.' };
    const r = await runCmdImpl(bc, ['set', step > 0 ? '10%+' : '10%-'], { timeoutMs: 3000 });
    return { ok: r.code === 0, error: r.code === 0 ? '' : (r.stderr || '').trim().slice(0, 120) };
  }

  function keepAwake(enabled) {
    if (!powerSaveBlocker || typeof powerSaveBlocker.start !== 'function') return { ok: false, enabled: false, reason: 'Keep-awake is not available in this runtime.' };
    if (enabled) {
      if (awakeId === null || !powerSaveBlocker.isStarted(awakeId)) awakeId = powerSaveBlocker.start('prevent-display-sleep');
      return { ok: true, enabled: true };
    }
    if (awakeId !== null) { try { powerSaveBlocker.stop(awakeId); } catch { /* ignore */ } awakeId = null; }
    return { ok: true, enabled: false };
  }
  function isAwake() { return awakeId !== null && powerSaveBlocker && powerSaveBlocker.isStarted(awakeId); }

  return {
    startTimer, startStopwatch, pauseTimer, resumeTimer, resetTimer, timerState,
    stats, battery, mediaAction, nowPlaying, volume, brightness, keepAwake, isAwake
  };
}

module.exports = { createMediaSystem };
