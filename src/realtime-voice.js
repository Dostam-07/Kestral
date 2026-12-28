'use strict';
// Real-time speech-to-speech voice client with automatic offline fallback:
//   1. Gemini Live API (WebSocket BidiGenerateContent) — primary
//   2. OpenAI Realtime API (WebSocket /v1/realtime)    — secondary
//   3. Local offline faster-whisper + OS TTS           — guaranteed fallback
//
// Zero external dependencies (uses Node/Electron built-in WebSocket when available).
// API keys are never logged or leaked in error messages.

const GEMINI_LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-09-2025';
const OPENAI_REALTIME_MODEL = 'gpt-4o-realtime-preview';
const REALTIME_PROVIDERS = ['auto', 'gemini-live', 'openai-realtime', 'local-whisper'];

function scrubKey(msg, key) {
  let s = String(msg || '');
  if (key && key.length >= 6) s = s.split(key).join('[redacted]');
  return s.replace(/key=[A-Za-z0-9._-]+/gi, 'key=[redacted]');
}

function getProviderKey(settings = {}, id) {
  const pv = (settings.providers || {})[id];
  if (pv && pv.enabled !== false && pv.apiKey) return String(pv.apiKey).trim();
  const ak = (settings.apiKeys || {})[id];
  return ak ? String(ak).trim() : '';
}

function providerSampleRate(provider) {
  if (provider === 'openai-realtime') return 24000;
  return 16000; // Gemini Live & local Whisper both use 16 kHz PCM16
}

function selectRealtimeProvider(settings = {}, preferred = 'auto') {
  const mode = REALTIME_PROVIDERS.includes(preferred) ? preferred : 'auto';
  const examMode = !!settings.examMode || settings.modelMode === 'local_only';
  if (examMode || mode === 'local-whisper') {
    return { provider: 'local-whisper', sampleRate: 16000, key: '', fallback: true, reason: examMode ? 'Local only or Privacy Lock is active.' : 'Offline local Whisper selected.' };
  }
  const gemKey = getProviderKey(settings, 'gemini');
  const oaiKey = getProviderKey(settings, 'openai');

  if (mode === 'gemini-live') {
    if (gemKey) return { provider: 'gemini-live', sampleRate: 16000, key: gemKey, fallback: false, reason: 'Gemini Live selected.' };
    if (oaiKey) return { provider: 'openai-realtime', sampleRate: 24000, key: oaiKey, fallback: true, reason: 'No Gemini key; falling back to OpenAI Realtime.' };
    return { provider: 'local-whisper', sampleRate: 16000, key: '', fallback: true, reason: 'No Gemini or OpenAI key; falling back to local Whisper.' };
  }
  if (mode === 'openai-realtime') {
    if (oaiKey) return { provider: 'openai-realtime', sampleRate: 24000, key: oaiKey, fallback: false, reason: 'OpenAI Realtime selected.' };
    if (gemKey) return { provider: 'gemini-live', sampleRate: 16000, key: gemKey, fallback: true, reason: 'No OpenAI key; falling back to Gemini Live.' };
    return { provider: 'local-whisper', sampleRate: 16000, key: '', fallback: true, reason: 'No OpenAI or Gemini key; falling back to local Whisper.' };
  }
  // Auto order: Gemini Live -> OpenAI Realtime -> local Whisper.
  if (gemKey) return { provider: 'gemini-live', sampleRate: 16000, key: gemKey, fallback: false, reason: 'Using Gemini Live (primary).' };
  if (oaiKey) return { provider: 'openai-realtime', sampleRate: 24000, key: oaiKey, fallback: false, reason: 'No Gemini key; using OpenAI Realtime (secondary).' };
  return { provider: 'local-whisper', sampleRate: 16000, key: '', fallback: true, reason: 'No cloud voice key configured; using offline local Whisper.' };
}

function buildGeminiSetup({ model = GEMINI_LIVE_MODEL, voice = 'Aoede', systemPrompt = '', tools = [] } = {}) {
  const decls = (tools || []).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters || { type: 'object', properties: {} } }));
  return {
    setup: {
      model: model.startsWith('models/') ? model : 'models/' + model,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || 'Aoede' } } }
      },
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: String(systemPrompt) }] } } : {}),
      ...(decls.length ? { tools: [{ functionDeclarations: decls }] } : {})
    }
  };
}

function buildGeminiAudioChunk(base64Pcm, sampleRate = 16000) {
  return {
    realtimeInput: {
      mediaChunks: [{ mimeType: `audio/pcm;rate=${sampleRate}`, data: String(base64Pcm || '') }]
    }
  };
}

function buildOpenAISessionUpdate({ voice = 'alloy', systemPrompt = '', tools = [] } = {}) {
  const defs = (tools || []).map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters || { type: 'object', properties: {} } }));
  return {
    type: 'session.update',
    session: {
      modalities: ['audio', 'text'],
      instructions: systemPrompt || 'You are Kestrel, a concise, calm desktop voice assistant.',
      voice: voice || 'alloy',
      input_audio_format: 'pcm16',
      output_audio_format: 'pcm16',
      // [VERIFY] OpenAI Realtime session schema for user transcript events
      input_audio_transcription: { model: 'whisper-1' },
      turn_detection: { type: 'server_vad', threshold: 0.5, silence_duration_ms: 600 },
      ...(defs.length ? { tools: defs, tool_choice: 'auto' } : {})
    }
  };
}

function buildOpenAIAudioChunk(base64Pcm) {
  return { type: 'input_audio_buffer.append', audio: String(base64Pcm || '') };
}

function buildGeminiScreenChunk(base64, mimeType = 'image/jpeg') {
  return {
    realtimeInput: {
      mediaChunks: [{ mimeType: mimeType || 'image/jpeg', data: String(base64 || '') }]
    }
  };
}

function buildOpenAIScreenItem(base64, mimeType = 'image/jpeg') {
  return {
    type: 'conversation.item.create',
    item: {
      type: 'message', role: 'user',
      content: [{ type: 'input_image', image_url: `data:${mimeType || 'image/jpeg'};base64,${String(base64 || '')}` }]
    }
  };
}

function resolveRealtimeModel(provider, catalogModels = [], settings = {}) {
  const list = (Array.isArray(catalogModels) ? catalogModels : []).map((m) => (typeof m === 'string' ? m : (m && m.id) || '')).filter(Boolean);
  if (provider === 'gemini-live') {
    const pinned = settings && settings.providers && settings.providers.gemini && settings.providers.gemini.liveModel;
    if (pinned) return String(pinned).trim();
    const discovered = list.find((id) => /gemini-.*(native-audio|live)/i.test(id));
    return discovered || GEMINI_LIVE_MODEL;
  }
  if (provider === 'openai-realtime') {
    const pinned = settings && settings.providers && settings.providers.openai && settings.providers.openai.liveModel;
    if (pinned) return String(pinned).trim();
    const discovered = list.find((id) => /realtime/i.test(id));
    return discovered || OPENAI_REALTIME_MODEL;
  }
  return '';
}

function createRealtimeVoice({
  getSettings = () => ({}),
  getCatalog = () => null,
  WebSocketImpl = typeof WebSocket === 'function' ? WebSocket : null,
  onEvent = () => {},
  onAudioChunk = () => {},
  onTranscript = () => {},
  onFallback = () => {},
  onToolCall = null,
  tools = [],
  timeoutMs = 10000
} = {}) {
  let ws = null;
  let partialInput = '';
  let state = 'idle'; // idle | connecting | connected | fallback
  let activeProvider = 'local-whisper';
  let activeKey = '';
  let lastError = '';
  let lastFallbackReason = '';

  function emit(type, extra = {}) {
    try { onEvent({ type, provider: activeProvider, sampleRate: providerSampleRate(activeProvider), state, at: Date.now(), ...extra }); } catch { /* ignore */ }
  }

  function disconnect(reason = 'disconnect') {
    partialInput = '';
    const old = ws;
    ws = null;
    activeKey = '';
    if (old) {
      try { old.close(1000, reason); } catch { /* ignore */ }
    }
    state = 'idle';
    emit('disconnected', { reason });
    return { ok: true, state, reason };
  }

  function fallBackToLocal(reason) {
    if (state === 'fallback') {
      return { ok: true, provider: 'local-whisper', sampleRate: 16000, fallback: true, reason: lastFallbackReason || reason };
    }
    disconnect('fallback');
    activeProvider = 'local-whisper';
    state = 'fallback';
    lastFallbackReason = reason;
    emit('fallback', { reason });
    try { onFallback({ provider: 'local-whisper', sampleRate: 16000, reason }); } catch { /* ignore */ }
    return { ok: true, provider: 'local-whisper', sampleRate: 16000, fallback: true, reason };
  }

  async function handleIncoming(raw) {
    let msg;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8')); }
    catch { return; }

    // Model tool calls from the live voice session run through the same onToolCall
    // executor as text tool calls (permission policy and verification included).
    if (activeProvider === 'gemini-live' && msg.toolCall && Array.isArray(msg.toolCall.functionCalls) && onToolCall && ws) {
      const responses = [];
      for (const fc of msg.toolCall.functionCalls) {
        let out;
        try { out = await onToolCall(fc.name, fc.args || {}); } catch (e) { out = { ok: false, message: String((e && e.message) || e) }; }
        responses.push({ id: fc.id, name: fc.name, response: { result: out } });
      }
      try { ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } })); } catch { /* socket closed */ }
      return;
    }
    if (activeProvider === 'openai-realtime' && msg.type === 'response.function_call_arguments.done' && onToolCall && ws) {
      let args = {};
      try { args = JSON.parse(msg.arguments || '{}'); } catch { args = {}; }
      let out;
      try { out = await onToolCall(msg.name || '', args); } catch (e) { out = { ok: false, message: String((e && e.message) || e) }; }
      try {
        ws.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: msg.call_id, output: JSON.stringify(out) } }));
        ws.send(JSON.stringify({ type: 'response.create' }));
      } catch { /* socket closed */ }
      return;
    }

    if (activeProvider === 'gemini-live') {
      if (msg.setupComplete) { emit('ready'); return; }
      const content = msg.serverContent || {};
      if (content.interrupted) partialInput = '';
      const input = content.inputTranscription;
      if (input?.text) partialInput += input.text;
      if (partialInput && (input?.finished || content.turnComplete)) {
        const text = partialInput.trim();
        partialInput = '';
        if (text) onTranscript({ role:'user', text, final:true });
      }
      const parts = (((msg.serverContent || {}).modelTurn || {}).parts) || [];
      let emittedAudio = false;
      for (const p of parts) {
        if (p.text) onTranscript({ role: 'assistant', text: p.text, final: false });
        if (p.inlineData && p.inlineData.data) {
          if (!emittedAudio) { emit('speaking'); emittedAudio = true; }
          onAudioChunk({ base64: p.inlineData.data, mimeType: p.inlineData.mimeType || 'audio/pcm;rate=24000' });
        }
      }
      if (msg.serverContent && msg.serverContent.turnComplete) emit('turn_complete');
      if (msg.serverContent && msg.serverContent.interrupted) emit('interrupted');
      return;
    }

    if (activeProvider === 'openai-realtime') {
      if (msg.type === 'session.updated' || msg.type === 'session.created') { emit('ready'); return; }
      if (msg.type === 'input_audio_buffer.speech_started') { emit('listening'); return; }
      if (msg.type === 'input_audio_buffer.speech_stopped' || msg.type === 'response.created') { emit('thinking'); return; }
      if (msg.type === 'response.audio.delta' && msg.delta) {
        emit('speaking');
        onAudioChunk({ base64: msg.delta, mimeType: 'audio/pcm;rate=24000' });
      }
      if (msg.type === 'response.audio_transcript.delta' && msg.delta) {
        onTranscript({ role: 'assistant', text: msg.delta, final: false });
      }
      if (msg.type === 'conversation.item.input_audio_transcription.completed' && msg.transcript) {
        onTranscript({ role: 'user', text: msg.transcript, final: true });
      }
      if (msg.type === 'response.done') emit('turn_complete');
      if (msg.type === 'error') {
        lastError = scrubKey((msg.error && msg.error.message) || 'Realtime error', activeKey);
        emit('error', { error: lastError });
      }
    }
  }

  async function connect({ preferred = 'auto', voice = '', systemPrompt = '' } = {}) {
    disconnect('reconnect');
    const settings = getSettings() || {};
    const pick = selectRealtimeProvider(settings, preferred);
    if (pick.provider === 'local-whisper') {
      return fallBackToLocal(pick.reason);
    }
    if (!WebSocketImpl) {
      return fallBackToLocal('WebSocket API unavailable in this runtime; using offline local Whisper.');
    }

    activeProvider = pick.provider;
    activeKey = pick.key;
    state = 'connecting';
    lastError = '';
    emit('connecting', { reason: pick.reason });

    const isGemini = activeProvider === 'gemini-live';
    const cat = (typeof getCatalog === 'function') ? getCatalog() : null;
    const provId = isGemini ? 'gemini' : 'openai';
    const catEntry = cat && typeof cat.get === 'function' ? cat.get(provId) : null;
    const liveModel = resolveRealtimeModel(activeProvider, catEntry && catEntry.models, settings);
    const url = isGemini
      ? `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(activeKey)}`
      : `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(liveModel)}`;

    return new Promise((resolve) => {
      let settled = false;
      const done = (res) => { if (!settled) { settled = true; clearTimeout(timer); resolve(res); } };
      const failToLocal = (reason) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallBackToLocal(reason));
      };
      const timer = setTimeout(() => {
        if (!settled) {
          lastError = 'Realtime connection timed out.';
          failToLocal(lastError);
        }
      }, timeoutMs);
      if (timer.unref) timer.unref();

      let socket;
      try {
        socket = isGemini
          ? new WebSocketImpl(url)
          : new WebSocketImpl(url, ['realtime', 'openai-insecure-api-key.' + activeKey, 'openai-beta.realtime-v1']);
      } catch (e) {
        lastError = scrubKey(e.message, activeKey);
        return failToLocal('Could not open realtime socket: ' + lastError);
      }
      ws = socket;

      const onOpen = () => {
        if (settled) return;
        state = 'connected';
        try {
          if (isGemini) socket.send(JSON.stringify(buildGeminiSetup({ model: liveModel, voice: voice || 'Aoede', systemPrompt, tools })));
          else socket.send(JSON.stringify(buildOpenAISessionUpdate({ voice: voice || 'alloy', systemPrompt, tools })));
        } catch (e) {
          lastError = scrubKey(e.message, activeKey);
          return failToLocal('Failed sending session setup: ' + lastError);
        }
        emit('connected');
        done({ ok: true, provider: activeProvider, sampleRate: providerSampleRate(activeProvider), fallback: pick.fallback, state: 'connected', reason: pick.reason });
      };
      const onMessage = (ev) => ws === socket && handleIncoming(ev && ev.data !== undefined ? ev.data : ev);
      const onError = (ev) => {
        lastError = scrubKey((ev && ev.message) || 'Realtime WebSocket error', activeKey);
        if (!settled) failToLocal('Cloud realtime unavailable (' + lastError + '); using local Whisper.');
        else emit('error', { error: lastError });
      };
      const onClose = () => {
        if (ws === socket) { ws = null; state = 'idle'; }
        emit('closed');
        if (!settled) failToLocal('Realtime socket closed before ready; using local Whisper.');
      };

      if (typeof socket.addEventListener === 'function') {
        socket.addEventListener('open', onOpen);
        socket.addEventListener('message', onMessage);
        socket.addEventListener('error', onError);
        socket.addEventListener('close', onClose);
      } else {
        socket.on('open', onOpen);
        socket.on('message', onMessage);
        socket.on('error', onError);
        socket.on('close', onClose);
      }
    });
  }

  function enforcePrivacy() {
    if (!ws) return;
    const cfg=getSettings();
    if (cfg.modelMode==='local_only' || cfg.examMode || cfg.voice?.enabled===false) disconnect('local_only');
  }
  function sendAudioPcm16(base64Pcm, sampleRate = 16000) {
    enforcePrivacy();
    if (!ws || state !== 'connected') return { ok: false, fallback: true, error: 'Not connected to cloud realtime; use local Whisper.' };
    const payload = activeProvider === 'gemini-live'
      ? buildGeminiAudioChunk(base64Pcm, sampleRate)
      : buildOpenAIAudioChunk(base64Pcm);
    try { ws.send(JSON.stringify(payload)); return { ok: true, provider: activeProvider }; }
    catch (e) { return { ok: false, error: scrubKey(e.message, activeKey) }; }
  }

  function sendScreenFrame(base64, mimeType = 'image/jpeg') {
    enforcePrivacy();
    if (!ws || state !== 'connected') return { ok: false, error: 'Not connected.' };
    if (!base64) return { ok: false, error: 'Empty frame.' };
    const payload = activeProvider === 'gemini-live'
      ? buildGeminiScreenChunk(base64, mimeType)
      : buildOpenAIScreenItem(base64, mimeType);
    try { ws.send(JSON.stringify(payload)); return { ok: true, provider: activeProvider }; }
    catch (e) { return { ok: false, error: scrubKey(e.message, activeKey) }; }
  }

  function sendText(text) {
    enforcePrivacy();
    if (!ws || state !== 'connected') return { ok: false, error: 'Not connected.' };
    const t = String(text || '').trim();
    if (!t) return { ok: false, error: 'Empty text.' };
    const payload = activeProvider === 'gemini-live'
      ? { clientContent: { turns: [{ role: 'user', parts: [{ text: t }] }], turnComplete: true } }
      : { type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: t }] } };
    try {
      ws.send(JSON.stringify(payload));
      if (activeProvider === 'openai-realtime') ws.send(JSON.stringify({ type: 'response.create' }));
      return { ok: true, provider: activeProvider };
    } catch (e) { return { ok: false, error: scrubKey(e.message, activeKey) }; }
  }

  function interrupt() {
    partialInput = '';
    if (!ws || state !== 'connected') return { ok: false };
    try {
      if (activeProvider === 'openai-realtime') ws.send(JSON.stringify({ type: 'response.cancel' }));
      emit('interrupted');
      return { ok: true, provider: activeProvider };
    } catch { return { ok: false }; }
  }

  function status() {
    return {
      state,
      provider: activeProvider,
      sampleRate: providerSampleRate(activeProvider),
      connected: state === 'connected',
      lastError,
      lastFallbackReason,
      order: ['gemini-live', 'openai-realtime', 'local-whisper']
    };
  }

  return { connect, disconnect, sendAudioPcm16, sendScreenFrame, sendText, interrupt, status };
}

module.exports = {
  GEMINI_LIVE_MODEL, OPENAI_REALTIME_MODEL, REALTIME_PROVIDERS,
  providerSampleRate, selectRealtimeProvider, resolveRealtimeModel, buildGeminiSetup, buildGeminiAudioChunk,
  buildGeminiScreenChunk, buildOpenAIScreenItem,
  buildOpenAISessionUpdate, buildOpenAIAudioChunk, scrubKey, createRealtimeVoice
};
