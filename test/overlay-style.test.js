'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeColor, normalizeOverlayStyle, parseCommand, DEFAULT_OVERLAY_STYLE } = require('../src/overlay-style');

test('overlay style parses English, Hinglish and hex color commands', () => {
  assert.deepEqual(parseCommand('change the background to blue').patch, { backgroundColor: '#2563eb' });
  assert.equal(parseCommand('make the text white').target, 'textColor');
  assert.equal(parseCommand('make the text white').color, '#ffffff');
  assert.deepEqual(parseCommand('change the color of the background to #abc').patch, { backgroundColor: '#aabbcc' });
  assert.deepEqual(parseCommand('background ka rang green karo').patch, { backgroundColor: '#16a34a' });
  assert.equal(parseCommand('set the text color to #12ab34').patch.textColor, '#12ab34');
  assert.equal(parseCommand('reset the overlay colors').reset, true);
  assert.equal(parseCommand('make the text bold'), null);
  assert.equal(parseCommand('change the background to nonsense'), null);
});

test('overlay style normalizes names and rejects bad values', () => {
  assert.equal(normalizeColor('Blue.'), '#2563eb');
  assert.equal(normalizeColor('#AbC'), '#aabbcc');
  assert.equal(normalizeColor('not-a-color'), '');
  assert.deepEqual(normalizeOverlayStyle({ backgroundColor: 'bad', textColor: 'yellow' }), {
    backgroundColor: DEFAULT_OVERLAY_STYLE.backgroundColor,
    textColor: '#eab308'
  });
});
