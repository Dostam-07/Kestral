'use strict';
// Deterministic local commands in English, Hindi (Devanagari), and Hinglish (Roman).
// Strict parsing, no shell interpolation, secret filtering, and explicit kill-switch detection.
// Model tool definitions for look_at_screen, open_app, get_time, create_reminder,
// get_clipboard, send_text, take_screenshot, set_reminder — integrated with command pipeline.
const { isToolAvailable } = require('./tools');

const URL_RE = /^https?:\/\/[^\s]+$/i;
const { SITES } = require('./intents');
const { scanSecrets } = require('./secrets');
const APP_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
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
  'कमांड प्रॉम्प्ट': 'cmd', 'cmd': 'cmd'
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

function resolveOpenTarget(targetRaw) {
  const target = String(targetRaw || '').trim().replace(/[।!.,?]+$/, '').trim();
  const low = target.toLowerCase();
  if (URL_RE.test(target)) return { action: 'open_url', url: target };
  if (SITES[low]) return { action: 'open_url', url: SITES[low] };
  if (MULTILINGUAL_SITES[target] || MULTILINGUAL_SITES[low]) {
    return { action: 'open_url', url: MULTILINGUAL_SITES[target] || MULTILINGUAL_SITES[low] };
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
  // 2. Close / quit app:
  //    "close notepad", "quit chrome", "close microsoft edge", "notepad band karo"
  if ((m = /^\/?(?:close|quit|exit)\s+(?:the\s+)?(.+?)(?:\s+app|\s+window)?[।!.,?\s]*$/i.exec(text))) {
    const target = m[1].trim();
    if (!/^(?:this|that|it|tab|this\s+tab|the\s+tab|my\s+tab)$/i.test(target) && target.length <= 64) {
      const appName = MULTILINGUAL_APPS[target] || MULTILINGUAL_APPS[target.toLowerCase()] || target;
      if (APP_RE.test(appName)) return { action: 'close_app', app: appName };
    }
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
  if ((m = /^\/?(search|google)\s+(.+)$/i.exec(text))) {
    const q = m[2].trim();
    if (!q || q.length > 300) return { action: 'invalid', reason: 'search needs a short query.' };
    return { action: 'search', query: q, url: 'https://www.google.com/search?q=' + encodeURIComponent(q) };
  }
  if ((m = /^(.+?)\s+(?:खोजो|खोजें|ढूंढो|सर्च\s*करो|सर्च\s*कर\s*दो)[।!.,?\s]*$/.exec(text))
    || (m = /^(.+?)\s+(?:dhundo|khojo|search\s*karo|search\s*kar\s*do|google\s*karo)[!.,?\s]*$/i.exec(text))) {
    const q = m[1].trim();
    if (q && q.length <= 300) return { action: 'search', query: q, url: 'https://www.google.com/search?q=' + encodeURIComponent(q) };
  }

  // 4. Screenshot:
  if (/^\/?(?:screenshot|take a screenshot)[!.,?\s]*$/i.test(text)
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

const CONSEQUENTIAL = new Set(['copy', 'open_app']);

async function executeCommand(cmd, system, ctx = {}) {
  if (!cmd) return { ok: false, error: 'not a command' };
  if (cmd.action === 'invalid') return { ok: false, error: cmd.reason };
  try {
    switch (cmd.action) {
      case 'open_url':
        if (!system.openUrl) throw new Error('opening URLs is not available');
        await system.openUrl(cmd.url);
        return { ok: true, action: 'open_url', detail: 'Opened ' + cmd.url };
      case 'open_app':
        if (ctx.confirm && !(await ctx.confirm({ action: 'open_app', app: cmd.app }))) return { ok: false, cancelled: true, action: 'open_app', error: 'Cancelled' };
        if (!system.openApp) throw new Error('opening applications is not available');
        await system.openApp(cmd.app);
        return { ok: true, action: 'open_app', detail: 'Opened ' + cmd.app };
      case 'close_app': {
        if (!system.closeApp) throw new Error('closing applications is not available');
        if (ctx.confirm && !(await ctx.confirm({ action: 'close_app', app: cmd.app, summary: 'Close ' + cmd.app }))) {
          return { ok: false, cancelled: true, action: 'close_app', error: 'Cancelled closing ' + cmd.app };
        }
        const res = await system.closeApp(cmd.app);
        if (!res || !res.ok) return { ok: false, action: 'close_app', error: (res && res.error) || ('Could not close ' + cmd.app) };
        return { ok: true, action: 'close_app', app: cmd.app, detail: 'Closed ' + cmd.app };
      }
      case 'reopen_last_app': {
        if (!system.reopenLastApp) throw new Error('reopening applications is not available');
        const res = await system.reopenLastApp();
        if (!res || !res.ok) return { ok: false, action: 'reopen_last_app', error: (res && res.error) || 'Nothing closed recently to reopen.' };
        return { ok: true, action: 'reopen_last_app', app: res.app, detail: 'Reopened ' + res.app };
      }
      case 'reopen_app': {
        if (!system.reopenApp) {
          if (!system.openApp) throw new Error('reopening applications is not available');
          await system.openApp(cmd.app);
          return { ok: true, action: 'reopen_app', app: cmd.app, detail: 'Reopened ' + cmd.app };
        }
        const res = await system.reopenApp(cmd.app);
        if (!res || !res.ok) return { ok: false, action: 'reopen_app', error: (res && res.error) || ('Could not reopen ' + cmd.app) };
        return { ok: true, action: 'reopen_app', app: res.app || cmd.app, detail: 'Reopened ' + (res.app || cmd.app) };
      }
      case 'search':
        if (!system.openUrl) throw new Error('opening URLs is not available');
        await system.openUrl(cmd.url);
        return { ok: true, action: 'search', detail: 'Searching for "' + cmd.query + '"' };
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
        if (ctx.confirm && !(await ctx.confirm({ action: 'copy', text: cmd.text }))) return { ok: false, cancelled: true, action: 'copy', error: 'Cancelled' };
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
  parseCommand, executeCommand, isHighRiskApp, isKillSwitchPhrase,
  MULTILINGUAL_APPS, MULTILINGUAL_SITES, CONSEQUENTIAL, HIGH_RISK_APPS, URL_RE, APP_RE
};
