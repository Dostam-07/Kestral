'use strict';
// Multilingual i18n, language/script detection, Devanagari digit normalization,
// Hinglish-to-Devanagari transliteration (for hi-IN TTS pronunciation), and
// per-message reply language instructions for English, Hindi, and Hinglish.
const fs = require('fs');
const path = require('path');

const LANGUAGES = ['en', 'hi', 'hinglish'];
const REPLY_MODES = ['auto', 'en', 'hi', 'hinglish'];
const LOCALES_DIR = path.join(__dirname, '..', 'locales');

const DEVANAGARI_RE = /[\u0900-\u097F]/g;
const LATIN_WORD_RE = /[A-Za-z]+/g;
const DEV_DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

// Common Roman-script Hindi function words & command verbs for reliable Hinglish detection.
const HINGLISH_WORDS = new Set([
  'kholo', 'khol', 'karo', 'kar', 'kardo', 'kardena', 'de', 'do', 'dena', 'lo', 'lelo',
  'mujhe', 'mujhko', 'mera', 'meri', 'mere', 'hum', 'humara', 'tum', 'aap', 'apna',
  'kal', 'aaj', 'parso', 'subah', 'dopahar', 'shaam', 'sham', 'raat', 'baje', 'baad',
  'minat', 'ghanta', 'ghante', 'din', 'hafta', 'ruko', 'ruk', 'jao', 'band', 'chalu',
  'bas', 'batao', 'bata', 'kya', 'hai', 'hain', 'tha', 'thi', 'the', 'nahi', 'nahin',
  'haan', 'ji', 'yaad', 'dila', 'dilana', 'dilaao', 'dilaana', 'pe', 'par', 'mein',
  'me', 'ko', 'se', 'ka', 'ki', 'ke', 'yeh', 'ye', 'woh', 'wo', 'aur', 'abhi', 'phir',
  'likho', 'bhejo', 'dhundo', 'khojo', 'hatao', 'suno', 'dekho', 'samjhao', 'kaha',
  'kahan', 'kaise', 'kyun', 'kuch', 'bahut', 'thoda', 'accha', 'theek', 'thik', 'sahi',
  'kripya', 'zara', 'jaldi', 'dheere', 'wapas', 'aage', 'peeche', 'neeche', 'upar',
  'dobara', 'kitna', 'kitne', 'wala', 'wali', 'wale', 'raha', 'rahi', 'rahe', 'hoga',
  'hogi', 'honge', 'chahiye', 'sakte', 'sakta', 'sakti', 'bhai', 'yaar', 'namaste', 'shukriya',
  'dhanyavaad', 'mera', 'ab', 'kab', 'jab', 'bhi', 'hi', 'toh', 'to', 'lekin', 'magar',
  'agar', 'tab', 'yahan', 'wahan', 'idhar', 'udhar', 'sab', 'sabko', 'sabhi'
]);

// High-precision English-only stopwords to avoid false Hinglish positives on pure English.
const STRONG_HINGLISH = new Set([
  'kholo', 'khol', 'karo', 'kardo', 'mujhe', 'mera', 'meri', 'mere', 'kal', 'aaj', 'subah',
  'shaam', 'baje', 'baad', 'ghante', 'ruko', 'ruk', 'jao', 'band', 'batao', 'kya', 'hai',
  'hain', 'nahi', 'yaad', 'dila', 'dilana', 'mein', 'likho', 'dhundo', 'khojo', 'hatao',
  'dekho', 'samjhao', 'kahan', 'kaise', 'kyun', 'theek', 'accha', 'kripya', 'chahiye',
  'namaste', 'shukriya', 'dhanyavaad', 'parso', 'raat', 'dopahar', 'lelo', 'bhejo', 'suno'
]);

// Common Hinglish vocabulary → accurate Devanagari for TTS & readability.
const HINGLISH_DICT = {
  namaste: 'नमस्ते', shukriya: 'शुक्रिया', dhanyavaad: 'धन्यवाद', kripya: 'कृपया',
  haan: 'हाँ', nahi: 'नहीं', nahin: 'नहीं', theek: 'ठीक', thik: 'ठीक', accha: 'अच्छा',
  sahi: 'सही', galat: 'गलत', ruk: 'रुक', ruko: 'रुको', jao: 'जाओ', band: 'बंद',
  chalu: 'चालू', bas: 'बस', khol: 'खोल', kholo: 'खोलो', kar: 'कर', karo: 'करो',
  kardo: 'कर दो', do: 'दो', de: 'दे', lo: 'लो', lelo: 'ले लो', dena: 'देना',
  mujhe: 'मुझे', mera: 'मेरा', meri: 'मेरी', mere: 'मेरे', aap: 'आप', tum: 'तुम',
  aapka: 'आपका', aapki: 'आपकी', main: 'मैं', hum: 'हम', yeh: 'यह', ye: 'ये',
  woh: 'वह', wo: 'वो', kya: 'क्या', hai: 'है', hain: 'हैं', tha: 'था', thi: 'थी',
  the: 'थे', hoga: 'होगा', hogi: 'होगी', honge: 'होंगे', chahiye: 'चाहिए',
  yaad: 'याद', dila: 'दिला', dilana: 'दिलाना', dilaao: 'दिलाओ', dilaana: 'दिलाना',
  kal: 'कल', aaj: 'आज', parso: 'परसों', subah: 'सुबह', dopahar: 'दोपहर',
  shaam: 'शाम', sham: 'शाम', raat: 'रात', baje: 'बजे', baad: 'बाद',
  minat: 'मिनट', minute: 'मिनट', minutes: 'मिनट', ghanta: 'घंटा', ghante: 'घंटे',
  din: 'दिन', hafta: 'हफ़्ता', abhi: 'अभी', ab: 'अब', phir: 'फिर', kab: 'कब',
  kahan: 'कहाँ', kaise: 'कैसे', kyun: 'क्यों', aur: 'और', ya: 'या', lekin: 'लेकिन',
  par: 'पर', pe: 'पे', mein: 'में', me: 'में', ko: 'को', se: 'से', ka: 'का',
  ki: 'की', ke: 'के', batao: 'बताओ', bata: 'बता', suno: 'सुनो', dekho: 'देखो',
  likho: 'लिखो', bhejo: 'भेजो', dhundo: 'ढूंढो', khojo: 'खोजो', hatao: 'हटाओ',
  samjhao: 'समझाओ', jaldi: 'जल्दी', dheere: 'धीरे', wapas: 'वापस', aage: 'आगे',
  peeche: 'पीछे', neeche: 'नीचे', upar: 'ऊपर', dobara: 'दोबारा', thoda: 'थोड़ा',
  bahut: 'बहुत', kuch: 'कुछ', sab: 'सब', sabhi: 'सभी', sirf: 'सिर्फ़',
  click: 'क्लिक', button: 'बटन', submit: 'सबमिट', save: 'सेव', cancel: 'कैंसल',
  open: 'ओपन', close: 'क्लोज़', chrome: 'क्रोम', notepad: 'नोटपैड', youtube: 'यूट्यूब',
  screenshot: 'स्क्रीनशॉट', reminder: 'रिमाइंडर', settings: 'सेटिंग्स', screen: 'स्क्रीन',
  copy: 'कॉपी', search: 'सर्च', stop: 'स्टॉप', help: 'हेल्प', file: 'फ़ाइल', folder: 'फ़ोल्डर'
};

// Lightweight phonetic fallback for Roman words not in the dictionary.
const CONSONANTS = {
  ksh: 'क्ष', gya: 'ज्ञ', kh: 'ख', gh: 'घ', chh: 'छ', ch: 'च', jh: 'झ', th: 'थ', dh: 'ध',
  ph: 'फ', bh: 'भ', sh: 'श', ng: 'ंग', k: 'क', g: 'ग', j: 'ज', t: 'त', d: 'द', n: 'न',
  p: 'प', f: 'फ़', b: 'ब', m: 'म', y: 'य', r: 'र', l: 'ल', v: 'व', w: 'व', s: 'स', h: 'ह',
  z: 'ज़', c: 'क', q: 'क', x: 'क्स'
};
const MATRAS = { aa: 'ा', ee: 'ी', ii: 'ी', oo: 'ू', uu: 'ू', ai: 'ै', au: 'ौ', a: 'ा', i: 'ि', u: 'ु', e: 'े', o: 'ो' };
const INDEP_VOWELS = { aa: 'आ', ee: 'ई', ii: 'ई', oo: 'ऊ', uu: 'ऊ', ai: 'ऐ', au: 'औ', a: 'अ', i: 'इ', u: 'उ', e: 'ए', o: 'ओ' };

function transliterateWordFallback(word) {
  const s = String(word || '').toLowerCase();
  let out = '';
  let i = 0;
  let lastWasCons = false;
  const cKeys = Object.keys(CONSONANTS).sort((a, b) => b.length - a.length);
  const vKeys = Object.keys(MATRAS).sort((a, b) => b.length - a.length);
  while (i < s.length) {
    const rest = s.slice(i);
    const vMatch = vKeys.find((k) => rest.startsWith(k));
    if (vMatch) {
      if (lastWasCons) {
        if (vMatch !== 'a' || i + 1 < s.length) out += vMatch === 'a' ? '' : MATRAS[vMatch];
      } else {
        out += INDEP_VOWELS[vMatch];
      }
      i += vMatch.length;
      lastWasCons = false;
      continue;
    }
    const cMatch = cKeys.find((k) => rest.startsWith(k));
    if (cMatch) {
      out += CONSONANTS[cMatch];
      i += cMatch.length;
      lastWasCons = true;
      continue;
    }
    out += s[i];
    i++;
    lastWasCons = false;
  }
  return out;
}

function transliterateHinglishToDevanagari(text) {
  return String(text || '').replace(/[A-Za-z]+/g, (word) => {
    const lower = word.toLowerCase();
    if (HINGLISH_DICT[lower]) return HINGLISH_DICT[lower];
    return transliterateWordFallback(word);
  });
}

function normalizeDigits(text) {
  return String(text || '').replace(/[०-९]/g, (ch) => DEV_DIGITS[ch] || ch);
}

function detectLanguage(text) {
  const s = String(text || '').trim();
  if (!s) return { lang: 'en', script: 'latin', confidence: 0.5 };
  const devMatches = s.match(DEVANAGARI_RE) || [];
  const latWords = (s.match(LATIN_WORD_RE) || []).map((w) => w.toLowerCase());
  const latCharCount = latWords.reduce((a, w) => a + w.length, 0);

  if (devMatches.length > 0) {
    if (latCharCount > devMatches.length * 1.5 && latWords.length >= 2) {
      return { lang: 'hi', script: 'mixed', confidence: 0.85 };
    }
    return { lang: 'hi', script: 'devanagari', confidence: 0.96 };
  }

  let strongHits = 0;
  let weakHits = 0;
  for (const w of latWords) {
    if (STRONG_HINGLISH.has(w)) strongHits++;
    if (HINGLISH_WORDS.has(w)) weakHits++;
  }
  if (strongHits >= 1 && (weakHits >= 2 || latWords.length <= 4 || strongHits >= 2)) {
    return { lang: 'hinglish', script: 'latin', confidence: Math.min(0.95, 0.65 + strongHits * 0.12) };
  }
  return { lang: 'en', script: 'latin', confidence: 0.8 };
}

function replyInstruction(userText, fixedLang = 'auto') {
  const mode = REPLY_MODES.includes(fixedLang) ? fixedLang : 'auto';
  const target = mode === 'auto' ? detectLanguage(userText).lang : mode;
  if (target === 'hi') {
    return 'Reply in natural Hindi using Devanagari script (हिंदी). Keep exact UI button labels, file paths, and code identifiers in their original English text when quoting them (for example: "Submit पर क्लिक करें").';
  }
  if (target === 'hinglish') {
    return 'Reply in natural Hinglish using Roman script (mixed Hindi and English, e.g. "Submit button par click karo"). Keep exact UI button labels, file paths, and code identifiers unchanged.';
  }
  return 'Reply in English. Keep exact UI button labels, file paths, and code identifiers unchanged.';
}

const localeCache = new Map();

function loadLocale(lang = 'en') {
  const clean = LANGUAGES.includes(lang) ? lang : 'en';
  if (localeCache.has(clean)) return localeCache.get(clean);
  const file = path.join(LOCALES_DIR, clean + '.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { data = {}; }
  localeCache.set(clean, data);
  return data;
}

function t(key, lang = 'en', vars = {}) {
  const dict = loadLocale(lang);
  const fallback = loadLocale('en');
  let str = dict[key] !== undefined ? dict[key] : (fallback[key] !== undefined ? fallback[key] : key);
  for (const [k, v] of Object.entries(vars || {})) {
    str = str.replace(new RegExp('\\{\\{' + k + '\\}\\}', 'g'), String(v));
  }
  return str;
}

function normalizeUiLanguage(v) {
  const s = String(v || '').trim().toLowerCase();
  return LANGUAGES.includes(s) ? s : 'en';
}

function normalizeReplyLanguage(v) {
  const s = String(v || '').trim().toLowerCase();
  return REPLY_MODES.includes(s) ? s : 'auto';
}

module.exports = {
  LANGUAGES, REPLY_MODES,
  detectLanguage, replyInstruction, normalizeDigits,
  transliterateHinglishToDevanagari, loadLocale, t,
  normalizeUiLanguage, normalizeReplyLanguage,
  HINGLISH_WORDS, HINGLISH_DICT
};
