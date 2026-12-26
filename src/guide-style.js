'use strict';
// Pure state machine and geometry helpers for Kestrel's two independent guide
// styles: 'rope' (figure-eight coral rope) and 'stick' (elastic stick figure).
// Zero Electron dependencies so the state transitions, single-active-style
// guarantee, target tracking, and retract timing are fully unit-testable.

const GUIDE_STYLES = ['rope', 'stick'];
const DEFAULT_GUIDE_STYLE = 'rope';

function normalizeGuideStyle(value) {
  const s = String(value || '').trim().toLowerCase();
  if (s === 'stick' || s === 'stick-figure' || s === 'stick_figure' || s === 'stickfigure') return 'stick';
  return 'rope';
}

function isValidGuideStyle(value) {
  return GUIDE_STYLES.includes(String(value || '').trim().toLowerCase());
}

function clamp01(t) {
  const n = Number(t);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : (n > 1 ? 1 : n);
}

function easeOutCubic(t) {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
}

function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Compute the edge point on `rect` closest to `origin`, offset slightly outside
// the button so the rope tip or pointing finger stops right at the CTA edge.
function ctaAnchor(origin, rect, pad = 10) {
  const ox = Number(origin && origin.x) || 0;
  const oy = Number(origin && origin.y) || 0;
  const rx = Number(rect && rect.x) || 0;
  const ry = Number(rect && rect.y) || 0;
  const rw = Math.max(16, Number(rect && rect.width) || 40);
  const rh = Math.max(16, Number(rect && rect.height) || 32);
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  const dx = ox - cx;
  const dy = oy - cy;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
    return { x: rx - pad, y: cy, side: 'left', cx, cy };
  }
  const halfW = rw / 2 + pad;
  const halfH = rh / 2 + pad;
  const tx = dx === 0 ? Infinity : Math.abs(halfW / dx);
  const ty = dy === 0 ? Infinity : Math.abs(halfH / dy);
  const t = Math.min(tx, ty);
  const side = Math.abs(dx / halfW) >= Math.abs(dy / halfH)
    ? (dx >= 0 ? 'right' : 'left')
    : (dy >= 0 ? 'bottom' : 'top');
  return {
    x: cx + dx * t,
    y: cy + dy * t,
    side,
    cx,
    cy
  };
}

function lerp(a, b, f) { return a + (b - a) * f; }

function createGuideController({
  style = DEFAULT_GUIDE_STYLE,
  extendMs = 540,
  retractMs = 340,
  followLerp = 0.28,
  now = () => Date.now()
} = {}) {
  let activeStyle = normalizeGuideStyle(style);
  let phase = 'idle'; // 'idle' | 'extending' | 'tracking' | 'retracting'
  let phaseStart = 0;
  let retractFrom = 1;
  let progress = 0; // raw 0..1
  let origin = null; // { x, y }
  let rawTarget = null; // { x, y, width, height, label }
  let smoothTarget = null;
  let lastReason = '';

  function setStyle(next) {
    const clean = normalizeGuideStyle(next);
    if (clean === activeStyle) return activeStyle;
    activeStyle = clean;
    // Only one guide style can ever be active: restart cleanly in the new style if showing.
    if (phase === 'extending' || phase === 'tracking') {
      phase = 'extending';
      phaseStart = now();
      progress = 0;
    }
    return activeStyle;
  }

  function show({ origin: nextOrigin, target: nextTarget, style: nextStyle } = {}) {
    if (nextStyle !== undefined) activeStyle = normalizeGuideStyle(nextStyle);
    if (!nextTarget) return snapshot();
    origin = nextOrigin ? { x: Number(nextOrigin.x) || 0, y: Number(nextOrigin.y) || 0 } : (origin || { x: 80, y: 80 });
    rawTarget = {
      x: Number(nextTarget.x) || 0,
      y: Number(nextTarget.y) || 0,
      width: Math.max(16, Number(nextTarget.width) || 40),
      height: Math.max(16, Number(nextTarget.height) || 32),
      label: String(nextTarget.label || '')
    };
    smoothTarget = { ...rawTarget };
    phase = 'extending';
    phaseStart = now();
    progress = 0;
    lastReason = '';
    return snapshot();
  }

  function updateTarget(nextTarget) {
    if (!nextTarget || (phase !== 'extending' && phase !== 'tracking')) return false;
    rawTarget = {
      x: Number(nextTarget.x) || 0,
      y: Number(nextTarget.y) || 0,
      width: Math.max(16, Number(nextTarget.width) || 40),
      height: Math.max(16, Number(nextTarget.height) || 32),
      label: String(nextTarget.label !== undefined ? nextTarget.label : (rawTarget ? rawTarget.label : ''))
    };
    if (!smoothTarget) smoothTarget = { ...rawTarget };
    return true;
  }

  function updateOrigin(nextOrigin) {
    if (!nextOrigin) return false;
    origin = { x: Number(nextOrigin.x) || 0, y: Number(nextOrigin.y) || 0 };
    return true;
  }

  function retract(reason = 'dismiss') {
    if (phase === 'idle' || phase === 'retracting') return false;
    retractFrom = Math.max(0.01, progress);
    phase = 'retracting';
    phaseStart = now();
    lastReason = String(reason || 'dismiss');
    return true;
  }

  function clear(reason = 'clear') {
    phase = 'idle';
    progress = 0;
    rawTarget = null;
    smoothTarget = null;
    lastReason = String(reason || 'clear');
    return snapshot();
  }

  function step(t = now()) {
    if (phase === 'idle') return snapshot();
    const elapsed = Math.max(0, t - phaseStart);
    if (phase === 'extending') {
      const k = clamp01(elapsed / Math.max(1, extendMs));
      progress = easeOutCubic(k);
      if (k >= 1) { phase = 'tracking'; progress = 1; }
    } else if (phase === 'tracking') {
      progress = 1;
    } else if (phase === 'retracting') {
      const k = clamp01(elapsed / Math.max(1, retractMs));
      progress = retractFrom * (1 - easeInOutCubic(k));
      if (k >= 1 || progress <= 0.002) {
        phase = 'idle';
        progress = 0;
        rawTarget = null;
        smoothTarget = null;
      }
    }
    if (rawTarget && smoothTarget) {
      smoothTarget.x = lerp(smoothTarget.x, rawTarget.x, followLerp);
      smoothTarget.y = lerp(smoothTarget.y, rawTarget.y, followLerp);
      smoothTarget.width = lerp(smoothTarget.width, rawTarget.width, followLerp);
      smoothTarget.height = lerp(smoothTarget.height, rawTarget.height, followLerp);
      smoothTarget.label = rawTarget.label;
    }
    return snapshot();
  }

  function snapshot() {
    const active = phase !== 'idle' && !!origin && !!smoothTarget;
    return {
      active,
      style: activeStyle,
      phase,
      progress: Math.round(progress * 10000) / 10000,
      origin: origin ? { ...origin } : null,
      target: smoothTarget ? { ...smoothTarget } : null,
      rawTarget: rawTarget ? { ...rawTarget } : null,
      anchor: active ? ctaAnchor(origin, smoothTarget) : null,
      reason: lastReason,
      neverBlocksClicks: true
    };
  }

  return { show, updateTarget, updateOrigin, setStyle, retract, clear, step, snapshot, getStyle: () => activeStyle };
}

module.exports = {
  GUIDE_STYLES, DEFAULT_GUIDE_STYLE,
  normalizeGuideStyle, isValidGuideStyle,
  clamp01, easeOutCubic, easeInOutCubic, ctaAnchor, createGuideController
};
