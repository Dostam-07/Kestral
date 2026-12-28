'use strict';
// Encrypted JSON settings store. Uses Electron safeStorage (DPAPI on Windows,
// Keychain on macOS, libsecret/keyring on Linux) with a plaintext fallback only
// where no OS encryption exists.
const fs = require('fs');
const path = require('path');
const { DEFAULT_WAKE_WORDS, DEFAULT_MOUSE_WIGGLE, migrateLegacyWakeWords } = require('./wake-engine');
const { recommendedModel } = require('./voice');
const { DEFAULT_OVERLAY_STYLE, normalizeOverlayStyle } = require('./overlay-style');

const DEFAULT_MODELS = {
  openai: { fast: 'gpt-4o-mini', smart: 'gpt-4o' },
  anthropic: { fast: 'claude-haiku-4-5', smart: 'claude-sonnet-4-5' },
  gemini: { fast: 'gemini-2.5-flash', smart: 'gemini-2.5-pro' },
  nvidia: { fast: 'meta/llama-3.3-70b-instruct', smart: 'meta/llama-3.3-70b-instruct' }
};

const DEFAULT_SHORTCUTS = {
  assist: 'CommandOrControl+Return',
  ptt: 'CommandOrControl+Shift+Space',
  wake: 'CommandOrControl+Shift+D',
  mute: 'CommandOrControl+Shift+M',
  capture: 'CommandOrControl+Shift+T',
  toggle: 'CommandOrControl+Shift+K',
  panic: 'CommandOrControl+Shift+Escape',
  perch: 'CommandOrControl+Alt+Space'
};

// Older builds stored both disabled defaults with no preference marker.
// Version 2 switches live speech-to-speech on by default; it falls back to local
// Whisper automatically when no key supports it.
function upgradeVoice(loaded) {
  if (!loaded) return false;
  let changed = false;
  if (!loaded.voiceDefaultsVersion) {
    if (loaded.tts?.enabled === false && loaded.alwaysOn?.enabled === false &&
        !loaded.alwaysOn.muted && loaded.voice?.enabled !== false) {
      loaded.tts.enabled = true;
      loaded.alwaysOn.enabled = true;
    }
    loaded.voiceDefaultsVersion = 1;
    changed = true;
  }
  if (loaded.voiceDefaultsVersion < 2) {
    loaded.voice = { ...(loaded.voice || {}), realtimeAutoConnect: true };
    loaded.voiceDefaultsVersion = 2;
    changed = true;
  }
  return changed;
}

const DEFAULTS = {
  voiceDefaultsVersion: 2,
  provider: 'gemini',
  smart: false,
  providers: {},
  voice: { enabled: true, pttEnabled: true, model: recommendedModel(), language: 'auto', python: '', modelDir: '', resident: true, realtimeProvider: 'auto', realtimeAutoConnect: true, realtimeScreen: false },
  tts: { enabled: true, voice: '', rate: 1.0, preferGender: 'female', transliterateHinglish: true },
  alwaysOn: {
    enabled: true,
    muted: false,
    wakeWords: DEFAULT_WAKE_WORDS.slice(),
    greeting: 'At your service, master.',
    continuous: false,
    followUpTimeoutSec: 45,
    mouseWiggle: { ...DEFAULT_MOUSE_WIGGLE },
    autoSpecialist: true,
    webSearchEnabled: true
  },
  uiLanguage: 'en',
  replyLanguage: 'auto',
  modelMode: 'auto',
  manualProvider: '', manualModel: '',
  autoFallback: true,
  spendingLimitUsd: 0,
  quotaWarningPct: 15,
  keyExpiry: { enabled: true, warningDays: [14, 7, 1], checkIntervalMin: 60, localKeyTtlDays: 0, hookTokenTtlDays: 0 },
  contextBudget: 6000,
  maxDbBytes: 512 * 1024 * 1024,
  llmSummaryEnabled: true,
  capabilityOverrides: {},
  pricingOverrides: {},
  apiKeys: { openai: '', anthropic: '', gemini: '', nvidia: '' },
  models: DEFAULT_MODELS,
  shortcuts: DEFAULT_SHORTCUTS,
  overlay: { corner: 'br', clickThrough: false, pos: null },
  overlayStyle: { ...DEFAULT_OVERLAY_STYLE },
  perch: {
    enabled: true,
    displayId: null,
    tabs: ['today', 'clipboard', 'shelf', 'meetings', 'media', 'tools'],
    hiddenTabs: [],
    clipboard: { enabled: false, consent: false, paused: false, retentionDays: 7, maxItems: 500, exclusions: [] },
    meetings: { cloudTranscription: false, cloudSummary: false, language: 'auto', alerts: [10, 1] },
    teleprompter: { speed: 40, fontSize: 28, mirror: false },
    keepAwake: false
  },
  guideStyle: 'rope',
  independentCursor: false,
  actionSpeed: 'balanced',
  customInstructions: '',
  automation: { enabled: false, idleGuard: true, slowTypingDelayMs: 18 },
  sensitiveGuard: true,
  proactive: true,
  proactiveQuietHours: { start: 22, end: 8 },
  sounds: true,
  diary: true,
  examMode: false,
  focus: { enabled: false, blockedApps: ['discord', 'slack', 'youtube', 'netflix', 'twitter', 'reddit'] },
  autostart: false,
  autoExtractMemory: false,
  watchFolder: '',
  tourCompleted: false,
  userName: '',
  persistTranscripts: true,
  saveAudio: false
};

const RETIRED_MODELS = {
  anthropic: { 'claude-3-5-haiku-latest': 'claude-haiku-4-5', 'claude-3-5-sonnet-latest': 'claude-sonnet-4-5', 'claude-sonnet-5': 'claude-sonnet-4-5' },
  nvidia: {
    'meta/llama-3.2-11b-vision-instruct': 'meta/llama-3.3-70b-instruct',
    'meta/llama-3.2-90b-vision-instruct': 'meta/llama-3.3-70b-instruct'
  }
};

function deepMerge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(over || {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], over[k]);
    } else {
      out[k] = over[k];
    }
  }
  return out;
}

function retireDeadModels(settings) {
  let changed = false;
  for (const provider of Object.keys(RETIRED_MODELS)) {
    const tiers = settings.models && settings.models[provider];
    if (!tiers) continue;
    for (const tier of ['fast', 'smart']) {
      const replacement = RETIRED_MODELS[provider][tiers[tier]];
      if (replacement) { tiers[tier] = replacement; changed = true; }
    }
  }
  return changed;
}

function createStore({ userData, safeStorage, filename = 'settings.json' }) {
  fs.mkdirSync(userData, { recursive: true });
  const file = path.join(userData, filename);
  const legacyFile = path.join(userData, 'companion-settings.json');
  // One-time migration from legacy settings filename when new file doesn't exist.
  if (filename === 'settings.json' && !fs.existsSync(file) && fs.existsSync(legacyFile)) {
    try { fs.copyFileSync(legacyFile, file); } catch { /* ignore */ }
  }
  const hasAsyncApi = !!(safeStorage && typeof safeStorage.isAsyncEncryptionAvailable === 'function');
  let asyncAvailable = false;
  let lastAsyncEncrypted = null;
  let pendingAsyncSave = Promise.resolve();
  const canEncrypt = () => hasAsyncApi ? asyncAvailable : !!(safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable());
  let state = 'new';
  let lastError = '';
  let data = null;

  async function init() {
    if (!hasAsyncApi) { ensure(); return get(); }
    try { asyncAvailable = await safeStorage.isAsyncEncryptionAvailable(); } catch { asyncAvailable = false; }
    if (!fs.existsSync(file)) {
      state = 'new';
      data = deepMerge(DEFAULTS, {});
      return data;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('settings root must be an object');
      let loaded = raw;
      let rotate=false;
      if (raw.encrypted && typeof raw.payload === 'string') {
        if (!asyncAvailable) throw new Error('settings are encrypted but no OS encryption is available');
        const buf = Buffer.from(raw.payload, 'base64');
        const dec = await safeStorage.decryptStringAsync(buf);
        rotate=dec?.shouldReEncrypt===true;
        loaded = JSON.parse(typeof dec==='string'?dec:dec.result);
        if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) throw new Error('decrypted settings root must be an object');
      }
      state = 'ok';
      const upgraded = upgradeVoice(loaded);
      data = deepMerge(DEFAULTS, loaded);
      let changed = retireDeadModels(data) || upgraded;
      if (migrateLegacyProviders(data)) changed = true;
      if (migrateWakeSettings(data)) changed = true;
      if (changed || rotate) await saveAsync();
      return data;
    } catch (e) {
      state = 'failed';
      lastError = e instanceof SyntaxError ? 'not valid JSON' : String((e && e.message) || e);
      data = deepMerge(DEFAULTS, {});
      retireDeadModels(data);
      return data;
    }
  }

  async function saveAsync() {
    const payload = JSON.stringify(data || deepMerge(DEFAULTS, {}));
    const tmp = file + '.' + process.pid + '.tmp';
    let out;
    if (hasAsyncApi && asyncAvailable) {
      const encBuf = await safeStorage.encryptStringAsync(payload);
      lastAsyncEncrypted = encBuf.toString('base64');
      out = { encrypted: true, payload: lastAsyncEncrypted };
    } else if (!hasAsyncApi && canEncrypt()) {
      out = { encrypted: true, payload: safeStorage.encryptString(payload).toString('base64') };
    } else {
      out = { encrypted: false, ...JSON.parse(payload) };
    }
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, file);
    state = 'ok';
    lastError = '';
  }

  function read() {
    if (!fs.existsSync(file)) { state = 'new'; return null; }
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('settings root must be an object');
      }
      if (raw.encrypted && typeof raw.payload === 'string') {
        if (!canEncrypt()) throw new Error('settings are encrypted but no OS encryption is available');
        const buf = Buffer.from(raw.payload, 'base64');
        const decrypted = JSON.parse(safeStorage.decryptString(buf));
        if (!decrypted || typeof decrypted !== 'object' || Array.isArray(decrypted)) {
          throw new Error('decrypted settings root must be an object');
        }
        state = 'ok';
        return decrypted;
      }
      state = 'ok';
      return raw;
    } catch (e) {
      state = 'failed';
      lastError = e instanceof SyntaxError ? 'not valid JSON' : String((e && e.message) || e);
      return null;
    }
  }

  function migrateLegacyProviders(s) {
    if (s.providers && Object.keys(s.providers).length) return false;
    const out = {};
    const all = new Set([...Object.keys(s.apiKeys || {}), ...Object.keys(s.models || {})]);
    for (const id of all) {
      const key = (s.apiKeys || {})[id] || '';
      const tiers = (s.models || {})[id] || {};
      if (!key) continue;
      out[id] = { apiKey: key, baseUrl: '', model: tiers[(s.smart ? 'smart' : 'fast')] || tiers.smart || '', enabled: true };
    }
    if (!Object.keys(out).length) return false;
    s.providers = out;
    return true;
  }

  function migrateWakeSettings(s) {
    if (!s.alwaysOn || typeof s.alwaysOn !== 'object') {
      s.alwaysOn = deepMerge(DEFAULTS.alwaysOn, {});
      return true;
    }
    const mig = migrateLegacyWakeWords(s.alwaysOn.wakeWords);
    let changed = mig.changed;
    s.alwaysOn.wakeWords = mig.wakeWords;
    if (!s.alwaysOn.mouseWiggle || typeof s.alwaysOn.mouseWiggle !== 'object') {
      s.alwaysOn.mouseWiggle = { ...DEFAULT_MOUSE_WIGGLE };
      changed = true;
    } else {
      const sens = Math.max(1, Math.min(10, Math.round(Number(s.alwaysOn.mouseWiggle.sensitivity) || DEFAULT_MOUSE_WIGGLE.sensitivity)));
      if (sens !== s.alwaysOn.mouseWiggle.sensitivity) { s.alwaysOn.mouseWiggle.sensitivity = sens; changed = true; }
      if (typeof s.alwaysOn.mouseWiggle.enabled !== 'boolean') { s.alwaysOn.mouseWiggle.enabled = true; changed = true; }
    }
    return changed;
  }

  function ensure() {
    if (data) return data;
    const loaded = read();
    const upgraded = upgradeVoice(loaded);
    data = deepMerge(DEFAULTS, loaded || {});
    // Only auto-save migrations when the file loaded cleanly (never overwrite a corrupt file on startup).
    if (state !== 'failed') {
      let changed = retireDeadModels(data) || upgraded;
      if (migrateLegacyProviders(data)) changed = true;
      if (migrateWakeSettings(data)) changed = true;
      if (changed && state === 'ok') save();
    } else {
      retireDeadModels(data);
      migrateWakeSettings(data);
    }
    return data;
  }

  function save() {
    if(state==='failed' && fs.existsSync(file)){
      // Never overwrite an earlier recovery copy.
      const backup=file+'.recovery';
      const dest=fs.existsSync(backup)?backup+'-'+Date.now():backup;
      fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);
    }
    const payload = JSON.stringify(data);
    if (hasAsyncApi) {
      // Avoid Electron 45 sync safeStorage deprecation warnings by encrypting asynchronously.
      pendingAsyncSave = pendingAsyncSave.then(() => saveAsync()).catch(e => {
        state='failed';
        lastError='Settings save failed: '+e.message;
      });
      state = 'ok';
      lastError = '';
      return;
    }
    const out = canEncrypt()
      ? { encrypted: true, payload: safeStorage.encryptString(payload).toString('base64') }
      : { encrypted: false, ...JSON.parse(payload) };
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, file);
    state = 'ok';
    lastError = '';
  }

  function flush() { return pendingAsyncSave; }

  function get() { return ensure(); }

  function set(patch) {
    data = deepMerge(ensure(), patch || {});
    save();
    return data;
  }

  function publicSettings() {
    const s = ensure();
    const keys = {};
    for (const k of Object.keys(s.apiKeys || {})) keys[k] = s.apiKeys[k] ? 'set' : 'not set';
    const providers = {};
    for (const [id, p] of Object.entries(s.providers || {})) {
      providers[id] = {
        hasKey: !!p.apiKey,
        keyCount: (p.apiKey ? 1 : 0) + (Array.isArray(p.extraKeys) ? p.extraKeys.filter(Boolean).length : 0),
        keyHint: p.apiKey ? (String(p.apiKey).length > 6 ? '...' + String(p.apiKey).slice(-4) : 'set') : '',
        baseUrl: p.baseUrl || '', model: p.model || '', fallbackModels: Array.isArray(p.fallbackModels) ? p.fallbackModels : [],
        expiresAt: p.expiresAt || '',
        rotatedAt: p.rotatedAt || '',
        enabled: p.enabled !== false,
        status: (s.providerStatus || {})[id] || null
      };
    }
    return {
      provider: s.provider, smart: s.smart, models: s.models,
      shortcuts: { ...DEFAULT_SHORTCUTS, ...(s.shortcuts || {}) },
      keyState: keys, providers, modelMode: s.modelMode || 'auto',
      manualProvider: s.manualProvider || '', manualModel: s.manualModel || '',
      autoFallback: s.autoFallback !== false,
      spendingLimitUsd: Number(s.spendingLimitUsd) || 0,
      quotaWarningPct: Number(s.quotaWarningPct) || 15,
      keyExpiry: {
        enabled: !(s.keyExpiry && s.keyExpiry.enabled === false),
        warningDays: Array.isArray(s.keyExpiry && s.keyExpiry.warningDays) ? s.keyExpiry.warningDays : DEFAULTS.keyExpiry.warningDays.slice(),
        checkIntervalMin: Math.max(1, Number(s.keyExpiry && s.keyExpiry.checkIntervalMin) || 60),
        localKeyTtlDays: Math.max(0, Number(s.keyExpiry && s.keyExpiry.localKeyTtlDays) || 0),
        hookTokenTtlDays: Math.max(0, Number(s.keyExpiry && s.keyExpiry.hookTokenTtlDays) || 0)
      },
      contextBudget: Number(s.contextBudget) || 6000,
      maxDbBytes: Number(s.maxDbBytes) || DEFAULTS.maxDbBytes,
      llmSummaryEnabled: s.llmSummaryEnabled !== false,
      pricingOverrides: s.pricingOverrides || {},
      capabilityOverrides: s.capabilityOverrides || {},
      voice: {
        enabled: !(s.voice && s.voice.enabled === false),
        pttEnabled: !(s.voice && s.voice.pttEnabled === false),
        model: (s.voice && s.voice.model) || 'tiny',
        language: (s.voice && s.voice.language) || 'auto',
        python: (s.voice && s.voice.python) || '',
        modelDir: (s.voice && s.voice.modelDir) || '',
        resident: !(s.voice && s.voice.resident === false),
        realtimeProvider: (s.voice && s.voice.realtimeProvider) || 'auto',
        realtimeAutoConnect: !!(s.voice && s.voice.realtimeAutoConnect),
        realtimeScreen: !!(s.voice && s.voice.realtimeScreen)
      },
      tts: {
        enabled: !!(s.tts && s.tts.enabled),
        voice: (s.tts && s.tts.voice) || '',
        rate: Number(s.tts && s.tts.rate) || 1.0,
        preferGender: (s.tts && s.tts.preferGender) || 'female',
        transliterateHinglish: !(s.tts && s.tts.transliterateHinglish === false)
      },
      alwaysOn: {
        enabled: !!(s.alwaysOn && s.alwaysOn.enabled),
        muted: !!(s.alwaysOn && s.alwaysOn.muted),
        wakeWords: migrateLegacyWakeWords(s.alwaysOn && s.alwaysOn.wakeWords).wakeWords,
        greeting: (s.alwaysOn && s.alwaysOn.greeting) || DEFAULTS.alwaysOn.greeting,
        continuous: !!(s.alwaysOn && s.alwaysOn.continuous),
        followUpTimeoutSec: Number(s.alwaysOn && s.alwaysOn.followUpTimeoutSec) || 30,
        mouseWiggle: {
          enabled: !(s.alwaysOn && s.alwaysOn.mouseWiggle && s.alwaysOn.mouseWiggle.enabled === false),
          sensitivity: Math.max(1, Math.min(10, Math.round(Number(s.alwaysOn && s.alwaysOn.mouseWiggle && s.alwaysOn.mouseWiggle.sensitivity) || DEFAULT_MOUSE_WIGGLE.sensitivity)))
        },
        autoSpecialist: !(s.alwaysOn && s.alwaysOn.autoSpecialist === false),
        webSearchEnabled: !(s.alwaysOn && s.alwaysOn.webSearchEnabled === false)
      },
      uiLanguage: ['en', 'hi', 'hinglish'].includes(s.uiLanguage) ? s.uiLanguage : 'en',
      replyLanguage: ['auto', 'en', 'hi', 'hinglish'].includes(s.replyLanguage) ? s.replyLanguage : 'auto',
      overlay: { ...DEFAULTS.overlay, ...(s.overlay || {}) },
      overlayStyle: normalizeOverlayStyle(s.overlayStyle),
      perch: {
        ...DEFAULTS.perch, ...(s.perch || {}),
        clipboard: { ...DEFAULTS.perch.clipboard, ...((s.perch && s.perch.clipboard) || {}) },
        meetings: { ...DEFAULTS.perch.meetings, ...((s.perch && s.perch.meetings) || {}) },
        teleprompter: { ...DEFAULTS.perch.teleprompter, ...((s.perch && s.perch.teleprompter) || {}) },
        tabs: Array.isArray(s.perch && s.perch.tabs) ? s.perch.tabs : DEFAULTS.perch.tabs.slice()
      },
      independentCursor: s.independentCursor === true,
      actionSpeed: ['deliberate','fast'].includes(s.actionSpeed) ? s.actionSpeed : 'balanced',
      guideStyle: s.guideStyle === 'stick' ? 'stick' : 'rope',
      automation: { ...DEFAULTS.automation, ...(s.automation || {}) },
      sensitiveGuard: s.sensitiveGuard !== false,
      proactive: s.proactive !== false,
      proactiveQuietHours: { ...DEFAULTS.proactiveQuietHours, ...(s.proactiveQuietHours || {}) },
      sounds: s.sounds !== false,
      diary: s.diary !== false,
      examMode: !!s.examMode,
      focus: { ...DEFAULTS.focus, ...(s.focus || {}) },
      autostart: !!s.autostart,
      autoExtractMemory: !!s.autoExtractMemory,
      watchFolder: s.watchFolder || '',
      tourCompleted: !!s.tourCompleted,
      userName: s.userName || '',
      readState: state, readError: lastError
    };
  }

  function providerEntry(id) { return (ensure().providers || {})[id] || null; }
  function setProvider(id, patch) {
    const s = ensure();
    const cur = (s.providers || {})[id] || { apiKey: '', baseUrl: '', model: '', enabled: true };
    s.providers = { ...(s.providers || {}), [id]: { ...cur, ...patch } };
    if (patch && patch.makeActive) s.provider = id;
    save();
    return s.providers[id];
  }
  function setProviderStatus(id, status) {
    const s = ensure();
    s.providerStatus = { ...(s.providerStatus || {}), [id]: status };
    save();
  }
  function getProviderStatus(id) { return (ensure().providerStatus || {})[id] || null; }
  function removeProvider(id) {
    const s = ensure();
    if (s.providers && s.providers[id]) { delete s.providers[id]; save(); return true; }
    return false;
  }

  return {
    file, init, flush, saveAsync, get, set, save, publicSettings,
    providerEntry, setProvider, setProviderStatus, getProviderStatus, removeProvider,
    anyKeySaved: () => Object.values(ensure().apiKeys || {}).some(Boolean) || Object.values(ensure().providers || {}).some((p) => p && p.apiKey)
  };
}

module.exports = { createStore, DEFAULTS, DEFAULT_SHORTCUTS, RETIRED_MODELS, deepMerge, retireDeadModels };
