'use strict';
// Local voice integration tests: settings persistence (incl. optional PTT),
// English-only .en rejection, real OS TTS voice detection, and real
// TTS -> warm faster-whisper worker round-trip + clean shutdown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createStore } = require('../src/store');
const { detectVoice, transcribeBuffer, createVoiceWorker, isEnglishOnlyModel } = require('../src/voice');
const { createTTS, selectBestVoice } = require('../src/tts');

test('local voice settings persist model, language, optional PTT, resident worker, and TTS config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-voice-cfg-'));
  try {
    const store = createStore({ userData: dir, safeStorage: null });
    const d = store.publicSettings();
    assert.equal(d.voice.enabled, true);
    assert.equal(d.voice.pttEnabled, true);
    assert.equal(d.voice.model, require('../src/voice').recommendedModel(), 'default model follows the hardware');
    assert.equal(d.voice.language, 'auto');
    assert.equal(d.voice.resident, true);
    assert.equal(d.tts.preferGender, 'female');

    store.set({
      voice: { enabled: true, pttEnabled: false, model: 'tiny', language: 'hi', resident: false },
      tts: { enabled: true, voice: 'Microsoft Heera', rate: 1.2 }
    });
    const reloaded = createStore({ userData: dir, safeStorage: null }).publicSettings();
    assert.equal(reloaded.voice.pttEnabled, false);
    assert.equal(reloaded.voice.model, 'tiny');
    assert.equal(reloaded.voice.language, 'hi');
    assert.equal(reloaded.voice.resident, false);
    assert.equal(reloaded.tts.enabled, true);
    assert.equal(reloaded.tts.voice, 'Microsoft Heera');
    assert.equal(reloaded.tts.rate, 1.2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local voice rejects .en Whisper models and detects multilingual local engine', async () => {
  assert.equal(isEnglishOnlyModel('base.en'), true);
  assert.equal(isEnglishOnlyModel('base'), false);
  const bad = await detectVoice({ model: 'small.en' });
  assert.equal(bad.available, false);
  assert.equal(bad.englishOnlyRejected, true);
});

test('real TTS synthesis -> warm faster-whisper worker round-trip (when installed)', async () => {
  if (process.platform !== 'win32') return;
  const info = await detectVoice({ model: 'base' });
  if (!info.available) {
    console.log('[skip] local faster-whisper base not available');
    return;
  }
  const tts = createTTS();
  const voices = await tts.listVoices();
  assert.ok(Array.isArray(voices) && voices.length >= 1, 'expected at least one installed OS TTS voice');
  const picked = selectBestVoice(voices, 'en');
  assert.ok(picked && picked.name);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-voice-rt-'));
  const wav = path.join(dir, 'ready.wav');
  const worker = createVoiceWorker({ idleShutdownMs: 30000 });
  try {
    const syn = await tts.synthesizeWav('Kestrel local voice is ready.', wav, {
      voice: picked.name,
      voiceLang: picked.lang,
      lang: 'en'
    });
    assert.equal(syn.ok, true, syn.error);
    assert.ok(fs.existsSync(wav) && fs.statSync(wav).size > 10000);

    const buf = fs.readFileSync(wav);
    const r1 = await transcribeBuffer(buf, { mime: 'audio/wav', model: 'base', language: 'auto', settings: { worker } });
    assert.equal(r1.ok, true, r1.error);
    assert.match(r1.text.toLowerCase(), /local voice/);
    assert.match(r1.text.toLowerCase(), /ready/);
    assert.equal(worker.isRunning(), true, 'resident worker should remain warm');

    // Second call reuses warm worker (loadMs === 0).
    const r2 = await transcribeBuffer(buf, { mime: 'audio/wav', model: 'base', language: 'auto', settings: { worker } });
    assert.equal(r2.ok, true, r2.error);
    assert.equal(r2.loadMs, 0);
  } finally {
    worker.stop();
    assert.equal(worker.isRunning(), false);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
