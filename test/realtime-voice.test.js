'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const {
  selectRealtimeProvider, buildGeminiSetup, buildGeminiAudioChunk,
  buildGeminiScreenChunk, buildOpenAIScreenItem,
  buildOpenAISessionUpdate, buildOpenAIAudioChunk, scrubKey, createRealtimeVoice
} = require('../src/realtime-voice');

class FakeWS extends EventEmitter {
  constructor(url, protocols) {
    super();
    this.url = url;
    this.protocols = protocols;
    this.sent = [];
    this.closed = false;
    setImmediate(() => {
      if (FakeWS.failNext) {
        FakeWS.failNext = false;
        this.emit('error', { message: 'ECONNREFUSED secret-test-key' });
        this.emit('close');
        return;
      }
      this.emit('open');
    });
  }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; this.emit('close'); }
}

test('realtime voice selects Gemini Live -> OpenAI Realtime -> local Whisper fallback with exact sample rates', () => {
  const g = selectRealtimeProvider({ providers: { gemini: { apiKey: 'g1' }, openai: { apiKey: 'o1' } } });
  assert.equal(g.provider, 'gemini-live');
  assert.equal(g.sampleRate, 16000);
  const o = selectRealtimeProvider({ providers: { openai: { apiKey: 'o1' } } });
  assert.equal(o.provider, 'openai-realtime');
  assert.equal(o.sampleRate, 24000);
  const l = selectRealtimeProvider({});
  assert.equal(l.provider, 'local-whisper');
  assert.equal(l.sampleRate, 16000);
  assert.equal(selectRealtimeProvider({ examMode: true, providers: { gemini: { apiKey: 'g1' } } }).provider, 'local-whisper');
  assert.equal(selectRealtimeProvider({ modelMode: 'local_only', providers: { gemini: { apiKey: 'g1' } } }).provider, 'local-whisper');
});

test('realtime protocol builders produce valid Gemini Live and OpenAI Realtime frames', () => {
  const gs = buildGeminiSetup({ voice: 'Aoede', systemPrompt: 'Hi' });
  assert.deepEqual(gs.setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(buildGeminiAudioChunk('AAAA', 16000).realtimeInput.mediaChunks[0].mimeType, 'audio/pcm;rate=16000');
  const os = buildOpenAISessionUpdate({ voice: 'alloy', systemPrompt: 'Hi' });
  assert.equal(os.type, 'session.update');
  assert.equal(buildOpenAIAudioChunk('BBBB').type, 'input_audio_buffer.append');
  const gimg = buildGeminiScreenChunk('JPEGDATA', 'image/jpeg');
  assert.equal(gimg.realtimeInput.mediaChunks[0].mimeType, 'image/jpeg');
  assert.equal(gimg.realtimeInput.mediaChunks[0].data, 'JPEGDATA');
  const oimg = buildOpenAIScreenItem('JPEGDATA', 'image/jpeg');
  assert.equal(oimg.type, 'conversation.item.create');
  assert.match(oimg.item.content[0].image_url, /^data:image\/jpeg;base64,JPEGDATA$/);
  assert.equal(scrubKey('err key=AIza123456', 'AIza123456').includes('AIza123456'), false);
});

test('createRealtimeVoice connects Gemini Live, streams audio/text, interrupts, and falls back offline', async () => {
  const events = [];
  const audioOut = [];
  const transcripts = [];
  const fallbacks = [];
  const rv = createRealtimeVoice({
    getSettings: () => ({ providers: { gemini: { apiKey: 'secret-test-key' } } }),
    WebSocketImpl: FakeWS,
    onEvent: (e) => events.push(e.type),
    onAudioChunk: (c) => audioOut.push(c),
    onTranscript: (t) => transcripts.push(t),
    onFallback: (f) => fallbacks.push(f)
  });

  const c1 = await rv.connect();
  assert.equal(c1.ok, true);
  assert.equal(c1.provider, 'gemini-live');
  assert.equal(rv.sendAudioPcm16('AA==', 16000).ok, true);
  assert.equal(rv.sendScreenFrame('JPEGDATA', 'image/jpeg').ok, true);
  assert.equal(rv.sendText('Hello').ok, true);
  assert.equal(rv.interrupt().ok, true);
  rv.disconnect('done');

  // Offline / handshake error falls back cleanly to local Whisper and scrubs API key.
  FakeWS.failNext = true;
  const c2 = await rv.connect();
  assert.equal(c2.fallback, true);
  assert.equal(c2.provider, 'local-whisper');
  assert.equal(fallbacks.length, 1);
  assert.equal(rv.status().lastError.includes('secret-test-key'), false);
});

test('LiveVoice resamples PCM16 to provider sample rate and parses audio mime rates', () => {
  const { LiveVoice } = (() => {
    const mod = require('../renderer/live-voice.js');
    return { LiveVoice: globalThis.LiveVoice || mod.LiveVoice };
  })();
  assert.ok(LiveVoice);
  const input = new Float32Array(4800).fill(0.5);
  const pcm16k = LiveVoice.resampleToPcm16(input, 48000, 16000);
  const pcm24k = LiveVoice.resampleToPcm16(input, 48000, 24000);
  assert.equal(pcm16k.length, 1600);
  assert.equal(pcm24k.length, 2400);
  assert.ok(pcm16k[0] > 15000 && pcm16k[0] < 17000);
  assert.equal(LiveVoice.parseSampleRate('audio/pcm;rate=24000', 16000), 24000);
  assert.equal(LiveVoice.parseSampleRate('audio/pcm', 16000), 16000);
  // Regression BUG-019: malformed base64 returns empty Int16Array instead of throwing.
  assert.equal(LiveVoice.int16FromBase64('!!!not-valid-base64!!!').length, 0);
});

test('local-only changes stop an established live connection before the next audio frame',async()=>{
  const settings={providers:{gemini:{apiKey:'local-test-key'}}};
  const rv=createRealtimeVoice({getSettings:()=>settings,WebSocketImpl:FakeWS});
  await rv.connect();
  settings.modelMode='local_only';
  assert.equal(rv.sendAudioPcm16('AA==',16000).ok,false);
  assert.equal(rv.status().connected,false);
});
