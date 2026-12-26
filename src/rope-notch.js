'use strict';
// Fixed-timestep Verlet rope-to-notch solver with segment stretch caps,
// magnetic capture/release hysteresis, and multi-face notch definitions.
// Works in both Electron main (CommonJS) and renderer (window.RopeNotch).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RopeNotch = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const NOTCH_FACES = Object.freeze(['idle', 'voice', 'recovery', 'keys', 'prompter']);

  const PHYSICS = Object.freeze({
    FIXED_DT: 1 / 60,
    MAX_DT: 0.05,
    SUBSTEPS: 4,
    SEGMENTS: 8,
    DAMPING: 0.92,
    GRAVITY_Y: 520,
    MAX_STRETCH_RATIO: 1.25,
    CAPTURE_RADIUS: 54,
    RELEASE_RADIUS: 88,
    FALLBACK_NOTCH_W: 216,
    FALLBACK_NOTCH_H: 36
  });

  function isFinitePt(p) {
    return !!(p && Number.isFinite(p.x) && Number.isFinite(p.y));
  }

  function safeFallbackNotchRect(area) {
    const ax = Number(area && area.x) || 0;
    const ay = Number(area && area.y) || 0;
    const aw = Math.max(PHYSICS.FALLBACK_NOTCH_W, Number(area && area.width) || 1280);
    return {
      x: Math.round(ax + (aw - PHYSICS.FALLBACK_NOTCH_W) / 2),
      y: Math.round(ay),
      width: PHYSICS.FALLBACK_NOTCH_W,
      height: PHYSICS.FALLBACK_NOTCH_H
    };
  }

  function notchSocketCenter(notchRect, area) {
    const r = (notchRect && Number.isFinite(notchRect.x) && Number.isFinite(notchRect.width) && notchRect.width > 0)
      ? notchRect
      : safeFallbackNotchRect(area);
    return {
      x: r.x + r.width / 2,
      y: r.y + Math.max(0, Number(r.height) || PHYSICS.FALLBACK_NOTCH_H)
    };
  }

  function createChain(anchor, tip, segments = PHYSICS.SEGMENTS) {
    const ax = isFinitePt(anchor) ? anchor.x : 0;
    const ay = isFinitePt(anchor) ? anchor.y : 0;
    const tx = isFinitePt(tip) ? tip.x : ax;
    const ty = isFinitePt(tip) ? tip.y : ay + 80;
    const n = Math.max(2, Math.floor(Number(segments) || PHYSICS.SEGMENTS));
    const total = Math.hypot(tx - ax, ty - ay);
    const segLen = Math.max(4, total / n);
    const nodes = [];
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      const x = ax + (tx - ax) * f;
      const y = ay + (ty - ay) * f;
      nodes.push({ x, y, px: x, py: y });
    }
    return { nodes, segLen, docked: false, dockBlend: 0, accumulator: 0 };
  }

  // Magnetic capture + release hysteresis (prevents jitter/flip-flop at boundary).
  function evaluateCapture({ tip, notchRect, area, currentlyDocked = false, captureRadius = PHYSICS.CAPTURE_RADIUS, releaseRadius = PHYSICS.RELEASE_RADIUS }) {
    const socket = notchSocketCenter(notchRect, area);
    if (!isFinitePt(tip)) {
      return { docked: false, dist: Infinity, socket, changed: !!currentlyDocked };
    }
    const dist = Math.hypot(tip.x - socket.x, tip.y - socket.y);
    const docked = currentlyDocked ? dist <= releaseRadius : dist <= captureRadius;
    return { docked, dist, socket, changed: docked !== !!currentlyDocked };
  }

  function solveSubstep(chain, anchor, targetTip, dt) {
    const nodes = chain.nodes;
    const last = nodes.length - 1;
    const damp = PHYSICS.DAMPING;
    const g = PHYSICS.GRAVITY_Y * dt * dt;

    for (let i = 1; i < last; i++) {
      const p = nodes[i];
      const vx = (p.x - p.px) * damp;
      const vy = (p.y - p.py) * damp;
      p.px = p.x;
      p.py = p.y;
      p.x += vx;
      p.y += vy + g;
    }

    // Smooth constraint ownership handoff when docked into the notch socket.
    if (chain.docked) chain.dockBlend = Math.min(1, chain.dockBlend + dt * 10);
    else chain.dockBlend = Math.max(0, chain.dockBlend - dt * 10);

    for (let iter = 0; iter < PHYSICS.SUBSTEPS; iter++) {
      nodes[0].x = anchor.x;
      nodes[0].y = anchor.y;
      nodes[0].px = anchor.x;
      nodes[0].py = anchor.y;

      if (isFinitePt(targetTip)) {
        const blend = chain.docked ? Math.max(0.25, chain.dockBlend) : 1;
        nodes[last].x = nodes[last].x + (targetTip.x - nodes[last].x) * blend;
        nodes[last].y = nodes[last].y + (targetTip.y - nodes[last].y) * blend;
      }

      const maxLen = chain.segLen * PHYSICS.MAX_STRETCH_RATIO;
      for (let i = 0; i < last; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const targetLen = dist > maxLen ? maxLen : chain.segLen;
        const diff = (dist - targetLen) / dist;
        if (i === 0) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else if (i + 1 === last && isFinitePt(targetTip)) {
          a.x += dx * diff;
          a.y += dy * diff;
        } else {
          a.x += dx * diff * 0.5;
          a.y += dy * diff * 0.5;
          b.x -= dx * diff * 0.5;
          b.y -= dy * diff * 0.5;
        }
      }
    }

    // NaN / Infinity safety guard: rebuild straight chain if corrupted.
    if (nodes.some((p) => !isFinitePt(p))) {
      const rebuilt = createChain(anchor, isFinitePt(targetTip) ? targetTip : anchor, nodes.length - 1);
      chain.nodes = rebuilt.nodes;
      chain.segLen = rebuilt.segLen;
    }
  }

  function stepChain(chain, { anchor, tip, notchRect, area, dtRaw, forceDetach = false } = {}) {
    if (!chain || !Array.isArray(chain.nodes) || chain.nodes.length < 2) {
      return createChain(anchor, tip);
    }
    const safeAnchor = isFinitePt(anchor) ? anchor : { x: chain.nodes[0].x, y: chain.nodes[0].y };
    const safeTip = isFinitePt(tip) ? tip : { x: chain.nodes[chain.nodes.length - 1].x, y: chain.nodes[chain.nodes.length - 1].y };
    const cap = forceDetach
      ? { docked: false, dist: Infinity, socket: notchSocketCenter(notchRect, area), changed: chain.docked }
      : evaluateCapture({ tip: safeTip, notchRect, area, currentlyDocked: chain.docked });
    chain.docked = cap.docked;
    const targetTip = cap.docked ? cap.socket : safeTip;

    // Adapt segment rest length smoothly when window/DPI resizes anchor-to-tip distance.
    const desiredSpan = Math.hypot(targetTip.x - safeAnchor.x, targetTip.y - safeAnchor.y);
    chain.segLen = Math.max(4, desiredSpan / (chain.nodes.length - 1));

    const dt = Math.max(0, Math.min(PHYSICS.MAX_DT, Number(dtRaw) || 0));
    chain.accumulator = Math.min(PHYSICS.MAX_DT * 2, (chain.accumulator || 0) + dt);
    while (chain.accumulator >= PHYSICS.FIXED_DT) {
      solveSubstep(chain, safeAnchor, targetTip, PHYSICS.FIXED_DT);
      chain.accumulator -= PHYSICS.FIXED_DT;
    }
    return { chain, docked: cap.docked, changed: cap.changed, dist: cap.dist, socket: cap.socket };
  }

  function normalizeFace(face) {
    return NOTCH_FACES.includes(face) ? face : 'idle';
  }

  function nextFace(current, dir = 1) {
    const idx = Math.max(0, NOTCH_FACES.indexOf(normalizeFace(current)));
    return NOTCH_FACES[(idx + dir + NOTCH_FACES.length) % NOTCH_FACES.length];
  }

  // Builds a safe SVG path string through the Verlet chain nodes.
  function chainToSvgPath(chain) {
    const nodes = (chain && chain.nodes) || [];
    if (nodes.length < 2) return '';
    let d = `M ${nodes[0].x.toFixed(1)} ${nodes[0].y.toFixed(1)}`;
    for (let i = 1; i < nodes.length - 1; i++) {
      const mx = (nodes[i].x + nodes[i + 1].x) * 0.5;
      const my = (nodes[i].y + nodes[i + 1].y) * 0.5;
      d += ` Q ${nodes[i].x.toFixed(1)} ${nodes[i].y.toFixed(1)}, ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    const last = nodes[nodes.length - 1];
    d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    return d;
  }

  return {
    NOTCH_FACES,
    PHYSICS,
    safeFallbackNotchRect,
    notchSocketCenter,
    createChain,
    evaluateCapture,
    stepChain,
    normalizeFace,
    nextFace,
    chainToSvgPath
  };
}));
