'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  LANGUAGES, detectLanguage, replyInstruction, normalizeDigits,
  transliterateHinglishToDevanagari, loadLocale, t, normalizeUiLanguage, normalizeReplyLanguage
} = require('../src/i18n');
const { parseCommand, isKillSwitchPhrase } = require('../src/commands');
const { parseWhen, parseWhenDetailed, findReminderCommand } = require('../src/reminders');
const { matchCtaControl, formatCtaReply } = require('../src/cta-match');
const { isEnglishOnlyModel, detectVoice, transcribeBuffer } = require('../src/voice');
const { selectBestVoice, prepareTextForVoice } = require('../src/tts');
const { buildSystemPrompt } = require('../src/chat');

// ---------------------------------------------------------------------------
// 1. Locale files parity & Devanagari font asset check
// ---------------------------------------------------------------------------
test('locales: en, hi, hinglish have full key parity and non-empty strings', () => {
  const en = loadLocale('en');
  const keys = Object.keys(en);
  assert.ok(keys.length >= 60, 'expected substantial locale catalog');
  for (const lang of LANGUAGES) {
    const dict = loadLocale(lang);
    for (const k of keys) {
      assert.ok(Object.prototype.hasOwnProperty.call(dict, k), `${lang} missing key ${k}`);
      assert.ok(String(dict[k]).trim().length > 0, `${lang} empty value for ${k}`);
    }
  }
  assert.equal(normalizeUiLanguage('hi'), 'hi');
  assert.equal(normalizeUiLanguage('xx'), 'en');
  assert.equal(normalizeReplyLanguage('hinglish'), 'hinglish');
  assert.equal(normalizeReplyLanguage('bad'), 'auto');
  assert.match(t('reminder.set', 'hi', { time: '10:00', recurrence: '' }), /रिमाइंडर सेट हुआ/);
  assert.match(t('reminder.set', 'hinglish', { time: '10:00', recurrence: '' }), /Reminder set ho gaya/);
  const fontFile = path.join(__dirname, '..', 'assets', 'fonts', 'NotoSansDevanagari.ttf');
  assert.ok(fs.existsSync(fontFile), 'bundled Noto Sans Devanagari font must exist');
  assert.ok(fs.statSync(fontFile).size > 100000, 'font file should be valid size');
});

// ---------------------------------------------------------------------------
// 2. Language / script detection & reply matching
// ---------------------------------------------------------------------------
test('i18n: detectLanguage separates English, Hindi Devanagari, and Hinglish Roman', () => {
  assert.equal(detectLanguage('Open Chrome and take a screenshot').lang, 'en');
  assert.equal(detectLanguage('क्रोम खोलो और स्क्रीनशॉट लो').lang, 'hi');
  assert.equal(detectLanguage('क्रोम खोलो और स्क्रीनशॉट लो').script, 'devanagari');
  assert.equal(detectLanguage('Submit button पर क्लिक करो').lang, 'hi');
  assert.equal(detectLanguage('Chrome khol do aur mujhe 10 minute baad yaad dilana').lang, 'hinglish');
  assert.equal(detectLanguage('ruk jao').lang, 'hinglish');
});

test('i18n: replyInstruction matches per message unless fixed override is set', () => {
  assert.match(replyInstruction('How do I save?', 'auto'), /Reply in English/);
  assert.match(replyInstruction('फाइल कैसे सेव करें?', 'auto'), /Devanagari script/);
  assert.match(replyInstruction('file kaise save karo?', 'auto'), /natural Hinglish/);
  assert.match(replyInstruction('How do I save?', 'hi'), /Devanagari script/);
  assert.match(replyInstruction('क्रोम खोलो', 'en'), /Reply in English/);
  assert.match(replyInstruction('क्रोम खोलो', 'hinglish'), /natural Hinglish/);

  const sysHi = buildSystemPrompt('guidance', { userText: 'Submit बटन कहां है?', replyLanguage: 'auto' });
  assert.match(sysHi, /Devanagari script/);
  const sysHgl = buildSystemPrompt('general', { userText: 'kya haal hai?', replyLanguage: 'auto' });
  assert.match(sysHgl, /natural Hinglish/);
});

test('i18n: digit normalization and Hinglish-to-Devanagari transliteration', () => {
  assert.equal(normalizeDigits('१० मिनट में'), '10 मिनट में');
  const dev = transliterateHinglishToDevanagari('Chrome khol do aur 10 minute baad yaad dilana');
  assert.match(dev, /[\u0900-\u097F]/);
  assert.match(dev, /क्रोम/);
  assert.match(dev, /खोल/);
  assert.match(dev, /मिनट/);
  assert.match(dev, /याद/);
});

// ---------------------------------------------------------------------------
// 3. Commands & kill switch in EN / HI / Hinglish
// ---------------------------------------------------------------------------
test('commands: open, search, screenshot, copy, and stop work in English', () => {
  assert.deepEqual(parseCommand('open Chrome'), { action: 'open_app', app: 'chrome' });
  assert.equal(parseCommand('search kittens').action, 'search');
  assert.deepEqual(parseCommand('screenshot'), { action: 'screenshot' });
  assert.deepEqual(parseCommand('copy hello world'), { action: 'copy', text: 'hello world' });
  assert.deepEqual(parseCommand('stop'), { action: 'stop' });
  assert.equal(isKillSwitchPhrase('stop'), true);
  assert.equal(isKillSwitchPhrase('cancel'), true);
  assert.equal(isKillSwitchPhrase('how do I stop a server?'), false);
});

test('commands: open, search, screenshot, copy, and stop work in Hindi (Devanagari)', () => {
  assert.deepEqual(parseCommand('क्रोम खोलो'), { action: 'open_app', app: 'chrome' });
  assert.deepEqual(parseCommand('नोटपैड खोल दो'), { action: 'open_app', app: 'notepad' });
  assert.deepEqual(parseCommand('यूट्यूब खोलो'), { action: 'open_url', url: 'https://www.youtube.com' });
  assert.equal(parseCommand('बिल्लियाँ खोजो').action, 'search');
  assert.deepEqual(parseCommand('स्क्रीनशॉट लो'), { action: 'screenshot' });
  assert.deepEqual(parseCommand('नमस्ते कॉपी करो'), { action: 'copy', text: 'नमस्ते' });
  assert.deepEqual(parseCommand('रुको'), { action: 'stop' });
  assert.deepEqual(parseCommand('बंद करो'), { action: 'stop' });
  assert.equal(isKillSwitchPhrase('रुको'), true);
  assert.equal(isKillSwitchPhrase('रुक जाओ'), true);
});

test('commands: open, search, screenshot, copy, and stop work in Hinglish (Roman)', () => {
  assert.deepEqual(parseCommand('Chrome khol do'), { action: 'open_app', app: 'chrome' });
  assert.deepEqual(parseCommand('notepad kholo'), { action: 'open_app', app: 'notepad' });
  assert.deepEqual(parseCommand('youtube khol do'), { action: 'open_url', url: 'https://www.youtube.com' });
  assert.equal(parseCommand('cats dhundo').action, 'search');
  assert.deepEqual(parseCommand('screenshot lo'), { action: 'screenshot' });
  assert.deepEqual(parseCommand('hello copy karo'), { action: 'copy', text: 'hello' });
  assert.deepEqual(parseCommand('ruk jao'), { action: 'stop' });
  assert.deepEqual(parseCommand('band karo'), { action: 'stop' });
  assert.equal(isKillSwitchPhrase('ruk jao'), true);
  assert.equal(isKillSwitchPhrase('ruko'), true);
});

// ---------------------------------------------------------------------------
// 4. Reminders & "kal" ambiguity in EN / HI / Hinglish
// ---------------------------------------------------------------------------
test('reminders: parses EN, HI (Arabic + Devanagari digits), and Hinglish durations', () => {
  const now = new Date('2026-06-15T10:00:00');
  const en = parseWhen('in 10 minutes', now);
  const hi = parseWhen('10 मिनट में', now);
  const hiDigits = parseWhen('१० मिनट में', now);
  const hgl = parseWhen('10 minute baad', now);
  for (const d of [en, hi, hiDigits, hgl]) {
    assert.ok(d instanceof Date, 'expected Date');
    assert.equal(Math.round((d.getTime() - now.getTime()) / 60000), 10);
  }
});

test('reminders: flags "kal" / "कल" as ambiguous when context is unclear, resolves with context', () => {
  const now = new Date('2026-06-15T10:00:00');

  const ambHgl = parseWhenDetailed('kal subah 9 baje', now);
  assert.equal(ambHgl.ambiguousKal, true);
  assert.equal(ambHgl.needsConfirmation, true);
  assert.equal(ambHgl.date.getHours(), 9);
  assert.equal(ambHgl.date.getDate(), 16);

  const ambHi = parseWhenDetailed('कल सुबह 9 बजे', now);
  assert.equal(ambHi.ambiguousKal, true);
  assert.equal(ambHi.needsConfirmation, true);

  const past = parseWhenDetailed('kal subah 9 baje meeting tha', now);
  assert.equal(past.ambiguousKal, false);
  assert.equal(past.kalMeaning, 'yesterday');
  assert.equal(past.date.getDate(), 14);

  const future = parseWhenDetailed('kal subah 9 baje aane wala', now);
  assert.equal(future.ambiguousKal, false);
  assert.equal(future.kalMeaning, 'tomorrow');
  assert.equal(future.date.getDate(), 16);

  const cmdEn = findReminderCommand('remind me in 10 minutes to stretch');
  assert.ok(cmdEn && cmdEn.when && !cmdEn.ambiguousKal);
  const cmdHi = findReminderCommand('10 मिनट में पानी पीना याद दिलाना');
  assert.ok(cmdHi && cmdHi.when && !cmdHi.ambiguousKal);
  const cmdHgl = findReminderCommand('10 minute baad tea yaad dilana');
  assert.ok(cmdHgl && cmdHgl.when && !cmdHgl.ambiguousKal);
  const cmdKalAmb = findReminderCommand('kal subah 9 baje meeting yaad dilana');
  assert.ok(cmdKalAmb && cmdKalAmb.ambiguousKal === true && cmdKalAmb.needsConfirmation === true);
});

// ---------------------------------------------------------------------------
// 5. Cross-lingual CTA matching preserving exact English label
// ---------------------------------------------------------------------------
test('cta-match: Hindi and Hinglish queries match English buttons and preserve exact label', () => {
  const controls = [
    { name: 'Submit', type: 'Button', automationId: 'btnSubmit', bounds: { x: 100, y: 200, width: 80, height: 32 } },
    { name: 'Cancel', type: 'Button', automationId: 'btnCancel', bounds: { x: 200, y: 200, width: 80, height: 32 } },
    { name: 'Save Changes', type: 'Button', automationId: 'btnSave', bounds: { x: 300, y: 200, width: 100, height: 32 } },
    { name: 'Delete', type: 'Button', automationId: 'btnDelete', bounds: { x: 420, y: 200, width: 80, height: 32 } },
    { name: 'Continue', type: 'Button', automationId: 'btnNext', bounds: { x: 520, y: 200, width: 90, height: 32 } },
    { name: 'Password', type: 'Edit', isPassword: true, bounds: { x: 100, y: 120, width: 180, height: 28 } }
  ];

  const hiSubmit = matchCtaControl('फॉर्म जमा करें वाला बटन कहाँ है?', controls);
  assert.ok(hiSubmit);
  assert.equal(hiSubmit.exactLabel, 'Submit');
  assert.equal(formatCtaReply(hiSubmit.exactLabel, 'जमा करें', 'hi'), 'Submit पर click करें।');

  const hglSave = matchCtaControl('save karo button dikhao', controls);
  assert.ok(hglSave);
  assert.equal(hglSave.exactLabel, 'Save Changes');
  assert.equal(formatCtaReply(hglSave.exactLabel, 'save karo', 'hinglish'), 'Save Changes par click karein.');

  const hiCancel = matchCtaControl('रद्द करें', controls);
  assert.ok(hiCancel && hiCancel.exactLabel === 'Cancel');

  const hiDelete = matchCtaControl('इसे हटाएं', controls);
  assert.ok(hiDelete && hiDelete.exactLabel === 'Delete');

  const hglNext = matchCtaControl('aage badho', controls);
  assert.ok(hglNext && hglNext.exactLabel === 'Continue');

  assert.equal(matchCtaControl('password', controls), null, 'must never match password fields');
});

// ---------------------------------------------------------------------------
// 6. Voice STT: blocks English-only .en models
// ---------------------------------------------------------------------------
test('voice: rejects English-only .en Whisper models and allows multilingual models', async () => {
  assert.equal(isEnglishOnlyModel('tiny.en'), true);
  assert.equal(isEnglishOnlyModel('base.en'), true);
  assert.equal(isEnglishOnlyModel('small.en'), true);
  assert.equal(isEnglishOnlyModel('medium.en'), true);
  assert.equal(isEnglishOnlyModel('base'), false);
  assert.equal(isEnglishOnlyModel('tiny'), false);
  assert.equal(isEnglishOnlyModel('small'), false);

  const det = await detectVoice({ model: 'base.en' });
  assert.equal(det.available, false);
  assert.equal(det.englishOnlyRejected, true);
  assert.match(det.note, /multilingual/i);

  const tr = await transcribeBuffer(Buffer.alloc(1024), { model: 'tiny.en' });
  assert.equal(tr.ok, false);
  assert.equal(tr.kind, 'config');
  assert.match(tr.error, /English-only/i);
});

// ---------------------------------------------------------------------------
// 7. TTS voice preference & Hinglish transliteration
// ---------------------------------------------------------------------------
test('tts: prefers hi-IN -> en-IN -> en-US and transliterates Hinglish only for Hindi voices', () => {
  const voicesWithHindi = [
    { name: 'Microsoft David', lang: 'en-US' },
    { name: 'Microsoft Heera', lang: 'en-IN' },
    { name: 'Microsoft Kalpana', lang: 'hi-IN' }
  ];
  const voicesNoHindi = [
    { name: 'Microsoft David', lang: 'en-US' },
    { name: 'Microsoft Heera', lang: 'en-IN' }
  ];

  assert.equal(selectBestVoice(voicesWithHindi, 'hi').name, 'Microsoft Kalpana');
  assert.equal(selectBestVoice(voicesWithHindi, 'hinglish').name, 'Microsoft Kalpana');
  assert.equal(selectBestVoice(voicesNoHindi, 'hi').name, 'Microsoft Heera');
  assert.equal(selectBestVoice(voicesNoHindi, 'hinglish').name, 'Microsoft Heera');
  assert.equal(selectBestVoice(voicesNoHindi, 'en').name, 'Microsoft Heera');

  const pHiVoice = prepareTextForVoice('Chrome khol do', { lang: 'hinglish', voiceLang: 'hi-IN', transliterateHinglish: true });
  assert.equal(pHiVoice.transliterated, true);
  assert.match(pHiVoice.text, /[\u0900-\u097F]/);

  const pEnInVoice = prepareTextForVoice('Chrome khol do', { lang: 'hinglish', voiceLang: 'en-IN', transliterateHinglish: true });
  assert.equal(pEnInVoice.transliterated, false);
  assert.equal(pEnInVoice.text, 'Chrome khol do');
});
