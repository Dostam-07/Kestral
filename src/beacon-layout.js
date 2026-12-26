'use strict';
// Shared spatial layout, hysteresis, edge-clamping, and spring tether physics
// for the Kestrel Beacon orb and its opposite-side prompt/bubble panel.
// Works both in Electron main (CommonJS) and renderer (window.BeaconLayout).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BeaconLayout = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CONSTANTS = Object.freeze({
    WIN_W: 376,
    WIN_H: 344,
    ORB_SIZE: 76,
    ORB_PAD: 10,
    ORB_RADIUS: 38,
    PANEL_W: 268,
    PANEL_MIN_H: 220,
    PANEL_GAP: 14,
    SAFE_MARGIN: 8,
    // Deadband around the viewport center (0.42 .. 0.58) so hovering/dragging
    // near the midline never triggers rapid LHS <-> RHS flip-flopping.
    HYSTERESIS_X: 0.08,
    HYSTERESIS_Y: 0.08,
    // Slightly under-damped spring (zeta ~= 0.759): crisp tethered pull with
    // subtle natural settle and no lingering wobble.
    SPRING_STIFFNESS: 340,
    SPRING_DAMPING: 28,
    SPRING_MASS: 1,
    MAX_DT: 0.05,
    SETTLE_EPS: 0.002
  });

  function clamp(v, lo, hi) {
    return hi < lo ? lo : Math.max(lo, Math.min(hi, v));
  }

  // Computes the anchor side for the prompt/bubble panel (OPPOSITE the orb):
  // - orb on LHS of viewport  -> panel opens on 'rhs'
  // - orb on RHS of viewport  -> panel opens on 'lhs'
  // Hysteresis band around 0.5 prevents rapid oscillation near center, while
  // remaining-space checks guarantee the panel never opens off-screen.
  function chooseAnchorSide({
    orbCx,
    orbCy,
    area,
    currentSide = 'lhs',
    currentVSide = 'up',
    panelW = CONSTANTS.PANEL_W,
    panelH = CONSTANTS.PANEL_MIN_H,
    hysteresisX = CONSTANTS.HYSTERESIS_X,
    hysteresisY = CONSTANTS.HYSTERESIS_Y,
    safeMargin = CONSTANTS.SAFE_MARGIN,
    orbRadius = CONSTANTS.ORB_RADIUS,
    panelGap = CONSTANTS.PANEL_GAP
  }) {
    const ax = Number(area && area.x) || 0;
    const ay = Number(area && area.y) || 0;
    const aw = Math.max(1, Number(area && area.width) || 1280);
    const ah = Math.max(1, Number(area && area.height) || 720);

    const normX = (orbCx - ax) / aw;
    const normY = (orbCy - ay) / ah;

    let side = currentSide === 'rhs' ? 'rhs' : 'lhs';
    if (normX < 0.5 - hysteresisX) side = 'rhs';
    else if (normX > 0.5 + hysteresisX) side = 'lhs';

    const rightSpace = (ax + aw) - (orbCx + orbRadius + panelGap + safeMargin);
    const leftSpace = (orbCx - orbRadius - panelGap - safeMargin) - ax;
    if (side === 'rhs' && rightSpace < panelW && leftSpace > rightSpace) side = 'lhs';
    else if (side === 'lhs' && leftSpace < panelW && rightSpace > leftSpace) side = 'rhs';

    let vSide = currentVSide === 'down' ? 'down' : 'up';
    if (normY < 0.42 - hysteresisY) vSide = 'down';
    else if (normY > 0.42 + hysteresisY) vSide = 'up';

    const downSpace = (ay + ah) - (orbCy + safeMargin);
    const upSpace = (orbCy - safeMargin) - ay;
    // Also flip to 'down' immediately before the window top clamps and traps the orb
    // in the lower half on shorter/HiDPI laptop screens.
    const upHeadroom = CONSTANTS.WIN_H - CONSTANTS.ORB_PAD - CONSTANTS.ORB_RADIUS;
    if (vSide === 'up' && upSpace < upHeadroom) vSide = 'down';
    else if (vSide === 'down' && downSpace < panelH && upSpace > downSpace) vSide = 'up';
    else if (vSide === 'up' && upSpace < panelH && downSpace > upSpace) vSide = 'down';

    return {
      side,
      vSide,
      normX,
      normY,
      leftSpace,
      rightSpace,
      flipped: side !== currentSide || vSide !== currentVSide
    };
  }

  // Computes the orb's local center inside the Beacon window for a given side/vSide.
  function orbLocalCenter(side, vSide, w = CONSTANTS.WIN_W, h = CONSTANTS.WIN_H) {
    const pad = CONSTANTS.ORB_PAD;
    const r = CONSTANTS.ORB_RADIUS;
    return {
      x: side === 'rhs' ? (pad + r) : (w - pad - r),
      y: vSide === 'down' ? (pad + r) : (h - pad - r)
    };
  }

  // Pins the orb's physical screen center (orbCx, orbCy) while placing the window
  // so the panel extends on the chosen opposite side and stays inside `area`.
  function computeWindowBounds({
    orbCx,
    orbCy,
    area,
    side = 'lhs',
    vSide = 'up',
    w = CONSTANTS.WIN_W,
    h = CONSTANTS.WIN_H,
    safeMargin = CONSTANTS.SAFE_MARGIN
  }) {
    const ax = Number(area && area.x) || 0;
    const ay = Number(area && area.y) || 0;
    const aw = Math.max(w, Number(area && area.width) || 1280);
    const ah = Math.max(h, Number(area && area.height) || 720);

    const local = orbLocalCenter(side, vSide, w, h);
    const rawX = Math.round(orbCx - local.x);
    const rawY = Math.round(orbCy - local.y);
    const x = Math.round(clamp(rawX, ax + safeMargin, ax + aw - w - safeMargin));
    const y = Math.round(clamp(rawY, ay + safeMargin, ay + ah - h - safeMargin));

    return {
      x,
      y,
      width: w,
      height: h,
      side,
      vSide,
      orbLocalX: local.x,
      orbLocalY: local.y,
      orbCx: x + local.x,
      orbCy: y + local.y
    };
  }

  // Semi-implicit Euler spring integration with clamped dt.
  function stepSpring(state, target, dtRaw, opts = {}) {
    const k = Number(opts.stiffness) || CONSTANTS.SPRING_STIFFNESS;
    const c = Number(opts.damping) || CONSTANTS.SPRING_DAMPING;
    const m = Math.max(0.01, Number(opts.mass) || CONSTANTS.SPRING_MASS);
    const eps = Number(opts.epsilon) || CONSTANTS.SETTLE_EPS;
    const dt = clamp(Number(dtRaw) || 0, 0, CONSTANTS.MAX_DT);

    if (opts.reducedMotion || dt === 0) {
      return { value: target, velocity: 0, settled: true };
    }
    const x = Number(state && state.value) || 0;
    const v = Number(state && state.velocity) || 0;
    const force = -k * (x - target) - c * v;
    const acc = force / m;
    const nextV = v + acc * dt;
    const nextX = x + nextV * dt;
    const settled = Math.abs(nextX - target) <= eps && Math.abs(nextV) <= eps;
    return settled
      ? { value: target, velocity: 0, settled: true }
      : { value: nextX, velocity: nextV, settled: false };
  }

  // Cubic Bezier tether path from the orb's socket edge to the panel's nearest edge.
  // Sag decreases as tension approaches 1 so the rope pulls taut while opening/dragging.
  function computeTetherPath({ fromX, fromY, toX, toY, tension = 0.6, side = 'lhs' }) {
    const t = clamp(tension, 0, 1);
    const dx = toX - fromX;
    const dy = toY - fromY;
    const dist = Math.hypot(dx, dy);
    const sag = (1 - t) * Math.min(24, dist * 0.28);
    const dir = side === 'rhs' ? 1 : -1;
    const c1x = fromX + dir * Math.min(28, Math.abs(dx) * 0.45);
    const c1y = fromY + sag;
    const c2x = toX - dir * Math.min(24, Math.abs(dx) * 0.35);
    const c2y = toY + sag * 0.5;
    return {
      d: `M ${fromX.toFixed(1)} ${fromY.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${toX.toFixed(1)} ${toY.toFixed(1)}`,
      c1x, c1y, c2x, c2y, sag
    };
  }

  return {
    CONSTANTS,
    clamp,
    chooseAnchorSide,
    orbLocalCenter,
    computeWindowBounds,
    stepSpring,
    computeTetherPath
  };
}));
