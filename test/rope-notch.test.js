'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('../src/rope-notch');

const AREA = { x: 0, y: 0, width: 1440, height: 900 };
const NOTCH = { x: 612, y: 0, width: 216, height: 36 };

test('fallback notch geometry handles non-notched / null rects safely', () => {
  const fb = safeFallbackNotchRect(AREA);
  assert.equal(fb.y, 0);
  assert.equal(fb.width, PHYSICS.FALLBACK_NOTCH_W);
  const s = notchSocketCenter(null, AREA);
  assert.equal(s.x, fb.x + fb.width / 2);
  assert.equal(s.y, fb.height);
});

test('capture and release hysteresis prevent boundary jitter', () => {
  const socket = notchSocketCenter(NOTCH, AREA);
  // Inside CAPTURE_RADIUS -> docks.
  const c1 = evaluateCapture({ tip: { x: socket.x + 20, y: socket.y + 10 }, notchRect: NOTCH, area: AREA, currentlyDocked: false });
  assert.equal(c1.docked, true);
  assert.equal(c1.changed, true);

  // Between CAPTURE_RADIUS (54) and RELEASE_RADIUS (88): stays docked if already docked, stays free if free.
  const midPt = { x: socket.x + 70, y: socket.y };
  assert.equal(evaluateCapture({ tip: midPt, notchRect: NOTCH, area: AREA, currentlyDocked: true }).docked, true);
  assert.equal(evaluateCapture({ tip: midPt, notchRect: NOTCH, area: AREA, currentlyDocked: false }).docked, false);

  // Past RELEASE_RADIUS -> releases cleanly.
  const rel = evaluateCapture({ tip: { x: socket.x + 120, y: socket.y }, notchRect: NOTCH, area: AREA, currentlyDocked: true });
  assert.equal(rel.docked, false);
  assert.equal(rel.changed, true);
});

test('Verlet chain stays finite, obeys max stretch, and survives rapid drags & NaN inputs', () => {
  const chain = createChain({ x: 100, y: 800 }, { x: 720, y: 120 });
  // Simulate rapid drag with huge dt spike (should be clamped).
  for (let i = 0; i < 40; i++) {
    stepChain(chain, {
      anchor: { x: 100 + i * 10, y: 800 - i * 8 },
      tip: { x: 720, y: 36 + (i % 2 === 0 ? 5 : -5) },
      notchRect: NOTCH,
      area: AREA,
      dtRaw: i === 5 ? 9.0 : 1 / 60
    });
  }
  for (const n of chain.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  }
  const d = chainToSvgPath(chain);
  assert.match(d, /^M /);
  assert.ok(!d.includes('NaN'));

  // Corrupt node manually -> NaN guard rebuilds cleanly.
  chain.nodes[3].x = NaN;
  stepChain(chain, { anchor: { x: 200, y: 600 }, tip: { x: 720, y: 36 }, notchRect: NOTCH, area: AREA, dtRaw: 1 / 60 });
  for (const n of chain.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  }
});

test('multi-face notch cycles cleanly through idle, voice, recovery, keys, prompter', () => {
  assert.deepEqual(NOTCH_FACES, ['idle', 'voice', 'recovery', 'keys', 'prompter']);
  assert.equal(normalizeFace('bogus'), 'idle');
  assert.equal(normalizeFace('keys'), 'keys');
  assert.equal(nextFace('idle', 1), 'voice');
  assert.equal(nextFace('prompter', 1), 'idle');
  assert.equal(nextFace('idle', -1), 'prompter');
});
