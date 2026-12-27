'use strict';
// Registered browsers from the operating system, so a browser the product has
// never heard of (Comet, Arc, Zen, a Chromium build) still gets the close-browser
// permission rule. Windows reads the StartMenuInternet registry entries and the
// registered http handler; Linux reads WebBrowser .desktop entries; macOS reads
// application bundles that claim the http URL scheme.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let cache = null;
let discoveryOverride = null;
function setBrowserDiscovery(fn) { discoveryOverride = typeof fn === "function" ? fn : null; cache = null; }

function cleanName(s) {
  return String(s || '')
    .replace(/\.exe$/i, '')
    .replace(/\\\\/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function discoverWindowsBrowsers({ spawnImpl = spawnSync } = {}) {
  const out = [];
  for (const hive of ['HKCU', 'HKLM']) {
    try {
      const r = spawnImpl('reg', ['query', hive + '\\Software\\Clients\\StartMenuInternet'], { encoding: 'utf8', timeout: 2000, windowsHide: true });
      if (!r || r.status !== 0 || !r.stdout) continue;
      for (const line of String(r.stdout).split(/\r?\n/)) {
        const m = /StartMenuInternet\\([^\\]+)\s*$/.exec(line);
        if (m) out.push(cleanName(m[1]));
      }
    } catch { /* registry unavailable */ }
  }
  try {
    const r = spawnImpl('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice', '/v', 'ProgId'], { encoding: 'utf8', timeout: 2000, windowsHide: true });
    const m = r && r.stdout && /ProgId\s+REG_\w+\s+(\S+)/.exec(r.stdout);
    if (m) out.push(cleanName(m[1].split('.')[0]));
  } catch { /* no user choice */ }
  return [...new Set(out.filter(Boolean))];
}

function discoverLinuxBrowsers() {
  const out = [];
  const dirs = ['/usr/share/applications', '/usr/local/share/applications', path.join(os.homedir(), '.local', 'share', 'applications')];
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.toLowerCase().endsWith('.desktop')) continue;
      try {
        const text = fs.readFileSync(path.join(dir, f), 'utf8');
        if (!/^Categories=.*\bWebBrowser\b/m.test(text)) continue;
        const nm = /^Name=(.+)$/m.exec(text);
        out.push(cleanName(nm ? nm[1] : f.replace(/\.desktop$/i, '')));
        out.push(cleanName(f.replace(/\.desktop$/i, '')));
      } catch { /* unreadable entry */ }
    }
  }
  return [...new Set(out.filter(Boolean))];
}

function macAppClaimsHttp(bundlePath) {
  try {
    const r = spawnSync('defaults', ['read', path.join(bundlePath, 'Contents', 'Info'), 'CFBundleURLTypes'], { encoding: 'utf8', timeout: 2000 });
    return !!(r && r.status === 0 && /https?/i.test(String(r.stdout)));
  } catch { return false; }
}

function discoverMacBrowsers() {
  const out = [];
  const dirs = ['/Applications', '/System/Applications', path.join(os.homedir(), 'Applications')];
  for (const dir of dirs) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || !e.name.endsWith('.app')) continue;
      const full = path.join(dir, e.name);
      if (macAppClaimsHttp(full)) out.push(cleanName(e.name.replace(/\.app$/i, '')));
    }
  }
  return [...new Set(out.filter(Boolean))];
}

function discoverBrowsers(platform = process.platform) {
  if (discoveryOverride) return discoveryOverride(platform) || [];
  try {
    if (platform === 'win32') return discoverWindowsBrowsers();
    if (platform === 'darwin') return discoverMacBrowsers();
    if (platform === 'linux') return discoverLinuxBrowsers();
  } catch { /* fall through */ }
  return [];
}

function resetBrowserCache() { cache = null; }

function knownBrowserNames() {
  if (cache) return cache;
  const list = discoverBrowsers();
  cache = list.filter((n) => n && n.length >= 3);
  return cache;
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// True when the text (process name, window title or spoken app name) looks like
// a browser registered with the operating system.
function isRegisteredBrowser(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return false;
  return knownBrowserNames().some((n) => {
    const name = n.toLowerCase();
    if (!name) return false;
    return s === name || new RegExp('(?:^|[^a-z0-9])' + escapeRe(name) + '(?:[^a-z0-9]|$)').test(s);
  });
}

module.exports = { setBrowserDiscovery, discoverBrowsers, discoverWindowsBrowsers, discoverLinuxBrowsers, discoverMacBrowsers, knownBrowserNames, isRegisteredBrowser, resetBrowserCache };
