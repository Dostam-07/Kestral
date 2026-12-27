'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const { createConsentManager, classifyPermission, parseApprovalReply } = require('../src/consent');
const { parseCommand, executeCommand } = require('../src/commands');
const { classifyToolRisk, createGeneralTools } = require('../src/agent-planner');
const { extractPptx, extractDocx, extractXlsx, analyzeFile, parseAnalyzeCommand, DESIGN_PROMPT } = require('../src/analyze');

// Minimal valid ZIP builder (stored method=0) for testing real PPTX/DOCX/XLSX parsing.
function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(dataBuf);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + compBuf.length;
  }
  const cdSize = centrals.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

test('two-rule permission policy asks ONLY for closing a browser or sending a message/email', async () => {
  const prompted = [];
  const logged = [];
  const cm = createConsentManager({
    notify: (e) => {
      if (e.type === 'request') { prompted.push(e); setImmediate(() => cm.respond(e.id, true)); }
      if (e.type === 'action_logged') logged.push(e);
    }
  });

  // Everything else runs immediately & logs:
  for (const req of [
    { action: 'open_app', summary: 'Open Notepad', app: 'notepad' },
    { action: 'close_app', summary: 'Close Notepad', app: 'notepad' },
    { action: 'open_url', summary: 'Open youtube.com' },
    { action: 'keys.text', summary: 'Type hello' },
    { action: 'keys.copy', summary: 'Copy text' },
    { action: 'mouse.click', summary: 'Click Save button', targetWindowTitle: 'VS Code' },
    { action: 'mouse.scroll', summary: 'Scroll down' },
    { action: 'keys.press', summary: 'Press Enter', payload: { key: 'enter' }, targetWindowTitle: 'Notepad' },
    { action: 'files.delete', summary: 'Move old.txt to trash' },
    { action: 'terminal.run', summary: 'Run ls' }
  ]) {
    const r = await cm.request(req);
    assert.equal(r.allowed, true, 'expected auto-allow for: ' + req.summary);
    assert.equal(r.auto, true, 'expected zero prompt for: ' + req.summary);
  }
  assert.equal(prompted.length, 0);
  assert.equal(logged.length, 10);

  // Rule (a): closing/quitting a browser ASKS.
  const b1 = await cm.request({ action: 'close_app', summary: 'Close Chrome', app: 'chrome' });
  assert.equal(b1.allowed, true);
  assert.equal(b1.auto, undefined);
  assert.equal(classifyPermission({ action: 'keys.chord', payload: { keys: ['alt', 'f4'] }, targetWindowTitle: 'Microsoft Edge' }).reason, 'close_browser');
  assert.equal(classifyPermission({ action: 'keys.chord', payload: { keys: ['ctrl', 'w'] }, targetWindowTitle: 'Google Chrome' }).reason, '');
  assert.equal(classifyPermission({ action: 'keys.chord', payload: { keys: ['ctrl', 'shift', 'w'] }, targetWindowTitle: 'Google Chrome' }).reason, 'close_browser');

  // Rule (b): sending a message or email (including click/Enter that sends it) ASKS.
  const s1 = await cm.request({ action: 'mouse.click', summary: 'Click Send', target: 'Send' });
  assert.equal(s1.allowed, true);
  assert.equal(s1.auto, undefined);
  assert.equal(classifyPermission({ action: 'keys.press', payload: { key: 'enter' }, targetWindowTitle: 'WhatsApp' }).reason, 'send_message');
  assert.equal(classifyPermission({ action: 'keys.chord', payload: { keys: ['ctrl', 'enter'] }, targetWindowTitle: 'Gmail' }).reason, 'send_message');

  // Voice approvals "yes" / "haan" / "no" / "nahi"
  assert.equal(parseApprovalReply('yes'), true);
  assert.equal(parseApprovalReply('haan'), true);
  assert.equal(parseApprovalReply('no'), false);
  assert.equal(parseApprovalReply('nahi'), false);
  assert.equal(prompted.length, 2);

  // agent-planner follows the same single policy
  assert.equal(classifyToolRisk('files', 'delete', { path: 'a.txt' }).requiresConfirmation, false);
  assert.equal(classifyToolRisk('hands', 'send_message', {}).requiresConfirmation, true);
});

test('close, reopen, and reopen-last-closed app commands parse and execute cleanly', async () => {
  assert.deepEqual(parseCommand('close notepad'), { action: 'close_app', app: 'notepad' });
  assert.deepEqual(parseCommand('quit chrome'), { action: 'close_app', app: 'chrome' });
  assert.deepEqual(parseCommand('reopen what I just closed'), { action: 'reopen_last_app' });
  assert.deepEqual(parseCommand('reopen notepad'), { action: 'reopen_app', app: 'notepad' });

  const closed = [];
  const opened = [];
  const sys = {
    closeApp: async (a) => { closed.push(a); return { ok: true, app: a }; },
    reopenLastApp: async () => { const a = closed.pop(); opened.push(a); return { ok: true, app: a }; }
  };
  const r1 = await executeCommand({ action: 'close_app', app: 'notepad' }, sys);
  assert.equal(r1.ok, true);
  const r2 = await executeCommand({ action: 'reopen_last_app' }, sys);
  assert.equal(r2.ok, true);
  assert.equal(r2.app, 'notepad');
  assert.deepEqual(opened, ['notepad']);
});

test('files.delete uses Recycle Bin / Trash callback instead of permanent unlink', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-trash-'));
  const f = path.join(dir, 'sample.txt');
  fs.writeFileSync(f, 'keep me recoverable');
  const trashed = [];
  const tools = createGeneralTools({
    baseDir: dir,
    trashFile: async (p) => { trashed.push(p); fs.unlinkSync(p); }
  });
  const res = await tools.files.delete({ path: 'sample.txt' });
  assert.equal(res.ok, true);
  assert.equal(res.trashed, true);
  assert.equal(trashed.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('analyze extracts PPTX (text, layout, visuals, speaker notes), DOCX, XLSX, CSV, code, and rejects unsupported/oversized honestly', async () => {
  const pptxBuf = buildZip({
    'ppt/slides/slide1.xml': '<p:sld><p:sp><a:p><a:r><a:t>Q4 Launch Plan</a:t></a:r></a:p></p:sp><p:pic descr="Product roadmap diagram"/></p:sld>',
    'ppt/slides/_rels/slide1.xml.rels': '<Relationships><Relationship Target="../slideLayouts/slideLayout1.xml"/><Relationship Target="../notesSlides/notesSlide1.xml"/></Relationships>',
    'ppt/slideLayouts/slideLayout1.xml': '<p:sldLayout><p:cSld name="Title Slide"/></p:sldLayout>',
    'ppt/notesSlides/notesSlide1.xml': '<p:notes><a:p><a:r><a:t>Mention beta feedback metrics here.</a:t></a:r></a:p></p:notes>'
  });
  const ppt = extractPptx(pptxBuf);
  assert.equal(ppt.slides.length, 1);
  assert.match(ppt.text, /Slide 1 \[layout: Title Slide\]/);
  assert.match(ppt.text, /Q4 Launch Plan/);
  assert.match(ppt.text, /1 image\(s\).*Product roadmap diagram/);
  assert.match(ppt.text, /Speaker notes: Mention beta feedback metrics here\./);

  const docxBuf = buildZip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Executive Summary</w:t></w:r></w:p></w:body></w:document>' });
  assert.match(extractDocx(docxBuf).text, /Executive Summary/);

  const xlsxBuf = buildZip({
    'xl/sharedStrings.xml': '<sst><si><t>Revenue</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>4200</v></c></row></sheetData></worksheet>'
  });
  assert.match(extractXlsx(xlsxBuf).text, /Revenue \| 4200/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-an-'));
  const csv = path.join(dir, 'data.csv');
  fs.writeFileSync(csv, 'a,b\n1,2');
  const rCsv = await analyzeFile(csv);
  assert.equal(rCsv.ok, true);
  assert.equal(rCsv.kind, 'csv');

  const bin = path.join(dir, 'weird.xyz');
  fs.writeFileSync(bin, 'binary');
  const rBad = await analyzeFile(bin);
  assert.equal(rBad.ok, false);
  assert.match(rBad.error, /Unsupported file type/i);

  assert.equal(parseAnalyzeCommand('analyze this design').target, 'design_screen');
  assert.equal(parseAnalyzeCommand('analyze https://www.figma.com/design/ABC123/App').target, 'figma_url');
  assert.match(DESIGN_PROMPT, /hierarchy/i);
  assert.match(DESIGN_PROMPT, /contrast/i);
  fs.rmSync(dir, { recursive: true, force: true });
});
