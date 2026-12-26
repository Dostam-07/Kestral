'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CONSTANTS,
  chooseAnchorSide,
  orbLocalCenter,
  computeWindowBounds,
  stepSpring,
  computeTetherPath
} = require('../src/beacon-layout');

const AREA_1080 = { x: 0, y: 0, width: 1920, height: 1080 };

test('opposite-side placement: orb on LHS opens RHS, orb on RHS opens LHS', () => {
  const lhs = chooseAnchorSide({ orbCx: 100, orbCy: 900, area: AREA_1080, currentSide: 'lhs' });
  assert.equal(lhs.side, 'rhs');
  assert.equal(lhs.flipped, true);

  const rhs = chooseAnchorSide({ orbCx: 1800, orbCy: 900, area: AREA_1080, currentSide: 'rhs' });
  assert.equal(rhs.side, 'lhs');
  assert.equal(rhs.flipped, true);
});

test('midline hysteresis prevents flip-flopping inside the deadband (0.42..0.58)', () => {
  // Starting from 'rhs', crossing slightly past center to 0.54 keeps 'rhs'.
  const stayRhs = chooseAnchorSide({ orbCx: 1920 * 0.54, orbCy: 900, area: AREA_1080, currentSide: 'rhs' });
  assert.equal(stayRhs.side, 'rhs');
  assert.equal(stayRhs.flipped, false);

  // Starting from 'lhs', crossing slightly past center to 0.46 keeps 'lhs'.
  const stayLhs = chooseAnchorSide({ orbCx: 1920 * 0.46, orbCy: 900, area: AREA_1080, currentSide: 'lhs' });
  assert.equal(stayLhs.side, 'lhs');
  assert.equal(stayLhs.flipped, false);

  // Crossing cleanly past 0.58 flips to 'lhs'.
  const flipLhs = chooseAnchorSide({ orbCx: 1920 * 0.62, orbCy: 900, area: AREA_1080, currentSide: 'rhs' });
  assert.equal(flipLhs.side, 'lhs');
  assert.equal(flipLhs.flipped, true);
});

test('vertical flip and safe clamping keep window inside multi-monitor workArea', () => {
  const topLeft = chooseAnchorSide({ orbCx: 60, orbCy: 60, area: AREA_1080, currentSide: 'lhs', currentVSide: 'up' });
  assert.equal(topLeft.side, 'rhs');
  assert.equal(topLeft.vSide, 'down');

  const secondMonitor = { x: 1920, y: 0, width: 1280, height: 720 };
  const clamped = computeWindowBounds({ orbCx: 1925, orbCy: 715, area: secondMonitor, side: 'rhs', vSide: 'up' });
  assert.ok(clamped.x >= secondMonitor.x + CONSTANTS.SAFE_MARGIN);
  assert.ok(clamped.x + clamped.width <= secondMonitor.x + secondMonitor.width - CONSTANTS.SAFE_MARGIN);
  assert.ok(clamped.y >= secondMonitor.y + CONSTANTS.SAFE_MARGIN);
  assert.ok(clamped.y + clamped.height <= secondMonitor.y + secondMonitor.height - CONSTANTS.SAFE_MARGIN);

  const localRhs = orbLocalCenter('rhs', 'up');
  const localLhs = orbLocalCenter('lhs', 'up');
  assert.ok(localRhs.x < CONSTANTS.WIN_W / 2);
  assert.ok(localLhs.x > CONSTANTS.WIN_W / 2);
});

test('remaining-space check forces inward flip when viewport is narrow', () => {
  const narrow = { x: 0, y: 0, width: 420, height: 700 };
  // Near right edge inside deadband: must open on LHS so panel stays visible.
  const nearRight = chooseAnchorSide({ orbCx: 360, orbCy: 600, area: narrow, currentSide: 'rhs' });
  assert.equal(nearRight.side, 'lhs');
});

test('spring physics clamps dt, settles smoothly, and honors reducedMotion', () => {
  let st = { value: 0, velocity: 0, settled: false };
  // Huge dt (e.g. tab wake) must be clamped and stay finite.
  st = stepSpring(st, 1, 5.0);
  assert.ok(Number.isFinite(st.value) && Number.isFinite(st.velocity));

  for (let i = 0; i < 120 && !st.settled; i++) st = stepSpring(st, 1, 1 / 60);
  assert.equal(st.settled, true);
  assert.equal(st.value, 1);

  const instant = stepSpring({ value: 0, velocity: 4, settled: false }, 1, 1 / 60, { reducedMotion: true });
  assert.equal(instant.value, 1);
  assert.equal(instant.velocity, 0);
  assert.equal(instant.settled, true);
});

test('dragging into upper half flips vSide to down before top edge clamps orb', () => {
  const laptop = { x: 0, y: 0, width: 1280, height: 720 };
  // Previously orb got stuck at orbCy=304 because upSpace (296) >= panelH (220) and normY (0.422) never crossed 0.34.
  const approaching = chooseAnchorSide({ orbCx: 1100, orbCy: 300, area: laptop, currentSide: 'lhs', currentVSide: 'up' });
  assert.equal(approaching.vSide, 'down');
  const bounds = computeWindowBounds({ orbCx: 1100, orbCy: 60, area: laptop, side: 'lhs', vSide: approaching.vSide });
  assert.ok(bounds.orbCy <= 64, 'expected orb to glide cleanly into top band, got ' + bounds.orbCy);
});

test('tether Bezier curve reduces sag as tension increases and flips direction cleanly', () => {
  const slack = computeTetherPath({ fromX: 86, fromY: 300, toX: 110, toY: 260, tension: 0.1, side: 'rhs' });
  const taut = computeTetherPath({ fromX: 86, fromY: 300, toX: 110, toY: 260, tension: 1.0, side: 'rhs' });
  assert.ok(slack.sag > taut.sag);
  assert.equal(taut.sag, 0);
  assert.match(slack.d, /^M 86\.0 300\.0 C /);
  const lhs = computeTetherPath({ fromX: 290, fromY: 300, toX: 266, toY: 260, tension: 0.5, side: 'lhs' });
  assert.ok(lhs.c1x < 290);
});
