'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dismissBounds } = require('../src/mark-dismiss');

test('drawing close stays reachable outside a target across edges and offset displays', () => {
  const display = { x: -1440, y: -120, width: 1440, height: 900 };
  for (const x of [0, 200, 1400]) {
    for (const y of [0, 250, 860]) {
      const target = { x, y, width: 40, height: 40 };
      const cursor = { x: display.x + x + 20, y: display.y + y + 20 };
      const rect = dismissBounds(target, display, cursor);
      const left = rect.x - display.x, top = rect.y - display.y;
      const right = left + rect.width, bottom = top + rect.height;
      assert.ok(left >= 0 && right <= display.width && top >= 0 && bottom <= display.height);
      assert.ok(right <= x || left >= x+40 || bottom <= y || top >= y+40);
      const closeCenter = { x: rect.x+12, y: rect.y+12 };
      assert.equal(dismissBounds(target, display, closeCenter), null);
      assert.deepEqual(dismissBounds(target, display, closeCenter, true), rect);
      assert.equal(dismissBounds(target, display, { x: -500, y: 350 }), null);
    }
  }
});

test('omit close when no side leaves room to keep the drawing click-through', () => {
  const full = {x:0, y:0, width:800, height:600};
  assert.equal(dismissBounds(full, full, {x:100,y:100}), null);
});
