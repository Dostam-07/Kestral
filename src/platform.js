'use strict';
// Cross-platform OS adapter for Windows, macOS, and Linux.
// Centralises app launching, system actions, idle detection, window/control
// probing, OCR, and permission diagnostics without shell string interpolation.
const fs = require('fs');
const { parseTsv } = require('./labels');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const APP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
const SAFE_SYSTEM_ACTIONS = new Set([
  'volume_up', 'volume_down', 'mute', 'lock', 'play_pause',
  'snap_left', 'snap_right', 'maximize', 'minimize',
  'new_tab', 'close_tab', 'next_tab', 'new_item'
]);

function findBin(name, platform = process.platform) {
  const probe = platform === 'win32' ? 'where' : 'which';
  try {
    const out = spawnSync(probe, [name], { timeout: 3000, encoding: 'utf8', windowsHide: true });
    if (out.status !== 0) return null;
    return (out.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
  } catch { return null; }
}

function runCmd(exe, args, { timeoutMs = 15000, env, input, spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(exe, args, {
        env: env || process.env,
        windowsHide: true,
        stdio: [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe']
      });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String((e && e.message) || e), timedOut: false });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* exited */ }
    }, timeoutMs);
    if (timer.unref) timer.unref();
    if (child.stdout) child.stdout.on('data', (d) => { stdout += d; });
    if (child.stderr) child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String((e && e.message) || e), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code === null ? -1 : code, stdout, stderr, timedOut });
    });
    if (input !== undefined && child.stdin) {
      try { child.stdin.end(input); } catch { /* closed */ }
    }
  });
}

function unpackedScript(p) {
  return String(p || '').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function createPlatformAdapter({
  platform = process.platform,
  env = process.env,
  spawnImpl = spawn,
  findBinImpl = (name) => findBin(name, platform),
  scriptsDir = __dirname,
  shellOpenUrl = null,
  shellOpenPath = null
} = {}) {
  const isWayland = platform === 'linux' && !!(env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === 'wayland');

  function winPowerShellExe() {
    return env.KESTREL_POWERSHELL || 'powershell.exe';
  }

  function openApp(name) {
    const clean = String(name || '').trim();
    if (!APP_NAME_RE.test(clean)) throw new Error('Invalid application name.');
    // Scrub any potential API keys from spawned child env.
    const safeEnv = {};
    for (const [k, v] of Object.entries(env)) {
      if (!/(API_KEY|SECRET|TOKEN|PASSWORD)$/i.test(k)) safeEnv[k] = v;
    }
    if (platform === 'win32') {
      // Use ErrorAction Stop so a missing app surfaces as an error instead of a
      // silent no-op; main.js then falls back to Start-Menu discovery.
      const ps = 'try { Start-Process -FilePath $env:LAUNCH_APP_NAME -ErrorAction Stop } catch { Write-Error $_.Exception.Message; exit 1 }';
      return runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], {
        env: { ...safeEnv, LAUNCH_APP_NAME: clean }, spawnImpl, timeoutMs: 10000
      }).then((r) => {
        if (r.code !== 0) {
          const raw = String(r.stderr || '');
          const m = /This command cannot be run[^\r\n]*|The system cannot find[^\r\n]*|Cannot find[^\r\n]*/i.exec(raw);
          const msg = (m ? m[0] : raw.replace(/\s+/g, ' ')).trim().slice(0, 160);
          throw new Error('Could not open ' + clean + (msg ? (': ' + msg) : ''));
        }
        return { ok: true, app: clean, platform };
      });
    }
    let child;
    if (platform === 'darwin') {
      child = spawnImpl('open', ['-a', clean], { env: safeEnv, detached: true, stdio: 'ignore' });
    } else {
      const bin = findBinImpl(clean) || findBinImpl(clean.toLowerCase());
      if (bin) {
        child = spawnImpl(bin, [], { env: safeEnv, detached: true, stdio: 'ignore' });
      } else {
        child = spawnImpl('gtk-launch', [clean], { env: safeEnv, detached: true, stdio: 'ignore' });
      }
    }
    if (child && typeof child.on === 'function') child.on('error', () => {});
    if (child && typeof child.unref === 'function') child.unref();
    return { ok: true, app: clean, platform };
  }

  // Launch a discovered app entry (Start Menu .lnk, Store/UWP appId, .app bundle, .desktop).
  async function openAppTarget(entry = {}) {
    const target = String(entry.target || '').trim();
    const appId = String(entry.appId || '').trim();
    if (!target && !appId) throw new Error('No launch target for app.');
    const safeEnv = {};
    for (const [k, v] of Object.entries(env)) {
      if (!/(API_KEY|SECRET|TOKEN|PASSWORD)$/i.test(k)) safeEnv[k] = v;
    }
    if (platform === 'win32') {
      const shellTarget = appId ? ('shell:AppsFolder\\' + appId) : target;
      if (/^shell:AppsFolder\\.+/i.test(shellTarget)) {
        const r = await runCmd('explorer.exe', [shellTarget], { spawnImpl, timeoutMs: 8000 });
        // explorer.exe often exits 1 even when it opens the app; treat spawn as success.
        if (r.code === -1 && r.stderr && /ENOENT|not found/i.test(r.stderr)) throw new Error('Could not open ' + (entry.name || target) + ': explorer.exe unavailable.');
        return { ok: true, app: entry.name || shellTarget, target: shellTarget, platform };
      }
      const ps = 'try { Start-Process -FilePath $env:LAUNCH_TARGET -ErrorAction Stop } catch { Write-Error $_.Exception.Message; exit 1 }';
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], {
        env: { ...safeEnv, LAUNCH_TARGET: target }, spawnImpl, timeoutMs: 10000
      });
      if (r.code !== 0) throw new Error('Could not open ' + (entry.name || target) + ': ' + String(r.stderr || '').trim().slice(0, 160));
      return { ok: true, app: entry.name || target, target, platform };
    }
    if (platform === 'darwin') {
      const args = /\.app$/i.test(target) ? ['-a', target] : [target];
      const r = await runCmd('open', args, { env: safeEnv, spawnImpl, timeoutMs: 10000 });
      if (r.code !== 0) throw new Error('Could not open ' + (entry.name || target) + ': ' + String(r.stderr || '').trim().slice(0, 160));
      return { ok: true, app: entry.name || target, target, platform };
    }
    if (/\.desktop$/i.test(target)) {
      const id = require('path').basename(target, '.desktop');
      const r = await runCmd('gtk-launch', [id], { env: safeEnv, spawnImpl, timeoutMs: 10000 });
      if (r.code !== 0) throw new Error('Could not open ' + (entry.name || id) + ': ' + String(r.stderr || '').trim().slice(0, 160));
      return { ok: true, app: entry.name || id, target, platform };
    }
    const child = spawnImpl(target, [], { env: safeEnv, detached: true, stdio: 'ignore' });
    if (child && typeof child.on === 'function') child.on('error', () => {});
    if (child && typeof child.unref === 'function') child.unref();
    return { ok: true, app: entry.name || target, target, platform };
  }

  // Bring a specific window to the foreground.
  async function focusWindow({ hwnd = 0, title = '', process: proc = '', app = '' } = {}) {
    if (platform === 'win32') {
      const ps = [
        'Add-Type @"',
        'using System; using System.Runtime.InteropServices; public class KFocus {',
        '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
        '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);',
        '}',
        '"@',
        '$p = $null',
        'if ([int]$env:FOCUS_HWND -gt 0) { $p = Get-Process | Where-Object { $_.MainWindowHandle -eq [int]$env:FOCUS_HWND } | Select-Object -First 1 }',
        'if (-not $p -and $env:FOCUS_TITLE) { $p = Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle -like ("*" + $env:FOCUS_TITLE + "*") } | Select-Object -First 1 }',
        'if (-not $p -and $env:FOCUS_PROC) { $pn = $env:FOCUS_PROC -replace "\.exe$", ""; $p = Get-Process | Where-Object { $_.ProcessName -ieq $pn } | Select-Object -First 1 }',
        'if (-not $p) { @{ok=$false;error="window not found"} | ConvertTo-Json -Compress; exit 0 }',
        '$h = [IntPtr]$p.MainWindowHandle',
        '[KFocus]::ShowWindow($h, 9) | Out-Null',
        '[KFocus]::SetForegroundWindow($h) | Out-Null',
        'Start-Sleep -Milliseconds 120',
        '@{ok=$true; hwnd=[int64]$p.MainWindowHandle; title=[string]$p.MainWindowTitle} | ConvertTo-Json -Compress'
      ].join('; ');
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], {
        env: { ...env, FOCUS_HWND: String(Number(hwnd) || 0), FOCUS_TITLE: String(title || ''), FOCUS_PROC: String(proc || '') },
        spawnImpl, timeoutMs: 8000
      });
      const line = String(r.stdout || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
      if (line) { try { return JSON.parse(line); } catch { /* fall through */ } }
      return { ok: false, error: (r.stderr || 'focus failed').trim().slice(0, 160) };
    }
    if (platform === 'darwin') {
      const name = String(app || title || proc || '').trim();
      if (!name) return { ok: false, error: 'No app name to focus.' };
      const r = await runCmd('osascript', ['-e', 'tell application ' + JSON.stringify(name) + ' to activate'], { spawnImpl, timeoutMs: 6000 });
      return r.code === 0 ? { ok: true, app: name, platform } : { ok: false, error: (r.stderr || 'focus failed').trim().slice(0, 160) };
    }
    if (isWayland) return { ok: false, error: 'Focusing windows is not supported under Wayland.' };
    if (hwnd && findBinImpl('wmctrl')) {
      const r = await runCmd('wmctrl', ['-ia', '0x' + Number(hwnd).toString(16)], { spawnImpl, timeoutMs: 5000 });
      if (r.code === 0) return { ok: true, hwnd, platform };
    }
    if (title && findBinImpl('xdotool')) {
      const r = await runCmd('xdotool', ['search', '--name', title, 'windowactivate'], { spawnImpl, timeoutMs: 5000 });
      if (r.code === 0) return { ok: true, title, platform };
    }
    return { ok: false, error: 'Could not focus window on Linux (requires wmctrl or xdotool).' };
  }

  // Reveal a file in the OS file manager (Explorer selects it, Finder reveals it).
  async function revealPath(p) {
    const target = path.resolve(String(p || ''));
    if (!fs.existsSync(target)) throw new Error('File does not exist: ' + target);
    if (platform === 'win32') {
      const child = spawnImpl('explorer.exe', ['/select,', target], { env, detached: true, stdio: 'ignore' });
      if (child && typeof child.on === 'function') child.on('error', () => {});
      if (child && typeof child.unref === 'function') child.unref();
      return { ok: true, path: target, platform };
    }
    if (platform === 'darwin') {
      const r = await runCmd('open', ['-R', target], { spawnImpl, timeoutMs: 6000 });
      return r.code === 0 ? { ok: true, path: target, platform } : { ok: false, error: (r.stderr || 'open -R failed').trim().slice(0, 160) };
    }
    const r = await runCmd('xdg-open', [path.dirname(target)], { spawnImpl, timeoutMs: 6000 });
    return r.code === 0 ? { ok: true, path: target, platform } : { ok: false, error: (r.stderr || 'xdg-open failed').trim().slice(0, 160) };
  }

  async function audioInputDevices() {
    if (platform === 'win32') {
      const ps = 'try { $d = @(Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -eq "AudioEndpoint" } | Select-Object -ExpandProperty Name); @{ ok = $true; devices = $d } | ConvertTo-Json -Compress } catch { @{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress }';
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], { spawnImpl, timeoutMs: 8000 });
      const line = String(r.stdout || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
      if (line) { try { return JSON.parse(line); } catch { /* fall through */ } }
      return { ok: false, devices: [], error: (r.stderr || 'audio device query failed').trim().slice(0, 160) };
    }
    if (platform === 'linux') {
      if (findBinImpl('arecord')) {
        const r = await runCmd('arecord', ['-l'], { spawnImpl, timeoutMs: 4000 });
        const devices = String(r.stdout || '').split(/\r?\n/).filter((l) => /card \d+|device \d+/i.test(l));
        return { ok: r.code === 0, devices, error: r.code === 0 ? '' : (r.stderr || 'arecord failed').trim().slice(0, 160) };
      }
      if (findBinImpl('pactl')) {
        const r = await runCmd('pactl', ['list', 'short', 'sources'], { spawnImpl, timeoutMs: 4000 });
        const devices = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
        return { ok: r.code === 0, devices, error: r.code === 0 ? '' : (r.stderr || 'pactl failed').trim().slice(0, 160) };
      }
      return { ok: false, devices: [], error: 'Install arecord or pactl to test the microphone on Linux.' };
    }
    return { ok: true, devices: ['system'], error: '' };
  }

  async function closeApp(name) {
    const clean = String(name || '').trim();
    if (!APP_NAME_RE.test(clean)) throw new Error('Invalid application name.');
    if (platform === 'win32') {
      const target = clean.replace(/\.exe$/i, '');
      // Try graceful CloseMainWindow first (respects unsaved work prompts), fallback only if needed.
      const ps = '$name = $env:CLOSE_APP_NAME; $procs = Get-Process | Where-Object { $_.ProcessName -ieq $name -or ($_.MainWindowTitle -and $_.MainWindowTitle -like ("*" + $name + "*")) }; if (-not $procs) { Write-Output "NOT_FOUND"; exit 0 }; $closed = 0; $ids = @(); foreach ($p in $procs) { if ($p.MainWindowHandle -ne 0) { $ids += $p.Id; try { if ($p.CloseMainWindow()) { $closed++ } } catch { } } }; Write-Output ("CLOSED:" + $closed + ":" + ($ids -join ","))';
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], {
        env: { ...env, CLOSE_APP_NAME: target }, spawnImpl, timeoutMs: 10000
      });
      const out = String(r.stdout || '').trim();
      if (out.includes('NOT_FOUND')) return { ok: false, app: clean, error: clean + ' is not running.' };
      const mClose = /CLOSED:(\d+)(?::([\d,]*))?/.exec(out);
      const closedCount = mClose ? Number(mClose[1]) : 0;
      if (closedCount === 0) {
        // Graceful close was refused (some Electron/Chromium apps need a forced close).
        // Try taskkill by the matched process names and PIDs instead of the friendly app name.
        const pids = ((mClose && mClose[2]) || '').split(',').map((s) => s.trim()).filter(Boolean);
        let killed = false;
        if (pids.length) {
          for (const pid of pids) {
            const k = await runCmd('taskkill', ['/PID', pid, '/T', '/F'], { spawnImpl, timeoutMs: 8000 });
            if (k.code === 0) killed = true;
          }
        }
        if (!killed) {
          // Last resort: match the friendly target against common process names.
          const exeCandidates = [target + '.exe'];
          const k2 = await runCmd('taskkill', ['/IM', exeCandidates[0], '/T', '/F'], { spawnImpl, timeoutMs: 8000 });
          killed = k2.code === 0;
        }
        return killed ? { ok: true, app: clean, platform } : { ok: false, app: clean, error: 'Could not close ' + clean + '.' };
      }
      return { ok: true, app: clean, platform };
    }
    if (platform === 'darwin') {
      const jxa = 'Application(' + JSON.stringify(clean) + ').quit(); JSON.stringify({ok:true});';
      const r = await runCmd('osascript', ['-l', 'JavaScript', '-e', jxa], { spawnImpl, timeoutMs: 8000 });
      return r.code === 0 ? { ok: true, app: clean, platform } : { ok: false, app: clean, error: (r.stderr || 'Could not quit ' + clean).trim() };
    }
    const r = await runCmd('pkill', ['-f', clean], { spawnImpl, timeoutMs: 8000 });
    return r.code === 0 ? { ok: true, app: clean, platform } : { ok: false, app: clean, error: clean + ' is not running.' };
  }

  async function openUri(uri) {
    const s = String(uri || '').trim();
    if (!/^(https?|ms-settings|ms-clock|microsoft\.windows\.camera):/i.test(s)) {
      throw new Error('Unsupported URI scheme.');
    }
    if (shellOpenUrl) return shellOpenUrl(s);
    if (platform === 'darwin') return runCmd('open', [s], { spawnImpl });
    if (platform === 'linux') return runCmd('xdg-open', [s], { spawnImpl });
    return runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:OPEN_URI'], {
      env: { ...env, OPEN_URI: s }, spawnImpl
    });
  }

  async function openFolder(dir) {
    if (shellOpenPath) {
      const err = await shellOpenPath(dir);
      if (err) throw new Error(err);
      return;
    }
    if (platform === 'win32') {
      await runCmd('explorer.exe', [dir], { spawnImpl });
    } else if (platform === 'darwin') {
      await runCmd('open', [dir], { spawnImpl });
    } else {
      await runCmd('xdg-open', [dir], { spawnImpl });
    }
  }

  async function systemAction(kind) {
    if (!SAFE_SYSTEM_ACTIONS.has(kind)) throw new Error('Unknown system action: ' + kind);
    if (platform === 'win32') {
      const script = unpackedScript(path.join(scriptsDir, 'system_action.ps1'));
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', kind], { spawnImpl, timeoutMs: 10000 });
      if (r.code !== 0) throw new Error('System action failed: ' + (r.stderr || ('exit ' + r.code)).trim());
      return { ok: true, action: kind, platform };
    }
    if (platform === 'darwin') {
      const scripts = {
        volume_up: 'set volume output volume (min(100, (output volume of (get volume settings)) + 8))',
        volume_down: 'set volume output volume (max(0, (output volume of (get volume settings)) - 8))',
        mute: 'set volume output muted (not (output muted of (get volume settings)))',
        lock: 'tell application "System Events" to keystroke "q" using {command down, control down}',
        play_pause: 'tell application "System Events" to key code 16 using {command down}',
        new_tab: 'tell application "System Events" to keystroke "t" using {command down}',
        close_tab: 'tell application "System Events" to keystroke "w" using {command down}',
        next_tab: 'tell application "System Events" to key code 48 using {control down}',
        new_item: 'tell application "System Events" to keystroke "n" using {command down}',
        minimize: 'tell application "System Events" to keystroke "m" using {command down}',
        maximize: 'tell application "System Events" to keystroke "f" using {command down, control down}',
        snap_left: 'tell application "System Events" to key code 123 using {control down, option down}',
        snap_right: 'tell application "System Events" to key code 124 using {control down, option down}'
      };
      const r = await runCmd('osascript', ['-e', scripts[kind]], { spawnImpl, timeoutMs: 8000 });
      if (r.code !== 0) {
        const msg = (r.stderr || '').includes('not allowed')
          ? 'macOS Accessibility permission is required for this action. Enable it in System Settings > Privacy & Security > Accessibility.'
          : ('System action failed: ' + (r.stderr || ('exit ' + r.code)).trim());
        throw new Error(msg);
      }
      return { ok: true, action: kind, platform };
    }
    // Linux
    if (kind === 'volume_up' || kind === 'volume_down' || kind === 'mute') {
      if (findBinImpl('pactl')) {
        const args = kind === 'volume_up' ? ['set-sink-volume', '@DEFAULT_SINK@', '+5%']
          : kind === 'volume_down' ? ['set-sink-volume', '@DEFAULT_SINK@', '-5%']
            : ['set-sink-mute', '@DEFAULT_SINK@', 'toggle'];
        const r = await runCmd('pactl', args, { spawnImpl });
        if (r.code === 0) return { ok: true, action: kind, platform };
      }
      if (findBinImpl('amixer')) {
        const args = kind === 'volume_up' ? ['set', 'Master', '5%+']
          : kind === 'volume_down' ? ['set', 'Master', '5%-']
            : ['set', 'Master', 'toggle'];
        const r = await runCmd('amixer', args, { spawnImpl });
        if (r.code === 0) return { ok: true, action: kind, platform };
      }
      throw new Error('Audio control on Linux requires pactl (PulseAudio/PipeWire) or amixer.');
    }
    if (kind === 'lock') {
      if (findBinImpl('loginctl')) {
        const r = await runCmd('loginctl', ['lock-session'], { spawnImpl });
        if (r.code === 0) return { ok: true, action: kind, platform };
      }
      if (findBinImpl('xdg-screensaver')) {
        const r = await runCmd('xdg-screensaver', ['lock'], { spawnImpl });
        if (r.code === 0) return { ok: true, action: kind, platform };
      }
      throw new Error('Screen lock on Linux requires loginctl or xdg-screensaver.');
    }
    if (isWayland) throw new Error('Window and keyboard actions are not supported under Wayland without compositor permissions.');
    if (!findBinImpl('xdotool')) throw new Error('This action on Linux requires xdotool (X11).');
    const keyMap = {
      play_pause: 'XF86AudioPlay', new_tab: 'ctrl+t', close_tab: 'ctrl+w',
      next_tab: 'ctrl+Tab', new_item: 'ctrl+n', maximize: 'alt+F10', minimize: 'alt+F9',
      snap_left: 'super+Left', snap_right: 'super+Right'
    };
    const r = await runCmd('xdotool', ['key', keyMap[kind]], { spawnImpl });
    if (r.code !== 0) throw new Error('xdotool failed: ' + (r.stderr || ('exit ' + r.code)).trim());
    return { ok: true, action: kind, platform };
  }

  async function getWindows({ timeoutMs = 15000 } = {}) {
    if (platform === 'win32') {
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', unpackedScript(path.join(scriptsDir, 'screen_windows.ps1'))], { spawnImpl, timeoutMs });
      if (r.timedOut) return { ok: false, error: 'Reading window layout timed out.', windows: [] };
      const lines = String(r.stdout).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
      for (let i = lines.length - 1; i >= 0; i--) {
        try { return JSON.parse(lines[i]); } catch { /* next */ }
      }
      return { ok: false, error: 'Could not read window layout.' + (r.stderr ? ' ' + r.stderr.trim().slice(0, 200) : ''), windows: [] };
    }
    if (platform === 'darwin') {
      const jxa = [
        'const se = Application("System Events");',
        'const procs = se.applicationProcesses.whose({ visible: true })();',
        'const out = []; let fg = null;',
        'for (const p of procs) {',
        '  try {',
        '    const name = p.name(); const isFg = !!p.frontmost();',
        '    const wins = p.windows();',
        '    for (const w of wins) {',
        '      try {',
        '        const pos = w.position(); const sz = w.size();',
        '        if (!sz || sz[0] < 40 || sz[1] < 30) continue;',
        '        const item = { hwnd: out.length + 1, title: String(w.name() || name), process: String(name), x: pos[0]|0, y: pos[1]|0, width: sz[0]|0, height: sz[1]|0, foreground: isFg && !fg };',
        '        if (item.foreground) fg = item;',
        '        out.push(item);',
        '      } catch {}',
        '    }',
        '  } catch {}',
        '}',
        'JSON.stringify({ ok: true, foreground: fg, windows: out.slice(0, 40) });'
      ].join('\n');
      const r = await runCmd('osascript', ['-l', 'JavaScript', '-e', jxa], { spawnImpl, timeoutMs });
      if (r.code !== 0) {
        const msg = /not allowed|assistive|accessibility/i.test(r.stderr)
          ? 'macOS Accessibility permission denied. Grant permission in System Settings > Privacy & Security > Accessibility.'
          : ('Could not read windows on macOS: ' + (r.stderr || '').trim().slice(0, 200));
        return { ok: false, error: msg, windows: [] };
      }
      try { return JSON.parse(r.stdout.trim()); } catch { return { ok: false, error: 'Invalid window list output from macOS.', windows: [] }; }
    }
    // Linux
    if (isWayland) return { ok: false, error: 'Window bounds are not exposed to apps on Wayland; proceeding with screenshot only.', windows: [] };
    if (!findBinImpl('wmctrl')) return { ok: false, error: 'Window bounds on Linux require wmctrl (X11).', windows: [] };
    const r = await runCmd('wmctrl', ['-lG'], { spawnImpl, timeoutMs });
    if (r.code !== 0) return { ok: false, error: 'wmctrl failed: ' + (r.stderr || '').trim(), windows: [] };
    let activeHex = '';
    if (findBinImpl('xdotool')) {
      const act = await runCmd('xdotool', ['getactivewindow'], { spawnImpl, timeoutMs: 3000 });
      if (act.code === 0) activeHex = Number(act.stdout.trim() || 0).toString(16);
    }
    const windows = [];
    for (const line of String(r.stdout).split(/\r?\n/)) {
      const m = /^0x([0-9a-f]+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+\S+\s+(.*)$/i.exec(line.trim());
      if (!m) continue;
      const hwnd = parseInt(m[1], 16);
      const isFg = activeHex && m[1].toLowerCase().replace(/^0+/, '') === activeHex.toLowerCase().replace(/^0+/, '');
      windows.push({ hwnd, title: m[7].trim(), process: '', x: Number(m[3]), y: Number(m[4]), width: Number(m[5]), height: Number(m[6]), foreground: !!isFg });
    }
    const fg = windows.find((w) => w.foreground) || windows[0] || null;
    return { ok: true, foreground: fg, windows };
  }

  async function getControls({ hwnd = 0, max = 140, timeoutMs = 20000 } = {}) {
    if (platform === 'win32') {
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', unpackedScript(path.join(scriptsDir, 'screen_controls.ps1')), '-Hwnd', String(Number(hwnd) || 0), '-Max', String(Math.max(1, Math.min(400, max | 0)))], { spawnImpl, timeoutMs });
      if (r.timedOut) return { ok: false, error: 'Reading screen controls timed out.', controls: [] };
      const lines = String(r.stdout).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
      for (let i = lines.length - 1; i >= 0; i--) {
        try { return JSON.parse(lines[i]); } catch { /* next */ }
      }
      return { ok: false, error: 'Could not read controls.' + (r.stderr ? ' ' + r.stderr.trim().slice(0, 200) : ''), controls: [] };
    }
    if (platform === 'darwin') {
      const jxa = [
        'const se = Application("System Events");',
        'const p = se.applicationProcesses.whose({ frontmost: true })()[0];',
        'if (!p) { JSON.stringify({ ok: false, error: "no frontmost app", controls: [] }); } else {',
        '  const win = p.windows()[0];',
        '  const controls = [];',
        '  const walk = (el, depth) => {',
        '    if (depth > 4 || controls.length >= ' + Math.max(1, Math.min(400, max | 0)) + ') return;',
        '    let kids = []; try { kids = el.uiElements(); } catch { return; }',
        '    for (const k of kids) {',
        '      if (controls.length >= ' + Math.max(1, Math.min(400, max | 0)) + ') break;',
        '      try {',
        '        const role = String(k.role() || "Control").replace(/^AX/, "");',
        '        const subrole = String(k.subrole() || "");',
        '        const isPw = /secure/i.test(subrole) || /password/i.test(String(k.description() || ""));',
        '        const pos = k.position(); const sz = k.size();',
        '        if (sz && sz[0] > 0 && sz[1] > 0) {',
        '          controls.push({ type: role, name: isPw ? "[password field]" : String(k.title() || k.description() || "").slice(0, 100), automationId: "", enabled: true, focused: !!k.focused(), isPassword: isPw, x: pos[0]|0, y: pos[1]|0, width: sz[0]|0, height: sz[1]|0 });',
        '        }',
        '        walk(k, depth + 1);',
        '      } catch {}',
        '    }',
        '  };',
        '  if (win) walk(win, 0);',
        '  JSON.stringify({ ok: true, hwnd: 1, title: win ? String(win.name() || "") : String(p.name()), controls });',
        '}'
      ].join('\n');
      const r = await runCmd('osascript', ['-l', 'JavaScript', '-e', jxa], { spawnImpl, timeoutMs });
      if (r.code !== 0) {
        const msg = /not allowed|assistive|accessibility/i.test(r.stderr)
          ? 'macOS Accessibility permission denied. Grant permission in System Settings > Privacy & Security > Accessibility.'
          : ('Could not read controls on macOS: ' + (r.stderr || '').trim().slice(0, 200));
        return { ok: false, error: msg, controls: [] };
      }
      try { return JSON.parse(r.stdout.trim()); } catch { return { ok: false, error: 'Invalid controls JSON from macOS.', controls: [] }; }
    }
    if (isWayland) return { ok: false, error: 'UI control reading is not available on Wayland; proceeding with screenshot only.', controls: [] };
    return { ok: false, error: 'UI control inspection on Linux is not available without AT-SPI bridge; proceeding with screenshot only.', controls: [] };
  }

  async function getFocusedControl() {
    if (platform === 'win32') {
      const ps = [
        'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes',
        'try {',
        '  $el = [System.Windows.Automation.AutomationElement]::FocusedElement',
        '  if ($el -eq $null) { \'{"ok":false,"error":"none"}\'; exit 0 }',
        '  $c = $el.Current',
        '  $t = ([string]$c.ControlType.ProgrammaticName).Replace("ControlType.", "")',
        '  $n = if ($c.IsPassword) { "[password field]" } else { [string]$c.Name }',
        '  $val = ""; if (-not $c.IsPassword) { try { $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $val = [string]$vp.Current.Value } catch {} }',
        '  @{ ok=$true; runtimeId=($el.GetRuntimeId() -join ","); type=$t; name=$n.Substring(0, [Math]::Min(100, $n.Length)); automationId=[string]$c.AutomationId; isPassword=[bool]$c.IsPassword; value=$val; windowTitle="" } | ConvertTo-Json -Compress',
        '} catch { @{ ok=$false; error=[string]$_.Exception.Message } | ConvertTo-Json -Compress }'
      ].join('; ');
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], { spawnImpl, timeoutMs: 5000 });
      const line = String(r.stdout).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
      if (line) { try { return JSON.parse(line); } catch { /* fall through */ } }
      return { ok: false, error: (r.stderr || 'focus probe failed').trim().slice(0, 120) };
    }
    if (platform === 'darwin') {
      const jxa = 'const se=Application("System Events"); const p=se.applicationProcesses.whose({frontmost:true})()[0]; if(!p){JSON.stringify({ok:false});}else{let fe=null; try{fe=p.attributes.byName("AXFocusedUIElement").value();}catch{} if(!fe){JSON.stringify({ok:true,type:"Unknown",name:"",isPassword:false,value:""});}else{const sr=String(fe.subrole()||""); const pw=/secure/i.test(sr); let val=""; if(!pw){try{val=String(fe.value()||"");}catch{}} JSON.stringify({ok:true,type:String(fe.role()||"").replace(/^AX/,""),name:pw?"[password field]":String(fe.title()||fe.description()||"").slice(0,100),isPassword:pw,value:val});}}';
      const r = await runCmd('osascript', ['-l', 'JavaScript', '-e', jxa], { spawnImpl, timeoutMs: 5000 });
      try { return JSON.parse(r.stdout.trim()); } catch { return { ok: false, error: 'focus probe unavailable' }; }
    }
    return { ok: false, error: 'focus probe unavailable on ' + platform };
  }

  async function getIdleMs() {
    if (platform === 'win32') {
      const ps = 'Add-Type @" \nusing System; using System.Runtime.InteropServices;\npublic class Idle { [StructLayout(LayoutKind.Sequential)] public struct LII { public uint cbSize; public uint dwTime; }\n[DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LII l);\npublic static uint Ms() { LII l = new LII(); l.cbSize = (uint)Marshal.SizeOf(l); return GetLastInputInfo(ref l) ? ((uint)Environment.TickCount - l.dwTime) : 0; } }\n"@; [Idle]::Ms()';
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], { spawnImpl, timeoutMs: 4000 });
      const n = Number(String(r.stdout).trim());
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
    if (platform === 'darwin') {
      const r = await runCmd('ioreg', ['-c', 'IOHIDSystem'], { spawnImpl, timeoutMs: 4000 });
      const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(r.stdout);
      return m ? Math.round(Number(m[1]) / 1e6) : null;
    }
    if (findBinImpl('xprintidle')) {
      const r = await runCmd('xprintidle', [], { spawnImpl, timeoutMs: 3000 });
      const n = Number(String(r.stdout).trim());
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
    return null;
  }

  async function runOcr(imagePath, { timeoutMs = 20000 } = {}) {
    if (!imagePath || !fs.existsSync(imagePath)) return { ok: false, error: 'Image file does not exist.' };
    // Try tesseract first when available (works identically on all three OSes).
    const tess = findBinImpl('tesseract');
    if (tess) {
      const r = await runCmd(tess, [imagePath, 'stdout', '--psm', '11', 'tsv'], { spawnImpl, timeoutMs });
      if (r.code === 0) {
        const words = parseTsv(r.stdout);
        const lines = new Map();
        for (const w of words) lines.set(w.line, ((lines.get(w.line)||'')+' '+w.text).trim());
        return { ok:true, engine:'tesseract', words, text:[...lines.values()].join('\n') };
      }
    }
    if (platform === 'win32') {
      const ps = [
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
        '$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]',
        '$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]',
        '$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]',
        'function Await($op, $t) { $m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like "IAsyncOperation*" })[0]; $task = $m.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }',
        'try {',
        '  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:OCR_IMG)) ([Windows.Storage.StorageFile])',
        '  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
        '  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
        '  $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
        '  $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
        '  if ($eng -eq $null) { \'{"ok":false,"error":"Windows OCR language pack unavailable"}\'; exit 0 }',
        '  $res = Await ($eng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])',
        '  $lines = @($res.Lines | ForEach-Object { [string]$_.Text })',
        '  $txt = if ($lines.Count -gt 0) { ($lines -join "`n") } else { [string]$res.Text }',
        '  $i=0; $words=@(foreach ($line in $res.Lines) { $i++; foreach ($w in $line.Words) { $r=$w.BoundingRect; @{line=$i;text=$w.Text;x=$r.X;y=$r.Y;width=$r.Width;height=$r.Height} } })',
        '  @{ ok=$true; engine="windows-ocr"; text=$txt; lines=$lines.Count; words=$words } | ConvertTo-Json -Compress -Depth 5',
        '} catch { @{ ok=$false; error=[string]$_.Exception.Message } | ConvertTo-Json -Compress }'
      ].join('; ');
      const r = await runCmd(winPowerShellExe(), ['-NoProfile', '-NonInteractive', '-Command', ps], {
        env: { ...env, OCR_IMG: path.resolve(imagePath) }, spawnImpl, timeoutMs
      });
      const line = String(r.stdout).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
      if (line) {
        try { return JSON.parse(line); } catch { /* fall through */ }
      }
      return { ok: false, error: 'OCR unavailable: install Tesseract or enable Windows OCR language packs.' };
    }
    return { ok: false, error: 'OCR unavailable: install tesseract-ocr to enable local text extraction.' };
  }

  function capabilities() {
    return {
      platform,
      wayland: isWayland,
      appLaunch: true,
      windowBounds: platform === 'win32' || platform === 'darwin' || (platform === 'linux' && !isWayland && !!findBinImpl('wmctrl')),
      uiControls: platform === 'win32' || platform === 'darwin',
      automation: platform === 'win32' || platform === 'darwin' || (platform === 'linux' && !isWayland && !!findBinImpl('xdotool')),
      tts: platform === 'win32' || platform === 'darwin' || !!(findBinImpl('espeak-ng') || findBinImpl('espeak') || findBinImpl('spd-say')),
      ocr: !!findBinImpl('tesseract') || platform === 'win32'
    };
  }

  return {
    platform, isWayland, findBin: findBinImpl, runCmd,
    openApp, openAppTarget, focusWindow, revealPath, audioInputDevices,
    closeApp, openUri, openFolder, systemAction,
    getWindows, getControls, getFocusedControl, getIdleMs, runOcr, capabilities
  };
}

module.exports = { createPlatformAdapter, findBin, runCmd, APP_NAME_RE, SAFE_SYSTEM_ACTIONS };
