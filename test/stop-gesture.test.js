'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDoubleEscape, isTypingTarget } = require('../src/stop-gesture');

test('double Escape stops only within one second and ignores repeats or modifiers', () => {
  let now = 1000;
  let stops = 0;
  const g = createDoubleEscape({ windowMs: 1000, now: () => now, onDouble: () => stops++ });
  assert.equal(g.press(), false);
  now += 300;
  assert.equal(g.press({ repeat: true }), false);
  assert.equal(g.press({ ctrlKey: true }), false);
  assert.equal(g.press(), true);
  assert.equal(stops, 1);
  now += 2000;
  assert.equal(g.press(), false);
  assert.equal(stops, 1);
  g.reset();
  now += 100;
  assert.equal(g.press(), false);
  now += 50;
  assert.equal(g.press(), true);
  assert.equal(stops, 2);
});

test('typing targets are excluded from the stop gesture', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTypingTarget({ tagName: 'textarea' }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'BUTTON' }), false);
});
