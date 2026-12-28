'use strict';
// Shared Live Voice controller for Dashboard and Beacon overlay.
// - Captures microphone audio as little-endian PCM16 at the exact sample rate
//   each cloud provider requires (16000 Hz for Gemini Live, 24000 Hz for OpenAI Realtime).
// - Plays returned PCM16 audio chunks via a gapless Web Audio scheduling queue.
// - Stops queued playback immediately on interrupt, stop, or kill switch.
// - Never sends audio while muted or after falling back to offline local Whisper.
(function (root) {
  function base64FromInt16(int16) {
    const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function int16FromBase64(b64) {
    try {
      const bin = atob(String(b64 || ''));
      const len = bin.length - (bin.length % 2);
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
      return new Int16Array(bytes.buffer);
    } catch {
      return new Int16Array(0);
    }
  }

  function resampleToPcm16(floatSamples, inputRate, targetRate) {
    const inRate = Number(inputRate) || 48000;
    const outRate = Number(targetRate) || 16000;
    const ratio = inRate / outRate;
    const outLen = Math.max(1, Math.floor(floatSamples.length / ratio));
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = floatSamples[Math.min(idx, floatSamples.length - 1)] || 0;
      const b = floatSamples[Math.min(idx + 1, floatSamples.length - 1)] || a;
      const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return pcm;
  }

  function parseSampleRate(mimeType, fallbackRate) {
    const m = /rate\s*=\s*(\d{4,6})/i.exec(String(mimeType || ''));
    const parsed = m ? Number(m[1]) : 0;
    if (parsed >= 8000 && parsed <= 96000) return parsed;
    return Number(fallbackRate) || 24000;
  }

  function create(api, { onState = () => {}, onTranscript = () => {}, onFallback = () => {}, onBeforeMicStart = () => {} } = {}) {
    let state = 'idle'; // idle | connecting | listening | thinking | speaking | fallback | error
    let provider = 'local-whisper';
    let sampleRate = 16000;
    let muted = false;
    let reason = '';
    let lastError = '';
    let active = false;
    let speaking = false;
    let startGen = 0;
    let transcripts = [];

    let capCtx = null;
    let capStream = null;
    let capProc = null;

    let playCtx = null;
    let nextPlayTime = 0;
    const activeSources = new Set();

    function snapshot() {
      return {
        state, provider, sampleRate, muted, active, speaking,
        reason, lastError, transcripts: transcripts.slice(-8)
      };
    }

    function emitState() {
      try { onState(snapshot()); } catch { /* ignore */ }
    }

    function pushTranscript(role, text, isFinal) {
      const t = String(text || '').trim();
      if (!t) return;
      const last = transcripts[transcripts.length - 1];
      if (last && last.role === role && !last.final && !isFinal) {
        last.text = (last.text + ' ' + t).trim().slice(-400);
      } else {
        transcripts.push({ role: role || 'assistant', text: t.slice(-400), final: !!isFinal, at: Date.now() });
        while (transcripts.length > 16) transcripts.shift();
      }
      try { onTranscript({ role, text: t, final: !!isFinal, transcripts: transcripts.slice(-8) }); } catch { /* ignore */ }
      emitState();
    }

    function stopPlayback() {
      for (const src of activeSources) {
        try { src.stop(0); } catch { /* ignore */ }
        try { src.disconnect(); } catch { /* ignore */ }
      }
      activeSources.clear();
      if (playCtx) nextPlayTime = playCtx.currentTime;
      else nextPlayTime = 0;
      speaking = false;
    }

    function enqueueAudioChunk(chunk) {
      if (!chunk || !chunk.base64) return;
      if (typeof window === 'undefined' || !(window.AudioContext || window.webkitAudioContext)) return;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!playCtx) {
        try { playCtx = new Ctx(); } catch { return; }
      }
      if (playCtx.state === 'suspended') {
        playCtx.resume().catch(() => {});
      }
      const rate = parseSampleRate(chunk.mimeType, 24000);
      const pcm = int16FromBase64(chunk.base64);
      if (!pcm.length) return;
      const buf = playCtx.createBuffer(1, pcm.length, rate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;

      const src = playCtx.createBufferSource();
      src.buffer = buf;
      src.connect(playCtx.destination);
      const startAt = Math.max(playCtx.currentTime, nextPlayTime);
      nextPlayTime = startAt + buf.duration;
      activeSources.add(src);
      speaking = true;
      if (state !== 'speaking' && active) {
        state = 'speaking';
        emitState();
      }
      src.onended = () => {
        activeSources.delete(src);
        if (activeSources.size === 0) {
          speaking = false;
          if (state === 'speaking' && active) {
            state = 'listening';
            emitState();
          }
        }
      };
      try { src.start(startAt); } catch { activeSources.delete(src); }
    }

    function stopCapture() {
      if (capProc) { try { capProc.disconnect(); } catch { /* ignore */ } capProc = null; }
      if (capStream) { capStream.getTracks().forEach((tr) => tr.stop()); capStream = null; }
      if (capCtx) { try { capCtx.close(); } catch { /* ignore */ } capCtx = null; }
    }

    async function startCapture() {
      if (capCtx) return { ok: true };
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !(window.AudioContext || window.webkitAudioContext)) {
        return { ok: false, error: 'Microphone PCM16 capture is unavailable in this runtime.' };
      }
      try { onBeforeMicStart(); } catch { /* ignore */ }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
      } catch (e) {
        return { ok: false, error: 'Microphone permission denied or unavailable: ' + e.message };
      }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch { /* ignore */ }
      }
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      proc.onaudioprocess = (ev) => {
        if (!active || muted || provider === 'local-whisper') return;
        const input = ev.inputBuffer.getChannelData(0);
        const pcm = resampleToPcm16(input, ctx.sampleRate || 48000, sampleRate);
        const b64 = base64FromInt16(pcm);
        api.realtimeAudio({ base64: b64, sampleRate }).catch(() => {});
      };
      src.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(ctx.destination);
      capStream = stream;
      capCtx = ctx;
      capProc = proc;
      return { ok: true };
    }

    async function start(opts = {}) {
      if (active && state !== 'idle' && state !== 'fallback' && state !== 'error') return snapshot();
      const myGen = ++startGen;
      stopPlayback();
      stopCapture();
      reason = '';
      lastError = '';
      transcripts = [];
      state = 'connecting';
      emitState();
      try {
        const res = await api.realtimeConnect(opts || {});
        if (myGen !== startGen) return snapshot();
        const data = res && res.ok ? res.data : null;
        if (!res || !res.ok || !data) {
          throw new Error((res && res.error) || 'Failed to connect live voice.');
        }
        provider = data.provider || 'local-whisper';
        sampleRate = Number(data.sampleRate) || (provider === 'openai-realtime' ? 24000 : 16000);
        if (data.fallback && provider === 'local-whisper') {
          active = false;
          state = 'fallback';
          reason = data.reason || 'Cloud live voice unavailable; using offline local Whisper.';
          emitState();
          try { onFallback({ provider, reason }); } catch { /* ignore */ }
          return snapshot();
        }
        const mic = await startCapture();
        if (myGen !== startGen) {
          stopCapture();
          try { await api.realtimeDisconnect('cancelled'); } catch { /* ignore */ }
          return snapshot();
        }
        if (!mic.ok) {
          lastError = mic.error;
          reason = mic.error + ' Falling back to local Whisper.';
          active = false;
          state = 'error';
          await api.realtimeDisconnect('mic_error').catch(() => {});
          emitState();
          return snapshot();
        }
        active = true;
        state = 'listening';
        reason = data.reason || ('Connected to ' + provider + ' (' + sampleRate + ' Hz).');
        emitState();
        return snapshot();
      } catch (err) {
        if (myGen !== startGen) return snapshot();
        stopCapture();
        stopPlayback();
        active = false;
        provider = 'local-whisper';
        lastError = String((err && err.message) || err);
        reason = 'Falling back to local Whisper: ' + lastError;
        state = 'fallback';
        emitState();
        try { onFallback({ provider, reason }); } catch { /* ignore */ }
        return snapshot();
      }
    }

    async function stop(stopReason = 'user') {
      startGen++;
      stopPlayback();
      stopCapture();
      active = false;
      state = 'idle';
      reason = '';
      emitState();
      try { await api.realtimeDisconnect(stopReason); } catch { /* ignore */ }
      return snapshot();
    }

    function setMuted(explicit) {
      muted = typeof explicit === 'boolean' ? explicit : !muted;
      if (muted && state === 'listening') reason = 'Microphone muted.';
      else if (!muted && state === 'listening') reason = 'Listening on ' + provider + ' (' + sampleRate + ' Hz).';
      emitState();
      return muted;
    }

    async function interrupt() {
      stopPlayback();
      if (active) {
        state = 'listening';
        reason = 'Interrupted.';
        emitState();
        try { await api.realtimeInterrupt(); } catch { /* ignore */ }
      }
      return snapshot();
    }

    const offs = [
      api.on('realtime:event', (ev) => {
        if (!ev) return;
        if (ev.provider) provider = ev.provider;
        if (ev.sampleRate) sampleRate = Number(ev.sampleRate) || sampleRate;
        switch (ev.type) {
          case 'connecting':
            state = 'connecting';
            reason = ev.reason || 'Connecting...';
            break;
          case 'connected':
          case 'ready':
            if (active) state = speaking ? 'speaking' : 'listening';
            if (ev.reason) reason = ev.reason;
            break;
          case 'thinking':
            if (active) state = 'thinking';
            break;
          case 'speaking':
            if (active) state = 'speaking';
            break;
          case 'listening':
          case 'turn_complete':
            if (active && activeSources.size === 0) state = 'listening';
            break;
          case 'interrupted':
            stopPlayback();
            if (active) state = 'listening';
            reason = 'Interrupted.';
            break;
          case 'fallback':
            stopCapture();
            stopPlayback();
            active = false;
            provider = 'local-whisper';
            state = 'fallback';
            reason = ev.reason || 'Fell back to offline local Whisper.';
            try { onFallback({ provider, reason }); } catch { /* ignore */ }
            break;
          case 'error':
            lastError = ev.error || 'Realtime voice error.';
            state = 'error';
            reason = lastError;
            break;
          case 'closed':
          case 'disconnected':
            if (active && ev.reason !== 'reconnect') {
              stopCapture();
              stopPlayback();
              active = false;
              if (state !== 'fallback' && state !== 'error') {
                state = 'idle';
                reason = '';
              }
            }
            break;
          default:
            break;
        }
        emitState();
      }),
      api.on('realtime:audio', (chunk) => {
        if (!active) return;
        enqueueAudioChunk(chunk);
      }),
      api.on('realtime:transcript', (tr) => {
        if (!tr || !tr.text) return;
        pushTranscript(tr.role || 'assistant', tr.text, tr.final);
      }),
      api.on('kill:triggered', () => {
        startGen++;
        stopPlayback();
        stopCapture();
        active = false;
        state = 'idle';
        reason = '';
        transcripts = [];
        emitState();
      })
    ];

    function destroy() {
      startGen++;
      stopPlayback();
      stopCapture();
      if (playCtx) { try { playCtx.close(); } catch { /* ignore */ } playCtx = null; }
      for (const off of offs) { try { off(); } catch { /* ignore */ } }
    }

    return { start, stop, setMuted, interrupt, snapshot, destroy, isActive: () => active, isMuted: () => muted };
  }

  function line(t) {
    const source = t.role==='user'?'You':t.role==='system'?'local':'AI';
    return source+' · '+t.text;
  }
  root.LiveVoice = { line, create, resampleToPcm16, parseSampleRate, int16FromBase64, base64FromInt16 };
})(typeof window !== 'undefined' ? window : globalThis);
