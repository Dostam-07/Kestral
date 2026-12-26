'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  checkScreenPermission, compressScreenshot, detectUiElementsFromRgba,
  parseVisionBox, stripVisionBox, uiaRectToScreenCoords, groundGuideTarget,
  findScreenQuestion, parseScreenAction
} = require('../src/screen');
const { classifyModel } = require('../src/models');
const { executeCommand } = require('../src/commands');

test('checkScreenPermission reports macOS denied/granted, Wayland portal, and Windows OS status', () => {
  const macDenied = checkScreenPermission({
    platform: 'darwin',
    systemPreferences: { getMediaAccessStatus: () => 'denied' }
  });
  assert.equal(macDenied.granted, false);
  assert.match(macDenied.note, /Screen Recording/i);

  const macOk = checkScreenPermission({
    platform: 'darwin',
    systemPreferences: { getMediaAccessStatus: () => 'granted' }
  });
  assert.equal(macOk.granted, true);

  const wayland = checkScreenPermission({ platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0' } });
  assert.equal(wayland.status, 'portal_prompt');

  const win = checkScreenPermission({ platform: 'win32' });
  assert.equal(win.granted, true);
  assert.equal(win.status, 'os_allowed');
});

test('compressScreenshot resizes wide images, encodes JPEG, and tracks exact coordinate scale', () => {
  const fakeImg = (w, h) => ({
    getSize: () => ({ width: w, height: h }),
    toPNG: () => Buffer.alloc(w * h),
    toJPEG: (q) => Buffer.alloc(Math.max(100, Math.round((w * h) * (q / 1000)))),
    resize: ({ width, height }) => fakeImg(width, height)
  });
  const res = compressScreenshot(fakeImg(2560, 1440), { maxWidth: 1280, quality: 75 });
  assert.equal(res.width, 1280);
  assert.equal(res.height, 720);
  assert.equal(res.mime, 'image/jpeg');
  assert.equal(res.coordScaleX, 2);
  assert.equal(res.coordScaleY, 2);
  assert.ok(res.compressedBytes < res.originalBytes);
  assert.ok(res.savedPct > 50);
  assert.match(res.dataUrl, /^data:image\/jpeg;base64,/);
});

test('detectUiElementsFromRgba returns [] on uniform frames and detects real contrasting button boxes', () => {
  const W = 320, H = 200;
  // Solid dark background -> ZERO fake detections.
  const solid = Buffer.alloc(W * H * 4, 20);
  assert.deepEqual(detectUiElementsFromRgba(solid, W, H), []);

  // Draw a real bright button rectangle at (100, 80, 120x40) on dark background.
  const frame = Buffer.alloc(W * H * 4, 18);
  for (let y = 80; y < 120; y++) {
    for (let x = 100; x < 220; x++) {
      const i = (y * W + x) * 4;
      frame[i] = 45; frame[i + 1] = 212; frame[i + 2] = 191; frame[i + 3] = 255;
    }
  }
  const boxes = detectUiElementsFromRgba(frame, W, H, { maxBoxes: 10, gridSize: 12, diffThreshold: 25 });
  assert.ok(boxes.length >= 1, 'expected to detect the real rendered button');
  const b = boxes[0];
  // 1-cell (12px) neighbor-diff halo around the 100,80 120x40 button.
  assert.ok(b.x >= 76 && b.x <= 120, 'box x near 100, got ' + b.x);
  assert.ok(b.y >= 56 && b.y <= 96, 'box y near 80, got ' + b.y);
  assert.ok(b.width >= 90 && b.width <= 168, 'box width near 120, got ' + b.width);
  assert.ok(b.height >= 24 && b.height <= 84, 'box height near 40, got ' + b.height);
});

test('parseVisionBox and groundGuideTarget enforce priority order and HiDPI mapping', () => {
  const display = { bounds: { x: -1920, y: 0 }, scaleFactor: 2, physicalWidth: 3840, physicalHeight: 2160 };
  const capture = { originalWidth: 3840, originalHeight: 2160, coordScaleX: 3, coordScaleY: 3 };

  const vb = parseVisionBox('Click the button at BOX:[500,250,550,350].', capture, display);
  assert.ok(vb);
  assert.equal(vb.x, -1920 + Math.round((960) / 2));
  assert.equal(vb.y, Math.round(1080 / 2));

  // Priority 1: a11y CTA match beats vision box and pixel region.
  const a11y = [{ name: 'Submit', type: 'Button', x: 200, y: 300, width: 100, height: 40 }];
  const g1 = groundGuideTarget({ question: 'जमा करें', answer: 'BOX:[100,100,200,200]', a11yControls: a11y, visionBoxes: [{ x: 10, y: 10, width: 50, height: 30 }], capture, display });
  assert.equal(g1.source, 'a11y_cta');
  assert.equal(g1.target.label, 'Submit');

  // Priority 2: a11y mark from reply.
  const g2 = groundGuideTarget({ question: 'help', answer: 'Click "Submit" now.', a11yControls: a11y, capture, display });
  assert.equal(g2.source, 'a11y_mark');

  // Priority 3: vision model normalized BOX.
  const g3 = groundGuideTarget({ question: 'help', answer: 'Found it at BOX:[500,250,550,350]', a11yControls: [], visionBoxes: [{ x: 10, y: 10, width: 50, height: 30 }], capture, display });
  assert.equal(g3.source, 'vision_box');

  // Priority 4: real pixel-detected UI region when a11y & BOX unavailable.
  const g4 = groundGuideTarget({ question: 'help', answer: 'Look on screen.', a11yControls: [], visionBoxes: [{ x: 40, y: 60, width: 80, height: 24, type: 'ButtonLike', confidence: 0.7 }], capture, display });
  assert.equal(g4.source, 'pixel_region');

  // Nothing found -> honest none (zero fake target!).
  const g5 = groundGuideTarget({ question: 'help', answer: 'Blank screen.', a11yControls: [], visionBoxes: [], capture, display });
  assert.equal(g5.found, false);
  assert.equal(g5.source, 'none');
});

test('stripVisionBox removes machine tags while preserving spoken text', () => {
  assert.equal(
    stripVisionBox('Click the Save button at the top right. BOX:[120,810,165,920]'),
    'Click the Save button at the top right.'
  );
  assert.equal(stripVisionBox('No box here.'), 'No box here.');
});

test('uiaRectToScreenCoords handles primary and secondary HiDPI monitors accurately', () => {
  const secondary = { bounds: { x: -1920, y: 0 }, size: { width: 1920, height: 1080 }, scaleFactor: 2 };
  // Win32 UIA absolute virtual coord on secondary monitor (-3640 physical == -1820 DIP)
  const rAbs = uiaRectToScreenCoords({ x: -3640, y: 200, width: 200, height: 80 }, secondary);
  assert.equal(rAbs.x, -1820);
  assert.equal(rAbs.y, 100);
  assert.equal(rAbs.width, 100);
  assert.equal(rAbs.height, 40);

  // Already display-relative coord still maps accurately
  const rRel = uiaRectToScreenCoords({ x: 200, y: 200, width: 200, height: 80 }, secondary);
  assert.equal(rRel.x, -1820);
  assert.equal(rRel.y, 100);
});

test('findScreenQuestion handles mid-sentence and multilingual vision queries', () => {
  assert.ok(findScreenQuestion('Hey, can you see my screen right now?'));
  assert.ok(findScreenQuestion('Where do I click to share this doc?'));
  assert.ok(findScreenQuestion('Look at this error on my screen and explain it'));
  assert.ok(findScreenQuestion('Meri screen dekh ke batao'));
  assert.ok(findScreenQuestion('स्क्रीन पर क्या है'));
  assert.equal(findScreenQuestion('tell me a joke about cats'), null);
});

test('parseScreenAction parses click, point, press, chord, scroll, and ocr commands', () => {
  assert.deepEqual(parseScreenAction('scroll down'), { kind: 'scroll', direction: 'down', deltaY: -360 });
  assert.deepEqual(parseScreenAction('press ctrl+s'), { kind: 'chord', keys: ['ctrl', 's'] });
  assert.deepEqual(parseScreenAction('press Control S'), { kind: 'chord', keys: ['ctrl', 's'] });
  assert.deepEqual(parseScreenAction('press enter'), { kind: 'press', keys: ['enter'] });
  assert.deepEqual(parseScreenAction('read text on my screen'), { kind: 'ocr', copy: false });
  assert.deepEqual(parseScreenAction('copy screen text'), { kind: 'ocr', copy: true });
  assert.deepEqual(parseScreenAction('point at the Save button'), { kind: 'point', target: 'Save' });
  assert.deepEqual(parseScreenAction('click the Submit button'), { kind: 'click', target: 'Submit', double: false, button: 'left' });
  assert.deepEqual(parseScreenAction('double-click Settings'), { kind: 'click', target: 'Settings', double: true, button: 'left' });
  assert.deepEqual(parseScreenAction('Save par click karo'), { kind: 'click', target: 'Save', double: false, button: 'left' });
  assert.equal(parseScreenAction('click here'), null);
  assert.equal(parseScreenAction('what is the weather'), null);
});

test('classifyModel detects vision support on modern multimodal model families', () => {
  for (const id of ['gemini-3.6-flash', 'gemini-2.0-flash', 'gemini-flash-latest', 'gemma-3-12b-it', 'pixtral-12b', 'llama-4-scout-17b', 'qwen2.5-vl-7b']) {
    assert.equal(classifyModel(id).vision, true, 'expected vision=true for ' + id);
  }
});

test('executeCommand dispatches reachable tool intents through system adapter', async () => {
  const res = await executeCommand(
    { action: 'get_time', timezone: 'UTC' },
    { getTime: async () => ({ formatted: '12:00 PM UTC' }) }
  );
  assert.equal(res.ok, true);
  assert.equal(res.detail, '12:00 PM UTC');
});
