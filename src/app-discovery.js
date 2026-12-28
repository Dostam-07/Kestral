'use strict';
// Cross-platform runtime application discovery with fuzzy English/Hindi/Hinglish matching.
// Windows: Start Menu shortcuts (.lnk) and Store/UWP apps (Get-StartApps).
// macOS: /Applications and ~/Applications bundles (.app).
// Linux: .desktop entries.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// Hindi and Hinglish spellings, plus Roman-script typos that ALIASES does not cover.
// Plain English aliases live in ALIASES only.
const SYNONYMS = {
  'क्रोम': 'chrome', 'गूगल क्रोम': 'chrome', 'गूगलक्रोम': 'chrome',
  'व्हाट्सऐप': 'whatsapp', 'व्हाट्सएप': 'whatsapp', 'वाट्सएप': 'whatsapp', 'वॉट्सऐप': 'whatsapp',
  'स्पॉटिफाई': 'spotify', 'नोटपैड': 'notepad', 'कैलकुलेटर': 'calculator', 'कैलक्युलेटर': 'calculator',
  'टर्मिनल': 'terminal', 'सेटिंग्स': 'settings', 'सेटिंग': 'settings', 'फायरफॉक्स': 'firefox',
  'फ़ायरफ़ॉक्स': 'firefox', 'टेलीग्राम': 'telegram', 'कोड': 'code', 'वीएस कोड': 'vs code', 'वीएसकोड': 'vs code',
  'फाइल एक्सप्लोरर': 'explorer', 'फ़ाइल एक्सप्लोरर': 'explorer', 'एक्सप्लोरर': 'explorer',
  'पेंट': 'paint', 'कैमरा': 'camera', 'फोटो': 'photos', 'फ़ोटो': 'photos', 'कैलेंडर': 'calendar',
  'क्लॉक': 'clock', 'घड़ी': 'clock', 'वर्ड': 'word', 'एक्सेल': 'excel', 'पावरपॉइंट': 'powerpoint',
  'आउटलुक': 'outlook', 'जीमेल': 'gmail', 'यूट्यूब': 'youtube', 'एज': 'edge', 'माइक्रोसॉफ्ट एज': 'edge',
  'kromo': 'chrome', 'krom': 'chrome', 'watsapp': 'whatsapp', 'notpad': 'notepad',
  'notepad++': 'notepad++', 'my computer': 'explorer'
};

const ALIASES = {
  chrome: ['chrome', 'google chrome', 'googlechrom', 'chromium', 'browser'],
  edge: ['edge', 'microsoft edge', 'msedge', 'bing'],
  whatsapp: ['whatsapp', 'whats app', 'wa', 'whatsapp desktop', 'whatsapp beta'],
  'vs code': ['vs code', 'vscode', 'visual studio code', 'code'],
  explorer: ['explorer', 'file explorer', 'windows explorer', 'files', 'my files'],
  notepad: ['notepad', 'text editor', 'notes'],
  calculator: ['calculator', 'calc'],
  settings: ['settings', 'windows settings', 'system settings'],
  terminal: ['terminal', 'windows terminal', 'bash', 'shell'],
  cmd: ['cmd', 'command prompt', 'command line'],
  powershell: ['powershell', 'pwsh', 'windows powershell'],
  paint: ['paint', 'mspaint', 'ms paint'],
  spotify: ['spotify', 'music'],
  telegram: ['telegram', 'tg'],
  slack: ['slack'],
  discord: ['discord'],
  firefox: ['firefox', 'mozilla firefox'],
  word: ['word', 'microsoft word', 'ms word'],
  excel: ['excel', 'microsoft excel', 'ms excel'],
  powerpoint: ['powerpoint', 'microsoft powerpoint', 'power point', 'ppt'],
  outlook: ['outlook', 'microsoft outlook', 'mail'],
  teams: ['teams', 'microsoft teams', 'ms teams'],
  camera: ['camera'],
  photos: ['photos', 'gallery', 'pictures'],
  mediaplayer: ['media player', 'vlc', 'movies', 'films'],
  clock: ['clock', 'alarms', 'timers'],
  store: ['store', 'microsoft store', 'ms store'],
  snippingtool: ['snipping tool', 'snip', 'screenshot tool'],
  taskmgr: ['task manager', 'taskmgr']
};

function scanDirEntries(dir, ext, out, depth = 0) {
  if (depth > 2 || !dir) return;
  let items;
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const it of items) {
    const full = path.join(dir, it.name);
    if (it.isDirectory()) {
      if (ext === '.app' && it.name.toLowerCase().endsWith('.app')) {
        out.push({ name: it.name.slice(0, -4), target: full, kind: 'app' });
      } else {
        scanDirEntries(full, ext, out, depth + 1);
      }
    } else if (it.isFile() && it.name.toLowerCase().endsWith(ext)) {
      const label = it.name.slice(0, -ext.length);
      if (!/uninstall|readme|help|license/i.test(label)) {
        out.push({ name: label, target: full, kind: ext === '.desktop' ? 'desktop' : 'shortcut' });
      }
    }
  }
}

function readDesktopEntry(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const nameM = /^Name=(.+)$/m.exec(raw);
    const execM = /^Exec=(.+)$/m.exec(raw);
    const id = path.basename(file, '.desktop');
    return { name: (nameM && nameM[1].trim()) || id, target: file, exec: execM ? execM[1].trim() : '', kind: 'desktop' };
  } catch { return null; }
}

// PowerShell 5 writes non-ASCII names in the console code page unless told otherwise.
const START_APPS_ARGS = ['-NoProfile', '-NonInteractive', '-Command',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress'];

// A cold PowerShell start can exceed the 7 s synchronous budget in discoverWindowsStoreApps.
// The asynchronous retry is used by the app-search path when Store apps were missed.
async function loadWindowsApps({ execImpl = null } = {}) {
  const exec = execImpl || require('node:util').promisify(require('node:child_process').execFile);
  const { stdout } = await exec('powershell.exe', START_APPS_ARGS, { encoding: 'utf8', timeout: 25000, windowsHide: true });
  return parseStartApps(stdout);
}

// Merge freshly listed Store apps under the already discovered shortcuts.
// On a name clash the shortcut entry wins because its launch target is the real .lnk.
function mergeAppEntries(fresh, current) {
  const merged = new Map();
  for (const a of [...(fresh || []), ...(current || [])]) {
    const k = String((a && a.name) || '').trim().toLowerCase();
    if (k) merged.set(k, a);
  }
  return [...merged.values()];
}

function discoverWindowsStoreApps({ spawnImpl = spawnSync, env = process.env } = {}) {
  try {
    const r = spawnImpl('powershell.exe', START_APPS_ARGS, {
      encoding: 'utf8', timeout: 7000, windowsHide: true, env
    });
    if (!r || r.status !== 0 || !r.stdout) return [];
    return parseStartApps(r.stdout);
  } catch { return []; }
}

function parseStartApps(stdout) {
  const out = [];
  try {
    let arr = JSON.parse(String(stdout).trim());
    if (!Array.isArray(arr)) arr = [arr];
    for (const a of arr) {
      const name = String((a && a.Name) || '').trim();
      const appId = String((a && a.AppID) || '').trim();
      if (!name || !appId || /^(?:uninstall|readme|help|license)/i.test(name)) continue;
      // Start Menu shortcuts also appear in Get-StartApps; keep both targets for reliable launch.
      out.push({ name, target: 'shell:AppsFolder\\' + appId, appId, kind: 'store' });
    }
  } catch { /* best effort */ }
  return out;
}

function discoverInstalledApps({ includeStore=true, platform = process.platform, env = process.env, homedir = os.homedir(), spawnImpl = spawnSync } = {}) {
  const out = [];
  if (platform === 'win32') {
    const dirs = [
      path.join(env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(env.APPDATA || path.join(homedir, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    ];
    for (const d of dirs) scanDirEntries(d, '.lnk', out, 0);
    if (includeStore) for (const a of discoverWindowsStoreApps({ spawnImpl, env })) out.push(a);
  } else if (platform === 'darwin') {
    for (const d of ['/Applications', '/System/Applications', path.join(homedir, 'Applications'), path.join(homedir, 'Applications', 'Utilities')]) scanDirEntries(d, '.app', out, 0);
  } else {
    for (const d of ['/usr/share/applications', '/usr/local/share/applications', path.join(homedir, '.local', 'share', 'applications')]) {
      let items = [];
      try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
      for (const it of items) {
        if (!it.isFile() || !it.name.toLowerCase().endsWith('.desktop')) continue;
        const entry = readDesktopEntry(path.join(d, it.name));
        if (entry && entry.name && !/uninstall|readme|help|license/i.test(entry.name)) out.push(entry);
      }
    }
  }
  // Deduplicate by name, preferring real launch targets over Store aliases only when the
  // shortcut name is identical; Store entries stay if no shortcut existed (UWP-only apps).
  const seen = new Map();
  for (const a of out) {
    const k = String(a.name || '').trim().toLowerCase();
    if (!k) continue;
    if (!seen.has(k) || (!seen.get(k).target && a.target)) seen.set(k, a);
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function normalizeText(s) {
  return String(s || '').trim().toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}+# ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeQuery(q) {
  let stripped = String(q || '').trim().toLowerCase()
    .replace(/[।!?.,]+$/g, '')
    .replace(/(?:^|\s)(?:खोलो|खोल\s+दो|खोल\s+दीजिए|खोलें|चलाओ|ओपन\s+करो|पर\s+स्विच\s+करो|app|application|please|open|launch|start|switch\s+to|focus|kholo|khol\s+do|khol\s+de|open\s+karo|open\s+kar\s+do|chalu\s+karo|pe\s+switch\s+karo|par\s+switch\s+karo)(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (SYNONYMS[stripped]) return SYNONYMS[stripped];
  const norm = normalizeText(stripped);
  if (SYNONYMS[norm]) return SYNONYMS[norm];
  // Canonicalize aliases so "vscode" and "visual studio code" match the Code app.
  for (const [canon, list] of Object.entries(ALIASES)) {
    if (list.includes(norm)) return canon;
  }
  return norm || stripped;
}

function levenshtein(a, b) {
  const s = String(a || ''), t = String(b || '');
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const prev = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    let cur = i;
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const tmp = prev[j];
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, cur + 1, last + cost);
      cur = prev[j];
      last = tmp;
    }
  }
  return prev[t.length];
}

function similarity(a, b) {
  const s = normalizeText(a), t = normalizeText(b);
  if (!s || !t) return 0;
  const d = levenshtein(s, t);
  return Math.max(0, 1 - d / Math.max(s.length, t.length));
}

function scoreName(appName, norm) {
  const name = normalizeText(appName);
  if (!name) return 0;
  if (name === norm) return 100;
  const aliases = ALIASES[norm] || [];
  for (const al of aliases) {
    if (name === normalizeText(al)) return 99;
    if (name.startsWith(normalizeText(al)) || normalizeText(al).startsWith(name)) return 88;
  }
  if (name.startsWith(norm)) return 86;
  if (name.includes(norm) && norm.length >= 2) return 74;
  if (norm.includes(name) && name.length >= 3) return 62;
  // Token overlap (e.g. "code" vs "Visual Studio Code").
  const nTokens = name.split(/\s+/);
  const qTokens = norm.split(/\s+/);
  for (const qt of qTokens) {
    if (qt.length >= 3 && nTokens.includes(qt)) return 70;
  }
  // Fuzzy edit-distance match for typos / transliteration.
  const sim = similarity(name, norm);
  if (sim >= 0.78) return 68;
  if (sim >= 0.62 && norm.length >= 3) return 56;
  // Best token similarity.
  let bestTok = 0;
  for (const nt of nTokens) {
    if (nt.length < 3) continue;
    bestTok = Math.max(bestTok, similarity(nt, norm));
  }
  if (bestTok >= 0.8) return 58;
  return 0;
}

function matchInstalledApp(query, apps = []) {
  const norm = normalizeQuery(query);
  if (!norm) return null;
  const list = Array.isArray(apps) ? apps : [];
  const exact = list.find(a => normalizeText(a.name) === normalizeText(query));
  if (exact) return exact;
  let best = null;
  let bestScore = 0;
  for (const app of list) {
    let score = scoreName(app.name || '', norm);
    // Also compare against the launch target basename / appId.
    if (score < 80) {
      const target = String(app.target || app.appId || '').replace(/^.*[\\/]/, '').replace(/\.(lnk|exe|app|desktop)$/i, '');
      if (target) score = Math.max(score, scoreName(target, norm) - 4);
    }
    if (score > bestScore) { bestScore = score; best = app; }
  }
  return bestScore >= 55 ? best : null;
}

// Shortcuts are usable immediately. Store discovery is asynchronous and shared by callers.
function createInventory({windows=process.platform==='win32',shortcuts=()=>discoverInstalledApps({includeStore:false}),load=loadWindowsApps}={}) {
  let current, expires=0, complete=false, pending;
  function list() {
    if (!current || (Date.now()>=expires && !pending)) {
      current=shortcuts();
      complete=!windows;
      expires=Date.now()+300000;
    }
    return current;
  }
  async function refresh() {
    list();
    if (complete) return current;
    if (!pending) pending=load().then(fresh=>{
      if (!fresh.length) throw Error('empty app catalog');
      current=mergeAppEntries(fresh,current);
      complete=true;
      return current;
    }).catch(e=>{
      if (e.killed || /timed? ?out/i.test(e.code || e.message)) throw Error('Windows app discovery timed out. Please try again.');
      throw Error('Windows could not finish listing apps. Please try again.');
    }).finally(()=>{pending=null;});
    return pending;
  }
  async function search(query) {
    const filter=a=>a.name.toLowerCase().includes(query.toLowerCase());
    const found=list().filter(filter);
    if (found.length || complete) return found;
    return (await refresh()).filter(filter);
  }
  return {list,search,refresh};
}

module.exports = { createInventory,
  discoverInstalledApps, discoverWindowsStoreApps, loadWindowsApps, mergeAppEntries, matchInstalledApp, normalizeQuery, normalizeText,
  levenshtein, similarity, SYNONYMS, ALIASES
};
