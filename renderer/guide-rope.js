'use strict';
// Independent Rope guide renderer (window.GuideRope).
// Original procedural canvas art: a warm coral-red figure-eight rope knot at the
// home anchor with dark charcoal over/under weave bands that uncoils and
// stretches along a curved Bezier path until its tip reaches the target CTA.
(function (global) {
  const ROPE_COLOR = '#d84f48';
  const ROPE_HI = '#ea7b73';
  const ROPE_SHADOW = '#1c2030';
  const ROPE_EDGE = '#7f2420';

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

  // Draw the textured figure-eight coiled knot centered at (cx, cy).
  function drawFigureEightKnot(ctx, cx, cy, angle, scale, loosen) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    const w = 13.5;
    const strokeRope = (fn) => {
      // Subtle dark outline so the red rope stays readable on light or red UIs.
      ctx.beginPath(); fn();
      ctx.strokeStyle = ROPE_EDGE; ctx.lineWidth = w + 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      // Main coral-red body.
      ctx.beginPath(); fn();
      ctx.strokeStyle = ROPE_COLOR; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      // Soft top sheen for subtle rope texture.
      ctx.beginPath(); fn();
      ctx.strokeStyle = ROPE_HI; ctx.lineWidth = 3.2; ctx.globalAlpha = 0.35; ctx.setLineDash([7, 9]); ctx.stroke();
      ctx.globalAlpha = 1; ctx.setLineDash([]);
    };

    const drawBand = (x, y, rot) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(-w * 0.56, 0);
      ctx.lineTo(w * 0.56, 0);
      ctx.strokeStyle = ROPE_SHADOW;
      ctx.lineWidth = 3.8;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    };

    const sp = 1 + loosen * 0.08;
    // Left loop + under-strand.
    strokeRope(() => {
      ctx.moveTo(-58 * sp, -22);
      ctx.bezierCurveTo(-24, -22, -4, -36 * sp, 0, -4);
      ctx.bezierCurveTo(6, 30 * sp, -28, 34 * sp, -36 * sp, 10);
      ctx.bezierCurveTo(-40 * sp, -4, -26, -12, -16, -6);
    });
    // Crossing shadow bands where strands weave under.
    drawBand(-27 * sp, -11, -0.45);
    drawBand(-5, 16, 0.22);

    // Right loop + over-strand running smoothly into the extending tail.
    strokeRope(() => {
      ctx.moveTo(-16, -6);
      ctx.bezierCurveTo(0, 6, 12, -26 * sp, 34 * sp, -18);
      ctx.bezierCurveTo(54 * sp, -10, 50 * sp, 26 * sp, 24 * sp, 24 * sp);
      ctx.bezierCurveTo(4, 22, -4, 2, 16, 0);
      ctx.lineTo(54 * sp, 0);
    });
    drawBand(10, -2, -0.58);
    drawBand(35 * sp, 14, -0.78);

    ctx.restore();
  }

  // Sample points clockwise around a rounded rectangle starting from the point
  // closest to `startPt`, so the stretching rope physically wraps/lassos the CTA.
  function sampleRoundedRectPerimeter(x, y, w, h, r, startPt, count = 64) {
    const rr = Math.min(r, w / 2, h / 2);
    const pts = [];
    const pushLine = (x0, y0, x1, y1, n) => {
      for (let i = 0; i < n; i++) {
        const f = i / n;
        pts.push({ x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f });
      }
    };
    const pushArc = (cx, cy, a0, a1, n) => {
      for (let i = 0; i < n; i++) {
        const a = a0 + (a1 - a0) * (i / n);
        pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
      }
    };
    const edgeN = Math.max(6, Math.round(count / 6));
    const arcN = 4;
    pushLine(x + rr, y, x + w - rr, y, edgeN);
    pushArc(x + w - rr, y + rr, -Math.PI / 2, 0, arcN);
    pushLine(x + w, y + rr, x + w, y + h - rr, edgeN);
    pushArc(x + w - rr, y + h - rr, 0, Math.PI / 2, arcN);
    pushLine(x + w - rr, y + h, x + rr, y + h, edgeN);
    pushArc(x + rr, y + h - rr, Math.PI / 2, Math.PI, arcN);
    pushLine(x, y + h - rr, x, y + rr, edgeN);
    pushArc(x + rr, y + rr, Math.PI, Math.PI * 1.5, arcN);

    if (!startPt || !pts.length) return pts;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - startPt.x, pts[i].y - startPt.y);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    return pts.slice(bestIdx).concat(pts.slice(0, bestIdx));
  }

  function drawTargetLabel(ctx, target, alpha, bgColor) {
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
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = ROPE_SHADOW;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.length > 32 ? label.slice(0, 31) + '...' : label, px + pillW / 2, py + pillH / 2 + 0.5);
    ctx.restore();
  }

  function strokeRopeStrand(ctx, buildPath, ropeW, dashOffset = 0) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Soft grounded shadow.
    ctx.save();
    ctx.translate(0, 2.5);
    ctx.beginPath(); buildPath();
    ctx.strokeStyle = 'rgba(10, 12, 20, 0.34)';
    ctx.lineWidth = ropeW + 3;
    ctx.stroke();
    ctx.restore();
    // Charcoal-ink outer rim for universal contrast on light or dark apps.
    ctx.beginPath(); buildPath();
    ctx.strokeStyle = ROPE_SHADOW;
    ctx.lineWidth = ropeW + 3;
    ctx.stroke();
    // Coral-red rope body.
    ctx.beginPath(); buildPath();
    ctx.strokeStyle = ROPE_COLOR;
    ctx.lineWidth = ropeW;
    ctx.stroke();
    // Woven highlight dashes along the strand.
    ctx.beginPath(); buildPath();
    ctx.strokeStyle = ROPE_HI;
    ctx.lineWidth = Math.max(1.8, ropeW * 0.28);
    ctx.globalAlpha = 0.45;
    ctx.setLineDash([6, 9]);
    ctx.lineDashOffset = dashOffset;
    ctx.stroke();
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
    const dist = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);

    // Phase split: 0..0.62 stretches from home to target edge; 0.62..1.0 physically wraps around the target!
    const reachP = Math.min(1, p / 0.62);
    const wrapP = p > 0.62 ? Math.min(1, (p - 0.62) / 0.38) : 0;
    const ropeW = Math.max(7.2, 10.5 - reachP * 1.8);

    // 1. Real target selection highlight under the rope wrap.
    if (wrapP > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(tNow * 4.5);
      ctx.save();
      ctx.globalAlpha = Math.min(1, wrapP * 1.15);
      // Warm translucent wash covering the exact element to select.
      roundRectPath(ctx, target.x, target.y, target.width, target.height, 8);
      ctx.fillStyle = `rgba(216, 79, 72, ${0.14 + pulse * 0.1})`;
      ctx.fill();
      // Subtle crisp inner rim so the element edges stay unmistakably readable.
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(234, 123, 115, 0.9)';
      ctx.stroke();
      ctx.restore();
    }

    // 2. Curved stretching rope from home knot to the exact contact point on the target edge.
    const nx = dist > 1 ? -dy / dist : 0;
    const ny = dist > 1 ? dx / dist : -1;
    const wave = Math.sin(tNow * 2.2) * Math.min(12, dist * 0.035) * (1 - reachP * 0.65);
    const bend = Math.min(64, Math.max(16, dist * 0.16));
    const p0 = { x: origin.x, y: origin.y };
    const p1 = { x: origin.x + dx * 0.32 + nx * (bend * 0.5 + wave), y: origin.y + dy * 0.32 + ny * (bend * 0.5 + wave) };
    const p2 = { x: origin.x + dx * 0.72 - nx * (bend * 0.3 - wave * 0.4), y: origin.y + dy * 0.72 - ny * (bend * 0.3 - wave * 0.4) };
    const p3 = { x: anchor.x, y: anchor.y };

    const steps = 44;
    const maxStep = Math.max(1, Math.round(steps * reachP));
    strokeRopeStrand(ctx, () => {
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i <= maxStep; i++) {
        const pt = cubicPoint(p0, p1, p2, p3, Math.min(reachP, i / steps));
        ctx.lineTo(pt.x, pt.y);
      }
    }, ropeW, -p * 22);

    // 3. Physically wrap the rope all the way around the target's exact border (lasso).
    if (wrapP > 0) {
      const perim = sampleRoundedRectPerimeter(target.x - 3, target.y - 3, target.width + 6, target.height + 6, 9, anchor, 68);
      const drawCount = Math.max(2, Math.round(perim.length * wrapP));
      const lassoW = Math.max(6.2, ropeW * 0.84);
      strokeRopeStrand(ctx, () => {
        ctx.moveTo(anchor.x, anchor.y);
        for (let i = 0; i < drawCount; i++) {
          ctx.lineTo(perim[i].x, perim[i].y);
        }
        if (wrapP >= 0.99) ctx.closePath();
      }, lassoW, -tNow * 14);

      // Cinched tie collar right where the lead rope binds onto the target loop.
      const tieAngle = Math.atan2(anchor.y - origin.y, anchor.x - origin.x);
      ctx.save();
      ctx.translate(anchor.x, anchor.y);
      ctx.rotate(tieAngle);
      ctx.beginPath();
      ctx.moveTo(0, -lassoW * 0.95);
      ctx.lineTo(0, lassoW * 0.95);
      ctx.strokeStyle = ROPE_SHADOW;
      ctx.lineWidth = 4.6;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, lassoW * 0.68, 0, Math.PI * 2);
      ctx.fillStyle = ROPE_COLOR;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = ROPE_SHADOW;
      ctx.stroke();
      ctx.restore();

      // If still wrapping, draw the live leading tip sweeping around the target.
      if (wrapP < 0.99 && drawCount >= 2) {
        const head = perim[drawCount - 1];
        const prev = perim[drawCount - 2];
        const hang = Math.atan2(head.y - prev.y, head.x - prev.x);
        ctx.save();
        ctx.translate(head.x, head.y);
        ctx.rotate(hang);
        ctx.beginPath();
        ctx.moveTo(8, 0);
        ctx.lineTo(-5, -lassoW * 0.55);
        ctx.lineTo(-5, lassoW * 0.55);
        ctx.closePath();
        ctx.fillStyle = ROPE_COLOR;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = ROPE_SHADOW;
        ctx.stroke();
        ctx.restore();
      }

      if (wrapP > 0.35) {
        drawTargetLabel(ctx, target, Math.min(1, (wrapP - 0.35) / 0.45), ROPE_COLOR);
      }
    } else {
      // Mid-stretch tapered rope tip flying toward the target edge.
      const tip = cubicPoint(p0, p1, p2, p3, reachP);
      const tan = cubicTangent(p0, p1, p2, p3, reachP);
      const tipAng = Math.atan2(tan.y, tan.x);
      ctx.save();
      ctx.translate(tip.x, tip.y);
      ctx.rotate(tipAng);
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-6, -ropeW * 0.58);
      ctx.lineTo(-6, ropeW * 0.58);
      ctx.closePath();
      ctx.fillStyle = ROPE_COLOR;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = ROPE_SHADOW;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Home figure-eight knot slightly uncoiling as the rope stretches.
    const knotScale = Math.min(1, 0.55 + Math.min(0.45, p * 0.9)) * 0.78;
    drawFigureEightKnot(ctx, origin.x, origin.y, angle, knotScale, p);
  }

  // Optional tiny emblem for the Beacon home widget.
  function drawEmblem(ctx, cx, cy, size) {
    drawFigureEightKnot(ctx, cx, cy, -0.35, size / 115, 0);
  }

  global.GuideRope = { id: 'rope', label: 'Rope', draw, drawEmblem };
})(typeof window !== 'undefined' ? window : globalThis);
