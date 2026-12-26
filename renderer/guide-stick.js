'use strict';
// Independent Stick Figure guide renderer (window.GuideStick).
// Original procedural cartoon canvas art: a playful stick character with thick
// dark ink outlines, light rim halo for readability on any background, slate-blue
// tunic, hair tufts, eyes tracking the CTA, grounded feet, and an elastic
// pointing arm that stretches smoothly from its shoulder to the target CTA edge.
(function (global) {
  const INK = '#14191f';
  const HALO = 'rgba(255, 255, 255, 0.92)';
  const HEAD_FILL = '#ffffff';
  const TUNIC_FILL = '#a9bfcf';
  const ACCENT = '#3b82f6';

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function inkLine(ctx, fn, width = 5.2) {
    ctx.beginPath(); fn();
    ctx.strokeStyle = HALO;
    ctx.lineWidth = width + 3.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.beginPath(); fn();
    ctx.strokeStyle = INK;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function cubicPoint(p0, p1, p2, p3, t) {
    const u = 1 - t;
    return {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y
    };
  }

  function cubicTangent(p0, p1, p2, p3, t) {
    const u = 1 - t;
    return {
      x: 3 * u * u * (p1.x - p0.x) + 6 * u * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
      y: 3 * u * u * (p1.y - p0.y) + 6 * u * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y)
    };
  }

  function drawPointingHand(ctx, x, y, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // Light outer halo for contrast on dark apps.
    ctx.beginPath();
    ctx.ellipse(-5, 0, 10, 7.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = HALO;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -3.5);
    ctx.lineTo(15, -2.5);
    ctx.quadraticCurveTo(19, 0, 15, 2.5);
    ctx.lineTo(0, 3.5);
    ctx.closePath();
    ctx.fillStyle = HALO;
    ctx.fill();

    // Inked cartoon palm + tucked fingers.
    ctx.beginPath();
    ctx.ellipse(-5, 0.5, 8.2, 6.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    // Pointing index finger extending toward the CTA edge.
    ctx.beginPath();
    ctx.moveTo(0, -2.4);
    ctx.lineTo(14.5, -1.6);
    ctx.quadraticCurveTo(17.5, 0, 14.5, 1.6);
    ctx.lineTo(0, 2.4);
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();
    // Subtle white knuckle glint.
    ctx.beginPath();
    ctx.arc(-5.5, -1.2, 1.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fill();
    ctx.restore();
  }

  function drawCharacter(ctx, cx, cy, scale, lookX, lookY, bob, emitShoulder) {
    const faceDir = lookX >= -0.05 ? 1 : -1;
    ctx.save();
    ctx.translate(cx, cy + bob);
    ctx.scale(scale * faceDir, scale);

    // Grounded bent legs + rounded cartoon feet.
    inkLine(ctx, () => {
      ctx.moveTo(-10, 28);
      ctx.lineTo(-22, 48);
      ctx.lineTo(-6, 48);
    }, 5.2);
    inkLine(ctx, () => {
      ctx.moveTo(10, 26);
      ctx.lineTo(4, 48);
      ctx.lineTo(20, 48);
    }, 5.2);

    // Slate-blue trapezoidal tunic/torso.
    const drawTorso = () => {
      ctx.beginPath();
      ctx.moveTo(-18, -4);
      ctx.lineTo(18, -10);
      ctx.lineTo(24, 24);
      ctx.lineTo(-14, 32);
      ctx.closePath();
    };
    drawTorso();
    ctx.strokeStyle = HALO; ctx.lineWidth = 8.4; ctx.lineJoin = 'round'; ctx.stroke();
    drawTorso();
    ctx.fillStyle = TUNIC_FILL; ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.stroke();

    // Rounded expressive head with playful grin & hair tufts.
    const headX = -2;
    const headY = -28;
    ctx.beginPath();
    ctx.arc(headX, headY, 24, 0, Math.PI * 2);
    ctx.strokeStyle = HALO; ctx.lineWidth = 8.6; ctx.stroke();
    ctx.fillStyle = HEAD_FILL; ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 5; ctx.stroke();

    // Hair tufts sweeping forward toward the top.
    inkLine(ctx, () => {
      ctx.moveTo(-10, -49);
      ctx.quadraticCurveTo(2, -62, 16, -54);
    }, 4.2);
    inkLine(ctx, () => {
      ctx.moveTo(-4, -49);
      ctx.quadraticCurveTo(10, -64, 22, -59);
    }, 3.6);

    // Eyes track the direction of the CTA.
    const eyeShiftX = Math.max(-3.5, Math.min(3.5, Math.abs(lookX) * 4));
    const eyeShiftY = Math.max(-3.5, Math.min(3.5, lookY * 3.5));
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(headX + 5 + eyeShiftX, headY - 6 + eyeShiftY, 2.8, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(headX + 12 + eyeShiftX, headY - 4 + eyeShiftY, 2.4, 0, Math.PI * 2); ctx.fill();

    // Cheerful cartoon grin.
    ctx.beginPath();
    ctx.moveTo(headX - 8, headY - 2);
    ctx.quadraticCurveTo(headX + 4, headY + 12, headX + 15, headY + 2);
    ctx.strokeStyle = INK; ctx.lineWidth = 3.6; ctx.lineCap = 'round'; ctx.stroke();

    // Resting front arm tucked cheerfully against the chest.
    inkLine(ctx, () => {
      ctx.moveTo(-11, 2);
      ctx.quadraticCurveTo(-8, 18, 4, 12);
    }, 4.8);

    ctx.restore();

    if (emitShoulder) {
      return { x: cx + faceDir * 17 * scale, y: cy + bob - 8 * scale };
    }
    return null;
  }

  function drawSelectionHighlight(ctx, target, alpha, tNow) {
    const pulse = 0.5 + 0.5 * Math.sin(tNow * 4.8);
    ctx.save();
    ctx.globalAlpha = alpha;
    // Bold translucent selection fill covering the exact element to select.
    roundRectPath(ctx, target.x, target.y, target.width, target.height, 8);
    ctx.fillStyle = `rgba(59, 130, 246, ${0.16 + pulse * 0.1})`;
    ctx.fill();
    // White outer halo + crisp solid blue outline (never vague circling).
    roundRectPath(ctx, target.x - 2, target.y - 2, target.width + 4, target.height + 4, 9);
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = HALO;
    ctx.stroke();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = ACCENT;
    ctx.stroke();
    // Crisp corner bracket accents locking onto the target box.
    const bx = target.x - 5, by = target.y - 5, bw = target.width + 10, bh = target.height + 10;
    const arm = Math.min(14, bw * 0.28, bh * 0.42);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by + arm); ctx.lineTo(bx, by); ctx.lineTo(bx + arm, by);
    ctx.moveTo(bx + bw - arm, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + arm);
    ctx.moveTo(bx, by + bh - arm); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + arm, by + bh);
    ctx.moveTo(bx + bw - arm, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - arm);
    ctx.stroke();
    ctx.restore();
  }

  function drawTargetLabel(ctx, target, alpha) {
    const label = String((target && target.label) || '').trim();
    if (!label || typeof ctx.fillText !== 'function') return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    const textW = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : label.length * 7;
    const padX = 8;
    const pillW = Math.min(260, textW + padX * 2);
    const pillH = 22;
    const px = Math.max(6, target.x + target.width / 2 - pillW / 2);
    const py = target.y > pillH + 14 ? target.y - pillH - 10 : target.y + target.height + 10;
    roundRectPath(ctx, px, py, pillW, pillH, 999);
    ctx.fillStyle = ACCENT;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = HALO;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.length > 32 ? label.slice(0, 31) + '...' : label, px + pillW / 2, py + pillH / 2 + 0.5);
    ctx.restore();
  }

  function draw(ctx, state) {
    if (!state || !state.active || !state.origin || !state.target || !state.anchor) return;
    const p = state.progress;
    if (p <= 0.005) return;

    const { origin, target, anchor } = state;
    const tNow = (state.timeMs || Date.now()) / 1000;
    const dx = anchor.x - origin.x;
    const dy = anchor.y - origin.y;
    const dist = Math.hypot(dx, dy) || 1;
    const lookX = dx / dist;
    const lookY = dy / dist;
    const bob = Math.sin(tNow * 3.0) * 2.5 * p;

    // 1. Crisp selection highlight locked right onto the target element.
    if (p > 0.62) {
      const a = Math.min(1, (p - 0.62) / 0.3);
      drawSelectionHighlight(ctx, target, a, tNow);
      if (p > 0.78) drawTargetLabel(ctx, target, Math.min(1, (p - 0.78) / 0.22));
    }

    // 2. Character grounded at home position.
    const charScale = Math.min(1, 0.65 + p * 0.35) * 0.88;
    const shoulder = drawCharacter(ctx, origin.x, origin.y, charScale, lookX, lookY, bob, true);

    // 3. Elastic rubber-hose pointing arm stretching so the fingertip touches the target edge!
    // Gentle forward/back tap motion once locked on target.
    const tapShift = p > 0.94 ? Math.max(0, Math.sin(tNow * 6.5)) * 7 : 0;
    const handGoalX = anchor.x - lookX * (16 - tapShift);
    const handGoalY = anchor.y - lookY * (16 - tapShift);
    const adx = handGoalX - shoulder.x;
    const ady = handGoalY - shoulder.y;
    const adist = Math.hypot(adx, ady) || 1;
    const nx = -ady / adist;
    const ny = adx / adist;
    const arch = Math.min(52, Math.max(12, adist * 0.14)) * (lookX >= 0 ? -1 : 1);
    const p0 = shoulder;
    const p1 = { x: shoulder.x + adx * 0.3 + nx * arch * 0.6, y: shoulder.y + ady * 0.3 + ny * arch * 0.6 };
    const p2 = { x: shoulder.x + adx * 0.72 + nx * arch * 0.22, y: shoulder.y + ady * 0.72 + ny * arch * 0.22 };
    const p3 = { x: handGoalX, y: handGoalY };

    const steps = 40;
    const maxStep = Math.max(1, Math.round(steps * p));
    inkLine(ctx, () => {
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i <= maxStep; i++) {
        const pt = cubicPoint(p0, p1, p2, p3, Math.min(p, i / steps));
        ctx.lineTo(pt.x, pt.y);
      }
    }, 5.2);

    // 4. Pointing hand & index finger aimed right into the target edge.
    const tip = cubicPoint(p0, p1, p2, p3, p);
    const tan = cubicTangent(p0, p1, p2, p3, p);
    const tipAngle = Math.atan2(tan.y, tan.x);
    drawPointingHand(ctx, tip.x, tip.y, tipAngle);

    // Animated double tap ripple right where the fingertip contacts the target.
    if (p > 0.88) {
      const fx = tip.x + Math.cos(tipAngle) * 16;
      const fy = tip.y + Math.sin(tipAngle) * 16;
      const lockAlpha = Math.min(1, (p - 0.88) / 0.12);
      const rWave = (tNow * 1.4) % 1;
      ctx.save();
      ctx.globalAlpha = lockAlpha * (1 - rWave) * 0.85;
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(fx, fy, 5 + rWave * 18, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = lockAlpha;
      ctx.fillStyle = ACCENT;
      ctx.beginPath();
      ctx.arc(fx, fy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = HALO;
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawEmblem(ctx, cx, cy, size) {
    drawCharacter(ctx, cx, cy + size * 0.06, size / 118, 1, -0.3, 0, false);
  }

  global.GuideStick = { id: 'stick', label: 'Stick Figure', draw, drawEmblem };
})(typeof window !== 'undefined' ? window : globalThis);
