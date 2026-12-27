'use strict';
// B2: live speech-to-speech is on by default (and falls back to local Whisper when
// no key supports it). The local speech model is chosen by hardware from pinned
// models, so fresh installs get better Hindi/Hinglish recognition.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const voice = require('../src/voice');
const { createStore, DEFAULTS } = require('../src/store');

test('pinned models cover tiny, base and small with complete files', () => {
  for (const model of ['tiny', 'base', 'small']) {
    const pin = voice.MODEL_PINS[model];
    assert.ok(pin, model + ' is pinned');
    for (const f of ['config.json', 'tokenizer.json', 'vocabulary.txt', 'model.bin']) {
      assert.ok(pin.files[f], model + ' missing pin for ' + f);
      assert.match(pin.files[f].sha256, /^[0-9a-f]{64}$/);
      assert.ok(pin.files[f].bytes > 0);
    }
    assert.match(pin.repo, new RegExp('faster-whisper-' + model + '$'));
  }
});

test('the default speech model follows the hardware', () => {
  assert.equal(voice.recommendedModel({ cpus: 8, ramMb: 32000 }), 'small');
  assert.equal(voice.recommendedModel({ cpus: 4, ramMb: 8000 }), 'base');
  assert.equal(voice.recommendedModel({ cpus: 2, ramMb: 4000 }), 'tiny');
  assert.ok(['tiny', 'base', 'small'].includes(DEFAULTS.voice.model));
});

test('live speech-to-speech is on by default and old profiles are upgraded once', async () => {
  assert.equal(DEFAULTS.voice.realtimeAutoConnect, true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-voice-defaults-'));
  try {
    // An old profile: version 1 and realtime off.
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ voiceDefaultsVersion: 1, voice: { enabled: true, model: 'tiny', realtimeAutoConnect: false }, uiLanguage: 'hi' }));
    const st = createStore({ userData: dir });
    await st.init();
    const s = st.get();
    assert.equal(s.voice.realtimeAutoConnect, true, 'v1 profile switches live voice on');
    assert.equal(s.voiceDefaultsVersion, 2);
    assert.equal(s.uiLanguage, 'hi', 'other preferences are kept');
    // Later explicit opt-out survives a reload.
    st.set({ voice: { realtimeAutoConnect: false } });
    const st2 = createStore({ userData: dir });
    await st2.init();
    assert.equal(st2.get().voice.realtimeAutoConnect, false, 'a later opt-out stays off');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
