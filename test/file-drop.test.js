'use strict';
// B4: a file can be dropped on the companion (Beacon) or Perch, and "analyze this
// file" resolves the selected/dropped file. The Dashboard was the only drop zone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseAnalyzeCommand } = require('../src/analyze');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('"analyze this file" resolves the selected or dropped file', () => {
  for (const q of ['analyze this file', 'analyse the selected file', 'is file ko analyze karo', 'ye file analyze karo', 'analyze it', 'यह फ़ाइल analyze करो']) {
    const r = parseAnalyzeCommand(q);
    assert.ok(r, q + ' should parse');
    assert.equal(r.target, 'selected_file', q + ' -> ' + JSON.stringify(r));
  }
  // A named file still names the path, and a screen question still means the screen.
  assert.equal(parseAnalyzeCommand('analyze report.pdf').target, 'file');
  assert.equal(parseAnalyzeCommand('analyze this screen').target, 'screen');
});

test('beacon and perch preloads expose analyzeFile and the file path helper', () => {
  const overlay = read('src/overlay-preload.js');
  assert.match(overlay, /analyzeFile: \(payload\) => ipcRenderer\.invoke\('analyze:file', payload\)/);
  assert.match(overlay, /filePathFor: \(file\) =>/);
  assert.match(overlay, /webUtils\.getPathForFile/);
  const perch = read('src/perch-preload.js');
  assert.match(perch, /analyzeFile: \(payload\) => invoke\('analyze:file', payload\)/);
  assert.match(perch, /filePathFor: \(file\) =>/);
});

test('both the companion and Perch handle dropped files and call analyze', () => {
  for (const file of ['renderer/overlay.js', 'renderer/perch.js']) {
    const src = read(file);
    assert.match(src, /addEventListener\('dragover'/, file + ' needs a dragover handler');
    assert.match(src, /addEventListener\('drop'/, file + ' needs a drop handler');
    assert.match(src, /analyzeFile\(\{ filePath: path \}\)/, file + ' must call analyzeFile with the dropped path');
  }
  // The Perch shelf drop zone keeps its own behaviour.
  assert.match(read('renderer/perch.js'), /closest\('#shelf-drop'\)/);
});

test('main resolves the selected file: dropped file, else File Explorer selection', () => {
  const main = read('src/main.js');
  assert.match(main, /lastDroppedFile/);
  assert.match(main, /async function selectedFileInExplorer\(\)/);
  assert.match(main, /analyzeReq\.target === 'selected_file'/);
  assert.match(main, /lastDroppedFile = \{ path: String\(filePath\), at: Date\.now\(\) \}/);
  // A dropped analysis sets the same memory used by follow-up questions.
  assert.match(main, /lastAnalysisContext = \{/);
});
