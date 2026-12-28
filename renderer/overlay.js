'use strict';
/* global beacon */
// Kestrel Beacon floating widget: geometric diamond animation, drag-to-move,
// corner presets, mini-thread, voice input, task pill, kill switch, and proper
// IPC listener cleanup.
const btn = document.getElementById('beacon-btn');
const canvas = document.getElementById('beacon-canvas');
const ctx = canvas.getContext('2d');
const quickAsk = document.getElementById('quick-ask');
const quickInput = document.getElementById('quick-input');
const miniThread = document.getElementById('mini-thread');
const bubble = document.getElementById('bubble');
const taskPill = document.getElementById('task-pill');
const taskLabel = document.getElementById('task-label');
const micBtn = document.getElementById('quick-mic');
const listenDot = document.getElementById('listen-dot');
const listenText = document.getElementById('listen-text');
const specChip = document.getElementById('spec-chip');
const muteBtn = document.getElementById('mute-btn');
const quickWakeMute=document.getElementById('quick-wake-mute');
quickWakeMute.onclick=async()=>{
  const answer=await beacon.alwaysOnMute(!aoMuted);
  if(answer.ok) updateListenUI(answer.data.status);
};
const listenPill = document.getElementById('listen-pill');
const orbHint = document.getElementById('orb-hint');
const quickCloseBtn = document.getElementById('quick-close');
const keyWarnDot = document.getElementById('key-warn-dot');
const tetherSvg = document.getElementById('tether-svg');
const tetherPathEl = document.getElementById('tether-path');
const tetherEdgeEl = document.getElementById('tether-edge');
const tetherDotEl = document.getElementById('tether-knot-dot');
const BL = (typeof BeaconLayout !== 'undefined') ? BeaconLayout : null;
const REDUCED_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

// Spatial side state (mirroring opposite side of orb with hysteresis handled in main).
let layoutSide = 'lhs';
let layoutVSide = 'up';
let lastOrbCx = null;
let lastOrbCy = null;
let nearNotchDock = false;
let dragVelocity = 0;

// Tethered spring animation state for the prompt box & bubble unfurl.
let askSpring = { value: 0, velocity: 0, settled: true };
let bubbleSpring = { value: 0, velocity: 0, settled: true };
let springTargetAsk = 0;
let springTargetBubble = 0;
let lastFrameTs = 0;
let physicsRaf = null;

function applyLayoutState(layout) {
  if (!layout) return;
  layoutSide = layout.side === 'rhs' ? 'rhs' : 'lhs';
  layoutVSide = layout.vSide === 'down' ? 'down' : 'up';
  if (Number.isFinite(layout.orbCx)) lastOrbCx = layout.orbCx;
  if (Number.isFinite(layout.orbCy)) lastOrbCy = layout.orbCy;
  document.body.setAttribute('data-side', layoutSide);
  document.body.setAttribute('data-vside', layoutVSide);
  schedulePhysics();
}

function updateTetherSvg() {
  if (!tetherSvg || !tetherPathEl || !tetherEdgeEl || !tetherDotEl || !BL) return;
  tetherSvg.classList.toggle('style-stick', guideStyle === 'stick');
  const askOpen = !quickAsk.classList.contains('hidden');
  const bubbleOpen = !bubble.classList.contains('hidden');
  const targetEl = askOpen ? quickAsk : (bubbleOpen ? bubble : null);
  const progress = askOpen ? askSpring.value : bubbleSpring.value;
  if (!targetEl || progress <= 0.02) {
    tetherSvg.classList.remove('active');
    return;
  }
  const orbRect = btn.getBoundingClientRect();
  const panelRect = targetEl.getBoundingClientRect();
  if (!orbRect.width || !panelRect.width) {
    tetherSvg.classList.remove('active');
    return;
  }
  const orbCx = orbRect.left + orbRect.width / 2;
  const orbCy = orbRect.top + orbRect.height / 2;
  const orbR = Math.min(orbRect.width, orbRect.height) / 2 - 4;
  const fromX = layoutSide === 'rhs' ? (orbCx + orbR) : (orbCx - orbR);
  const fromY = orbCy;
  const toX = layoutSide === 'rhs' ? panelRect.left : panelRect.right;
  const toY = layoutVSide === 'down'
    ? Math.min(panelRect.bottom - 14, Math.max(panelRect.top + 18, orbCy))
    : Math.max(panelRect.top + 14, Math.min(panelRect.bottom - 18, orbCy));
  const tension = Math.min(1, Math.max(0.15, progress * 0.8 + Math.min(0.45, dragVelocity * 0.02)));
  const curve = BL.computeTetherPath({ fromX, fromY, toX, toY, tension, side: layoutSide });
  tetherPathEl.setAttribute('d', curve.d);
  tetherEdgeEl.setAttribute('d', curve.d);
  tetherDotEl.setAttribute('cx', toX.toFixed(1));
  tetherDotEl.setAttribute('cy', toY.toFixed(1));
  tetherSvg.classList.add('active');
}

function applyPanelSpring(el, val) {
  if (!el) return;
  const p = Math.max(0, Math.min(1.08, val));
  const op = Math.max(0, Math.min(1, val));
  const scale = 0.84 + 0.16 * p;
  const dir = layoutSide === 'rhs' ? -1 : 1;
  const shiftX = (1 - p) * 14 * dir;
  const shiftY = (1 - p) * (layoutVSide === 'down' ? -6 : 6);
  el.style.transform = `translate3d(${shiftX.toFixed(2)}px, ${shiftY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
  el.style.opacity = op.toFixed(3);
}

function stepPhysics(ts) {
  physicsRaf = null;
  if (!BL) return;
  const dt = lastFrameTs ? (ts - lastFrameTs) / 1000 : 1 / 60;
  lastFrameTs = ts;
  dragVelocity *= 0.82;
  if (dragVelocity < 0.05) dragVelocity = 0;

  askSpring = BL.stepSpring(askSpring, springTargetAsk, dt, { reducedMotion: REDUCED_MOTION });
  bubbleSpring = BL.stepSpring(bubbleSpring, springTargetBubble, dt, { reducedMotion: REDUCED_MOTION });

  if (!quickAsk.classList.contains('hidden')) {
    applyPanelSpring(quickAsk, askSpring.value);
    if (springTargetAsk === 0 && askSpring.settled) {
      quickAsk.classList.add('hidden');
      quickAsk.style.transform = '';
      quickAsk.style.opacity = '';
    }
  }
  if (!bubble.classList.contains('hidden')) {
    applyPanelSpring(bubble, bubbleSpring.value);
    if (springTargetBubble === 0 && bubbleSpring.settled) {
      bubble.classList.add('hidden');
      bubble.style.transform = '';
      bubble.style.opacity = '';
    }
  }
  updateTetherSvg();
  if (!askSpring.settled || !bubbleSpring.settled || dragVelocity > 0.05) {
    physicsRaf = requestAnimationFrame(stepPhysics);
  }
}

function schedulePhysics() {
  if (REDUCED_MOTION) {
    if (springTargetAsk === 0) { quickAsk.classList.add('hidden'); quickAsk.style.transform = ''; quickAsk.style.opacity = ''; }
    else { quickAsk.classList.remove('hidden'); quickAsk.style.transform = 'none'; quickAsk.style.opacity = '1'; }
    if (springTargetBubble === 0) { bubble.classList.add('hidden'); bubble.style.transform = ''; bubble.style.opacity = ''; }
    else { bubble.classList.remove('hidden'); bubble.style.transform = 'none'; bubble.style.opacity = '1'; }
    askSpring = { value: springTargetAsk, velocity: 0, settled: true };
    bubbleSpring = { value: springTargetBubble, velocity: 0, settled: true };
    updateTetherSvg();
    return;
  }
  if (!physicsRaf) {
    lastFrameTs = 0;
    physicsRaf = requestAnimationFrame(stepPhysics);
  }
}

// True radius click-through: only the circular Beacon orb and visible UI panels
// capture mouse input; every transparent pixel outside them passes clicks straight through.
let lastMouseIgnore = true;
let orbHovered = false;
function setMouseIgnore(ignore) {
  if (ignore === lastMouseIgnore) return;
  lastMouseIgnore = ignore;
  if (beacon && typeof beacon.setMouseIgnore === 'function') {
    beacon.setMouseIgnore(ignore).catch(() => {});
  }
}
function pointInRect(x, y, el) {
  if (!el || el.classList.contains('hidden')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}
function pointInOrb(x, y) {
  const r = btn.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const rad = Math.min(r.width, r.height) / 2;
  return Math.hypot(x - cx, y - cy) <= rad;
}
function syncOrbHint() {
  if (!orbHint) return;
  const show = orbHovered && quickAsk.classList.contains('hidden') && bubble.classList.contains('hidden') && listenPill.classList.contains('hidden');
  orbHint.classList.toggle('hidden', !show);
}
function syncListenPillVisibility() {
  if (!listenPill) return;
  // Stay calm & hidden during dormant idle_wake / off; only show when in an active
  // session (greeting, conversing, speaking, thinking, listening) or explicitly muted.
  const active = ['listening', 'greeting', 'conversing', 'speaking', 'thinking', 'muted'].includes(aoState);
  listenPill.classList.toggle('hidden', !active);
  syncOrbHint();
}
function updateHitTest(clientX, clientY) {
  if (drag) { setMouseIgnore(false); return; }
  const inOrb = pointInOrb(clientX, clientY);
  if (inOrb !== orbHovered) { orbHovered = inOrb; syncOrbHint(); }
  const interactive = inOrb
    || pointInRect(clientX, clientY, document.getElementById("consent-bar"))
    || pointInRect(clientX, clientY, quickAsk)
    || pointInRect(clientX, clientY, bubble)
    || pointInRect(clientX, clientY, taskPill)
    || pointInRect(clientX, clientY, listenPill);
  setMouseIgnore(!interactive);
}
document.addEventListener('mousemove', (e) => updateHitTest(e.clientX, e.clientY), { passive: true });
document.addEventListener('mouseleave', () => {
  orbHovered = false;
  syncOrbHint();
  if (!drag) setMouseIgnore(true);
});

let state = 'idle';
let aoState = 'off';
let aoEnabled = false;
let aoMuted = false;
const originalMark = new Image();
originalMark.src = '../assets/brand/mark.svg';
let emblem='guide';
beacon.on('beacon:emblem',value=>emblem=value);
beacon.emblem().then(r=>{if(r.ok) emblem=r.data;});
let guideStyle = 'rope';
let t = 0;
let activeStreamId = null;
let streamSeq = 0;
let bubbleTimer = null;
let lastBubble = '';
let voiceRec = null;

function draw() {
  const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2;
  ctx.clearRect(0, 0, w, h);
  const energy = state === 'listening' ? 1.8 : state === 'thinking' ? 2.4 : 0.9;
  const pulse = Math.sin(t * 0.05 * energy);

  // Companion badge
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30, 26, 52, 0.98)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = state === 'listening' ? '#f87171' : 'rgba(184, 161, 255, 0.9)';
  ctx.stroke();

  // Breathing geometric ring
  ctx.beginPath();
  ctx.arc(cx, cy, 34 + pulse * 2.5, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(231, 241, 238, 0.42)';
  ctx.stroke();

  // Draw the single active guide-style emblem inside the home Beacon badge.
  const breath = 1 + pulse * 0.04;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(breath, breath);
  if(emblem==='falcon' && originalMark.naturalWidth){
    ctx.beginPath();
    ctx.arc(0,0,34,0,Math.PI*2);
    ctx.fillStyle='#191847';
    ctx.fill();
    ctx.drawImage(originalMark,-31,-32,62,62);
  } else if(emblem==='night'){
    ctx.fillStyle='#f4d789';
    ctx.fill(new Path2D('M5 -24 A24 24 0 1 0 23 11 A25 25 0 0 1 5 -24 M15 -19 L17 -12 L24 -10 L17 -8 L15 -1 L13 -8 L6 -10 L13 -12 Z'));
  } else if (guideStyle === 'stick' && typeof GuideStick !== 'undefined') {
    GuideStick.drawEmblem(ctx, 0, 2, 74);
  } else if (typeof GuideRope !== 'undefined') {
    GuideRope.drawEmblem(ctx, 0, 0, 82);
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = state === 'listening' ? '#f87171' : '#2dd4bf';
    ctx.fill();
  }
  ctx.restore();

  t++;
  requestAnimationFrame(draw);
}
draw();

function setState(s) { state = s; btn.className = s; }
function showBubble(text, source = 'local') {
  bubble.dataset.answerSource = source;
  const has = !!text;
  bubble.textContent = text || '';
  if (has) {
    bubble.classList.remove('hidden');
    springTargetBubble = 1;
  } else {
    springTargetBubble = 0;
  }
  schedulePhysics();
  syncOrbHint();
}
function openAsk() {
  quickAsk.classList.remove('hidden');
  springTargetAsk = 1;
  setMouseIgnore(false);
  schedulePhysics();
  syncOrbHint();
  quickInput.focus();
}
function closeAsk() {
  springTargetAsk = 0;
  setState('idle');
  schedulePhysics();
  syncOrbHint();
}
function appendMini(role, text, source = 'local') {
  miniThread.classList.remove('hidden');
  const el = document.createElement('div');
  el.className = 'mini-msg ' + role;
  el.textContent = String(text || '');
  if (role === 'assistant') el.dataset.answerSource = source;
  miniThread.appendChild(el);
  while (miniThread.children.length > 8) miniThread.removeChild(miniThread.firstChild);
  miniThread.scrollTop = miniThread.scrollHeight;
  return el;
}

// Drag vs click vs drag-wiggle nudge handling
let drag = null;
let wiggleSamples = [];
let wiggleTriggered = false;
function detectWiggle(samples) {
  if (samples.length < 4) return false;
  const nowT = samples[samples.length - 1].t;
  const recent = samples.filter((s) => nowT - s.t <= 800);
  let pathPx = 0, reversals = 0, lastDir = 0;
  for (let i = 1; i < recent.length; i++) {
    const dx = recent[i].x - recent[i - 1].x;
    const dy = recent[i].y - recent[i - 1].y;
    pathPx += Math.hypot(dx, dy);
    if (Math.abs(dx) >= 4) {
      const dir = dx > 0 ? 1 : -1;
      if (lastDir !== 0 && dir !== lastDir) reversals++;
      lastDir = dir;
    }
  }
  return pathPx >= 48 && reversals >= 3;
}
btn.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const startOrbX = Number.isFinite(lastOrbCx) ? lastOrbCx : (window.screenX + btn.getBoundingClientRect().left + btn.offsetWidth / 2);
  const startOrbY = Number.isFinite(lastOrbCy) ? lastOrbCy : (window.screenY + btn.getBoundingClientRect().top + btn.offsetHeight / 2);
  drag = { sx: e.screenX, sy: e.screenY, lx: e.screenX, ly: e.screenY, startOrbX, startOrbY, moved: false };
  nearNotchDock = false;
  btn.removeAttribute('data-dock-ready');
  wiggleSamples = [{ x: e.screenX, y: e.screenY, t: Date.now() }];
  wiggleTriggered = false;
  try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});
btn.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.screenX - drag.lx;
  const dy = e.screenY - drag.ly;
  if (Math.abs(e.screenX - drag.sx) + Math.abs(e.screenY - drag.sy) > 5) drag.moved = true;
  if (drag.moved && (dx || dy)) {
    drag.lx = e.screenX;
    drag.ly = e.screenY;
    dragVelocity = Math.min(28, Math.hypot(dx, dy));
    // Track unclamped virtual orb position directly from pointer delta so dragging
    // past the top window edge smoothly flips vSide to 'down' instead of stalling.
    const wantX = drag.startOrbX + (e.screenX - drag.sx);
    const wantY = drag.startOrbY + (e.screenY - drag.sy);
    const movePromise = typeof beacon.moveTo === 'function'
      ? beacon.moveTo(wantX, wantY)
      : beacon.moveBy(dx, dy);
    movePromise.then((r) => {
      if (r && r.ok && r.data) {
        applyLayoutState(r.data);
        nearNotchDock = !!r.data.nearNotch;
        if (nearNotchDock) btn.setAttribute('data-dock-ready', 'true');
        else btn.removeAttribute('data-dock-ready');
      }
    }).catch(() => {});
    schedulePhysics();
    wiggleSamples.push({ x: e.screenX, y: e.screenY, t: Date.now() });
    if (!wiggleTriggered && detectWiggle(wiggleSamples)) {
      wiggleTriggered = true;
      beacon.alwaysOnWake('wiggle').catch(() => {});
    }
  }
});
btn.addEventListener('pointerup', () => {
  const moved = drag && drag.moved;
  const shouldDock = moved && nearNotchDock;
  drag = null;
  nearNotchDock = false;
  btn.removeAttribute('data-dock-ready');
  if (shouldDock && typeof beacon.dockToNotch === 'function') {
    closeAsk();
    beacon.dockToNotch(true).catch(() => {});
    return;
  }
  if (!moved) {
    if (springTargetAsk === 0 || quickAsk.classList.contains('hidden')) {
      openAsk();
      beacon.alwaysOnWake('nudge').catch(() => {});
    } else {
      closeAsk();
    }
  }
});
btn.addEventListener('pointercancel', () => {
  drag = null;
  nearNotchDock = false;
  btn.removeAttribute('data-dock-ready');
});

quickInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') send();
  if (e.key === 'Escape') { closeAsk(); beacon.ttsStop(); }
});

function formatReply(val) {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object') return String(val.text || val.detail || val.message || '');
  return '';
}

beacon.on('privacy:changed',()=>miniThread.replaceChildren());
async function send(overrideText, extra = {}) {
  const text = String(overrideText !== undefined ? overrideText : quickInput.value).trim();
  if (!text) return;
  quickInput.value = '';
  const askOpen = !quickAsk.classList.contains('hidden');
  appendMini('user', extra.dictationTarget || /^(?:(?:hey kestrel|kestrel|please|can you|could you|zara|कृपया)[,\s]+)*(?:dictate|type|लिखो|टाइप)[,:\s]/i.test(text) ? 'Dictation' : text);
  let liveEl = null;
  if (askOpen) {
    liveEl = appendMini('assistant', '...');
    showBubble('');
  } else {
    showBubble('...');
  }
  setState('thinking');
  const id = 'companion-'+(++streamSeq);
  activeStreamId = id;
  let acc = '';
  const offToken = beacon.on('llm:token', (d) => {
    if (d && d.streamId === id) {
      acc += d.delta;
      if (liveEl) { liveEl.dataset.answerSource = 'AI'; liveEl.textContent = acc; miniThread.scrollTop = miniThread.scrollHeight; }
      else showBubble(acc, 'AI');
    }
  });
  try {
    if(askOpen && document.hasFocus() && /(?:click|point|underline|note on|circle|screen|press|type|paste|number|highlight|क्लिक|स्क्रीन|निशान|दिखाओ|नंबर)/iu.test(text)) await beacon.release();
    const r = await beacon.chatSend({ text, streamId: id, ...extra });
    if (!r.ok) throw new Error(r.error);
    const out = acc || formatReply(r.data);
    if (liveEl) {
      liveEl.dataset.answerSource = answerSource(r.data);
      liveEl.textContent = out || '';
      miniThread.scrollTop = miniThread.scrollHeight;
    } else {
      showBubble(out, answerSource(r.data));
      if (out) appendMini('assistant', out, answerSource(r.data));
    }
  } catch (err) {
    if (liveEl) { liveEl.textContent = err.message; miniThread.scrollTop = miniThread.scrollHeight; }
    else showBubble(err.message);
  } finally {
    offToken();
    activeStreamId = null;
    setState('idle');
  }
}

document.getElementById('quick-send').addEventListener('click', () => send());
if (quickCloseBtn) quickCloseBtn.addEventListener('click', () => { closeAsk(); beacon.ttsStop(); });
document.getElementById('open-dash').addEventListener('click', () => beacon.openDashboard());
const unlockButton = document.getElementById('quick-unlock');
function showLock(locked) { unlockButton.classList.toggle('hidden', !locked); }
beacon.on('kill:locked', showLock);
beacon.status().then(result => { if (result.ok) showLock(result.data.killed); });
unlockButton.addEventListener('click', () => beacon.resetKillSwitch());
document.getElementById('kill-btn').addEventListener('click', () => beacon.killSwitch('beacon'));
document.getElementById('task-stop').addEventListener('click', () => beacon.killSwitch('stop_command'));
const clearButton=document.getElementById('quick-clear');
beacon.on('guide:state',({active})=>clearButton.classList.toggle('hidden',!active));
clearButton.onclick=()=>beacon.clearMarks();
const guideButton=document.getElementById('quick-guide');
function updateGuide(prefs){
  guideButton.setAttribute('aria-pressed',!!prefs.only);
}
beacon.on('guide:changed',updateGuide);
beacon.guideMode().then(r=>{if(r.ok) updateGuide(r.data);});
guideButton.onclick=async()=>{
  const result=await beacon.toggleGuide();
  if(!result.ok) appendMini('assistant',result.error);
};
document.getElementById('dock-to').addEventListener('change', event => {
  beacon.setCorner(event.target.value);
  event.target.value = '';
});

// Hold-to-talk voice capture in Beacon overlay quick-ask (uses the exact same
// local voice:transcribe faster-whisper path as the Dashboard; never opens dashboard).
let voiceEntry = null;
let voiceEpoch = 0, openingMic = false;
async function startOverlayVoice(dictate = false) {
  if (voiceEntry || openingMic) return;
  const epoch = ++voiceEpoch;
  beacon.ttsStop();
  if (!navigator.mediaDevices || !window.MediaRecorder) { showBubble('Voice capture unavailable.'); return; }
  let stream;
  openingMic = true;
  const target = dictate ? beacon.dictationTarget().catch(()=>null) : null;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { if (epoch === voiceEpoch) showBubble('Microphone error: ' + e.message); return; }
  finally { if (epoch === voiceEpoch) openingMic = false; }
  if (epoch !== voiceEpoch) { stream.getTracks().forEach(t=>t.stop()); return; }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const entry = { rec, stream, chunks: [], cancelled: false, mime: rec.mimeType || mime || 'audio/webm' };
  voiceRec = rec;
  voiceEntry = entry;
  if (typeof stopWakeMic === 'function') stopWakeMic();
  micBtn.classList.add('recording');
  micBtn.setAttribute('aria-pressed', 'true');
  setState('listening');
  showBubble(dictate ? 'Dictating locally. Press the shortcut again to type, Esc to cancel.' : 'Recording… release or press the shortcut again. Esc cancels.');
  rec.ondataavailable = (e) => { if (e.data && e.data.size) entry.chunks.push(e.data); };
  rec.onstop = async () => {
    if (voiceEntry === entry) { voiceEntry = null; voiceRec = null; }
    micBtn.classList.remove('recording');
    micBtn.setAttribute('aria-pressed', 'false');
    entry.stream.getTracks().forEach((tr) => tr.stop());
    if (typeof syncWakeMic === 'function') syncWakeMic();
    if (entry.cancelled) { setState('idle'); showBubble('Recording cancelled.'); return; }
    const blob = new Blob(entry.chunks, { type: entry.mime });
    if (blob.size < 500) { setState('idle'); showBubble('Recording too short.'); return; }
    showBubble('Transcribing locally...');
    try {
      const u8 = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      const r = await beacon.voiceTranscribe({ audioBase64: btoa(bin), mime: entry.mime, final: true, openMic: false });
      if (epoch !== voiceEpoch) return;
      if (r && r.ok && r.data && r.data.ok && r.data.text) {
        const destination = await target;
        if (epoch !== voiceEpoch) return;
        if (dictate && !destination?.data?.title) {
          setState('idle'); showBubble('Could not verify the dictation target. Nothing typed.'); return;
        }
        await send(dictate ? 'dictate ' + r.data.text : r.data.text, {
          source:'voice',final:true,openMic:false,dictationTarget:destination?.data
        });
      } else {
        setState('idle');
        showBubble((r && r.data && r.data.error) || (r && r.error) || 'No speech recognized.');
      }
    } catch (err) {
      setState('idle');
      showBubble('Transcription error: ' + err.message);
    }
  };
  rec.start();
}
function stopOverlayVoice(cancelled) {
  if (cancelled || openingMic) { voiceEpoch++; openingMic = false; }
  if (!voiceEntry) return;
  voiceEntry.cancelled ||= !!cancelled;
  try { if (voiceEntry.rec.state !== 'inactive') voiceEntry.rec.stop(); } catch { /* ignore */ }
}
micBtn.addEventListener('pointerdown', (e) => {
  if (e.button === 0) {
    e.preventDefault();
    micBtn.setPointerCapture(e.pointerId);
    startOverlayVoice();
  }
});
['pointerup', 'pointercancel'].forEach((ev) => micBtn.addEventListener(ev, () => {
  if (voiceEntry || openingMic) stopOverlayVoice(ev === 'pointercancel');
}));
document.addEventListener('keydown', (e) => {
  if(e.key==='Escape') {
    if(voiceEntry || openingMic) stopOverlayVoice(true);
    else if(springTargetAsk){ closeAsk();beacon.release(); }
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'&&!e.repeat&&springTargetAsk){
    e.preventDefault();
    if(voiceEntry||openingMic) stopOverlayVoice(false);
    else startOverlayVoice();
  }
});

beacon.on('beacon:open-ask',data=>{
  if(data?.toggle && springTargetAsk){closeAsk();beacon.release();}
  else openAsk();
});
beacon.on('beacon:bubble', (d) => {
  if (!d || typeof d.text !== 'string') return;
  lastBubble = d.text;
  if (d.streaming) { clearTimeout(bubbleTimer); setState('thinking'); showBubble(d.text || '...', answerSource(d)); return; }
  setState('idle');
  showBubble(d.text, answerSource(d));
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { if (bubble.textContent === lastBubble) showBubble(''); }, d.kind === 'guidance' ? 30000 : 12000);
});
beacon.on('task:event', (e) => {
  if (!e) return;
  if (e.type === 'step' && e.status === 'running') {
    taskLabel.textContent = 'Task: ' + e.label;
    taskPill.classList.remove('hidden');
  } else if (e.type === 'status' && ['completed', 'cancelled', 'failed'].includes(e.status)) {
    taskPill.classList.add('hidden');
  }
});
beacon.on('voice:toggle', data => voiceEntry || openingMic ? stopOverlayVoice(false) : startOverlayVoice(!!data?.dictate));
beacon.on('kill:triggered', event => {
  vadQueue = [];
  vadSpeechChunks = [];
  vadSpeaking = false;
  stopOverlayVoice(true);
  if (activeStreamId) beacon.chatCancel(activeStreamId);
  taskPill.classList.add('hidden');
  setState('idle');
  showBubble(event?.reason==='guide_only' ? 'Guide only' : 'Stopped.');
});

beacon.on('guide:style', (d) => {
  if (d && (d.style === 'rope' || d.style === 'stick')) guideStyle = d.style;
});

// --- Always-on listening indicator, mute, specialist chip, & on-device VAD wake loop ---
const STATE_LABELS = {
  off: 'Off',
  muted: 'Muted',
  idle_wake: 'Wake word',
  greeting: 'Speaking',
  conversing: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking'
};
function updateListenUI(st) {
  if (!st) return;
  aoState = st.state || 'off';
  aoEnabled = !!st.enabled;
  aoMuted = !!st.muted;
  if (listenDot) listenDot.className = 'listen-dot ' + aoState;
  if (listenText) listenText.textContent = STATE_LABELS[aoState] || aoState;
  quickWakeMute.classList.toggle('hidden',!aoEnabled);
  quickWakeMute.setAttribute('aria-pressed',String(aoMuted));
  quickWakeMute.title=(aoMuted?'Unmute':'Mute')+' hands-free listening';
  quickWakeMute.setAttribute('aria-label',quickWakeMute.title);
  if (muteBtn) {
    muteBtn.textContent = aoMuted ? 'Unmute' : 'Mute';
    muteBtn.classList.toggle('muted', aoMuted);
  }
  if (st.specialistLabel && specChip) specChip.textContent = String(st.specialistLabel).split(' ')[0];
  // Only show the active pulsing ring during a real session, never during dormant idle_wake.
  if (aoState === 'conversing' || aoState === 'listening') setState('listening');
  else if (aoState === 'thinking' || aoState === 'speaking' || aoState === 'greeting') setState('thinking');
  else setState('idle');
  syncListenPillVisibility();
  syncWakeMic();
}
if (muteBtn) muteBtn.addEventListener('click', () => beacon.alwaysOnMute().catch(() => {}));
beacon.on('alwayson:state', updateListenUI);
beacon.on('perch:meeting', (st) => { meetingRecordingActive = !!(st && st.recording); syncWakeMic(); });
beacon.on('alwayson:utterance', (d) => { if (d && d.text) send(d.text, { source: 'voice', final: true, openMic: true }); });
beacon.on('specialist:changed', (d) => {
  if (d && specChip) specChip.textContent = d.shortLabel || String(d.label || 'General').split(' ')[0];
});
beacon.on('beacon:layout', applyLayoutState);
beacon.on('keys:expiry-report', (report) => {
  if (!keyWarnDot || !report || !report.summary) return;
  const s = report.summary;
  const crit = (s.expired || 0) + (s.missing || 0) + (s.malformed || 0);
  const warn = s.expiring || 0;
  const show = crit > 0 || warn > 0;
  keyWarnDot.classList.toggle('hidden', !show);
  keyWarnDot.classList.toggle('critical', crit > 0);
  if (show) {
    btn.title = crit > 0
      ? `Kestrel: ${crit} key issue(s): click Open to manage`
      : `Kestrel: ${warn} key(s) expiring soon`;
  }
});
if (typeof beacon.getLayout === 'function') {
  beacon.getLayout().then((r) => { if (r && r.ok && r.data) applyLayoutState(r.data); }).catch(() => {});
}
window.addEventListener('resize', () => schedulePhysics());

// Single microphone owner (A1), continuous speech with queue (V8), and adaptive
// noise-floor / speaker echo guard (V9).
let wakeGeneration = 0, wakeOpening = false;
let vadCtx = null, vadStream = null, vadProc = null, vadBusy = false;
let vadSpeechChunks = [], vadSilentFrames = 0, vadSpeaking = false;
let vadQueue = [];
let vadNoiseFloor = 0.008;
let vadConsecHot = 0;
let ttsCooldownUntil = 0, stopOnly = false;
let meetingRecordingActive = false;

function currentMicOwner() {
  if (typeof liveVoice !== 'undefined' && liveVoice && liveVoice.isActive && liveVoice.isActive()) return 'live';
  if (voiceRec) return 'ptt';
  if (meetingRecordingActive) return 'meeting';
  if ((aoEnabled || aoState === 'conversing') && !aoMuted) return 'wake';
  return 'none';
}

function flushVadQueue() {
  if (vadBusy || !vadQueue.length) return;
  const next = vadQueue.shift();
  vadBusy = true;
  beacon.alwaysOnAudio(next)
    .finally(() => { vadBusy = false; flushVadQueue(); })
    .catch(() => {});
}

function encodeWav16k(floatSamples, inputRate) {
  const ratio = inputRate / 16000;
  const outLen = Math.max(1, Math.floor(floatSamples.length / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(floatSamples.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, floatSamples[idx]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const buf = new ArrayBuffer(44 + pcm.byteLength);
  const view = new DataView(buf);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + pcm.byteLength, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeStr(36, 'data'); view.setUint32(40, pcm.byteLength, true);
  new Uint8Array(buf, 44).set(new Uint8Array(pcm.buffer));
  return new Uint8Array(buf);
}
function stopWakeMic() {
  wakeGeneration++;
  wakeOpening=false;
  vadQueue=[];
  if (vadProc) { try { vadProc.disconnect(); } catch { /* ignore */ } vadProc = null; }
  if (vadStream) { vadStream.getTracks().forEach((tr) => tr.stop()); vadStream = null; }
  if (vadCtx) { try { vadCtx.close(); } catch { /* ignore */ } vadCtx = null; }
  vadSpeechChunks = []; vadSpeaking = false; vadSilentFrames = 0; vadConsecHot = 0;
}
async function syncWakeMic() {
  const owner = currentMicOwner();
  if (owner !== 'wake') { stopWakeMic(); return; }
  if (wakeOpening || vadCtx || !navigator.mediaDevices || !window.AudioContext) return;
  const generation=++wakeGeneration;
  wakeOpening=true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (generation!==wakeGeneration || currentMicOwner()!=='wake') {
      stream.getTracks().forEach(t=>t.stop());
      return;
    }
    vadStream=stream;
    for (const track of stream.getAudioTracks()) track.addEventListener('ended',()=>{
      if (generation!==wakeGeneration) return;
      stopWakeMic();
      if (listenText) listenText.textContent='Mic disconnected';
      const next=wakeGeneration;
      setTimeout(()=>{ if (next===wakeGeneration) syncWakeMic(); },500);
    },{once:true});
    if (listenText) listenText.textContent=STATE_LABELS[aoState] || aoState;
    vadCtx = new AudioContext();
    const src = vadCtx.createMediaStreamSource(vadStream);
    vadProc = vadCtx.createScriptProcessor(4096, 1, 1);
    const rate = vadCtx.sampleRate || 48000;
    vadProc.onaudioprocess = (ev) => {
      if (currentMicOwner() !== 'wake') return;
      const data = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      // During output, local recognition can only interrupt. Never route
      // audio captured during playback as a command or an approval.
      if (aoState === 'speaking' || aoState === 'greeting') ttsCooldownUntil = Date.now()+600;
      if (Date.now() < ttsCooldownUntil && (vadSpeaking || rms > 0.022)) stopOnly = true;
      if (!vadSpeaking) {
        vadNoiseFloor = vadNoiseFloor * 0.95 + Math.min(rms, 0.05) * 0.05;
      }
      const speechThresh = Math.max(0.022, vadNoiseFloor * 2.6);

      if (rms > speechThresh) {
        vadConsecHot++;
        vadSpeaking = true;
        vadSilentFrames = 0;
        vadSpeechChunks.push(new Float32Array(data));
      } else if (vadSpeaking) {
        vadConsecHot = 0;
        vadSpeechChunks.push(new Float32Array(data));
        vadSilentFrames++;
      } else {
        vadConsecHot = 0;
      }
      const totalSamples = vadSpeechChunks.reduce((a, c) => a + c.length, 0);
      const sec = totalSamples / rate;
      // V8 fix: natural end-of-speech silence detection, 30s safety ceiling (not 4s),
      // and queued dispatch so speech arriving during transcription is never dropped.
      if (vadSpeaking && (vadSilentFrames >= 10 || sec >= 30.0)) {
        const chunks = vadSpeechChunks;
        vadSpeechChunks = []; vadSpeaking = false; vadSilentFrames = 0; vadConsecHot = 0;
        const interruptOnly = stopOnly;
        stopOnly = false;
        if (sec < 0.35) return;
        const merged = new Float32Array(totalSamples);
        let off = 0;
        for (const c of chunks) { merged.set(c, off); off += c.length; }
        const wav = encodeWav16k(merged, rate);
        let bin = '';
        for (let i = 0; i < wav.length; i += 0x8000) bin += String.fromCharCode.apply(null, wav.subarray(i, i + 0x8000));
        vadQueue.push({ stopOnly:interruptOnly, audioBase64: btoa(bin), mime: 'audio/wav' });
        if (vadQueue.length > 4) vadQueue.shift();
        flushVadQueue();
      }
    };
    src.connect(vadProc);
    vadProc.connect(vadCtx.destination);
  } catch (err) {
    if (generation===wakeGeneration) {
      stopWakeMic();
      if (listenText) listenText.textContent='Mic unavailable';
    }
  } finally { if (generation===wakeGeneration) wakeOpening=false; }
}
navigator.mediaDevices?.addEventListener('devicechange',()=>{
  if (currentMicOwner()==='wake' && !vadStream?.active) syncWakeMic();
});

beacon.alwaysOnStatus().then((r) => { if (r && r.ok) updateListenUI(r.data); }).catch(() => {});

// --- Real-time Live Voice controller in Beacon overlay ---
const liveDot = document.getElementById('live-dot');
const liveStateEl = document.getElementById('live-state');
const liveToggleBtn = document.getElementById('live-toggle');
const liveMuteBtn = document.getElementById('live-mute');
const liveInterruptBtn = document.getElementById('live-interrupt');
const liveTranscriptEl = document.getElementById('live-transcript');

const LIVE_LABELS = {
  idle: 'Idle', connecting: 'Connecting', listening: 'Listening',
  thinking: 'Thinking', speaking: 'Speaking', fallback: 'Local Whisper', error: 'Error'
};
const liveVoice = (typeof LiveVoice !== 'undefined') ? LiveVoice.create(beacon, {
  onBeforeMicStart: () => { if (typeof stopWakeMic === 'function') stopWakeMic(); },
  onState: (snap) => {
    if (liveDot) liveDot.className = 'listen-dot ' + snap.state;
    if (liveStateEl) liveStateEl.textContent = (LIVE_LABELS[snap.state] || snap.state) + (snap.active && snap.provider ? ' · '+snap.provider : '') + (snap.muted ? ' (muted)' : '');
    if (liveToggleBtn) {
      liveToggleBtn.textContent = snap.active ? 'End' : 'Live';
      liveToggleBtn.classList.toggle('muted', snap.active);
    }
    if (liveMuteBtn) {
      liveMuteBtn.disabled = !snap.active;
      liveMuteBtn.textContent = snap.muted ? 'Unmute' : 'Mute';
      liveMuteBtn.classList.toggle('muted', snap.muted);
    }
    if (liveInterruptBtn) liveInterruptBtn.disabled = !snap.active;
    if (snap.state === 'listening' || snap.state === 'speaking' || snap.state === 'thinking') {
      setState(snap.state === 'listening' ? 'listening' : 'thinking');
    }
    syncWakeMic();
    if (liveTranscriptEl) {
      const last = snap.transcripts && snap.transcripts[snap.transcripts.length - 1];
      const msg = (snap.state === 'fallback' || snap.state === 'error')
        ? snap.reason
        : (last ? LiveVoice.line(last) : (snap.reason || ''));
      liveTranscriptEl.textContent = msg || '';
      liveTranscriptEl.classList.toggle('hidden', !msg);
    }
  },
  onFallback: (fb) => {
    showBubble('Live voice fallback: ' + (fb && fb.reason ? fb.reason : 'Using local Whisper.'));
  }
}) : null;

if (liveToggleBtn && liveVoice) {
  liveToggleBtn.addEventListener('click', () => {
    if (liveVoice.isActive()) liveVoice.stop('overlay_button');
    else liveVoice.start();
  });
}
if (liveMuteBtn && liveVoice) {
  liveMuteBtn.addEventListener('click', () => liveVoice.setMuted());
}
if (liveInterruptBtn && liveVoice) {
  liveInterruptBtn.addEventListener('click', () => liveVoice.interrupt());
}

function hexAlpha(hex, alpha) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}
function blendHex(a, b, weight) {
  const pa = /^#([0-9a-f]{6})$/i.exec(String(a || ''));
  const pb = /^#([0-9a-f]{6})$/i.exec(String(b || ''));
  if (!pa || !pb) return a;
  const x = parseInt(pa[1], 16), y = parseInt(pb[1], 16);
  const mix = (shift) => Math.round(((x >> shift) & 255) * (1 - weight) + ((y >> shift) & 255) * weight);
  return '#' + [16, 8, 0].map((s) => mix(s).toString(16).padStart(2, '0')).join('');
}
function applyOverlayStyle(style) {
  if (!style) return;
  const bg = style.backgroundColor || '#1e1b30';
  const tx = style.textColor || '#f4f2ff';
  const root = document.documentElement.style;
  root.setProperty('--bg-glass', hexAlpha(bg, 0.96));
  root.setProperty('--tx-1', tx);
  root.setProperty('--tx-mut', blendHex(bg, tx, 0.76));
  root.setProperty('--overlay-bg', bg);
  root.setProperty('--overlay-text', tx);
}
beacon.on('overlay:style', applyOverlayStyle);
beacon.settingsGet().then((r) => {
  if (r.ok && r.data && (r.data.guideStyle === 'rope' || r.data.guideStyle === 'stick')) guideStyle = r.data.guideStyle;
  if (r.ok && r.data && r.data.overlayStyle) applyOverlayStyle(r.data.overlayStyle);
}).catch(() => {});

beacon.status().then((r) => {
  if (r.ok && r.data.aiReady) btn.title = 'Kestrel ready (' + r.data.provider + ')';
}).catch(() => {});

// Approval prompt next to the companion. Accepts a click, Y/N, Enter or Escape.
let activeConsentId = null;
function renderConsentPrompt(e) {
  const bar = document.getElementById('consent-bar');
  if (!bar) return;
  if (e && e.type === 'request') {
    activeConsentId = e.id;
    document.getElementById('consent-cat').textContent = e.category || 'Permission needed';
    document.getElementById('consent-summary').textContent = e.summary || 'Allow this action?';
    document.getElementById('consent-detail').textContent = e.detail || '';
    bar.classList.remove('hidden');
    try { if (typeof showBubble === 'function') showBubble(e.summary || 'Permission needed'); } catch { /* ignore */ }
  } else if (e && e.type === 'resolved') {
    if (!activeConsentId || e.id === activeConsentId) {
      activeConsentId = null;
      bar.classList.add('hidden');
    }
  }
}
function answerConsent(allow) {
  if (!activeConsentId) return;
  const id = activeConsentId;
  activeConsentId = null;
  document.getElementById('consent-bar').classList.add('hidden');
  try { beacon.consentRespond(id, !!allow).catch(() => {}); } catch { /* ignore */ }
}
beacon.on('consent:event', renderConsentPrompt);
let lastOverlayEsc = 0;
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || activeConsentId) { if (e.key === 'Escape') lastOverlayEsc = 0; return; }
  const t = e.target || {};
  const tag = String(t.tagName || '').toLowerCase();
  if (e.repeat || tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable || springTargetAsk || voiceEntry || openingMic) { lastOverlayEsc = 0; return; }
  const now = Date.now();
  if (now - lastOverlayEsc <= 1000) {
    lastOverlayEsc = 0;
    beacon.killSwitch('stop_command').catch(() => {});
  } else lastOverlayEsc = now;
}, true);
document.getElementById('consent-allow').addEventListener('click', () => answerConsent(true));
document.getElementById('consent-deny').addEventListener('click', () => answerConsent(false));
document.addEventListener('keydown', (e) => {
  if (!activeConsentId) return;
  const k = (e.key || '').toLowerCase();
  if (e.target === quickInput || e.target.closest?.('button')) return;
  if (k === 'y') { e.preventDefault(); answerConsent(true); }
  else if (k === 'n' || k === 'escape') { e.preventDefault(); answerConsent(false); }
}, true);

// B4: drop a file on the companion to analyze it; follow-ups can be asked by voice.
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); try { e.dataTransfer.dropEffect = 'copy'; } catch { /* ignore */ } }
});
document.addEventListener('drop', async (e) => {
  const files = e.dataTransfer && e.dataTransfer.files;
  if (!files || !files.length) return;
  e.preventDefault();
  const file = files[0];
  const path = window.beacon.filePathFor ? window.beacon.filePathFor(file) : '';
  if (!path) { appendMini('assistant', 'Could not read the dropped file path. Use the Dashboard to choose it instead.', 'local'); showBubble('Could not read the dropped file.', 'local'); return; }
  appendMini('user', 'Analyze ' + (file.name || 'this file'), 'local');
  const thinking = appendMini('assistant', 'Analyzing ' + (file.name || 'file') + '…', 'AI');
  showBubble('Analyzing ' + (file.name || 'file') + '…', 'AI');
  try {
    const r = await window.beacon.analyzeFile({ filePath: path });
    const answer = (r && (r.analysis || r.spoken)) || 'Done.';
    thinking.textContent = answer;
    showBubble((r && r.spoken) || String(answer).split('\n')[0], 'AI');
  } catch (err) {
    thinking.textContent = 'Could not analyze: ' + ((err && err.message) || err);
  }
});
