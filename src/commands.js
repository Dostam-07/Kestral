'use strict';
// Deterministic local commands in English, Hindi (Devanagari), and Hinglish (Roman).
// Strict parsing, no shell interpolation, secret filtering, and explicit kill-switch detection.
// Model tool definitions for look_at_screen, open_app, get_time, create_reminder,
// get_clipboard, send_text, take_screenshot, set_reminder — integrated with command pipeline.
const { isToolAvailable } = require('./tools');

const URL_RE = /^https?:\/\/[^\s]+$/i;
const { SITES } = require('./intents');
const { scanSecrets } = require('./secrets');
const APP_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}+# ._-]{0,63}$/u;
const HIGH_RISK_APPS = new Set([
  'cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe',
  'bash', 'sh', 'zsh', 'wsl', 'wsl.exe', 'wt', 'terminal', 'regedit', 'regedit.exe', 'diskpart', 'diskpart.exe'
]);

// App aliases across Devanagari Hindi and Roman Hinglish.
const MULTILINGUAL_APPS = {
  'क्रोम': 'chrome', 'गूगल क्रोम': 'chrome', 'chrome': 'chrome',
  'नोटपैड': 'notepad', 'notepad': 'notepad',
  'कैलकुलेटर': 'calculator', 'कैलक्युलेटर': 'calculator', 'calculator': 'calculator', 'calc': 'calculator',
  'पेंट': 'mspaint', 'paint': 'mspaint',
  'फायरफॉक्स': 'firefox', 'फ़ायरफ़ॉक्स': 'firefox', 'firefox': 'firefox',
  'एज': 'msedge', 'edge': 'msedge',
  'टर्मिनल': 'terminal', 'terminal': 'terminal',
  'फ़ाइल एक्सप्लोरर': 'explorer', 'फाइल एक्सप्लोरर': 'explorer', 'एक्सप्लोरर': 'explorer', 'explorer': 'explorer',
  'स्पॉटिफाई': 'spotify', 'spotify': 'spotify',
  'डिस्कॉर्ड': 'discord', 'discord': 'discord',
  'स्लैक': 'slack', 'slack': 'slack',
  'वीएस कोड': 'code', 'vs code': 'code', 'vscode': 'code',
  'पावरशेल': 'powershell', 'powershell': 'powershell',
  'कमांड प्रॉम्प्ट': 'cmd', 'cmd': 'cmd',
  'व्हाट्सएप': 'whatsapp', 'व्हाट्सऐप': 'whatsapp', 'वाट्सएप': 'whatsapp', 'whatsapp': 'whatsapp',
  'टेलीग्राम': 'telegram', 'telegram': 'telegram',
  'जीमेल': 'gmail', 'gmail': 'gmail', 'आउटलुक': 'outlook', 'outlook': 'outlook',
  'वर्ड': 'word', 'word': 'word', 'एक्सेल': 'excel', 'excel': 'excel',
  'पावरपॉइंट': 'powerpoint', 'powerpoint': 'powerpoint', 'सेटिंग्स': 'settings', 'settings': 'settings',
  'कैमरा': 'camera', 'camera': 'camera', 'फोटो': 'photos', 'photos': 'photos', 'फ़ोटो': 'photos'
};

const MULTILINGUAL_SITES = {
  'यूट्यूब': 'https://www.youtube.com', 'youtube': 'https://www.youtube.com',
  'गूगल': 'https://www.google.com', 'google': 'https://www.google.com',
  'जीमेल': 'https://mail.google.com', 'gmail': 'https://mail.google.com',
  'गिटहब': 'https://github.com', 'github': 'https://github.com',
  'रेडिट': 'https://www.reddit.com', 'reddit': 'https://www.reddit.com',
  'इंस्टाग्राम': 'https://www.instagram.com', 'instagram': 'https://www.instagram.com',
  'नेटफ्लिक्स': 'https://www.netflix.com', 'netflix': 'https://www.netflix.com',
  'अमेज़न': 'https://www.amazon.com', 'अमेजन': 'https://www.amazon.com', 'amazon': 'https://www.amazon.com'
};

// Kill-switch / stop phrases in English, Hindi (Devanagari), and Hinglish (Roman).
const STOP_PHRASES_RE = /^(?:(?:hey|ok(?:ay)?|hi|hello|please)\s+)*(?:kestrel|kestral|castrol)?[\s,]*(?:please\s+)?(?:\/?(?:stop(?:\s+(?:all|everything|it|now|talking|speaking|listening|please))?|cancel|abort|halt|kill|shut\s*up|be\s*quiet|quiet|silence|enough)|(?:रुको|रुक\s+जाओ|रुक\s+जा|बंद\s+करो|बंद\s+कर|बस\s+करो|बस|चुप|चुप\s+हो\s+जाओ|रद्द\s+करो|सब\s+रोको)|(?:ruko|ruk\s*jao|ruk\s*ja|band\s*karo|band\s*kar\s*do|bas\s*karo|bas|chup|chup\s*ho\s*jao|cancel\s*karo|cancel\s*kar\s*do|stop\s*karo|sab\s*roko))(?:[\s,]+(?:kestrel|kestral|please))?[।!.,?\s]*$/i;

function isKillSwitchPhrase(raw) {
  return STOP_PHRASES_RE.test(String(raw || '').trim());
}

function isHighRiskApp(name) {
  return HIGH_RISK_APPS.has(String(name || '').trim().toLowerCase());
}

const BARE_DOMAIN_RE = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{2,5})?(?:\/[^\s]*)?$/i;
const FILE_EXT_RE = /\.(pdf|docx?|pptx?|xlsx?|csv|tsv|txt|md|rtf|png|jpe?g|gif|webp|bmp|svg|mp4|mov|mkv|avi|webm|mp3|wav|m4a|ogg|zip|json|js|ts|py|html?|css|fig)$/i;
const FOLDER_MAP = { downloads: 'downloads', download: 'downloads', documents: 'documents', document: 'documents', desktop: 'desktop', pictures: 'pictures', picture: 'pictures', photos: 'pictures', photo: 'pictures', music: 'music', videos: 'videos', video: 'videos' };
const FOLDER_WORD = '(downloads?|documents?|desktop|pictures?|photos?|music|videos?)';
function normFolder(w) {
  const k = String(w || '').trim().toLowerCase();
  return FOLDER_MAP[k] || k;
}

function resolveOpenTarget(targetRaw) {
  const target = String(targetRaw || '').trim().replace(/[।!.,?]+$/, '').replace(/^["']|["']$/g, '').trim();
  const low = target.toLowerCase();
  if (URL_RE.test(target)) return { action: 'open_url', url: target };
  if (SITES[low]) return { action: 'open_url', url: SITES[low] };
  if (MULTILINGUAL_SITES[target] || MULTILINGUAL_SITES[low]) {
    return { action: 'open_url', url: MULTILINGUAL_SITES[target] || MULTILINGUAL_SITES[low] };
  }
  // A named file or path opens as a file (search common folders when no path).
  if (FILE_EXT_RE.test(target) || /^(?:~[\\/]|[A-Za-z]:[\\/]|\/)/.test(target)) {
    return { action: 'open_file', file: target };
  }
  if (MULTILINGUAL_APPS[target] || MULTILINGUAL_APPS[low]) {
    return { action: 'open_app', app: MULTILINGUAL_APPS[target] || MULTILINGUAL_APPS[low] };
  }
  if (BARE_DOMAIN_RE.test(target) && !/\.(exe|bat|cmd|ps1|lnk|app|sh)$/i.test(target)) {
    return { action: 'open_url', url: 'https://' + target.replace(/^www\./i, 'www.') };
  }
  if (APP_RE.test(target)) return { action: 'open_app', app: target };
  return { action: 'invalid', reason: 'open needs a web address (https://...) or a simple application name.' };
}

function parseSendCommand(raw) {
  const s = String(raw || '').trim().replace(/[।!?]+$/, '').trim();
  if (!s) return null;
  let m;
  // English: "send this message to Priya", "send this message to Priya: hello"
  if ((m = /^(?:please\s+|hey\s+kestrel[\s,]+)?send\s+(?:this\s+|an?\s+)?(?:message|msg|text|email|mail|reply)\s+to\s+([A-Za-z\u0900-\u097F][\w\u0900-\u097F .@+'\-]{0,90}?)(?:\s*(?:[:,-]|saying|that says)\s*([\s\S]+))?$/i.exec(s))) {
    return { action: 'send_message', recipient: m[1].trim(), message: (m[2] || '').trim() };
  }
  // English: "send hello to Priya", "send \"hello\" to Priya"
  if ((m = /^(?:please\s+)?send\s+(?:"([\s\S]+?)"|'([\s\S]+?)'|([\s\S]+?))\s+to\s+([A-Za-z\u0900-\u097F][\w\u0900-\u097F .@+'\-]{0,90})$/i.exec(s))) {
    const body = (m[1] || m[2] || m[3] || '').trim();
    const recipient = m[4].trim();
    if (body && recipient && !/^(?:this|it)$/i.test(body)) return { action: 'send_message', recipient, message: body };
  }
  // Hindi / Hinglish: "Priya ko message bhejo", "Priya ko message bhej do: hello"
  if ((m = /^(?:please\s+)?([A-Za-z\u0900-\u097F][\w\u0900-\u097F .@+'\-]{0,90}?)\s+(?:ko|को)\s+(?:message|msg|sandesh|संदेश|text|mail|email)\s+(?:bhejo|bhej\s*do|bhej\s*dena|भेजो|भेज\s*दो|भेज\s*दें)(?:\s*(?:[:,-])\s*([\s\S]+))?$/i.exec(s))) {
    return { action: 'send_message', recipient: m[1].trim(), message: (m[2] || '').trim() };
  }
  return null;
}

function parseCommand(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;

  // 1. Stop / cancel / kill switch in all three languages.
  if (isKillSwitchPhrase(text)) return { action: 'stop' };

  // Let multi-clause requests ("open Edge and search YouTube", "open Chrome, search cats")
  // flow through splitClauses() + the multi-clause executor instead of swallowing
  // the entire sentence as a single fake app name.
  if (/\s+(?:and(?:\s+then)?|then)\s+(?:open|launch|go\s+to|search|google|find|click|press|type|scroll|read|copy|play|pause|mute|close|take|screenshot|remind|kholo|dhundo|khojo)\b/i.test(text)
    || /,\s*(?:and\s+)?(?:open|launch|go\s+to|search|google|find|click|press|type|scroll|read|copy|lock|mute|close)\b/i.test(text)) {
    return null;
  }

  let m;
  // 1b. Folders and latest file: "open my Downloads folder and show the latest file"
  if ((m = new RegExp('^/?(?:open|show|go\\s+to|pull\\s+up|bring\\s+up)\\s+(?:me\\s+)?(?:my\\s+|the\\s+)?' + FOLDER_WORD + '\\s+(?:folder|directory)(?:\\s+and\\s+(?:show|open|select|reveal)\\s+(?:me\\s+)?(?:(?:the\\s+)?(?:latest|newest|most\\s+recent|last)\\s+file))?[।!.,?\\s]*$', 'i').exec(text))) {
    const folder = normFolder(m[1]);
    const latest = /(?:latest|newest|most\s+recent|last)\s+file/i.test(text);
    return latest ? { action: 'show_latest_file', folder } : { action: 'open_folder', folder };
  }
  if ((m = new RegExp('^/?(?:show|open|reveal|select)\\s+(?:me\\s+)?(?:the\\s+)?(?:latest|newest|most\\s+recent|last)\\s+file\\s+(?:in|from)\\s+(?:my\\s+|the\\s+)?' + FOLDER_WORD + '(?:\\s+folder)?[।!.,?\\s]*$', 'i').exec(text))) {
    return { action: 'show_latest_file', folder: normFolder(m[1]) };
  }
  if ((m = /^(?:mere|mera|मेरे|मेरा)\s+(downloads?|documents?|desktop)\s+(?:folder|फ़ोल्डर|फोल्डर)\s+(?:kholo|khol\s*do|खोलो|खोल\s*दो)(?:\s+(?:aur|और)\s+(?:latest|newest|नवीनतम|नई)\s+(?:file|फ़ाइल|फाइल)\s+(?:dikhao|dikha\s*do|दिखाओ|दिखा\s*दो))?[।!.,?\s]*$/i.exec(text))) {
    const latest = /(?:latest|newest|नवीनतम|नई)/i.test(text);
    return latest ? { action: 'show_latest_file', folder: normFolder(m[1]) } : { action: 'open_folder', folder: normFolder(m[1]) };
  }

  // 1c. Switch window, go back, tabs, search inside an app.
  if (/^\/?(?:switch|change)\s+(?:to\s+)?(?:the\s+)?next\s+window[।!.,?\s]*$/i.test(text) || /^\/?(?:switch\s+window|switch\s+windows|alt\s*\+?\s*tab)[।!.,?\s]*$/i.test(text)) {
    return { action: 'switch_window' };
  }
  if (/^\/?(?:go\s+)?back[।!.,?\s]*$/i.test(text)
    || /^(?:वापस|पीछे)\s*(?:जाओ|जा)[।!.,?\s]*$/.test(text)
    || /^(?:wapas|peeche)\s*(?:jao|ja|jao\s+please)[!.,?\s]*$/i.test(text)) {
    return { action: 'go_back' };
  }
  if (/^\/?(?:next|previous|prev)\s+tab[।!.,?\s]*$/i.test(text)) {
    return { action: /^\/?(?:previous|prev)/i.test(text) ? 'prev_tab' : 'next_tab' };
  }
  if ((m = /^\/?(?:search|find)\s+in\s+(?:the\s+)?(.+?)\s+for\s+(.+?)[।!.,?\s]*$/i.exec(text))) {
    return { action: 'search_in_app', app: m[1].trim(), query: m[2].trim() };
  }
  if ((m = /^\/?(?:search\s+(?:for\s+)?(.+?)\s+in\s+(?:the\s+)?(.+?)(?:\s+app)?|(?:in\s+)?(.+?)\s+(?:app\s+)?search\s+(?:for\s+)?(.+?))[।!.,?\s]*$/i.exec(text))) {
    if (m[1] && m[2]) return { action: 'search_in_app', query: m[1].trim(), app: m[2].trim() };
    if (m[3] && m[4]) return { action: 'search_in_app', app: m[3].trim(), query: m[4].trim() };
  }

  // 1d. Close the active app ("close it") / switch/focus an app.
  if (/^\/?(?:close|quit|exit)\s+(?:it|this|that|this\s+app|the\s+app|current\s+app|this\s+window|the\s+window|current\s+window)[।!.,?\s]*$/i.test(text)
    || /^\/?(?:isko|ise|is\s+app\s+ko)\s+(?:band\s*karo|band\s*kar\s*do|बंद\s*करो|बंद\s*कर\s*दो)[।!.,?\s]*$/i.test(text)) {
    return { action: 'close_active' };
  }
  if ((m = /^\/?(?:switch\s+to|focus(?:\s+on)?|bring\s+up)\s+(?:the\s+)?(.+?)(?:\s+(?:app|window))?[।!.,?\s]*$/i.exec(text))) {
    const target = m[1].trim();
    if (!/^(?:next|previous|prev)\s+(?:tab|window)$/i.test(target)) {
      const resolved = resolveOpenTarget(target);
      if (resolved.action === 'open_app') return { ...resolved, switchTo: true };
      if (resolved.action === 'open_url' || resolved.action === 'open_file') return resolved;
    }
  }

  // 2. Close / quit app:
  //    "close notepad", "quit chrome", "close microsoft edge", "notepad band karo"
  if ((m = /^\/?(?:close|quit|exit)\s+(?:the\s+)?(.+?)(?:\s+app|\s+window)?[।!.,?\s]*$/i.exec(text))) {
    const target = m[1].trim();
    if (!/^(?:this|that|it|tab|this\s+tab|the\s+tab|my\s+tab)$/i.test(target) && target.length <= 64) {
      const appName = MULTILINGUAL_APPS[target] || MULTILINGUAL_APPS[target.toLowerCase()] || target;
      if (APP_RE.test(appName)) return { action: 'close_app', app: appName };
    }
  }
  if ((m = /^(?:band\s*karo|band\s*kar\s*do|close\s*karo|बंद\s*करो|बंद\s*कर\s*दो)\s+(.+?)[।!.,?\s]*$/i.exec(text))) {
    const target = m[1].trim();
    const appName = MULTILINGUAL_APPS[target] || MULTILINGUAL_APPS[target.toLowerCase()] || target;
    if (target && APP_RE.test(appName)) return { action: 'close_app', app: appName };
  }
  if ((m = /^(.+?)\s+(?:band\s*karo|band\s*kar\s*do|बंद\s*करो|बंद\s*कर\s*दो)[।!.,?\s]*$/i.exec(text))) {
    const target = m[1].trim();
    const appName = MULTILINGUAL_APPS[target] || MULTILINGUAL_APPS[target.toLowerCase()] || target;
    if (target && !/^(?:sab|all|music|gaana|light)$/i.test(target) && APP_RE.test(appName)) {
      return { action: 'close_app', app: appName };
    }
  }

  // 2b. Reopen last closed app or named app:
  if (/^\/?(?:reopen|restore)\s+(?:what\s+i\s+just\s+closed|the\s+last\s+(?:closed\s+)?app|last\s+app|that\s+app|it|the\s+app)[।!.,?\s]*$/i.test(text)) {
    return { action: 'reopen_last_app' };
  }
  if ((m = /^\/?(?:reopen|restart)\s+(?:the\s+)?(.+?)(?:\s+app|\s+window)?[।!.,?\s]*$/i.exec(text))) {
    const target = m[1].trim();
    const appName = MULTILINGUAL_APPS[target] || MULTILINGUAL_APPS[target.toLowerCase()] || target;
    if (APP_RE.test(appName)) return { action: 'reopen_app', app: appName };
  }

  // 3. Open app / site:
  //    English:  "open Chrome", "launch notepad"
  //    Hindi:    "क्रोम खोलो", "क्रोम खोल दो", "खोलो क्रोम"
  //    Hinglish: "Chrome khol do", "Chrome kholo", "kholo Chrome"
  if ((m = /^\/?(open|launch)\s+(.+)$/i.exec(text))) return resolveOpenTarget(m[2]);
  if ((m = /^(.+?)\s+(?:खोलो|खोल\s*दो|खोल\s*दीजिए|खोलें|चलाओ)[।!.,?\s]*$/.exec(text))) return resolveOpenTarget(m[1]);
  if ((m = /^(?:खोलो|चलाओ)\s+(.+)$/.exec(text))) return resolveOpenTarget(m[1]);
  if ((m = /^(.+?)\s+(?:khol\s*do|kholo|khol\s*de|khol\s*dena|chalu\s*karo|open\s*karo|open\s*kar\s*do)[!.,?\s]*$/i.exec(text))) {
    return resolveOpenTarget(m[1]);
  }

  // 3. Search:
  //    English:  "search cats", "google cats"
  //    Hindi:    "बिल्लियाँ खोजो", "खोजो बिल्लियाँ"
  //    Hinglish: "cats dhundo", "cats search karo"
  if ((m = /^\/?(search|google)\s+(?:for\s+)?(.+)$/i.exec(text))) {
    const q = m[2].trim();
    if (!q || q.length > 300) return { action: 'invalid', reason: 'search needs a short query.' };
    return { action: 'search', query: q, url: 'https://www.google.com/search?q=' + encodeURIComponent(q) };
  }
  if ((m = /^(?:dhundo|khojo|search\s*karo|search\s*kar\s*do|google\s*karo)\s+(.+?)[।!.,?\s]*$/i.exec(text))) {
    const q = m[1].trim();
    if (q && q.length <= 300) return { action: 'search', query: q, url: 'https://www.google.com/search?q=' + encodeURIComponent(q) };
  }
  if ((m = /^(.+?)\s+(?:खोजो|खोजें|ढूंढो|सर्च\s*करो|सर्च\s*कर\s*दो)[।!.,?\s]*$/.exec(text))
    || (m = /^(.+?)\s+(?:dhundo|khojo|search\s*karo|search\s*kar\s*do|google\s*karo)[!.,?\s]*$/i.exec(text))) {
    const q = m[1].trim();
    if (q && q.length <= 300) return { action: 'search', query: q, url: 'https://www.google.com/search?q=' + encodeURIComponent(q) };
  }

  // 4. Screenshot:
  if (/^\/?(?:screenshot|take\s+(?:a\s+)?screenshot)[!.,?\s]*$/i.test(text)
    || /^(?:स्क्रीनशॉट(?:\s*(?:लो|ले\s*लो|खींचो|निकालो))?)[।!.,?\s]*$/.test(text)
    || /^(?:screenshot\s*(?:lo|le\s*lo|lelo|nikalo|kheecho))[!.,?\s]*$/i.test(text)) {
    return { action: 'screenshot' };
  }

  // 5. Copy:
  if ((m = /^\/?(copy|clipboard)\s+([\s\S]+)$/i.exec(text))) return { action: 'copy', text: m[2] };
  if ((m = /^([\s\S]+?)\s+(?:कॉपी\s*करो|कॉपी\s*कर\s*दो|copy\s*karo|copy\s*kar\s*do)[।!.,?\s]*$/i.exec(text))) {
    return { action: 'copy', text: m[1].trim() };
  }
  if ((m = /^(?:कॉपी\s*करो|copy\s*karo)\s+([\s\S]+)$/i.exec(text))) {
    return { action: 'copy', text: m[1].trim() };
  }

  return null;
}

// No legacy risk tiers: the single policy is in src/consent.js needsApproval.
const CONSEQUENTIAL = new Set();

async function executeCommand(cmd, system, ctx = {}) {
  if (!cmd) return { ok: false, error: 'not a command' };
  if (cmd.action === 'invalid') return { ok: false, error: cmd.reason };
  try {
    switch (cmd.action) {
      case 'open_url': {
        if (!system.openUrl) throw new Error('opening URLs is not available');
        const res = await system.openUrl(cmd.url);
        if (res && res.cancelled) return { ok: false, cancelled: true, action: 'open_url', error: res.error || 'Not approved.', reason: res.reason };
        if (res && res.ok === false) return { ok: false, action: 'open_url', error: res.error || res.message || ('Could not open ' + cmd.url) };
        return { ok: true, action: 'open_url', verified: res && res.verified !== undefined ? !!res.verified : undefined, detail: (res && res.message) || ('Opened ' + cmd.url) };
      }
      case 'open_app': {
        if (!system.openApp) throw new Error('opening applications is not available');
        const res = await system.openApp(cmd.app);
        if (res && res.cancelled) return { ok: false, cancelled: true, action: 'open_app', error: res.error || 'Not approved.', reason: res.reason };
        if (res && res.ok === false) return { ok: false, action: 'open_app', error: res.error || res.message || ('Could not open ' + cmd.app) };
        return { ok: true, action: 'open_app', app: res && res.app || cmd.app, verified: res && res.verified !== undefined ? !!res.verified : undefined, detail: (res && res.message) || ('Opened ' + cmd.app) };
      }
      case 'close_app': {
        if (!system.closeApp) throw new Error('closing applications is not available');
        const res = await system.closeApp(cmd.app);
        if (res && res.cancelled) return { ok: false, cancelled: true, action: 'close_app', reason: res.reason, error: res.error || ('Cancelled closing ' + cmd.app) };
        if (!res || res.ok === false) return { ok: false, action: 'close_app', error: (res && (res.error || res.message)) || ('Could not close ' + cmd.app) };
        return { ok: true, action: 'close_app', app: cmd.app, verified: res.verified !== undefined ? !!res.verified : undefined, detail: res.message || ('Closed ' + cmd.app) };
      }
      case 'close_active': {
        if (!system.closeActive) throw new Error('closing the active app is not available');
        const res = await system.closeActive();
        if (res && res.cancelled) return { ok: false, cancelled: true, action: 'close_active', reason: res.reason, error: res.error || 'Cancelled.' };
        if (!res || res.ok === false) return { ok: false, action: 'close_active', error: (res && (res.error || res.message)) || 'Could not close the active app.' };
        return { ok: true, action: 'close_active', app: res.app, verified: res.verified !== undefined ? !!res.verified : undefined, detail: res.message || ('Closed ' + (res.app || 'the active app') + '.') };
      }
      case 'reopen_last_app': {
        if (!system.reopenLastApp) throw new Error('reopening applications is not available');
        const res = await system.reopenLastApp();
        if (!res || res.ok === false) return { ok: false, action: 'reopen_last_app', error: (res && res.error) || 'Nothing closed recently to reopen.' };
        return { ok: true, action: 'reopen_last_app', app: res.app, verified: res.verified !== undefined ? !!res.verified : undefined, detail: res.message || ('Reopened ' + res.app) };
      }
      case 'reopen_app': {
        if (!system.reopenApp) {
          if (!system.openApp) throw new Error('reopening applications is not available');
          const o = await system.openApp(cmd.app);
          if (o && o.ok === false) return { ok: false, action: 'reopen_app', error: o.error || ('Could not reopen ' + cmd.app) };
          return { ok: true, action: 'reopen_app', app: cmd.app, verified: o && o.verified, detail: (o && o.message) || ('Reopened ' + cmd.app) };
        }
        const res = await system.reopenApp(cmd.app);
        if (!res || res.ok === false) return { ok: false, action: 'reopen_app', error: (res && res.error) || ('Could not reopen ' + cmd.app) };
        return { ok: true, action: 'reopen_app', app: res.app || cmd.app, verified: res.verified !== undefined ? !!res.verified : undefined, detail: res.message || ('Reopened ' + (res.app || cmd.app)) };
      }
      case 'open_folder': {
        if (!system.openFolder) throw new Error('opening folders is not available');
        const res = await system.openFolder(cmd.folder, { latest: false });
        if (res && res.cancelled) return { ok: false, cancelled: true, action: 'open_folder', error: res.error || 'Cancelled.' };
        if (res && res.ok === false) return { ok: false, action: 'open_folder', error: res.error || res.message || ('Could not open the ' + cmd.folder + ' folder.') };
        return { ok: true, action: 'open_folder', folder: cmd.folder, verified: res && res.verified, detail: (res && res.message) || ('Opened the ' + cmd.folder + ' folder.') };
      }
      case 'show_latest_file': {
        if (!system.openFolder) throw new Error('opening folders is not available');
        const res = await system.openFolder(cmd.folder, { latest: true });
        if (res && res.cancelled) return { ok: false, cancelled: true, action: 'show_latest_file', error: res.error || 'Cancelled.' };
        if (res && res.ok === false) return { ok: false, action: 'show_latest_file', error: res.error || res.message || ('Could not show the latest file in ' + cmd.folder + '.') };
        return { ok: true, action: 'show_latest_file', folder: cmd.folder, latestFile: res && res.latestFile, verified: res && res.verified, detail: (res && res.message) || ('Opened ' + cmd.folder + ' and selected the latest file.') };
      }
      case 'open_file': {
        if (!system.openFile) throw new Error('opening files is not available');
        const res = await system.openFile(cmd.file);
        if (res && res.cancelled) return { ok: false, cancelled: true, action: 'open_file', error: res.error || 'Cancelled.' };
        if (res && res.ok === false) return { ok: false, action: 'open_file', error: res.error || res.message || ('Could not open ' + cmd.file) };
        return { ok: true, action: 'open_file', file: res && res.path || cmd.file, verified: res && res.verified, detail: (res && res.message) || ('Opened ' + cmd.file) };
      }
      case 'search_in_app': {
        if (!system.searchInApp) throw new Error('searching inside an app is not available');
        const res = await system.searchInApp(cmd.query, { app: cmd.app });
        if (!res || res.ok === false) return { ok: false, action: 'search_in_app', error: (res && (res.error || res.message)) || ('Could not search in ' + cmd.app) };
        return { ok: true, action: 'search_in_app', verified: res.verified, detail: res.message || ('Searched for "' + cmd.query + '" in ' + cmd.app + '.') };
      }
      case 'switch_window': {
        if (!system.switchWindow) throw new Error('switching windows is not available');
        const res = await system.switchWindow();
        if (!res || res.ok === false) return { ok: false, action: 'switch_window', error: (res && res.error) || 'Could not switch window.' };
        return { ok: true, action: 'switch_window', verified: res.verified, detail: res.message || 'Switched window.' };
      }
      case 'next_tab': case 'prev_tab': {
        const fn = cmd.action === 'next_tab' ? system.nextTab : system.prevTab;
        if (!fn) throw new Error('switching tabs is not available');
        const res = await fn.call(system);
        if (!res || res.ok === false) return { ok: false, action: cmd.action, error: (res && res.error) || 'Could not switch tab.' };
        return { ok: true, action: cmd.action, verified: res.verified, detail: res.message || (cmd.action === 'next_tab' ? 'Switched to the next tab.' : 'Switched to the previous tab.') };
      }
      case 'go_back': {
        if (!system.goBack) throw new Error('going back is not available');
        const res = await system.goBack();
        if (!res || res.ok === false) return { ok: false, action: 'go_back', error: (res && res.error) || 'Could not go back.' };
        return { ok: true, action: 'go_back', verified: res.verified, detail: res.message || 'Went back.' };
      }
      case 'send_message': {
        if (!system.sendMessage) throw new Error('sending messages is not available');
        const res = await system.sendMessage({ recipient: cmd.recipient, message: cmd.message });
        if (!res || res.ok === false) return { ok: false, cancelled: !!(res && res.cancelled), action: 'send_message', recipient: cmd.recipient, draft: res && res.draft, reason: res && res.reason, error: (res && (res.error || res.message)) || 'Could not send the message.' };
        return { ok: true, action: 'send_message', recipient: cmd.recipient, verified: res.verified, detail: res.message || ('Sent the message to ' + cmd.recipient + '.') };
      }
      case 'search':
        if (!system.openUrl) throw new Error('opening URLs is not available');
        {
          const res = await system.openUrl(cmd.url);
          if (res && res.cancelled) return { ok: false, cancelled: true, action: 'search', error: res.error || 'Not approved.' };
          if (res && res.ok === false) return { ok: false, action: 'search', error: res.error || res.message || ('Could not search for "' + cmd.query + '"') };
          return { ok: true, action: 'search', verified: res && res.verified, detail: (res && res.message) || ('Searching for "' + cmd.query + '"') };
        }
      case 'screenshot': {
        if (!system.screenshot) throw new Error('screenshots are not available');
        const file = await system.screenshot();
        return { ok: true, action: 'screenshot', detail: file ? 'Saved screenshot ' + file : 'Screenshot taken', file };
      }
      case 'copy': {
        const scan = scanSecrets(cmd.text);
        if (!scan.clean && !ctx.allowSecret) {
          return { ok: false, refused: true, reason: 'secret_detected', action: 'copy', error: 'Blocked by secret filter: detected ' + scan.findings.map((f) => f.label).join(', ') };
        }
        if (!system.copy) throw new Error('clipboard is not available');
        await system.copy(cmd.text);
        return { ok: true, action: 'copy', detail: 'Copied ' + cmd.text.length + ' characters' };
      }
      case 'stop':
        if (ctx.stop) ctx.stop();
        return { ok: true, action: 'stop', detail: 'Stopped' };
      default:
        // Tool intents passed through to system adapter
        if (isToolAvailable(cmd.action)) {
          if (cmd.action === 'look_at_screen') {
            if (!system.lookAtScreen) throw new Error('screen analysis is not available');
            const result = await system.lookAtScreen(cmd.focus || '');
            return { ok: true, action: cmd.action, detail: (result && result.answer) || 'Screen analyzed.', toolResult: result };
          }
          if (cmd.action === 'open_app') {
            if (!system.openApp) throw new Error('opening applications is not available');
            await system.openApp(cmd.app);
            return { ok: true, action: cmd.action, detail: 'Opened ' + cmd.app };
          }
          if (cmd.action === 'get_time') {
            if (!system.getTime) throw new Error('time service is not available');
            const result = await system.getTime(cmd.timezone);
            return { ok: true, action: cmd.action, detail: (result && result.formatted) || 'Got the time.', result };
          }
          if (cmd.action === 'create_reminder') {
            if (!system.createReminder) throw new Error('reminder service is not available');
            const result = await system.createReminder(cmd.message, cmd.minutesFromNow, cmd.atTime, cmd.when);
            return { ok: true, action: cmd.action, detail: 'Reminder set.', result };
          }
          if (cmd.action === 'get_clipboard') {
            if (!system.getClipboard) throw new Error('clipboard service is not available');
            const result = await system.getClipboard(cmd.format);
            return { ok: true, action: cmd.action, detail: 'Clipboard retrieved.', result };
          }
          if (cmd.action === 'send_text') {
            if (!system.sendText) throw new Error('text input is not available');
            await system.sendText(cmd.text);
            return { ok: true, action: cmd.action, detail: 'Text sent.' };
          }
          if (cmd.action === 'take_screenshot') {
            if (!system.takeScreenshot) throw new Error('screenshot service is not available');
            const result = await system.takeScreenshot(cmd.region, cmd.filename);
            return { ok: true, action: cmd.action, detail: 'Screenshot taken.', result };
          }
          if (cmd.action === 'set_reminder') {
            if (!system.setReminder) throw new Error('reminder service is not available');
            const result = await system.setReminder(cmd.message, cmd.minutesFromNow, cmd.atTime);
            return { ok: true, action: cmd.action, detail: 'Reminder set.', result };
          }
          throw new Error('no executor for ' + cmd.action);
        }
        return { ok: false, error: 'unknown action: ' + cmd.action };
    }
  } catch (e) {
    return { ok: false, action: cmd.action, error: String((e && e.message) || e) };
  }
}

module.exports = {
  parseCommand, parseSendCommand, executeCommand, isHighRiskApp, isKillSwitchPhrase,
  MULTILINGUAL_APPS, MULTILINGUAL_SITES, CONSEQUENTIAL, HIGH_RISK_APPS, URL_RE, APP_RE, FILE_EXT_RE
};
