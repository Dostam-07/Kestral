'use strict';
// Real local speech-to-text tests. They use the installed faster-whisper package
// and a locally cached Whisper model (no download, no network). Fixtures are
// real speech generated with Windows speech synthesis and stored in test/fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { detectVoice, transcribeBuffer, readWavInfo, findModelDir } = require('../src/voice');

const FIX = path.join(__dirname, 'fixtures');
const WAV = path.join(FIX, 'speech-hello.wav');
const WEBM = path.join(FIX, 'speech-hello.webm');
const TONE = path.join(FIX, 'tone-440.wav');

test('voice engine detection reports the installed local engine and cached model', async (t) => {
  const info = await detectVoice({ model: 'tiny' });
  if (!info.available) { t.skip('local speech engine or cached model is not installed: ' + info.note); return; }
  assert.equal(info.engine, 'faster-whisper');
  assert.equal(info.model, 'tiny');
  assert.equal(info.localOnly, true);
  assert.ok(info.python && fs.existsSync(info.python));
  assert.ok(info.modelDir && fs.existsSync(path.join(info.modelDir, 'model.bin')));
  assert.match(info.modelDir, /faster-whisper-tiny/);
  assert.ok(info.ffmpeg && fs.existsSync(info.ffmpeg));
  assert.equal(findModelDir('does-not-exist'), null);
});

test('wav fixture is 16 kHz mono 16-bit speech', () => {
  const w = readWavInfo(WAV);
  assert.equal(w.sampleRate, 16000);
  assert.equal(w.channels, 1);
  assert.equal(w.bits, 16);
  assert.ok(w.durationMs > 2000 && w.durationMs < 6000, 'duration ' + w.durationMs);
});

test('real speech WAV is transcribed locally and temporary files are removed', async (t) => {
  const info = await detectVoice({ model: 'tiny' });
  if (!info.available) { t.skip('local speech engine not installed'); return; }
  const ownPrefix = 'kestrel-voice-' + process.pid + '-';
  const before = new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(ownPrefix)));
  const r = await transcribeBuffer(fs.readFileSync(WAV), { mime: 'audio/wav', language: 'en', model: 'tiny' });
  assert.equal(r.ok, true, r.error);
  assert.match(r.text, /hello/i);
  assert.match(r.text, /settings?/i);
  assert.equal(r.engine, 'faster-whisper');
  assert.equal(r.model, 'tiny');
  assert.equal(r.language, 'en');
  assert.equal(r.localOnly, true);
  assert.ok(r.durationMs > 2000);
  assert.ok(r.wallMs > 0 && r.transcribeMs > 0);
  const after = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(ownPrefix) && !before.has(n));
  assert.deepEqual(after, [], 'temporary audio files must be deleted');
});

test('compressed audio (WebM/Opus, the MediaRecorder format) goes through ffmpeg and is transcribed', async (t) => {
  const info = await detectVoice({ model: 'tiny' });
  if (!info.available) { t.skip('local speech engine not installed'); return; }
  assert.ok(fs.statSync(WEBM).size < fs.statSync(WAV).size, 'fixture is compressed');
  const r = await transcribeBuffer(fs.readFileSync(WEBM), { mime: 'audio/webm;codecs=opus', language: 'en', model: 'tiny' });
  assert.equal(r.ok, true, r.error);
  assert.match(r.text, /hello/i);
  assert.match(r.text, /settings?/i);
});

test('silence or a tone returns ok with empty text (no invented transcript)', async (t) => {
  const info = await detectVoice({ model: 'tiny' });
  if (!info.available) { t.skip('local speech engine not installed'); return; }
  const r = await transcribeBuffer(fs.readFileSync(TONE), { mime: 'audio/wav', language: 'en', model: 'tiny' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.text, '');
});

test('bad and oversized audio are rejected with clear errors', async () => {
  const tiny = await transcribeBuffer(Buffer.from('x'), { mime: 'audio/webm' });
  assert.equal(tiny.ok, false);
  assert.equal(tiny.kind, 'audio');
  assert.match(tiny.error, /empty/);

  // Oversized byte check runs before Python/model detection (machine-independent).
  const big = await transcribeBuffer(fs.readFileSync(WAV), { mime: 'audio/wav', model: 'tiny', settings: { maxBytes: 100 } });
  assert.equal(big.ok, false);
  assert.equal(big.kind, 'too_long');

  const info = await detectVoice({ model: 'tiny' });
  const garbage = await transcribeBuffer(Buffer.alloc(2000, 7), { mime: 'audio/webm' });
  assert.equal(garbage.ok, false);
  if (info.available) {
    assert.equal(garbage.kind, 'audio');
    const long = await transcribeBuffer(fs.readFileSync(WAV), { mime: 'audio/wav', model: 'tiny', settings: { maxSeconds: 1 } });
    assert.equal(long.ok, false);
    assert.equal(long.kind, 'too_long');
    assert.match(long.error, /longer than 1/);
  } else {
    // Without faster-whisper installed, garbage WebM returns a clear config error instead of crashing.
    assert.equal(garbage.kind, 'config');
  }
});

test('missing cached model is reported as a configuration problem, not a crash', async () => {
  const r = await transcribeBuffer(fs.readFileSync(WAV), { mime: 'audio/wav', model: 'definitely-not-cached-xyz' });
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'config');
  assert.match(r.error, /not available|cached/i);
});
