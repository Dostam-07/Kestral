'use strict';
/* global marksApi, GuideRope, GuideStick */
// Full-screen transparent click-through guide overlay.
// Hosts both independent renderers (GuideRope and GuideStick) and guarantees
// that strictly ONE style is active and drawn at any time. Never blocks clicks.
const canvas = document.getElementById('marks-canvas');
const ctx = canvas.getContext('2d');

const RENDERERS = {
  rope: typeof GuideRope !== 'undefined' ? GuideRope : null,
  stick: typeof GuideStick !== 'undefined' ? GuideStick : null
};

let extendMs=540, shape='';
const caption=document.createElement('div');
caption.className='caption';
document.body.appendChild(caption);
const RETRACT_MS = 340;
const FOLLOW_LERP = 0.28;

function clamp01(t) { return t < 0 ? 0 : (t > 1 ? 1 : t); }
function easeOutCubic(t) { const x = 1 - clamp01(t); return 1 - x * x * x; }
function easeInOutCubic(t) { const x = clamp01(t); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
function lerp(a, b, f) { return a + (b - a) * f; }
function normStyle(s) { return String(s || '').toLowerCase() === 'stick' ? 'stick' : 'rope'; }

function ctaAnchor(origin, rect, pad = 10) {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = origin.x - cx;
  const dy = origin.y - cy;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return { x: rect.x - pad, y: cy, side: 'left', cx, cy };
  const halfW = rect.width / 2 + pad;
  const halfH = rect.height / 2 + pad;
  const t = Math.min(dx === 0 ? Infinity : Math.abs(halfW / dx), dy === 0 ? Infinity : Math.abs(halfH / dy));
  const side = Math.abs(dx / halfW) >= Math.abs(dy / halfH) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top');
  return { x: cx + dx * t, y: cy + dy * t, side, cx, cy };
}

let activeStyle = 'rope';
let appearance = { backgroundColor: '#392775', textColor: '#ffffff' };
function applyAppearance(next) {
  if (!next) return;
  if (next.backgroundColor) appearance.backgroundColor = String(next.backgroundColor);
  if (next.textColor) appearance.textColor = String(next.textColor);
  caption.style.background = appearance.backgroundColor;
  caption.style.color = appearance.textColor;
  caption.style.borderColor = appearance.textColor + '55';
}
let phase = 'idle'; // 'idle' | 'extending' | 'tracking' | 'retracting'
let phaseStart = 0;
let retractFrom = 1;
let retractReason = '';
let progress = 0;
let origin = null;
let rawTarget = null;
let smoothTarget = null;
let rafId = null;
let ttlTimer = null;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

function clearCanvas() {
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
}

function stopLoop() {
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
}

function scheduleTtl(ttlMs) {
  if (ttlTimer) { clearTimeout(ttlTimer); ttlTimer = null; }
  if (ttlMs > 0) {
    ttlTimer = setTimeout(() => startRetract('timeout'), Math.max(2000, Math.min(120000, ttlMs)));
  }
}

function defaultOriginFor(target) {
  const w = window.innerWidth || 1280;
  const h = window.innerHeight || 720;
  // Place home comfortably opposite the target near a lower corner.
  const placeLeft = target && (target.x + target.width / 2) > w * 0.55;
  return { x: placeLeft ? 110 : w - 110, y: Math.max(130, h - 120) };
}

let outline=false;
function drawFrame() {
  rafId = null;
  const now = performance.now();
  clearCanvas();

  if (phase === 'idle' || !origin || !smoothTarget) return;

  const elapsed = Math.max(0, now - phaseStart);
  if (phase === 'extending') {
    const k = clamp01(elapsed / extendMs);
    progress = easeOutCubic(k);
    if (k >= 1) { phase = 'tracking'; progress = 1; }
  } else if (phase === 'tracking') {
    progress = 1;
  } else if (phase === 'retracting') {
    const k = clamp01(elapsed / RETRACT_MS);
    progress = retractFrom * (1 - easeInOutCubic(k));
    if (k >= 1 || progress <= 0.002) {
      phase = 'idle';
      progress = 0;
      rawTarget = null;
      smoothTarget = null;
      clearCanvas();
      if (ttlTimer) { clearTimeout(ttlTimer); ttlTimer = null; }
      if (typeof marksApi.retracted === 'function') marksApi.retracted(retractReason);
      return;
    }
  }

  if (rawTarget && smoothTarget) {
    smoothTarget.x = lerp(smoothTarget.x, rawTarget.x, FOLLOW_LERP);
    smoothTarget.y = lerp(smoothTarget.y, rawTarget.y, FOLLOW_LERP);
    smoothTarget.width = lerp(smoothTarget.width, rawTarget.width, FOLLOW_LERP);
    smoothTarget.height = lerp(smoothTarget.height, rawTarget.height, FOLLOW_LERP);
    smoothTarget.label = rawTarget.label;
  }

  if (shape === 'cursor') {
    const tx = smoothTarget.x + smoothTarget.width/2, ty = smoothTarget.y + smoothTarget.height/2;
    ctx.save();
    ctx.translate(lerp(origin.x,tx,progress), lerp(origin.y,ty,progress));
    ctx.fillStyle='#ef485f';
    ctx.strokeStyle='white';
    ctx.shadowColor='#24123480';
    ctx.shadowBlur=5;
    ctx.lineWidth=2;
    ctx.lineJoin='round';
    ctx.beginPath();
    ctx.moveTo(0,0);ctx.lineTo(9,26);ctx.lineTo(13,14);ctx.lineTo(26,10);
    ctx.closePath();ctx.fill();ctx.stroke();
    ctx.restore();
    rafId=requestAnimationFrame(drawFrame);
    return;
  }
  if(shape){
    const {x,y,width,height}=smoothTarget;
    ctx.save();
    ctx.globalAlpha=progress;
    ctx.lineWidth=3;
    ctx.strokeStyle='#7045ee';
    ctx.shadowColor='#fff';
    ctx.shadowBlur=5;
    ctx.lineCap='round';
    ctx.beginPath();
    if(shape==='circle') ctx.ellipse(x+width/2,y+height/2,width*.58+7,height*.63+6,-.035,0,2*Math.PI*progress);
    else if(shape==='underline') {ctx.moveTo(x,y+height+4);ctx.lineTo(x+width*progress,y+height+4);}
    else ctx.roundRect(x-6,y-6,width+12,height+12,8);
    ctx.stroke();
    ctx.restore();
    if(shape==='note'){
      caption.style.opacity=progress;
      caption.style.left=Math.max(8,Math.min(innerWidth-caption.offsetWidth-8,x))+'px';
      caption.style.top=Math.max(8,y+height+caption.offsetHeight+24<innerHeight?y+height+16:y-caption.offsetHeight-16)+'px';
    }
    rafId=requestAnimationFrame(drawFrame);
    return;
  }
  if(outline && progress>0.8) {
    ctx.save();
    ctx.strokeStyle='#17cca5';
    ctx.lineWidth=3;
    ctx.strokeRect(smoothTarget.x-4,smoothTarget.y-4,smoothTarget.width+8,smoothTarget.height+8);
    ctx.restore();
  }
  const renderer = RENDERERS[activeStyle] || RENDERERS.rope;
  if (renderer) {
    renderer.draw(ctx, {
      active: true,
      style: activeStyle,
      phase,
      progress,
      origin,
      target: smoothTarget,
      anchor: ctaAnchor(origin, smoothTarget, 3),
      timeMs: Date.now()
    });
  }

  rafId = requestAnimationFrame(drawFrame);
}

function startLoop() {
  if (rafId === null) rafId = requestAnimationFrame(drawFrame);
}

function clearChoices() {
  caption.textContent='';
  document.querySelectorAll('.choice').forEach(el=>el.remove());
}
function startRetract(reason) {
  clearChoices();
  if (phase === 'idle' || phase === 'retracting') return;
  if (ttlTimer) { clearTimeout(ttlTimer); ttlTimer = null; }
  retractFrom = Math.max(0.02, progress);
  retractReason = String(reason || 'dismiss');
  phase = 'retracting';
  phaseStart = performance.now();
  startLoop();
}

function hardClear() {
  clearChoices();
  if (ttlTimer) { clearTimeout(ttlTimer); ttlTimer = null; }
  stopLoop();
  phase = 'idle';
  progress = 0;
  rawTarget = null;
  smoothTarget = null;
  clearCanvas();
}

function toTargetRect(m) {
  return {
    x: Number(m.x) || 0,
    y: Number(m.y) || 0,
    width: Math.max(16, Number(m.width) || 40),
    height: Math.max(16, Number(m.height) || 32),
    label: String(m.label || '')
  };
}

marksApi.on('marks:appearance', (payload) => applyAppearance(payload));

marksApi.on('marks:style', (payload) => {
  const next = normStyle(payload && payload.style);
  if (next === activeStyle) return;
  activeStyle = next;
  clearCanvas();
  // Restart cleanly in the newly chosen style if currently showing (never draw both).
  if (phase === 'extending' || phase === 'tracking') {
    phase = 'extending';
    phaseStart = performance.now();
    progress = 0;
    startLoop();
  }
});

marksApi.on('marks:show', (payload) => {
  if (!payload) return;
  clearChoices();
  shape=payload.shape||'';
  caption.textContent=payload.note||'';
  extendMs=shape==='cursor'?220:payload.pace==='slow'?1000:payload.pace==='fast'?190:540;
  outline=!!payload.outline;
  (payload.choices || []).forEach((box,i) => {
    const tag = document.createElement('div');
    tag.className = 'choice';
    tag.style.left = Math.max(0,Math.min(innerWidth-32,box.x-12))+'px';
    tag.style.top = Math.max(0,Math.min(innerHeight-32,box.y-12))+'px';
    tag.textContent = String(i+1);
    document.body.appendChild(tag);
  });
  if (payload.style) activeStyle = normStyle(payload.style);
  const targetObj = payload.target || (Array.isArray(payload.marks) && payload.marks[0]) || null;
  if (!targetObj) return;
  rawTarget = toTargetRect(targetObj);
  smoothTarget = { ...rawTarget };
  origin = payload.origin
    ? { x: Number(payload.origin.x) || 0, y: Number(payload.origin.y) || 0 }
    : defaultOriginFor(rawTarget);
  phase = 'extending';
  phaseStart = performance.now();
  progress = 0;
  retractReason = '';
  scheduleTtl(Number(payload.ttlMs) || 25000);
  startLoop();
});

marksApi.on('marks:update', (payload) => {
  if (!payload || (phase !== 'extending' && phase !== 'tracking')) return;
  if (payload.target) rawTarget = toTargetRect(payload.target);
  if (payload.origin) origin = { x: Number(payload.origin.x) || 0, y: Number(payload.origin.y) || 0 };
  startLoop();
});

marksApi.on('marks:retract', (payload) => startRetract((payload && payload.reason) || 'request'));
marksApi.on('marks:clear', hardClear);

// Expose read-only inspection state for automated Electron E2E verification.
window.__guideState = () => ({
  style: activeStyle,
  phase,
  progress: Math.round(progress * 1000) / 1000,
  origin,
  target: rawTarget,
  renderedTarget: smoothTarget,
  pointerEvents: getComputedStyle(canvas).pointerEvents
});
