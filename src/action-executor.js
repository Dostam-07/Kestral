'use strict';
// Verified action executor: every action runs, checks what happened, retries once
// a different way when the check fails, then reports the exact reason honestly.
// Permission policy is the single gate in src/consent.js (needsApproval):
// ask ONLY before closing a browser or sending a message/email.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { matchInstalledApp } = require('./app-discovery');
const { matchCtaControl } = require('./cta-match');

const BROWSER_PROC_RE = /\b(chrome|chromium|msedge|edge|firefox|brave|opera|vivaldi|arc|safari)\b/i;
const MESSAGING_TITLE_RE = /\b(whatsapp|telegram|signal|messenger|slack|discord|teams|gmail|outlook|mail|thunderbird|messages|instagram|twitter|linkedin)\b/i;
// Mail windows send with Ctrl+Enter (Cmd+Enter on macOS); chat windows send with Enter.
const MAIL_TITLE_RE = /\b(gmail|outlook|thunderbird|mail|proton|yahoo|zoho|spark)\b/i;

const PROCESS_HINTS = {
  chrome: ['chrome', 'google chrome'],
  msedge: ['msedge', 'edge', 'microsoft edge'],
  edge: ['msedge', 'edge'],
  firefox: ['firefox'],
  brave: ['brave', 'brave browser'],
  code: ['code', 'visual studio code'],
  'vs code': ['code', 'visual studio code'],
  explorer: ['explorer', 'file explorer'],
  notepad: ['notepad', 'notepad++'],
  mspaint: ['mspaint', 'paint'],
  paint: ['mspaint', 'paint'],
  calculator: ['calculator', 'calc', 'calculatorapp'],
  whatsapp: ['whatsapp'],
  telegram: ['telegram'],
  spotify: ['spotify'],
  word: ['winword', 'word'],
  excel: ['excel', 'excel'],
  powerpoint: ['powerpnt', 'powerpoint'],
  outlook: ['outlook'],
  terminal: ['windowsterminal', 'wt', 'terminal'],
  cmd: ['cmd', 'command prompt'],
  powershell: ['powershell', 'pwsh'],
  settings: ['systemsettings', 'settings']
};

function cleanName(s) {
  return String(s || '').trim().toLowerCase();
}

function openFolderDefault(name, homedir) {
  const map = { downloads: 'Downloads', documents: 'Documents', desktop: 'Desktop', pictures: 'Pictures', music: 'Music', videos: 'Videos' };
  const k = cleanName(name);
  if (map[k]) return path.join(homedir, map[k]);
  return null;
}

function createActionExecutor({
  platformAdapter,
  hands = null,
  consent = null,
  discoverApps = () => [],
  shellOpenUrl = null,
  shellOpenPath = null,
  specialFolders = {},
  captureHash = null,
  homedir = os.homedir(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  getStopEpoch = null,
  composeGoneTimeoutMs = 6000,
  platform = process.platform
} = {}) {
  const lastClosed = [];
  let lastApp = '';
  const epochNow = () => (typeof getStopEpoch === 'function' ? (Number(getStopEpoch()) || 0) : 0);
  const isStopped = (epoch) => epochNow() !== epoch;
  const STOPPED = { ok: false, verified: false, cancelled: true, reason: 'kill_switch', error: 'Stopped by kill switch.' };
  let appCache = null;
  let appCacheAt = 0;

  function apps() {
    const now = Date.now();
    if (!appCache || now - appCacheAt > 30000) {
      try { appCache = discoverApps() || []; } catch { appCache = []; }
      appCacheAt = now;
    }
    return appCache;
  }

  function findEntry(name) {
    const q = cleanName(name);
    if (!q) return null;
    const list = apps();
    if (!list.length) return null;
    return matchInstalledApp(name, list);
  }

  function nameHints(name, entry) {
    const q = cleanName(name);
    const hints = [q, entry && cleanName(entry.name), entry && cleanName(entry.appId)].filter(Boolean);
    for (const [k, arr] of Object.entries(PROCESS_HINTS)) {
      if (q === k || q.includes(k) || (entry && cleanName(entry.name).includes(k))) hints.push(...arr);
    }
    return [...new Set(hints)];
  }

  function windowMatchesApp(win, name, entry) {
    if (!win) return false;
    const hints = nameHints(name, entry);
    const hay = [win.process, win.title].filter(Boolean).join(' ').toLowerCase();
    if (!hay) return false;
    return hints.some((h) => h.length >= 2 && hay.includes(h));
  }

  async function getWindowsSafe(timeoutMs = 15000) {
    try {
      if (!platformAdapter || typeof platformAdapter.getWindows !== 'function') return { ok: false, error: 'Window listing is unavailable.', windows: [] };
      const w = await platformAdapter.getWindows({ timeoutMs });
      return w && typeof w === 'object' ? w : { ok: false, error: 'Window listing failed.', windows: [] };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e), windows: [] };
    }
  }

  async function findAppWindow(name, entry) {
    const w = await getWindowsSafe();
    if (!w.ok) return { ok: false, error: w.error || 'Window listing unavailable.', window: null, listing: w };
    const wins = Array.isArray(w.windows) ? w.windows : [];
    const hit = wins.find((win) => windowMatchesApp(win, name, entry)) || (w.foreground && windowMatchesApp(w.foreground, name, entry) ? w.foreground : null);
    return { ok: true, window: hit || null, listing: w };
  }

  async function waitForAppWindow(name, entry, timeoutMs = 12000, epoch = null) {
    const start = Date.now();
    let lastListing = { ok: false };
    while (Date.now() - start < timeoutMs) {
      if (epoch !== null && isStopped(epoch)) return { ok: false, stopped: true, window: null, listing: lastListing };
      const r = await findAppWindow(name, entry);
      if (epoch !== null && isStopped(epoch)) return { ok: false, stopped: true, window: null, listing: lastListing };
      lastListing = r.listing || lastListing;
      if (r.ok && r.window) return { ok: true, window: r.window, listing: r.listing };
      await sleep(250);
    }
    return { ok: false, window: null, listing: lastListing };
  }

  async function requestPermission(action, summary, extra = {}) {
    if (!consent || typeof consent.request !== 'function') return { allowed: true, reason: 'no_consent_manager' };
    const r = await consent.request({
      action,
      summary,
      detail: extra.detail || '',
      payload: extra.payload || null,
      app: extra.app || '',
      target: extra.target || '',
      targetWindowTitle: extra.targetWindowTitle || '',
      focusedApp: extra.focusedApp || '',
      signal: extra.signal || null
    });
    return r || { allowed: false, reason: 'no_response' };
  }

  // Attempt 1 uses the discovered app target. Attempt 2 tries the plain target path
  // (or the target without its app id), then falls back to opening the app by name.
  async function launchEntry(name, entry, attempt) {
    const canOpenTarget = !!(platformAdapter && typeof platformAdapter.openAppTarget === 'function' && entry);
    if (canOpenTarget && attempt === 1) return platformAdapter.openAppTarget(entry);
    if (attempt === 2 && shellOpenPath && entry && entry.target && fs.existsSync(entry.target)) {
      const err = await shellOpenPath(entry.target);
      if (!err) return { ok: true, app: name, target: entry.target, platform };
      throw new Error(err);
    }
    if (canOpenTarget) return platformAdapter.openAppTarget({ ...entry, appId: '', target: entry.target });
    return platformAdapter.openApp(name);
  }

  async function openApp(name, { allowFocus = true, signal = null } = {}) {
    const epoch = epochNow();
    const app = String(name || '').trim();
    if (!app) return { ok: false, verified: false, error: 'No app name was given.' };
    const perm = await requestPermission('open_app', 'Open ' + app, { app, signal });
    if (!perm.allowed) return { ok: false, verified: false, cancelled: true, reason: perm.reason, error: 'Not approved (' + (perm.reason || 'denied') + ').' };
    if (isStopped(epoch)) return STOPPED;
    const entry = findEntry(app);
    const launchName = entry ? entry.name : app;
    // If the app is already open and we are switching/focusing, bring that window forward.
    const existing = await findAppWindow(launchName, entry);
    if (isStopped(epoch)) return STOPPED;
    if (allowFocus && existing.ok && existing.window) {
      const focused = await focusApp(app, { skipPermission: true, existingWindow: existing.window, entry });
      if (focused.ok) return { ...focused, app: launchName, alreadyOpen: true };
    }
    let lastErr = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (isStopped(epoch)) return STOPPED;
      try {
        await launchEntry(launchName, entry, attempt);
      } catch (e) {
        lastErr = String((e && e.message) || e);
      }
      if (isStopped(epoch)) return STOPPED;
      const found = await waitForAppWindow(launchName, entry, attempt === 1 ? 12000 : 10000, epoch);
      if (found.stopped || isStopped(epoch)) return STOPPED;
      if (found.ok && found.window) {
        if (platformAdapter && typeof platformAdapter.focusWindow === 'function') {
          try { await platformAdapter.focusWindow({ hwnd: found.window.hwnd, title: found.window.title, process: found.window.process, app: launchName }); } catch { /* best effort */ }
        }
        lastApp = launchName;
        return { ok: true, verified: true, app: launchName, window: found.window, method: attempt === 1 ? 'launch' : 'retry', message: 'Opened ' + launchName + '.' };
      }
      if (!found.listing || !found.listing.ok) {
        // Cannot list windows (e.g. Wayland or missing permission): report honestly, do not claim "Done".
        if (attempt === 2 || !lastErr) {
          return {
            ok: true, verified: false, app: launchName,
            message: 'Started ' + launchName + ', but I could not verify a window: ' + (found.listing && found.listing.error || 'window listing unavailable') + '.'
          };
        }
      }
    }
    return {
      ok: false, verified: false, app: launchName,
      error: 'I tried twice to open ' + launchName + ', but no matching window appeared.' + (lastErr ? (' Reason: ' + lastErr) : '')
    };
  }

  async function focusApp(name, { skipPermission = false, existingWindow = null, entry = null, signal = null } = {}) {
    const app = String(name || '').trim();
    if (!app) return { ok: false, verified: false, error: 'No app name was given.' };
    if (!skipPermission) {
      const perm = await requestPermission('focus_app', 'Switch to ' + app, { app, signal });
      if (!perm.allowed) return { ok: false, verified: false, cancelled: true, reason: perm.reason, error: 'Not approved.' };
    }
    entry = entry || findEntry(app);
    let win = existingWindow;
    if (!win) {
      const found = await findAppWindow(app, entry);
      if (!found.ok) return { ok: true, verified: false, app, message: 'Switched to ' + app + ', but I could not verify the window: ' + (found.error || 'window listing unavailable') + '.' };
      win = found.window;
    }
    if (!win) return openApp(app, { allowFocus: false, signal });
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (attempt === 1 && platformAdapter && typeof platformAdapter.focusWindow === 'function') {
          await platformAdapter.focusWindow({ hwnd: win.hwnd, title: win.title, process: win.process, app });
        } else if (hands && typeof hands.execute === 'function') {
          await hands.execute({ op: 'win.focus', hwnd: Number(win.hwnd) || 0 }, { signal });
        }
        await sleep(350);
        const after = await getWindowsSafe(15000);
        if (!after.ok) return { ok: true, verified: false, app, message: 'Switched to ' + app + ', but I could not verify focus: ' + (after.error || 'window listing unavailable') + '.' };
        const fg = after.foreground || (after.windows || []).find((w) => w.foreground);
        const fgMatch = fg && windowMatchesApp(fg, app, entry);
        const sameHwnd = fg && win.hwnd && Number(fg.hwnd) === Number(win.hwnd);
        if (fgMatch || sameHwnd) {
          lastApp = app;
          return { ok: true, verified: true, app, window: fg || win, message: 'Switched to ' + (fg && fg.title ? fg.title : app) + '.' };
        }
      } catch (e) { /* retry */ }
    }
    return { ok: false, verified: false, app, error: 'I could not bring ' + app + ' to the front. The window exists but stayed in the background.' };
  }

  async function closeApp(name, { fromActive = false, signal = null } = {}) {
    const epoch = epochNow();
    const app = String(name || '').trim();
    if (!app) return { ok: false, verified: false, error: 'No app name was given.' };
    const perm = await requestPermission('close_app', 'Close ' + app, { app, summary: 'Close ' + app, signal });
    if (!perm.allowed) return { ok: false, verified: false, cancelled: true, reason: perm.reason, error: 'Not approved (' + (perm.reason || 'denied') + ').' };
    const entry = findEntry(app);
    const before = await findAppWindow(app, entry);
    let lastErr = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await platformAdapter.closeApp(app);
        if (r && r.ok === false) lastErr = r.error || '';
      } catch (e) { lastErr = String((e && e.message) || e); }
      // Wait for the window to disappear.
      let gone = false;
      const start = Date.now();
      while (Date.now() - start < 3000) {
        if (isStopped(epoch)) return STOPPED;
        const now = await findAppWindow(app, entry);
        if (isStopped(epoch)) return STOPPED;
        if (!now.ok) { gone = true; break; }
        if (!now.window) { gone = true; break; }
        await sleep(250);
      }
      if (gone) {
        lastClosed.unshift(app);
        if (lastClosed.length > 10) lastClosed.length = 10;
        return { ok: true, verified: true, app, message: 'Closed ' + app + '.' };
      }
    }
    return { ok: false, verified: false, app, error: 'I tried twice to close ' + app + ', but its window is still open.' + (lastErr ? (' Reason: ' + lastErr) : '') };
  }

  async function closeActive(signal = null) {
    const epoch = epochNow();
    const wins = await getWindowsSafe();
    if (isStopped(epoch)) return STOPPED;
    if (!wins.ok) return { ok: false, verified: false, error: 'Could not read the foreground window: ' + (wins.error || 'window listing unavailable') };
    const fg = wins.foreground || (wins.windows || []).find((w) => w.foreground);
    if (!fg) return { ok: false, verified: false, error: 'No foreground window was found to close.' };
    let app = String(fg.process || fg.title || '').replace(/\.exe$/i, '').trim();
    // Map window title/process back to a friendly app name when possible.
    const entry = findEntry(app) || apps().find((a) => windowMatchesApp(fg, a.name, a));
    if (entry) app = entry.name;
    if (!app) app = String(fg.title || '').slice(0, 40);
    return closeApp(app, { signal });
  }

  async function reopenLastApp(signal = null) {
    const name = lastClosed.shift();
    if (!name) return { ok: false, verified: false, error: 'Nothing was closed recently, so there is nothing to reopen.' };
    const r = await openApp(name, { signal });
    if (!r.ok) { lastClosed.unshift(name); return r; }
    return { ...r, app: r.app || name, message: 'Reopened ' + (r.app || name) + '.' };
  }

  async function reopenApp(name, signal = null) {
    // Reopen opens the app again without asking: closing a browser needs approval,
    // so do not force-close it here. If it is already open, openApp brings it forward.
    const r = await openApp(name, { signal });
    if (!r.ok) return r;
    return { ...r, message: 'Reopened ' + (r.app || name) + '.' };
  }

  async function openUrl(url, { signal = null } = {}) {
    const epoch = epochNow();
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return { ok: false, verified: false, error: 'Only http/https URLs are allowed.' };
    const perm = await requestPermission('open_url', 'Open ' + u, { target: u, signal });
    if (!perm.allowed) return { ok: false, verified: false, cancelled: true, reason: perm.reason, error: 'Not approved.' };
    let lastErr = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (shellOpenUrl) await shellOpenUrl(u);
        else if (platformAdapter && platformAdapter.openUri) await platformAdapter.openUri(u);
        else throw new Error('opening URLs is not available');
      } catch (e) { lastErr = String((e && e.message) || e); }
      await sleep(700);
      if (isStopped(epoch)) return STOPPED;
      const wins = await getWindowsSafe(15000);
      if (isStopped(epoch)) return STOPPED;
      if (!wins.ok) {
        return { ok: true, verified: false, url: u, message: 'Opened ' + u + ', but I could not verify a browser window: ' + (wins.error || 'window listing unavailable') + '.' };
      }
      const all = wins.windows || [];
      const browserWin = all.find((w) => BROWSER_PROC_RE.test([w.process, w.title].join(' ')));
      if (browserWin) {
        return { ok: true, verified: true, url: u, window: browserWin, message: (attempt === 1 ? 'Opened ' : 'Opened (retry) ') + u + '.' };
      }
    }
    return { ok: false, verified: false, url: u, error: 'I tried twice to open ' + u + ', but no browser window appeared.' + (lastErr ? (' Reason: ' + lastErr) : '') };
  }

  async function openFolder(folderOrPath, { latest = false, signal = null } = {}) {
    const epoch = epochNow();
    const raw = String(folderOrPath || '').trim();
    const folderPath = specialFolders[cleanName(raw)] || openFolderDefault(raw, homedir) || (path.isAbsolute(raw) ? raw : null);
    if (!folderPath) return { ok: false, verified: false, error: 'Unknown folder: ' + raw };
    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
      return { ok: false, verified: false, error: 'Folder does not exist: ' + folderPath };
    }
    const perm = await requestPermission('open_folder', 'Open the ' + raw + ' folder', { target: folderPath, signal });
    if (!perm.allowed) return { ok: false, verified: false, cancelled: true, reason: perm.reason, error: 'Not approved.' };
    let latestFile = null;
    if (latest) {
      try {
        const entries = fs.readdirSync(folderPath, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.') && !e.name.startsWith('~$'));
        const files = entries.map((e) => {
          const full = path.join(folderPath, e.name);
          try { return { name: e.name, full, mtimeMs: fs.statSync(full).mtimeMs }; } catch { return null; }
        }).filter(Boolean).sort((a, b) => b.mtimeMs - a.mtimeMs);
        latestFile = files[0] || null;
      } catch { /* empty folder */ }
    }
    let lastErr = '';
    let revealErr = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (attempt === 1 && latest && latestFile && platformAdapter && typeof platformAdapter.revealPath === 'function') {
          // One Explorer/Finder window with the latest file selected.
          const rr = await platformAdapter.revealPath(latestFile.full);
          if (rr && rr.ok === false) revealErr = rr.error || 'reveal failed';
        } else if (attempt === 1 && platformAdapter && platformAdapter.openFolder) {
          await platformAdapter.openFolder(folderPath);
        } else if (shellOpenPath) {
          const err = await shellOpenPath(folderPath);
          if (err) throw new Error(err);
        } else throw new Error('Opening folders is unavailable.');
        await sleep(800);
        if (isStopped(epoch)) return STOPPED;
        const wins = await getWindowsSafe(15000);
        if (isStopped(epoch)) return STOPPED;
        if (!wins.ok) {
          return {
            ok: true, verified: false, folder: folderPath, latestFile: latestFile ? latestFile.full : null,
            message: 'Opened ' + folderPath + (latestFile ? (' and pointed at ' + latestFile.name) : '') + ', but I could not verify the folder window: ' + (wins.error || 'window listing unavailable') + '.'
          };
        }
        const base = path.basename(folderPath).toLowerCase();
        const win = (wins.windows || []).find((w) => /explorer|finder|files|nautilus|dolphin|thunar/i.test([w.process, w.title].join(' ')) || String(w.title || '').toLowerCase().includes(base));
        const fg = wins.foreground || (wins.windows || []).find((w) => w.foreground);
        if (win || fg) {
          if (latest && latestFile && revealErr) {
            return { ok: false, verified: false, folder: folderPath, latestFile: latestFile.full, error: 'Opened the folder, but could not select the latest file ' + latestFile.name + ': ' + revealErr };
          }
          return {
            ok: true, verified: true, folder: folderPath, latestFile: latestFile ? latestFile.full : null, window: win || fg,
            message: latestFile
              ? ('Opened ' + path.basename(folderPath) + ' and selected the latest file: ' + latestFile.name + '.')
              : ('Opened ' + path.basename(folderPath) + '.')
          };
        }
      } catch (e) { lastErr = String((e && e.message) || e); }
    }
    return { ok: false, verified: false, folder: folderPath, error: 'I tried twice to open ' + folderPath + ', but no folder window appeared.' + (lastErr ? (' Reason: ' + lastErr) : '') };
  }

  async function openFile(filePathOrName, { signal = null, searchDirs = [] } = {}) {
    const epoch = epochNow();
    let target = String(filePathOrName || '').trim();
    if (!target) return { ok: false, verified: false, error: 'No file was named.' };
    if (!fs.existsSync(target) && !path.isAbsolute(target)) {
      // Search recent files in common folders (Downloads, Desktop, Documents) by name.
      const dirs = [specialFolders.downloads || path.join(homedir, 'Downloads'), specialFolders.desktop || path.join(homedir, 'Desktop'), specialFolders.documents || path.join(homedir, 'Documents'), ...searchDirs].filter((d) => d && fs.existsSync(d));
      const q = target.toLowerCase();
      let best = null;
      for (const d of dirs) {
        let entries = [];
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
          if (!e.isFile() || e.name.startsWith('.')) continue;
          const low = e.name.toLowerCase();
          if (low === q || low.includes(q)) {
            const full = path.join(d, e.name);
            let mtimeMs = 0; try { mtimeMs = fs.statSync(full).mtimeMs; } catch { /* ignore */ }
            const score = low === q ? 2 : 1;
            if (!best || score > best.score || (score === best.score && mtimeMs > best.mtimeMs)) best = { full, name: e.name, score, mtimeMs };
          }
        }
      }
      if (best) target = best.full;
    }
    if (!fs.existsSync(target)) return { ok: false, verified: false, error: 'File not found: ' + target };
    const perm = await requestPermission('open_file', 'Open ' + path.basename(target), { target, signal });
    if (!perm.allowed) return { ok: false, verified: false, cancelled: true, reason: perm.reason, error: 'Not approved.' };
    let lastErr = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (attempt === 1 && shellOpenPath) {
          const err = await shellOpenPath(target);
          if (err) throw new Error(err);
        } else if (platformAdapter && platformAdapter.openUri) {
          await platformAdapter.openUri('file:///' + target.replace(/\\/g, '/'));
        } else throw new Error('Opening files is unavailable.');
      } catch (e) { lastErr = String((e && e.message) || e); }
      await sleep(900);
      if (isStopped(epoch)) return STOPPED;
      const wins = await getWindowsSafe(15000);
      if (isStopped(epoch)) return STOPPED;
      const base = path.basename(target).toLowerCase();
      if (!wins.ok) return { ok: true, verified: false, path: target, message: 'Opened ' + base + ', but I could not verify a window: ' + (wins.error || 'window listing unavailable') + '.' };
      const win = (wins.windows || []).find((w) => String(w.title || '').toLowerCase().includes(base));
      if (win) return { ok: true, verified: true, path: target, window: win, message: 'Opened ' + path.basename(target) + '.' };
    }
    return { ok: false, verified: false, path: target, error: 'I tried twice to open ' + path.basename(target) + ', but no matching window appeared.' + (lastErr ? (' Reason: ' + lastErr) : '') };
  }

  async function screenChanged(beforeHash) {
    if (typeof captureHash !== 'function') return null;
    try {
      const after = await captureHash();
      return beforeHash == null ? null : after !== beforeHash;
    } catch { return null; }
  }

  async function runHandsOp(op, { targetHwnd = 0, target = '', targetWindowTitle = '', signal = null, preApproved = false } = {}) {
    if (!hands || typeof hands.execute !== 'function') return { ok: false, error: 'Keyboard/mouse automation is unavailable.' };
    return hands.execute({ ...op, target, targetWindowTitle }, { signal, preApproved, targetHwnd });
  }

  async function clickControl(target, { double = false, button = 'left', signal = null, clickFn = null } = {}) {
    const label = String(target || '').trim();
    if (!label) return { ok: false, verified: false, error: 'No button or control name was given.' };
    const before = typeof captureHash === 'function' ? await captureHash().catch(() => null) : null;
    const runAttempt = async () => {
      if (typeof clickFn === 'function') return clickFn({ target: label, double, button, signal });
      // Default path: find control via foreground controls and click center.
      if (!platformAdapter || !hands) return { ok: false, verified: false, error: 'No screen control reader is available.' };
      const wins = await getWindowsSafe(15000);
      if (!wins.ok) return { ok: false, verified: false, error: 'Could not read windows: ' + (wins.error || 'unavailable') };
      const ctrls = await platformAdapter.getControls({ hwnd: (wins.foreground && wins.foreground.hwnd) || 0, max: 140, timeoutMs: 12000 });
      if (!ctrls || !ctrls.ok) return { ok: false, verified: false, error: (ctrls && ctrls.error) || 'Could not read screen controls.' };
      const match = matchCtaControl(label, ctrls.controls || []);
      if (!match || !match.control) return { ok: false, verified: false, error: 'Could not find a control named "' + label + '" on screen.' };
      const c = match.control;
      const cx = Math.round(Number(c.x) + Number(c.width || 0) / 2);
      const cy = Math.round(Number(c.y) + Number(c.height || 0) / 2);
      const title = wins.foreground ? wins.foreground.title : '';
      const res = await runHandsOp({ op: 'mouse.click', x: cx, y: cy, button: double ? 'left' : (button || 'left'), double: !!double }, { target: match.exactLabel || label, targetWindowTitle: title, signal });
      return { ...res, target: match.exactLabel || label, control: c };
    };
    let first = await runAttempt();
    if (!first || !first.ok) return { ok: false, verified: false, error: (first && (first.error || 'Click failed.')) || 'Click failed.' };
    await sleep(300);
    let changed = await screenChanged(before);
    if (changed === true || changed === null) {
      return { ok: true, verified: changed === true, target: first.target || label, source: first.source || 'control', message: 'Clicked "' + (first.target || label) + '"' + (changed === true ? ' (verified screen changed).' : ' (screen change not verifiable).') };
    }
    // Retry once a different way (re-read controls and click again).
    await sleep(250);
    const second = await runAttempt();
    await sleep(350);
    const changed2 = await screenChanged(before);
    if (second && second.ok && changed2 === true) {
      return { ok: true, verified: true, target: second.target || label, source: second.source || 'control', retried: true, message: 'Clicked "' + (second.target || label) + '" (verified screen changed after retry).' };
    }
    return { ok: false, verified: false, target: second && second.target || label, error: 'I clicked "' + label + '" twice, but the screen did not change.' };
  }

  async function typeText(text, { signal = null, preApproved = false } = {}) {
    const value = String(text || '');
    if (!value) return { ok: false, verified: false, error: 'No text was given.' };
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await runHandsOp(attempt === 1 ? { op: 'keys.text', text: value } : { op: 'keys.slow', text: value }, { signal, preApproved });
      if (!res || !res.ok) return { ok: false, verified: false, error: (res && (res.error || 'Typing failed.')) || 'Typing failed.' };
      await sleep(250);
      const fc = platformAdapter && typeof platformAdapter.getFocusedControl === 'function' ? await platformAdapter.getFocusedControl().catch(() => null) : null;
      if (fc && fc.ok && typeof fc.value === 'string' && fc.value.length) {
        if (fc.value.includes(value.slice(0, Math.min(value.length, 24)))) return { ok: true, verified: true, message: 'Typed the text (verified in the focused field).' };
        continue;
      }
      // No readable field value: report honestly that text was typed but couldn't be verified.
      if (attempt === 2) return { ok: true, verified: false, message: 'Typed the text, but I could not verify it appeared because the focused field does not expose its text.' };
      if (attempt === 1 && !fc) return { ok: true, verified: false, message: 'Typed the text, but I could not verify it appeared because the focused field is not readable.' };
    }
    return { ok: true, verified: false, message: 'Typed the text, but I could not verify it appeared.' };
  }

  async function switchWindow({ signal = null } = {}) {
    const before = await getWindowsSafe(15000);
    if (!before.ok) return { ok: false, verified: false, error: 'Could not read windows: ' + (before.error || 'unavailable') };
    const beforeFg = before.foreground || {};
    const keys = platform === 'darwin' ? ['cmd', 'tab'] : ['alt', 'tab'];
    let res = await runHandsOp({ op: 'keys.chord', keys }, { signal });
    for (let attempt = 1; attempt <= 2; attempt++) {
      await sleep(400);
      const after = await getWindowsSafe(15000);
      const fg = (after.ok && after.foreground) || {};
      const changed = fg.hwnd !== beforeFg.hwnd || fg.title !== beforeFg.title || fg.process !== beforeFg.process;
      if (changed) return { ok: true, verified: true, message: 'Switched window to ' + (fg.title || fg.process || 'the next window') + '.' };
      if (attempt === 1) {
        res = await runHandsOp({ op: 'keys.chord', keys: platform === 'darwin' ? ['cmd', 'tab'] : ['alt', 'tab'] }, { signal });
        if (!res || !res.ok) break;
      }
    }
    return { ok: false, verified: false, error: (res && res.error) || 'The foreground window did not change after switching.' };
  }

  async function keyAction(op, { label = '', signal = null } = {}) {
    const beforeHash = typeof captureHash === 'function' ? await captureHash().catch(() => null) : null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await runHandsOp(op, { target: label, signal });
      if (!res || !res.ok) return { ok: false, verified: false, error: (res && (res.error || 'Action failed.')) || 'Action failed.' };
      await sleep(350);
      if (beforeHash !== null) {
        const changed = await screenChanged(beforeHash);
        if (changed === true) return { ok: true, verified: true, retried: attempt === 2, message: label || 'Done.' };
      } else {
        return { ok: true, verified: true, message: label || 'Done.' };
      }
    }
    return { ok: false, verified: false, error: 'The screen did not change after two attempts.' };
  }

  async function nextTab({ backward = false, signal = null } = {}) {
    const keys = backward ? ['ctrl', 'shift', 'tab'] : ['ctrl', 'tab'];
    return keyAction({ op: 'keys.chord', keys }, { label: backward ? 'Switched to the previous tab.' : 'Switched to the next tab.', signal });
  }

  async function goBack({ signal = null } = {}) {
    const keys = platform === 'darwin' ? ['cmd', 'left'] : ['alt', 'left'];
    return keyAction({ op: 'keys.chord', keys }, { label: 'Went back.', signal });
  }

  async function searchInApp(query, { app = '', signal = null } = {}) {
    const q = String(query || '').trim();
    if (!q) return { ok: false, verified: false, error: 'No search text was given.' };
    if (app) {
      const opened = await openApp(app, { signal });
      if (!opened.ok) return opened;
    }
    const appKey = cleanName(app);
    let keys = ['ctrl', 'f'];
    if (/code|vscode|vs code/.test(appKey)) keys = ['ctrl', 'shift', 'f'];
    else if (/spotify/.test(appKey)) keys = ['ctrl', 'k'];
    if (platform === 'darwin') keys = keys.map((k) => (k === 'ctrl' ? 'cmd' : k));
    const beforeHash = typeof captureHash === 'function' ? await captureHash().catch(() => null) : null;
    let lastErr = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      const chord = await runHandsOp({ op: 'keys.chord', keys: attempt === 1 ? keys : ['ctrl', 'f'] }, { signal });
      if (!chord || !chord.ok) { lastErr = (chord && chord.error) || 'Could not open search.'; continue; }
      await sleep(200);
      const typed = await typeText(q, { signal });
      if (!typed || !typed.ok) { lastErr = (typed && typed.error) || 'Could not type the search text.'; continue; }
      await sleep(350);
      if (beforeHash !== null) {
        const changed = await screenChanged(beforeHash);
        if (changed === true) return { ok: true, verified: true, query: q, message: 'Searched for "' + q + '"' + (app ? (' in ' + app) : '') + '.' };
      } else {
        return { ok: true, verified: typed.verified, query: q, message: 'Searched for "' + q + '"' + (app ? (' in ' + app) : '') + '.' };
      }
    }
    return { ok: false, verified: false, error: 'Could not verify the search in ' + (app || 'the focused app') + '.' + (lastErr ? (' Reason: ' + lastErr) : '') };
  }

  // True only when the compose window captured before sending is really gone.
  // The window is matched by its handle first: a title change alone (Gmail renames
  // the compose window to the subject once it is typed) must not count as a send.
  // Platforms that report no handle fall back to the compose window's title.
  async function waitForComposeWindowGone(win, epoch, timeoutMs = composeGoneTimeoutMs) {
    const hwnd = Number(win && win.hwnd) || 0;
    const title = String((win && win.title) || '').trim();
    if (!hwnd && !title) return false;
    const stillOpen = (w) => {
      const list = Array.isArray(w.windows) ? w.windows.slice() : [];
      if (w.foreground) list.push(w.foreground);
      return list.some((x) => {
        if (!x) return false;
        if (hwnd) return Number(x.hwnd) === hwnd;
        return title && String(x.title || '').includes(title);
      });
    };
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (isStopped(epoch)) return false;
      const w = await getWindowsSafe(8000);
      if (!w.ok) return false;
      if (!stillOpen(w)) return true;
      await sleep(300);
    }
    return false;
  }

  // Bring the window captured before the approval prompt back to the front, so the
  // keystrokes land in the app the user meant even when Kestrel's prompt takes focus.
  async function ensureFront(win, epoch) {
    if (!win) return false;
    const sameWindow = w => !!w && !isStopped(epoch)
      && (!win.hwnd || Number(w.hwnd) === Number(win.hwnd))
      && (!win.process || win.process === w.process)
      && !!win.title && win.title === w.title;
    let cur = await getWindowsSafe(8000);
    if (!cur.ok) return false;
    if (sameWindow(cur.foreground)) return true;
    try {
      if (platformAdapter && typeof platformAdapter.focusWindow === 'function') {
        await platformAdapter.focusWindow({ hwnd: win.hwnd, title: win.title, process: win.process, app: '' });
      } else if (hands && typeof hands.execute === 'function') {
        await hands.execute({ op: 'win.focus', hwnd: Number(win.hwnd) || 0 });
      }
    } catch { /* fall through to the check below */ }
    await sleep(500);
    if (isStopped(epoch)) return false;
    cur = await getWindowsSafe(8000);
    return !!(cur.ok && sameWindow(cur.foreground));
  }

  async function sendMessage({ recipient = '', message = '', signal = null, draft = '' } = {}) {
    const epoch = epochNow();
    const to = String(recipient || '').trim();
    const body = String(message || draft || '').trim();
    if (!to) return { ok: false, verified: false, error: 'No recipient was named.' };
    if (!body) return { ok: false, verified: false, error: 'No message text was found to send. Write the message first.' };
    const wins = await getWindowsSafe(15000);
    const fg = wins.ok ? (wins.foreground || (wins.windows || []).find((w) => w.foreground)) : null;
    const appContext = fg ? [fg.process, fg.title].filter(Boolean).join(' ') : '';
    const inChatApp = !!(fg && MESSAGING_TITLE_RE.test(appContext));
    const isMailApp = inChatApp && MAIL_TITLE_RE.test(appContext);
    if (inChatApp && !isMailApp && /[\r\n\t]/.test(body)) {
      return {ok:false,verified:false,draft:body,error:'I kept the draft. Typing line breaks or tabs here could send extra messages or move focus.'};
    }
    const summary = 'Send “' + body.slice(0, 120) + '” in the current chat or draft for ' + to + '? Check the recipient in ' + (fg?.title || 'the target window') + ' first.';
    const perm = await requestPermission('send_message', summary, {
      detail: 'Draft to ' + to + ': ' + body.slice(0, 400),
      target: to,
      targetWindowTitle: fg ? fg.title : '',
      focusedApp: appContext,
      payload: { recipient: to, message: body, sendsMessage: true },
      signal
    });
    if (!perm.allowed) {
      return { ok: false, verified: false, cancelled: true, reason: perm.reason, draft: body, recipient: to, error: 'Message was not sent (' + (perm.reason || 'denied') + '). Draft kept: "' + body.slice(0, 200) + '"' };
    }
    if (isStopped(epoch)) return { ...STOPPED, recipient: to, draft: body };
    if (!inChatApp) {
      return {
        ok: false, verified: false, recipient: to, draft: body, cancelled: false,
        error: 'I drafted the message to ' + to + ', but no chat or mail window is in front to send it. Nothing was sent.'
      };
    }
    // Type the message into the focused chat/mail window, then send it.
    // Approval was just granted, so do not ask a second time for these keystrokes.
    const windowTitle = fg.title || appContext;
    if (!(await ensureFront(fg, epoch))) {
      return { ok: false, verified: false, recipient: to, draft: body, error: 'I could not bring ' + windowTitle + ' back to the front, so nothing was typed or sent.' };
    }
    const typed = await runHandsOp({ op: 'keys.text', text: body }, { target: windowTitle, targetWindowTitle: windowTitle, targetHwnd:fg.hwnd, signal, preApproved: true });
    if (!typed || !typed.ok) return { ok: false, verified: false, recipient: to, draft: body, error: (typed && (typed.error || 'Could not type the message.')) || 'Could not type the message.' };
    await sleep(250);
    // Mail: Ctrl+Enter (Cmd+Enter on macOS) sends. A mail is only called sent when
    // the compose window is gone, because a plain Enter only makes a new line.
    if (isMailApp) {
      const keys = platform === 'darwin' ? ['cmd', 'enter'] : ['ctrl', 'enter'];
      const chordLabel = platform === 'darwin' ? 'Cmd+Enter' : 'Ctrl+Enter';
      // The prompt can take focus while the text is typed; aim the send keys again.
      if (!(await ensureFront(fg, epoch))) {
        return { ok: false, verified: false, recipient: to, draft: body, error: 'I typed the mail, but ' + windowTitle + ' went to the background before I could send it. Nothing was sent.' };
      }
      const sent = await runHandsOp({ op: 'keys.chord', keys }, { target: windowTitle, targetWindowTitle: windowTitle, targetHwnd:fg.hwnd, signal, preApproved: true });
      if (!sent || !sent.ok) return { ok: false, verified: false, recipient: to, draft: body, error: (sent && (sent.error || ('Could not press ' + chordLabel + ' to send.'))) || ('Could not press ' + chordLabel + ' to send.') };
      if (await waitForComposeWindowGone(fg, epoch)) {
        return { ok: true, verified: true, recipient: to, draft: body, app: windowTitle, message: 'Sent the message to ' + to + ' via ' + windowTitle + ' (compose window closed).' };
      }
      return {
        ok: false, verified: false, recipient: to, draft: body, app: windowTitle,
        error: 'I pressed ' + chordLabel + ' in ' + windowTitle + ', but the compose window is still open, so I cannot confirm the mail was sent. Check the Sent folder before you send it again.'
      };
    }
    const beforeHash = typeof captureHash === 'function' ? await captureHash().catch(() => null) : null;
    if (!(await ensureFront(fg, epoch))) {
      return {ok:false,verified:false,recipient:to,draft:body,error:'The conversation changed. I did not press Send.'};
    }
    const sent = await runHandsOp({ op: 'keys.press', key: 'enter' }, { target: windowTitle, targetWindowTitle: windowTitle, targetHwnd:fg.hwnd, signal, preApproved: true });
    if (!sent || !sent.ok) return { ok: false, verified: false, recipient: to, draft: body, error: (sent && (sent.error || 'Could not press Enter to send.')) || 'Could not press Enter to send.' };
    await sleep(400);
    const changed = await screenChanged(beforeHash);
    return {
      ok: true, verified: changed === true, recipient: to, draft: body, app: windowTitle,
      message: changed === true
        ? ('Pressed Send in ' + windowTitle + '. The chat updated.')
        : ('Pressed Send in ' + windowTitle + '. I could not verify delivery.')
    };
  }

  return {
    openApp, focusApp, closeApp, closeActive, reopenLastApp, reopenApp,
    openUrl, openFolder, openFile, clickControl, typeText, switchWindow,
    nextTab, prevTab: (opts = {}) => nextTab({ ...opts, backward: true }), goBack, searchInApp,
    sendMessage, getWindows: getWindowsSafe,
    lastClosedApps: () => lastClosed.slice(),
    lastApp: () => lastApp
  };
}

module.exports = { createActionExecutor };
