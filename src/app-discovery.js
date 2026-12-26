'use strict';
// Cross-platform runtime application discovery with fuzzy English/Hindi/Hinglish matching.
const fs = require('fs');
const os = require('os');
const path = require('path');

const SYNONYMS = {
  'क्रोम': 'chrome', 'गूगल क्रोम': 'chrome', 'व्हाट्सऐप': 'whatsapp', 'व्हाट्सएप': 'whatsapp',
  'स्पॉटिफाई': 'spotify', 'नोटपैड': 'notepad', 'कैलकुलेटर': 'calculator', 'टर्मिनल': 'terminal',
  'सेटिंग्स': 'settings', 'फायरफॉक्स': 'firefox', 'टेलीग्राम': 'telegram', 'कोड': 'code'
};

function scanDirEntries(dir, ext, out, depth = 0) {
  if (depth > 2 || !dir) return;
  let items;
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const it of items) {
    const full = path.join(dir, it.name);
    if (it.isDirectory()) {
      if (ext === '.app' && it.name.toLowerCase().endsWith('.app')) {
        out.push({ name: it.name.slice(0, -4), target: full });
      } else {
        scanDirEntries(full, ext, out, depth + 1);
      }
    } else if (it.isFile() && it.name.toLowerCase().endsWith(ext)) {
      const label = it.name.slice(0, -ext.length);
      if (!/uninstall|readme|help|license/i.test(label)) {
        out.push({ name: label, target: full });
      }
    }
  }
}

function discoverInstalledApps({ platform = process.platform, env = process.env, homedir = os.homedir() } = {}) {
  const out = [];
  if (platform === 'win32') {
    const dirs = [
      path.join(env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(env.APPDATA || path.join(homedir, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    ];
    for (const d of dirs) scanDirEntries(d, '.lnk', out, 0);
  } else if (platform === 'darwin') {
    for (const d of ['/Applications', path.join(homedir, 'Applications')]) scanDirEntries(d, '.app', out, 0);
  } else {
    for (const d of ['/usr/share/applications', path.join(homedir, '.local', 'share', 'applications')]) scanDirEntries(d, '.desktop', out, 0);
  }
  const seen = new Set();
  return out.filter((a) => {
    const k = a.name.toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function normalizeQuery(q) {
  const stripped = String(q || '')
    .trim()
    .toLowerCase()
    .replace(/\s*(?:खोलो|खोल\s+दो|चलाओ|ओपन\s+करो|app|application|open|launch|kholo|khol\s+do|open\s+karo)\s*/gi, ' ')
    .trim();
  return SYNONYMS[stripped] || stripped;
}

function matchInstalledApp(query, apps = []) {
  const norm = normalizeQuery(query);
  if (!norm) return null;
  const list = Array.isArray(apps) ? apps : [];
  let best = null;
  let bestScore = 0;
  for (const app of list) {
    const name = String(app.name || '').toLowerCase();
    if (!name) continue;
    let score = 0;
    if (name === norm) score = 100;
    else if (name.startsWith(norm)) score = 85;
    else if (name.includes(norm)) score = 70;
    else if (norm.includes(name) && name.length >= 3) score = 55;
    if (score > bestScore) { bestScore = score; best = app; }
  }
  return bestScore >= 55 ? best : null;
}

module.exports = { discoverInstalledApps, matchInstalledApp, normalizeQuery, SYNONYMS };
