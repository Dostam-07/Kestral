'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  GUIDE_STYLES, normalizeGuideStyle, isValidGuideStyle,
  ctaAnchor, createGuideController
} = require('../src/guide-style');

test('guideStyle validation and normalization allow only rope or stick', () => {
  assert.deepEqual(GUIDE_STYLES, ['rope', 'stick']);
  assert.equal(isValidGuideStyle('rope'), true);
  assert.equal(isValidGuideStyle('stick'), true);
  assert.equal(isValidGuideStyle('arrow'), false);
  assert.equal(normalizeGuideStyle('stick-figure'), 'stick');
  assert.equal(normalizeGuideStyle('unknown'), 'rope');
});

test('ctaAnchor targets the nearest CTA edge without overlapping button center', () => {
  const rect = { x: 200, y: 100, width: 120, height: 40 };
  const fromLeft = ctaAnchor({ x: 40, y: 120 }, rect, 10);
  assert.equal(fromLeft.side, 'left');
  assert.ok(fromLeft.x <= 190);

  const fromRight = ctaAnchor({ x: 500, y: 120 }, rect, 10);
  assert.equal(fromRight.side, 'right');
  assert.ok(fromRight.x >= 330);

  const fromBelow = ctaAnchor({ x: 260, y: 400 }, rect, 10);
  assert.equal(fromBelow.side, 'bottom');
  assert.ok(fromBelow.y >= 150);
});

test('controller extends from home to CTA, follows moved CTA, enforces single active style, and retracts cleanly', () => {
  let t = 1000;
  const ctrl = createGuideController({ style: 'rope', extendMs: 500, retractMs: 300, followLerp: 0.5, now: () => t });
  assert.equal(ctrl.snapshot().active, false);
  assert.equal(ctrl.snapshot().neverBlocksClicks, true);

  ctrl.show({ origin: { x: 100, y: 600 }, target: { x: 400, y: 200, width: 140, height: 44, label: 'Buy' } });
  let s = ctrl.step(t + 250);
  assert.equal(s.active, true);
  assert.equal(s.style, 'rope');
  assert.equal(s.phase, 'extending');
  assert.ok(s.progress > 0.5 && s.progress < 1);

  s = ctrl.step(t + 520);
  assert.equal(s.phase, 'tracking');
  assert.equal(s.progress, 1);

  // Move CTA: controller stays in tracking phase and smoothly follows.
  assert.equal(ctrl.updateTarget({ x: 700, y: 260, width: 140, height: 44 }), true);
  s = ctrl.step(t + 540);
  assert.equal(s.phase, 'tracking');
  assert.equal(s.progress, 1);
  assert.ok(s.target.x > 400 && s.target.x < 700, 'lerps smoothly toward new CTA x');
  assert.equal(s.rawTarget.x, 700);

  // Switching style replaces the active style immediately (never two active at once).
  ctrl.setStyle('stick');
  s = ctrl.snapshot();
  assert.equal(s.style, 'stick');
  assert.equal(s.phase, 'extending');

  s = ctrl.step(t + 1100);
  assert.equal(s.phase, 'tracking');
  assert.equal(s.style, 'stick');

  // Retract on Esc/click transitions smoothly to idle.
  t = 2100;
  assert.equal(ctrl.retract('escape'), true);
  assert.equal(ctrl.snapshot().phase, 'retracting');
  s = ctrl.step(t + 150);
  assert.ok(s.progress > 0 && s.progress < 1);
  s = ctrl.step(t + 400);
  assert.equal(s.phase, 'idle');
  assert.equal(s.active, false);
  assert.equal(s.progress, 0);
});

test('both independent renderers expose clean draw contracts and marks.html enforces pointer-events: none', () => {
  const rDir = path.join(__dirname, '..', 'renderer');
  const html = fs.readFileSync(path.join(rDir, 'marks.html'), 'utf8');
  assert.match(html, /pointer-events:\s*none\s*!important/);
  assert.match(html, /guide-rope\.js/);
  assert.match(html, /guide-stick\.js/);

  // Load both renderers independently into a fake canvas context to verify zero crashes or cross-dependency.
  const makeCtx = () => {
    const ops = [];
    const noop = (...a) => ops.push(a);
    return {
      ops,
      save: () => ops.push(['save']),
      restore: () => ops.push(['restore']),
      translate: noop, rotate: noop, scale: noop,
      beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
      bezierCurveTo: noop, quadraticCurveTo: noop, arc: noop, ellipse: noop,
      stroke: noop, fill: noop, setLineDash: noop, clearRect: noop,
      measureText: (s) => ({ width: String(s || '').length * 7 }),
      fillText: (text, x, y) => ops.push(['fillText', text, x, y])
    };
  };
  global.window = {};
  delete require.cache[require.resolve('../renderer/guide-rope.js')];
  delete require.cache[require.resolve('../renderer/guide-stick.js')];
  require('../renderer/guide-rope.js');
  require('../renderer/guide-stick.js');

  assert.equal(global.window.GuideRope.id, 'rope');
  assert.equal(global.window.GuideStick.id, 'stick');
  const sample = {
    active: true, progress: 0.96, timeMs: 1000,
    origin: { x: 120, y: 500 },
    target: { x: 480, y: 220, width: 140, height: 42, label: 'Submit' },
    anchor: { x: 477, y: 241, side: 'left', cx: 550, cy: 241 }
  };
  const c1 = makeCtx();
  global.window.GuideRope.draw(c1, sample);
  assert.ok(c1.ops.length > 100, 'Rope renderer wraps full perimeter around target CTA');
  assert.ok(c1.ops.some((op) => op[0] === 'fillText' && op[1] === 'Submit'), 'Rope renders target label chip');

  const c2 = makeCtx();
  global.window.GuideStick.draw(c2, sample);
  assert.ok(c2.ops.length > 40, 'Stick Figure renderer draws highlight, arm, pointing hand, and ripple');
  assert.ok(c2.ops.some((op) => op[0] === 'fillText' && op[1] === 'Submit'), 'Stick Figure renders target label chip');
  delete global.window;
});
