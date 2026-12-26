'use strict';
// App Control Acceptance Suite: 10 real tasks per app (60 tasks total)
// plus core orchestrator guarantees (target confirmation, layer selection,
// screen-mismatch stop, mouse-move auto-pause, reversible edits, consent).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');

const { createConnectorRegistry } = require('../src/connectors/registry');
const {
  detectActiveContext, selectExecutionLayer, verifyScreenMatch,
  createMouseTakeoverGuard, createAppController
} = require('../src/app-control');

function startLocalServer(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ url: `http://127.0.0.1:${addr.port}`, close: () => new Promise((r) => srv.close(r)) });
    });
  });
}

// ---------------------------------------------------------------------------
// Core Orchestrator Guarantees
// ---------------------------------------------------------------------------
test('app-control core: target confirmation, layer selection, screen mismatch, mouse takeover, consent', async () => {
  const reg = createConnectorRegistry();
  const list = reg.loadDefaults();
  assert.deepEqual(list.map((c) => c.id), ['sheets', 'docs', 'browser', 'code-editor', 'figma', 'video-editor']);

  // Multiple matching windows -> MUST ask to confirm target.
  const multi = detectActiveContext({
    windowsResult: {
      ok: true,
      foreground: { hwnd: 1, title: 'Budget.xlsx - Google Sheets', process: 'chrome', x: 0, y: 0, width: 800, height: 600 },
      windows: [
        { hwnd: 1, title: 'Budget.xlsx - Google Sheets', process: 'chrome' },
        { hwnd: 2, title: 'Roadmap.xlsx - Google Sheets', process: 'chrome' }
      ]
    },
    targetHint: 'sheets'
  });
  assert.equal(multi.needsTargetConfirmation, true);
  assert.equal(multi.matchingWindows.length, 2);

  // Layer selection priority: Layer 1 (API) -> Layer 2 (Accessibility) -> Layer 3 (Vision).
  const sheets = reg.get('sheets');
  const l1 = selectExecutionLayer({ connector: sheets, task: { action: 'read_range' }, platformCaps: { uiControls: true }, config: { googleSheetsToken: 'tok' } });
  assert.equal(l1.layer, 1);
  const l2 = selectExecutionLayer({ connector: sheets, task: { action: 'read_range' }, platformCaps: { uiControls: true }, config: {} });
  assert.equal(l2.layer, 2);
  const l3 = selectExecutionLayer({ connector: reg.get('figma'), task: { action: 'edit_canvas' }, platformCaps: { uiControls: true }, config: { figmaToken: 'tok' } });
  assert.equal(l3.layer, 3);

  // Screen mismatch stops instead of clicking blindly.
  assert.equal(verifyScreenMatch({ expected: { process: 'code', titleContains: 'app.js' }, current: { process: 'chrome', title: 'YouTube' } }).matched, false);

  // Mouse movement triggers immediate auto-pause takeover guard.
  let pos = { x: 100, y: 100 };
  let pausedInfo = null;
  let tickFn = null;
  const guard = createMouseTakeoverGuard({
    getCursorPos: () => pos,
    moveThresholdPx: 12,
    onTakeover: (info) => { pausedInfo = info; },
    setIntervalImpl: (fn) => { tickFn = fn; return { unref() {} }; },
    clearIntervalImpl: () => {}
  });
  guard.start();
  pos = { x: 140, y: 112 };
  tickFn();
  assert.ok(pausedInfo && pausedInfo.distancePx >= 40);
  guard.stop();

  // Controller blocks destructive action without consent and halts on screen mismatch.
  const ctrl = createAppController({
    registry: reg,
    platformAdapter: {
      getWindows: async () => ({ ok: true, foreground: { hwnd: 1, title: 'Editor - index.js', process: 'code' }, windows: [{ hwnd: 1, title: 'Editor - index.js', process: 'code' }] }),
      getControls: async () => ({ ok: true, controls: [] }),
      capabilities: () => ({ uiControls: true })
    },
    consent: { request: async () => ({ allowed: false, reason: 'denied' }) }
  });
  const mismatch = await ctrl.runTask({ steps: [{ action: 'click', label: 'Save', expectedScreen: { process: 'chrome' } }] });
  assert.equal(mismatch.mismatch, true);
  assert.equal(mismatch.needsUserConfirmation, true);

  const denied = await ctrl.runTask({ steps: [{ action: 'send_message', label: 'Send message' }] });
  assert.equal(denied.cancelled, true);
});

// ---------------------------------------------------------------------------
// 1. Google Sheets (10 tasks via local API contract server; live OAuth [VERIFY])
// ---------------------------------------------------------------------------
test('acceptance [1/6] Sheets: 10/10 Layer-1 API contract tasks + reversible backups', async () => {
  const srv = await startLocalServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.includes('/values/')) return res.end(JSON.stringify({ range: 'Sheet1!A1:B2', values: [['A', 'B'], ['1', '2']] }));
    if (req.url.includes(':copyTo')) return res.end(JSON.stringify({ sheetId: 2, title: 'Copy of Sheet1' }));
    if (req.url.includes(':batchUpdate')) return res.end(JSON.stringify({ spreadsheetId: 's1', replies: [{}] }));
    res.end(JSON.stringify({ spreadsheetId: 's1', properties: { title: 'Test Sheet' }, sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] }));
  });
  try {
    const reg = createConnectorRegistry(); reg.loadDefaults();
    const sheets = reg.get('sheets');
    const ctx = { config: { googleSheetsToken: 'test-token', sheetsBaseUrl: srv.url } };
    const tasks = [
      { action: 'get_metadata', args: { spreadsheetId: 's1' } },
      { action: 'read_range', args: { spreadsheetId: 's1', range: 'Sheet1!A1:B2' } },
      { action: 'write_range', args: { spreadsheetId: 's1', range: 'Sheet1!A1:B2', values: [['X', 'Y']] } },
      { action: 'append_row', args: { spreadsheetId: 's1', range: 'Sheet1!A1:B2', values: ['3', '4'] } },
      { action: 'clear_range', args: { spreadsheetId: 's1', range: 'Sheet1!A1:B2' } },
      { action: 'create_sheet', args: { spreadsheetId: 's1', title: 'Summary' } },
      { action: 'format_cells', args: { spreadsheetId: 's1', gridRange: { sheetId: 0 }, format: {} } },
      { action: 'sort_range', args: { spreadsheetId: 's1', gridRange: { sheetId: 0 } } },
      { action: 'copy_sheet', args: { spreadsheetId: 's1', sheetId: 0 } },
      { action: 'create_spreadsheet', args: { title: 'Budget Copy' } }
    ];
    let pass = 0;
    for (const t of tasks) {
      const r = await sheets.execute(t, ctx);
      assert.equal(r.ok, true, `sheets.${t.action} failed: ${r.error}`);
      if (t.action === 'write_range' || t.action === 'clear_range') assert.ok(r.reversibleBackup, 'must snapshot before mutation');
      pass++;
    }
    assert.equal(pass, 10);
  } finally { await srv.close(); }
});

// ---------------------------------------------------------------------------
// 2. Google Docs (10 tasks via local API contract server; live OAuth [VERIFY])
// ---------------------------------------------------------------------------
test('acceptance [2/6] Docs: 10/10 Layer-1 API contract tasks + reversible backups', async () => {
  const srv = await startLocalServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.includes(':batchUpdate')) return res.end(JSON.stringify({ documentId: 'd1', replies: [{}] }));
    res.end(JSON.stringify({ documentId: 'd1', title: 'Spec Draft', body: { content: [] } }));
  });
  try {
    const reg = createConnectorRegistry(); reg.loadDefaults();
    const docs = reg.get('docs');
    const ctx = { config: { googleDocsToken: 'test-token', docsBaseUrl: srv.url } };
    const tasks = [
      { action: 'get_document', args: { documentId: 'd1' } },
      { action: 'create_document', args: { title: 'Draft Copy' } },
      { action: 'insert_text', args: { documentId: 'd1', index: 1, text: 'Hello' } },
      { action: 'append_text', args: { documentId: 'd1', text: ' world' } },
      { action: 'replace_all', args: { documentId: 'd1', find: 'old', replace: 'new' } },
      { action: 'set_heading', args: { documentId: 'd1', startIndex: 1, endIndex: 6, style: 'HEADING_1' } },
      { action: 'create_bullets', args: { documentId: 'd1', startIndex: 1, endIndex: 6 } },
      { action: 'insert_table', args: { documentId: 'd1', rows: 2, columns: 3 } },
      { action: 'delete_range', args: { documentId: 'd1', startIndex: 1, endIndex: 3 } },
      { action: 'style_text', args: { documentId: 'd1', startIndex: 1, endIndex: 6, bold: true } }
    ];
    let pass = 0;
    for (const t of tasks) {
      const r = await docs.execute(t, ctx);
      assert.equal(r.ok, true, `docs.${t.action} failed: ${r.error}`);
      if (t.action === 'replace_all' || t.action === 'delete_range') assert.ok(r.reversibleBackup, 'must snapshot before mutation');
      pass++;
    }
    assert.equal(pass, 10);
  } finally { await srv.close(); }
});

// ---------------------------------------------------------------------------
// 3. Browser (10 tasks via local HTTP + mock CDP server; live Chrome CDP [VERIFY])
// ---------------------------------------------------------------------------
test('acceptance [3/6] Browser: 10/10 connector tasks (URL safety, search, page fetch, CDP)', async () => {
  const srv = await startLocalServer((req, res) => {
    if (req.url === '/page') {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<html><head><title>Kestrel Test Page</title></head><body>ok</body></html>');
    }
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/json/version') return res.end(JSON.stringify({ Browser: 'Chrome/Test' }));
    if (req.url === '/json/list') return res.end(JSON.stringify([{ id: 't1', title: 'Home', url: 'https://example.com' }]));
    if (req.url.startsWith('/json/new')) return res.end(JSON.stringify({ id: 't2', url: 'https://example.com' }));
    res.end(JSON.stringify({ ok: true }));
  });
  try {
    const reg = createConnectorRegistry(); reg.loadDefaults();
    const browser = reg.get('browser');
    const opened = [];
    const ctx = { config: { cdpUrl: srv.url }, openUrl: async (u) => { opened.push(u); } };
    const tasks = [
      { action: 'validate_url', args: { url: 'https://example.com' } },
      { action: 'open_url', args: { url: 'https://example.com' } },
      { action: 'search_web', args: { query: 'kestrel assistant' } },
      { action: 'cdp_version', args: {} },
      { action: 'list_tabs', args: {} },
      { action: 'new_tab', args: { url: 'https://example.com' } },
      { action: 'activate_tab', args: { targetId: 't1' } },
      { action: 'close_tab', args: { targetId: 't2' } },
      { action: 'fetch_page_title', args: { url: srv.url + '/page' } },
      { action: 'check_status', args: { url: srv.url + '/page' } }
    ];
    let pass = 0;
    for (const t of tasks) {
      const r = await browser.execute(t, ctx);
      assert.equal(r.ok, true, `browser.${t.action} failed: ${r.error}`);
      pass++;
    }
    assert.equal(pass, 10);
    assert.equal(opened.length, 2);
    // Reject unsafe javascript: URL scheme.
    assert.equal((await browser.execute({ action: 'validate_url', args: { url: 'javascript:alert(1)' } }, ctx)).ok, false);
  } finally { await srv.close(); }
});

// ---------------------------------------------------------------------------
// 4. Code Editor (10 REAL live filesystem & git tasks in temp workspace)
// ---------------------------------------------------------------------------
test('acceptance [4/6] Code Editor: 10/10 REAL workspace tasks with reversible backups', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-editor-'));
  try {
    spawnSync('git', ['init'], { cwd: dir, windowsHide: true });
    const reg = createConnectorRegistry(); reg.loadDefaults();
    const ed = reg.get('code-editor');
    const ctx = { config: { workspaceRoot: dir } };

    assert.equal((await ed.execute({ action: 'write_file', args: { path: 'app.js', content: 'const mode = "dev";\nconsole.log(mode);\n' } }, ctx)).ok, true);
    assert.equal((await ed.execute({ action: 'list_files', args: { dir: '.' } }, ctx)).ok, true);
    assert.equal((await ed.execute({ action: 'read_file', args: { path: 'app.js' } }, ctx)).lines, 3);
    assert.equal((await ed.execute({ action: 'create_backup', args: { path: 'app.js' } }, ctx)).ok, true);
    assert.equal((await ed.execute({ action: 'replace_in_file', args: { path: 'app.js', find: '"dev"', replace: '"prod"' } }, ctx)).ok, true);
    const diff = await ed.execute({ action: 'diff_preview', args: { path: 'app.js' } }, ctx);
    assert.equal(diff.ok, true); assert.equal(diff.changedLines, 1);
    const search = await ed.execute({ action: 'search_text', args: { query: 'console.log' } }, ctx);
    assert.equal(search.count, 1);
    assert.equal((await ed.execute({ action: 'restore_backup', args: { path: 'app.js' } }, ctx)).ok, true);
    assert.match((await ed.execute({ action: 'read_file', args: { path: 'app.js' } }, ctx)).content, /"dev"/);
    assert.equal((await ed.execute({ action: 'git_status', args: {} }, ctx)).ok, true);
    assert.equal((await ed.execute({ action: 'delete_file', args: { path: 'app.js' } }, ctx)).ok, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 5. Figma (10 tasks: 9 REST contract + 1 honest Layer-3 fallback refusal)
// ---------------------------------------------------------------------------
test('acceptance [5/6] Figma: 9 REST contract tasks + honest plugin/Layer-3 canvas fallback', async () => {
  const srv = await startLocalServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, name: 'Design File', images: { '1:2': 'https://example.com/a.png' }, comments: [] }));
  });
  try {
    const reg = createConnectorRegistry(); reg.loadDefaults();
    const figma = reg.get('figma');
    const ctx = { config: { figmaToken: 'test-figma-token', figmaBaseUrl: srv.url } };
    const restTasks = [
      { action: 'get_file', args: { fileKey: 'abc' } },
      { action: 'get_nodes', args: { fileKey: 'abc', nodeIds: ['1:2'] } },
      { action: 'export_images', args: { fileKey: 'abc', nodeIds: ['1:2'], format: 'png', scale: 2 } },
      { action: 'list_comments', args: { fileKey: 'abc' } },
      { action: 'post_comment', args: { fileKey: 'abc', message: 'Check contrast' } },
      { action: 'get_components', args: { fileKey: 'abc' } },
      { action: 'get_styles', args: { fileKey: 'abc' } },
      { action: 'get_versions', args: { fileKey: 'abc' } },
      { action: 'get_project_files', args: { projectId: 'p1' } }
    ];
    for (const t of restTasks) {
      const r = await figma.execute(t, ctx);
      assert.equal(r.ok, true, `figma.${t.action} failed: ${r.error}`);
    }
    // Task 10: canvas edit honestly refuses direct REST write and signals Layer 3.
    const canvas = await figma.execute({ action: 'edit_canvas', args: {} }, ctx);
    assert.equal(canvas.ok, false);
    assert.equal(canvas.fallbackLayer, 3);
    assert.equal(canvas.verify, true);
  } finally { await srv.close(); }
});

// ---------------------------------------------------------------------------
// 6. Video Editor (10 REAL FFmpeg 9.0 + ffprobe tasks on a real synthetic MP4)
// ---------------------------------------------------------------------------
test('acceptance [6/6] Video Editor: 10/10 REAL FFmpeg scripting tasks (reversible copies)', async () => {
  const reg = createConnectorRegistry(); reg.loadDefaults();
  const vid = reg.get('video-editor');
  if (!vid.available()) {
    console.log('[skip] ffmpeg/ffprobe not installed on this host');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-video-'));
  try {
    const src = path.join(dir, 'sample.mp4');
    // Generate a real 2-second 320x240 MP4 with test video + sine audio track.
    const gen = spawnSync('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=15',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest', src
    ], { windowsHide: true });
    assert.equal(gen.status, 0, 'failed to generate sample MP4');
    const origSize = fs.statSync(src).size;

    const r1 = await vid.execute({ action: 'probe', args: { input: src } });
    assert.equal(r1.ok, true);
    const r2 = await vid.execute({ action: 'trim', args: { input: src, start: '0', duration: '1' } });
    assert.equal(r2.ok, true);
    const r3 = await vid.execute({ action: 'extract_audio', args: { input: src } });
    assert.equal(r3.ok, true);
    const r4 = await vid.execute({ action: 'mute_audio', args: { input: src } });
    assert.equal(r4.ok, true);
    const r5 = await vid.execute({ action: 'scale_video', args: { input: src, width: 160, height: 120 } });
    assert.equal(r5.ok, true);
    const r6 = await vid.execute({ action: 'extract_frame', args: { input: src, time: '0.5' } });
    assert.equal(r6.ok, true);
    const r7 = await vid.execute({ action: 'change_speed', args: { input: src, speed: 2.0 } });
    assert.equal(r7.ok, true);
    const r8 = await vid.execute({ action: 'fade_in_out', args: { input: src, fadeSec: 0.4 } });
    assert.equal(r8.ok, true);
    const r9 = await vid.execute({ action: 'adjust_volume', args: { input: src, gain: 0.5 } });
    assert.equal(r9.ok, true);
    const r10 = await vid.execute({ action: 'concat', args: { inputs: [r2.output, r2.output] } });
    assert.equal(r10.ok, true);

    // Original source file MUST remain completely untouched (reversible edits).
    assert.equal(fs.statSync(src).size, origSize);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
