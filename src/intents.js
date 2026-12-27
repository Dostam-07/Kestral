'use strict';
const { TOOL_DEFINITIONS, getAllToolDefinitions, getToolDefinition, isToolAvailable } = require('./tools');
// Voice-command intent catalogue and confidence policy, ported from
// FUNCTIONAL_SPECIFICATION.md section 5 (reflex routing).
//
// Clean-room implementation: a deterministic rules scorer stands in for the
// original second-opinion classifier at first, so typed commands can use the
// same catalogue and the same policy. The policy (thresholds, careful intents,
// addressee check, dictation rule) is a pure function of a clause plus an
// assessment, so a classifier can be plugged in later without changing it.
//
// Model tool definitions for look_at_screen, open_app, get_time, create_reminder,
// get_clipboard, send_text, take_screenshot, set_reminder — these replace
// regex-based intent gating with tool definitions the model can call.
const INTENTS = {
  open_app: 'Launch, open, or switch to a desktop application by name',
  open_site: 'Open a specific named website or web app in the browser',
  web_search: 'Search the web or google for something',
  type_text: 'Type, write, or enter given words into the current app',
  new_item: 'Create a new note, document, file, or window in the current app',
  new_tab: 'Open a new empty browser tab',
  close_tab: 'Close the current tab or document',
  next_tab: 'Switch to the next tab',
  snap_left: 'Snap or move the current window to the left half of the screen',
  snap_right: 'Snap or move the current window to the right half of the screen',
  maximize: 'Maximize or full-size the current window',
  minimize: 'Minimize or hide the current window',
  volume_up: 'Turn the volume up',
  volume_down: 'Turn the volume down',
  mute: 'Mute or unmute the sound',
  play_pause: 'Play, pause, or resume media',
  screenshot: 'Take a screenshot of the screen',
  lock: 'Lock the computer',
  open_folder: 'Open a standard folder: Downloads, Documents, Desktop, Pictures, Music or Videos',
  brief: 'Ask what is on my plate, my day, my priorities, or my agenda',
  run_routine: 'Run, replay, or repeat a saved routine',
  remember_note: 'Save a note for later (add a note, remember that)',
};

// Built-in site map used when no site URL is configured.
const SITES = {
  x: 'https://x.com', twitter: 'https://x.com', youtube: 'https://www.youtube.com',
  gmail: 'https://mail.google.com', google: 'https://www.google.com', github: 'https://github.com',
  reddit: 'https://www.reddit.com', instagram: 'https://www.instagram.com', claude: 'https://claude.ai',
  chatgpt: 'https://chatgpt.com', calendar: 'https://calendar.google.com', drive: 'https://drive.google.com',
  docs: 'https://docs.google.com', linkedin: 'https://www.linkedin.com', amazon: 'https://www.amazon.com',
  netflix: 'https://www.netflix.com', spotify: 'https://open.spotify.com',
  pinterest: 'https://www.pinterest.com', figma: 'https://www.figma.com',
  notion: 'https://www.notion.so', facebook: 'https://www.facebook.com',
  twitch: 'https://www.twitch.tv', medium: 'https://medium.com',
  stackoverflow: 'https://stackoverflow.com',
};

const SITE_SEARCH = {
  youtube: 'https://www.youtube.com/results?search_query=', amazon: 'https://www.amazon.com/s?k=',
  reddit: 'https://www.reddit.com/search/?q=', github: 'https://github.com/search?q=',
  linkedin: 'https://www.linkedin.com/search/results/all/?keywords=', x: 'https://x.com/search?q=',
  twitter: 'https://x.com/search?q=', netflix: 'https://www.netflix.com/search?q=',
  spotify: 'https://open.spotify.com/search/', wikipedia: 'https://en.wikipedia.org/w/index.php?search=',
  google: 'https://www.google.com/search?q=',
};

// Application names people say, mapped to the launcher name. An unknown app
// name cannot fire (the start-menu catalogue is not ported).
const APPS = {
  notepad: 'notepad', 'note pad': 'notepad', calculator: 'calculator', calc: 'calculator', paint: 'mspaint',
  settings: 'ms-settings:', 'windows settings': 'ms-settings:', chrome: 'chrome', 'google chrome': 'chrome',
  edge: 'msedge', 'microsoft edge': 'msedge', firefox: 'firefox', 'file explorer': 'explorer', explorer: 'explorer',
  files: 'explorer', terminal: 'wt', powershell: 'powershell', 'command prompt': 'cmd', cmd: 'cmd',
  word: 'winword', 'microsoft word': 'winword', excel: 'excel', powerpoint: 'powerpnt', outlook: 'outlook',
  onenote: 'onenote', spotify: 'spotify', discord: 'discord', slack: 'slack', 'task manager': 'taskmgr',
  'sticky notes': 'stikynot', clock: 'ms-clock:', camera: 'microsoft.windows.camera:', 'snipping tool': 'snippingtool',
  'vs code': 'code', 'visual studio code': 'code', obs: 'obs64',
  whatsapp: 'whatsapp', 'whats app': 'whatsapp', telegram: 'telegram', zoom: 'zoom', teams: 'ms-teams:',
  notion: 'notion', postman: 'postman', vlc: 'vlc', brave: 'brave', arc: 'arc', figma: 'figma',
  'क्रोम': 'chrome', 'व्हाट्सऐप': 'whatsapp', 'व्हाट्सएप': 'whatsapp', 'स्पॉटिफाई': 'spotify', 'नोटपैड': 'notepad', 'कैलकुलेटर': 'calculator',
  'वीएस कोड': 'code', 'टर्मिनल': 'wt', 'सेटिंग्स': 'ms-settings:'
};
// Launcher name shown to the user/executor; ms-settings:/ms-clock: style URIs
// are opened as URIs, plain names through openApp.
const FOLDERS = {
  download: 'downloads', downloads: 'downloads', document: 'documents', documents: 'documents',
  desktop: 'desktop', picture: 'pictures', pictures: 'pictures', photo: 'pictures', photos: 'pictures',
  music: 'music', video: 'videos', videos: 'videos',
};

const POLICY = {
  // May fire while a sentence is still being spoken.
  earlyIntents: new Set(['open_app', 'open_site']),
  earlyIntent: 0.8,
  earlyTarget: 0.8,
  // A finished clause.
  finalIntent: 0.55,
  finalTarget: 0.5,
  // Below this on a finished clause, the words are not worth the thinking model.
  brainBelow: 0.4,
  // Below this, the words were probably not meant for the assistant at all.
  addressedMin: 0.35,
  brainAddressedMin: 0.6,
  // One-key actions that change the person's document or tabs need a clear ask.
  carefulMin: 0.7,
  maxWords: 60,
};

const CAREFUL = new Set(['new_item', 'new_tab', 'close_tab', 'next_tab']);
const TEXT_INTENTS = new Set(['type_text', 'web_search', 'remember_note']);
const ASK_WORDS = /\b(?:how|where|why|what|teach|show me|help me|walk me|explain|insert)\b/i;

// Which intents this build can really carry out. The rest are recognised and
// reported, but nothing is done (there is no keyboard or window automation).
const SUPPORTED = new Set([
  'open_app', 'open_site', 'web_search', 'screenshot', 'volume_up', 'volume_down', 'mute', 'lock',
  'open_folder', 'brief', 'run_routine', 'remember_note', 'get_time',
]);

const AUTOMATION_INTENTS = new Set([
  'type_text', 'new_item', 'new_tab', 'close_tab', 'next_tab',
  'snap_left', 'snap_right', 'maximize', 'minimize', 'play_pause'
]);

const AUTOMATION_OPS = {
  new_item: { op: 'keys.chord', keys: ['ctrl', 'n'] },
  new_tab: { op: 'keys.chord', keys: ['ctrl', 't'] },
  close_tab: { op: 'keys.chord', keys: ['ctrl', 'w'] },
  next_tab: { op: 'keys.chord', keys: ['ctrl', 'tab'] },
  snap_left: { op: 'keys.chord', keys: ['win', 'left'] },
  snap_right: { op: 'keys.chord', keys: ['win', 'right'] },
  maximize: { op: 'keys.chord', keys: ['win', 'up'] },
  minimize: { op: 'keys.chord', keys: ['win', 'down'] },
  play_pause: { op: 'keys.press', key: 'playpause' }
};

const MAC_AUTOMATION_OPS = {
  new_item: { op: 'keys.chord', keys: ['cmd', 'n'] },
  new_tab: { op: 'keys.chord', keys: ['cmd', 't'] },
  close_tab: { op: 'keys.chord', keys: ['cmd', 'w'] },
  next_tab: { op: 'keys.chord', keys: ['ctrl', 'tab'] },
  minimize: { op: 'keys.chord', keys: ['cmd', 'm'] },
  maximize: { op: 'keys.chord', keys: ['cmd', 'ctrl', 'f'] }
};

const CLAUSE_SPLIT_VERBS = '(?:open|launch|go to|visit|search|google|turn|volume|mute|unmute|lock|take|screenshot|snap|maximi[sz]e|minimi[sz]e|close|next|play|pause|resume|run|replay|repeat|add a note|remember)';
const CLAUSE_SPLIT_RE = new RegExp('(?:,\\s*(?:and\\s+)?|\\s+(?:and\\s+then|and|then)\\s+)(?=' + CLAUSE_SPLIT_VERBS + '\\b)', 'i');

// Safely split multi-clause commands ("open youtube and turn the volume up")
// while keeping dictation ("type ...") and note payloads intact.
function splitClauses(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  if (plainDictation(s)) return [s];
  if (/^(?:please\s+)?(?:add|make|take|write)\s+(?:a\s+)?note\b|^(?:please\s+)?(?:remember|note down)\b/i.test(s)) return [s];
  const parts = s.split(CLAUSE_SPLIT_RE).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 ? parts.slice(0, 6) : [s];
}

const POLITE = '(?:(?:hey|ok|okay|kestrel|please|can you|could you|would you|can u|could u|would u|just|i want you to|i would like you to|i need you to)\s*,?\s*)*';
const tidy = (t) => String(t || '').replace(/^[\"'“”:,\s]+|[\"'“”.,!?;\s]+$/g, '').replace(/\s+/g, ' ').trim();
// Strip filler around an app name: "open notepad please" -> "notepad", "open the calculator app" -> "calculator".
const APP_TRAIL_RE = /\s+(?:please|pls|plz|for\s+me|for\s+us|now|right\s+now|thanks|thank\s+you|app|application|window|for\s+me\s+please)$/i;
const APP_LEAD_RE = /^(?:the|my|a|an)\s+/i;
function cleanAppTarget(raw) {
  let t = tidy(raw).toLowerCase().replace(/\s+(?:website|site)$/i, '');
  for (let i = 0; i < 4; i++) { const n = t.replace(APP_TRAIL_RE, '').trim(); if (n === t) break; t = n; }
  for (let i = 0; i < 3; i++) { const n = t.replace(APP_LEAD_RE, '').trim(); if (n === t) break; t = n; }
  return t;
}
const words = (text) => String(text || '').trim().split(/\s+/).filter(Boolean).slice(0, POLICY.maxWords);

// "x dot com", "example.org": spoken domains are exact, so code reads them.
function spokenDomain(text) {
  const s = String(text || '');
  const m = /\b([a-z0-9][a-z0-9-]{0,40})\s+dot\s+(com|org|net|ai|io|dev|app|co|edu|gov)\b/i.exec(s);
  if (m) return 'https://' + m[1].toLowerCase() + '.' + m[2].toLowerCase();
  const d = /\b((?:[a-z0-9-]+\.)+(?:com|org|net|ai|io|dev|app|co|edu|gov))\b/i.exec(s);
  return d ? 'https://' + d[1].toLowerCase() : null;
}

// ---- dictation rule --------------------------------------------------------
// A clause that plainly opens with "type ..." is dictation, whatever follows:
// the words after the verb are the person's text, not a command. "Write" is the
// same unless it asks for something to be composed ("write an email").
const IT_DOWN = '(?:type|write)\\s+(?:this|that|these|those|it)\\s+(?:down|out|in|up)';
const TYPE_VERB = '(?:' + IT_DOWN + '|type(?:\\s+(?:out|in))?|write(?:\\s+(?:down|out))?|enter)';
const TYPE_OPEN = new RegExp('^' + POLITE + TYPE_VERB + '(?:\\s*[,.:;!?]+\\s*|\\s+)(.+)$', 'i');
const DICTATE_TYPE = new RegExp('^' + POLITE + 'type\\b(?!\\s+of\\b)', 'i');
const DICTATE_WRITE = new RegExp('^' + POLITE + 'write\\b', 'i');
const WRITE_IT_DOWN = new RegExp('^' + POLITE + 'write\\s+(?:(?:this|that|these|those|it)\\s+)?(?:down|out)\\b', 'i');
const COMPOSE = /^(?:(?:me|us|him|her|them|up|about|to|for)\\b|(?:an?|the|my|our|your|some|another)\s+\S)/i;

const LITERAL = /^(?:(?:hey kestrel|kestrel|please|can you|could you|zara|कृपया)[,\s]+)*(?:dictate|टाइप(?:\s+करो)?|लिखो|type(?!\s+of\b)(?:\s+(?:(?:this|that|these|those|it)\s+(?:down|out|in|up)|out|in|karo|करो))?)(?:[,:]\s*|\s+)([\s\S]+)$/i;
function literalDictation(clause) {
  return LITERAL.exec(String(clause || '').trim())?.[1] || null;
}
function typePayload(clause) {
  const literal = literalDictation(clause);
  if (literal) return literal;
  const m = TYPE_OPEN.exec(String(clause || '').trim());
  if (!m) return null;
  const text = tidy(m[1]);
  return text || null;
}

function plainDictation(clause) {
  if (literalDictation(clause)) return true;
  const text = String(clause || '').trim();
  const payload = typePayload(text);
  if (!payload) return false;
  if (DICTATE_TYPE.test(text)) return true;
  if (!DICTATE_WRITE.test(text)) return false;
  return WRITE_IT_DOWN.test(text) || !COMPOSE.test(payload);
}

// ---- rules scorer ----------------------------------------------------------
// Each rule gives an intent and a confidence. Confidence reflects how clearly
// the words match: 0.9+ exact phrases, ~0.85 clear verb phrases, 0.7 plain
// short commands (the bar for careful intents), 0.4-0.55 weak or partial
// guesses, 0 for no match.
const PRECISE = [
  [/^(?:please\s+)?(?:take|grab)\s+(?:a\s+)?screenshot(?:\s+of\s+(?:the\s+)?screen)?$/i, 'screenshot', 0.98],
  [/^(?:please\s+)?screenshot$/i, 'screenshot', 0.97],
  [/^(?:please\s+)?capture\s+(?:the\s+)?screen$/i, 'screenshot', 0.9],
  [/^(?:please\s+)?lock(?:\s+(?:the|my))?(?:\s+(?:computer|pc|screen|windows|laptop|workstation))?$/i, 'lock', 0.95],
  [/^(?:please\s+)?(?:turn\s+(?:the\s+)?volume\s+up|volume\s+up|louder|increase\s+(?:the\s+)?volume)$/i, 'volume_up', 0.94],
  [/^(?:please\s+)?(?:turn\s+(?:the\s+)?volume\s+down|volume\s+down|quieter|lower\s+(?:the\s+)?volume)$/i, 'volume_down', 0.94],
  [/^(?:please\s+)?(?:mute|unmute)(?:\s+(?:the\s+)?(?:sound|audio|volume|speakers))?$/i, 'mute', 0.93],
  [/^(?:please\s+)?turn\s+(?:the\s+)?(?:sound|audio)\s+off$/i, 'mute', 0.86],
  [/^(?:please\s+)?(?:play|pause|resume|play\s+or\s+pause)(?:\s+(?:the\s+)?(?:music|media|video|song|playback))?$/i, 'play_pause', 0.86],
  [/^(?:please\s+)?snap(?:\s+(?:the|this))?(?:\s+window)?\s*(?:to\s+the\s+)?left(?:\s+(?:half|side))?$/i, 'snap_left', 0.93],
  [/^(?:please\s+)?snap(?:\s+(?:the|this))?(?:\s+window)?\s*(?:to\s+the\s+)?right(?:\s+(?:half|side))?$/i, 'snap_right', 0.93],
  [/^(?:please\s+)?(?:move|send)\s+(?:the|this)\s+window\s+(?:to\s+the\s+)?left(?:\s+(?:half|side))?$/i, 'snap_left', 0.9],
  [/^(?:please\s+)?(?:move|send)\s+(?:the|this)\s+window\s+(?:to\s+the\s+)?right(?:\s+(?:half|side))?$/i, 'snap_right', 0.9],
  [/^(?:please\s+)?maximi[sz]e(?:\s+(?:the|this))?(?:\s+window|\s+it)?$/i, 'maximize', 0.92],
  [/^(?:please\s+)?minimi[sz]e(?:\s+(?:the|this))?(?:\s+window|\s+it)?$/i, 'minimize', 0.92],
  // Careful intents: a plain phrase is exactly on the 0.7 bar.
  [/^(?:please\s+)?(?:open|make|create)?\s*(?:a\s+)?new(?:\s+empty)?(?:\s+browser)?\s+tab$/i, 'new_tab', 0.7],
  [/^(?:please\s+)?close(?:\s+(?:this|the|my|the\s+current))?(?:\s+browser)?\s+(?:tab|document)$/i, 'close_tab', 0.7],
  [/^(?:please\s+)?(?:go\s+to|switch\s+to)?\s*(?:the\s+)?next\s+tab$/i, 'next_tab', 0.7],
  [/^(?:please\s+)?(?:(?:create|make|start|add)\s+)?(?:a\s+)?new\s+(?:note|document|file|window|item)$/i, 'new_item', 0.7],
];

const FOLDER_FULL = new RegExp('^' + POLITE + '(?:open|show|go to|pull up|bring up)\\s+(?:me\\s+)?(?:(?:my|the)\\s+)?(downloads?|documents?|desktop|pictures?|photos|music|videos?)\\s+(?:folder|directory)$', 'i');
const FOLDER_BARE = new RegExp('^' + POLITE + '(?:open|show)\\s+(?:me\\s+)?(?:(?:my|the)\\s+)?(downloads|documents)$', 'i');

function assess(raw, opts = {}) {
  const clause = String(raw || '').trim();
  const a = { intent: 'none', confidence: 0, addressed: 1 };
  if (!clause) return a;

  // Speech aimed at another person is not for the assistant.
  if (/^(?:hey\s+|ok\s+|okay\s+)?(?:mom|mum|dad|honey|babe|dude|bro|guys|everyone)\b[,\s]/i.test(clause)
    || /\b(?:tell|ask|remind)\s+(?:him|her|them|mom|dad)\b/i.test(clause)
    || /^(?:sorry|love you|haha)/i.test(clause)) {
    a.addressed = 0.2;
  }

  // Drop a polite opening ("can you", "please" ...) for the phrase rules.
  const t0 = tidy(clause);
  const lead = new RegExp('^' + POLITE, 'i').exec(t0);
  const base = tidy(lead ? t0.slice(lead[0].length) : t0) || t0;

  let m;
  // Folder asks first: "open downloads" must not become an app launch.
  if ((m = FOLDER_FULL.exec(base) || FOLDER_BARE.exec(base))) {
    return { ...a, intent: 'open_folder', confidence: 0.95, folder: FOLDERS[m[1].toLowerCase()] };
  }

  // Text payloads: the verb and its place prefix are cut off, the rest is text.
  const typed = typePayload(clause);
  if (typed && plainDictation(clause)) return { ...a, intent: 'type_text', confidence: 0.9, text: typed };

  if ((m = /^(?:search|look up|google)\s+(youtube|amazon|reddit|github|wikipedia|spotify|netflix)\s+for\s+(.+)$/i.exec(base))) {
    return { ...a, intent: 'web_search', confidence: 0.92, site: m[1].toLowerCase(), query: tidy(m[2]), text: tidy(m[2]) };
  }
  if ((m = /^(?:search(?:\s+the\s+web|\s+online)?(?:\s+for)?|google|look up)\s+(.+)$/i.exec(base))) {
    return { ...a, intent: 'web_search', confidence: 0.9, query: tidy(m[1]), text: tidy(m[1]) };
  }
  if ((m = /^(?:look for|find)\s+(.+)$/i.exec(base))) {
    return { ...a, intent: 'web_search', confidence: 0.5, query: tidy(m[1]), text: tidy(m[1]) };
  }

  if ((m = /^(?:add|make|take|write)\s+(?:a\s+|another\s+)?(?:quick\s+)?note(?:\s+(?:that|to|saying))?[:\s]+(.+)$/i.exec(base))
    || (m = /^(?:note down|remember that|remember)[:\s]+(.+)$/i.exec(base))) {
    return { ...a, intent: 'remember_note', confidence: 0.9, text: tidy(m[1]) };
  }

  if ((m = /^(?:what(?:'s| is) on my (?:plate|day|agenda|schedule)|what do i have (?:on |to do )?today|brief(?: me)?|my (?:priorities|agenda|day))$/i.exec(base))) {
    return { ...a, intent: 'brief', confidence: 0.88 };
  }

  if ((m = /^(?:run|replay|repeat|do)(?:\s+my)?\s+routine(?:\s+(?:called|named)\s+(.+))?$/i.exec(base))
    || (m = /^(?:run|replay|repeat)\s+(?:my\s+)?workflow(?:\s+(?:called|named)\s+(.+))?$/i.exec(base))
    || (m = /^(?:do\s+)?that\s+again$/i.exec(base))) {
    return { ...a, intent: 'run_routine', confidence: 0.88, name: m[1] ? tidy(m[1]) : '' };
  }

  for (const [re, intent, conf] of PRECISE) {
    if (re.test(base)) return { ...a, intent, confidence: conf };
  }

  // Check if clause matches a tool definition
  const toolName = checkToolMatch(base);
  if (toolName) {
    const def = getToolDefinition(toolName);
    if (def) {
      const conf = 0.92; // tools are highly confident when matched
      return { ...a, intent: toolName, confidence: conf };
    }
  }

  // Hindi / Hinglish app open phrasing: "क्रोम खोलो", "chrome kholo", "whatsapp open karo"
  if ((m = /^(.+?)\s+(?:खोलो|खोल\s+दो|चलाओ|ओपन\s+करो|kholo|khol\s+do|open\s+karo|open\s+kar\s+do)$/i.exec(base))) {
    const target = tidy(m[1]).toLowerCase().replace(/\s+app$|\s+ऐप$/, '');
    if (SITES[target]) return { ...a, intent: 'open_site', confidence: 0.92, site: target, url: SITES[target], targetConfidence: 1 };
    if (APPS[target]) return { ...a, intent: 'open_app', confidence: 0.92, app: { key: target, name: APPS[target] }, targetConfidence: 1 };
  }

  // Sites before apps: "open youtube" is a site, "open notepad" is an app.
  if ((m = /^(?:open(?:\s+up)?|launch|start|switch\s+to|pull\s+up|fire\s+up|bring\s+up|go\s+to|visit|show\s+me)\s+(.+)$/i.exec(base))) {
    const target = tidy(m[1]).toLowerCase().replace(/\s+website$|\s+site$/, '');
    if (SITES[target]) return { ...a, intent: 'open_site', confidence: 0.92, site: target, url: SITES[target], targetConfidence: 1 };
    const dom = spokenDomain(m[1]);
    if (dom) return { ...a, intent: 'open_site', confidence: 0.9, url: dom, targetConfidence: 1 };
    if (!/\bhttps?:|\//.test(target)) {
      const appKey = cleanAppTarget(m[1]);
      if (APPS[appKey]) return { ...a, intent: 'open_app', confidence: 0.9, app: { key: appKey, name: APPS[appKey] }, targetConfidence: 1 };
      if (opts.appResolver && typeof opts.appResolver === 'function') {
        let resolved = null;
        try { resolved = opts.appResolver(appKey); } catch { resolved = null; }
        if (resolved) return { ...a, intent: 'open_app', confidence: 0.9, app: { key: appKey, name: resolved }, targetConfidence: 0.85 };
      }
      if (/^[a-z][a-z0-9 ._-]{1,40}$/.test(appKey)) return { ...a, intent: 'open_app', confidence: 0.52, app: null, targetConfidence: 0 };
    }
  }

  // Weak guesses that stay below the bar on purpose.
  if (/^(?:i\s+)?insert\b/i.test(base)) return { ...a, intent: 'new_item', confidence: 0.5 };
  if (/\b(?:volume|sound)\s+(?:up|down)\b/i.test(clause)) {
    return { ...a, intent: /down\b/i.test(clause) ? 'volume_down' : 'volume_up', confidence: 0.6 };
  }
  if (/^(?:new|close|next|open)\s+(?:a\s+)?(?:new\s+|the\s+)?(?:tab|note|document)\b/i.test(base)) {
    return { ...a, intent: 'none', confidence: 0.3 };
  }
  return a;
}

// Check if a clause matches one of the model tool definitions.
function checkToolMatch(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return null;

  // look_at_screen: "look at screen", "what am i looking at", "inspect screen"
  if (/look.at.screen|inspect.screen|what.am.i.looking.at|screen.content/i.test(s)) return 'look_at_screen';

  // open_app is resolved by the app/site rule below (so the app name is always captured).

  // get_time: "what time", "current time", "get time"
  if (/what.time|current.time|get.time|time.now|tell.me.the.time/i.test(s)) return 'get_time';

  // create_reminder: "remind me", "set a reminder", "alarm for"
  if (/remind.me|set.a.reminder|alarm.for|reminder.for/i.test(s)) return 'create_reminder';

  // get_clipboard: "get clipboard", "clipboard content"
  if (/get.clipboard|clipboard.content|what.on.clipboard/i.test(s)) return 'get_clipboard';

  // send_text: "send text", "type this", "type that"
  if (/send.text|type.this|type.that|write.this/i.test(s)) return 'send_text';

  // take_screenshot: "screenshot", "take screenshot"
  if (/screenshot|take.screenshot/i.test(s)) return 'take_screenshot';

  // set_reminder: "set reminder", "alarm at"
  if (/set.reminder|alarm.at|notify.me/i.test(s)) return 'set_reminder';

  return null;
}

const round = (n) => Math.round(Number(n || 0) * 1000) / 1000;
const hasTextPrefix = (intent, clause) => {
  const t = String(clause || '').trim();
  if (intent === 'type_text') return new RegExp('^' + POLITE + TYPE_VERB + '\\b', 'i').test(t);
  if (intent === 'web_search') return new RegExp('^' + POLITE + '(?:search|google|look up)\\b', 'i').test(t);
  if (intent === 'remember_note') return new RegExp('^' + POLITE + '(?:add\\s+(?:a\\s+)?note|make\\s+a\\s+note|take\\s+a\\s+note|remember|note\\s+down)\\b', 'i').test(t);
  return false;
};

// ---- confidence policy -----------------------------------------------------
// Pure decision from a clause and an assessment:
//   assessment = { intent, confidence, addressed?, app?, site?, folder?, url?,
//                  text?, query?, name?, targetConfidence? }
// Returns { clause, intent, confidence, addressed, fire, brain, drop, reason,
//           final, ...target fields }.
//   fire  -> carry out the intent (or report that this build cannot carry it out)
//   brain -> unsure, but the words are a real request for the thinking model
//   drop  -> aimed at someone else: neither act nor send to the model
function decide(clause, assessment, { final = true, keyed = true } = {}) {
  const a = assessment || {};
  let name = a.intent || 'none';
  let conf = Number(a.confidence || 0);
  let addressed = typeof a.addressed === 'number' ? a.addressed : 1;

  // Keyed dictation: "type, I just built an app" is typed words, whatever the
  // scorer guessed. Open-mic speech keeps the scorer's answer.
  let dictated = null;
  if (final && keyed && plainDictation(clause)) { name = 'type_text'; conf = Math.max(conf, POLICY.finalIntent); addressed = 1; dictated = typePayload(clause); }

  const out = {
    clause: String(clause || ''), words: words(clause).length, intent: name, confidence: round(conf), addressed: round(addressed),
    fire: false, brain: false, drop: false, reason: '', final: !!final,
  };

  if (!String(clause || '').trim()) { out.intent = 'none'; out.confidence = 0; out.reason = 'empty'; return out; }

  // Words meant for someone else are never acted on and never sent on.
  if (final && addressed < POLICY.addressedMin) { out.reason = 'not_addressed'; out.drop = true; return out; }

  if (!final) {
    if (!POLICY.earlyIntents.has(name)) { out.reason = 'not_early_intent'; return out; }
    if (conf < POLICY.earlyIntent) { out.reason = 'below_early_threshold'; return out; }
  } else if (CAREFUL.has(name)) {
    const question = ASK_WORDS.test(clause) || /\?\s*$/.test(String(clause || ''));
    if (conf < POLICY.carefulMin || question) {
      out.reason = question ? 'careful_question' : 'careful_low_confidence';
      out.brain = conf >= POLICY.brainBelow && addressed >= POLICY.brainAddressedMin;
      return out;
    }
  } else if (conf < POLICY.finalIntent) {
    const rescued = TEXT_INTENTS.has(name) && conf >= POLICY.brainBelow && hasTextPrefix(name, clause);
    if (!rescued) {
      out.reason = 'below_final_threshold';
      // Below brainBelow the words are not worth the thinking model's time.
      out.brain = conf >= POLICY.brainBelow && out.words >= 4 && addressed >= POLICY.brainAddressedMin;
      return out;
    }
    out.rescued = true;
  }

  if (name === 'none') { out.reason = 'none'; return out; }

  const targetMin = final ? POLICY.finalTarget : POLICY.earlyTarget;
  const targetConf = a.targetConfidence === undefined ? 1 : Number(a.targetConfidence);

  if (name === 'open_app') {
    if (!a.app) {
      out.reason = 'unknown_app';
      out.brain = !!final && addressed >= POLICY.brainAddressedMin && out.words >= 4;
      return out;
    }
    if (targetConf < targetMin) { out.reason = 'low_target_confidence'; return out; }
    return { ...out, fire: true, app: a.app, label: a.app.name, targetConfidence: round(targetConf) };
  }
  if (name === 'open_site') {
    if (a.url) return { ...out, fire: true, site: a.site || '', url: a.url, label: a.site || a.url.replace(/^https:\/\//, '') };
    if (a.site && SITES[a.site] && targetConf >= targetMin) return { ...out, fire: true, site: a.site, url: SITES[a.site], label: a.site, targetConfidence: round(targetConf) };
    out.reason = 'no_target';
    out.brain = !!final && addressed >= POLICY.brainAddressedMin && out.words >= 4;
    return out;
  }
  if (name === 'open_folder') {
    if (!a.folder || !FOLDERS[a.folder]) { out.reason = 'no_target'; out.brain = addressed >= POLICY.brainAddressedMin; return out; }
    return { ...out, fire: true, folder: a.folder, label: 'Open ' + a.folder };
  }
  if (TEXT_INTENTS.has(name)) {
    const text = String(a.text || (name === 'type_text' ? (dictated || typePayload(clause)) : '') || '').trim();
    if (!text) {
      out.reason = 'no_text';
      out.brain = name !== 'type_text' && addressed >= POLICY.brainAddressedMin;
      return out;
    }
    if (name === 'web_search' && a.site && SITE_SEARCH[a.site]) {
      return { ...out, fire: true, text, site: a.site, query: a.query || text, url: SITE_SEARCH[a.site] + encodeURIComponent(a.query || text), label: 'Search ' + a.site + ': ' + text };
    }
    return { ...out, fire: true, text, query: name === 'web_search' ? (a.query || text) : undefined, label: (name === 'web_search' ? 'Search: ' : name === 'type_text' ? 'Type: ' : 'Note: ') + text.slice(0, 32) };
  }
  if (name === 'run_routine') {
    return { ...out, fire: true, name: String(a.name || '').trim(), label: 'Run routine' };
  }
  if (name === 'guide' || name === 'ask') { out.reason = 'needs_model'; out.brain = addressed >= POLICY.brainAddressedMin; return out; }
  return { ...out, fire: true, label: name.replace(/_/g, ' ') };
}

// Score a clause with the rules and apply the confidence policy.
// Supports `final` (false for half-sentence early clauses) and `keyed`
// (true for typed/PTT dictation rescue, false for open-mic speech).
function routeTypedIntent(raw, { final = true, keyed = true, appResolver = null } = {}) {
  const clause = String(raw || '').trim();
  const a = assess(clause, { appResolver });
  const d = decide(clause, a, { final: !!final, keyed: !!keyed });
  d.model = 'rules';
  return d;
}

// Convenience wrapper delegating voice input through routeTypedIntent.
function routeVoiceIntent(raw, { final = true, openMic = true, appResolver = null } = {}) {
  const d = routeTypedIntent(raw, { final: !!final, keyed: !openMic, appResolver });
  d.source = 'voice';
  d.openMic = !!openMic;
  return d;
}

// ---- execution -------------------------------------------------------------
// `system` must provide: openUrl(url), openApp(name), screenshot(), systemAction(kind),
// openFolder(folder), brief(), runRoutine(name), remember(text).
async function executeIntent(d, system, ctx = {}) {
  if (!d || !d.fire) return { ok: false, executed: false, intent: d && d.intent, error: 'not a fired intent', message: 'No action was taken.' };
  const base = { intent: d.intent, confidence: d.confidence, label: d.label || d.intent };
  if (!SUPPORTED.has(d.intent)) {
    if (AUTOMATION_INTENTS.has(d.intent) && system && system.hands && typeof system.hands.execute === 'function') {
      try {
        let op;
        if (d.intent === 'type_text') op = { op: 'keys.text', text: d.text };
        else if (system.platform === 'darwin' && MAC_AUTOMATION_OPS[d.intent]) op = MAC_AUTOMATION_OPS[d.intent];
        else op = AUTOMATION_OPS[d.intent];
        if (!op) throw new Error('No automation mapping for ' + d.intent);
        const res = await system.hands.execute(op, { signal: ctx.signal });
        if (!res.ok) return { ...base, ok: false, executed: false, refused: !!res.refused, reason: res.reason, message: res.error || 'Refused.' };
        return { ...base, ok: true, executed: true, supported: true, verified: res.verified !== false, message: 'Done: ' + d.intent.replace(/_/g, ' ') + '.' };
      } catch (e) {
        return { ...base, ok: false, executed: false, error: String((e && e.message) || e), message: 'Action failed: ' + ((e && e.message) || e) };
      }
    }
    return { ...base, ok: false, executed: false, supported: false,
      message: 'I recognised "' + d.intent.replace(/_/g, ' ') + '" (confidence ' + d.confidence.toFixed(2) + '), but this build has no keyboard or window automation yet. Nothing was done.' };
  }
  try {
    switch (d.intent) {
      case 'open_app': {
        if (!system.openApp) throw new Error('opening applications is not available');
        const res = await system.openApp(d.app.name);
        if (res && res.cancelled) return { ...base, ok: false, cancelled: true, executed: false, verified: false, reason: res.reason, message: res.error || 'Cancelled.' };
        if (res && res.ok === false) return { ...base, ok: false, executed: false, verified: false, error: res.error || res.message || 'Could not open app', message: res.message || res.error || ('Could not open ' + d.app.name + '.') };
        return { ...base, ok: true, executed: true, verified: res && res.verified !== undefined ? !!res.verified : true, message: (res && res.message) || ('Opened ' + d.app.name + '.') };
      }
      case 'open_site': {
        if (!system.openUrl) throw new Error('opening URLs is not available');
        const res = await system.openUrl(d.url);
        if (res && res.cancelled) return { ...base, ok: false, cancelled: true, executed: false, message: res.error || 'Cancelled.' };
        return { ...base, ok: (res && res.ok !== false), executed: true, verified: res && res.verified !== undefined ? !!res.verified : undefined, url: d.url, message: (res && res.message) || ('Opened ' + d.url + '.'), error: res && res.ok === false ? (res.error || 'Could not open URL') : undefined };
      }
      case 'web_search': {
        if (!system.openUrl) throw new Error('opening URLs is not available');
        const url = d.url || ('https://www.google.com/search?q=' + encodeURIComponent(d.query || d.text || ''));
        const res = await system.openUrl(url);
        return { ...base, ok: (res && res.ok !== false), executed: true, verified: res && res.verified !== undefined ? !!res.verified : undefined, url, message: (res && res.message) || ('Searching for "' + (d.query || d.text) + '".'), error: res && res.ok === false ? (res.error || 'Could not open search') : undefined };
      }
      case 'screenshot': {
        if (!system.screenshot) throw new Error('screenshots are not available');
        const file = await system.screenshot();
        return { ...base, ok: true, executed: true, file, message: file ? 'Saved screenshot ' + file : 'Screenshot taken.' };
      }
      case 'volume_up': case 'volume_down': case 'mute': case 'lock': {
        if (!system.systemAction) throw new Error('system actions are not available');
        await system.systemAction(d.intent);
        const msg = { volume_up: 'Volume up.', volume_down: 'Volume down.', mute: 'Sound muted or unmuted.', lock: 'Computer locked.' }[d.intent];
        return { ...base, ok: true, executed: true, message: msg };
      }
      case 'open_folder': {
        if (!system.openFolder) throw new Error('opening folders is not available');
        const res = await system.openFolder(d.folder);
        if (res && res.cancelled) return { ...base, ok: false, cancelled: true, executed: false, message: res.error || 'Cancelled.' };
        if (res && res.ok === false) return { ...base, ok: false, executed: false, error: res.error, message: res.error || ('Could not open the ' + d.folder + ' folder.') };
        return { ...base, ok: true, executed: true, verified: res && res.verified !== undefined ? !!res.verified : undefined, folder: d.folder, message: (res && res.message) || ('Opened the ' + d.folder + ' folder.') };
      }
      case 'brief': {
        if (!system.brief) throw new Error('the brief is not available');
        const text = await system.brief();
        return { ...base, ok: true, executed: true, text, message: String(text || '') };
      }
      case 'run_routine': {
        if (!system.runRoutine) throw new Error('routines are not available');
        const r = await system.runRoutine(d.name || '');
        return { ...base, ok: !!(r && r.ok), executed: true, detail: r, message: String((r && r.message) || 'Routine finished.') };
      }
      case 'remember_note': {
        if (!system.remember) throw new Error('notes are not available');
        await system.remember(d.text);
        return { ...base, ok: true, executed: true, note: d.text, message: 'Saved note: ' + d.text.slice(0, 80) };
      }
      case 'look_at_screen': {
        if (!system.lookAtScreen) throw new Error('screen analysis is not available');
        const result = await system.lookAtScreen(d.focus);
        return { ...base, ok: true, executed: true, toolResult: result, message: 'Screen analyzed.' };
      }
      case 'get_time': {
        if (!system.getTime) throw new Error('time service is not available');
        const result = await system.getTime(d.timezone);
        return { ...base, ok: true, executed: true, result, message: result.formatted };
      }
      case 'create_reminder': {
        if (!system.createReminder) throw new Error('reminder service is not available');
        const result = await system.createReminder(d.message, d.minutesFromNow, d.atTime, d.when);
        return { ...base, ok: true, executed: true, result, message: 'Reminder set.' };
      }
      case 'get_clipboard': {
        if (!system.getClipboard) throw new Error('clipboard service is not available');
        const result = await system.getClipboard(d.format);
        return { ...base, ok: true, executed: true, result, message: 'Clipboard retrieved.' };
      }
      case 'send_text': {
        if (!system.sendText) throw new Error('text input is not available');
        await system.sendText(d.text);
        return { ...base, ok: true, executed: true, message: 'Text sent.' };
      }
      case 'take_screenshot': {
        if (!system.takeScreenshot) throw new Error('screenshot service is not available');
        const result = await system.takeScreenshot(d.region, d.filename);
        return { ...base, ok: true, executed: true, result, message: 'Screenshot taken.' };
      }
      case 'set_reminder': {
        if (!system.setReminder) throw new Error('reminder service is not available');
        const result = await system.setReminder(d.message, d.minutesFromNow, d.atTime);
        return { ...base, ok: true, executed: true, result, message: 'Reminder set.' };
      }
      default:
        return { ...base, ok: false, executed: false, error: 'no executor for ' + d.intent, message: 'Nothing was done.' };
    }
  } catch (e) {
    const error = String((e && e.message) || e);
    return { ...base, ok: false, executed: false, error, message: 'Action failed: ' + error };
  }
}

module.exports = {
  INTENTS, SITES, SITE_SEARCH, APPS, FOLDERS, POLICY, CAREFUL, TEXT_INTENTS, SUPPORTED, ASK_WORDS,
  AUTOMATION_INTENTS, AUTOMATION_OPS, MAC_AUTOMATION_OPS, splitClauses,
  assess, decide, routeTypedIntent, routeVoiceIntent, executeIntent, plainDictation, literalDictation, typePayload, spokenDomain, words,
};
