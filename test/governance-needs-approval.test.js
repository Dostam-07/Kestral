'use strict';
// Permission policy tests: ask ONLY before closing/quitting a browser or
// sending a message/email. Everything else is allowed immediately and logged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  needsApproval, createConsentManager, parseApprovalReply, requiresUserApproval
} = require('../src/consent');

test('needsApproval truth table: every action type is classified by the single policy', () => {
  const AUTO = [
    // Opening, focusing, navigating and organising never ask.
    ['open_app', { app: 'Chrome', summary: 'Open Chrome' }],
    ['open_url', { url: 'https://example.com', summary: 'Open example.com' }],
    ['open_folder', { folder: 'Downloads', summary: 'Open Downloads folder' }],
    ['show_latest_file', { folder: 'Downloads', summary: 'Show the latest file in Downloads' }],
    ['open_file', { filePath: 'C:\\Users\\me\\a.pdf', summary: 'Open a.pdf' }],
    ['focus_app', { app: 'VS Code', summary: 'Switch to VS Code' }],
    ['reopen_app', { app: 'Chrome', summary: 'Reopen Chrome' }],
    ['reopen_last_app', { summary: 'Reopen what I just closed' }],
    ['search', { query: 'Kestrel birds', summary: 'Search for Kestrel birds' }],
    ['search_in_app', { app: 'Notepad', query: 'hello', summary: 'Search in Notepad' }],
    ['next_tab', { summary: 'Next tab' }],
    ['prev_tab', { summary: 'Previous tab' }],
    ['go_back', { summary: 'Go back' }],
    ['switch_window', { summary: 'Switch window' }],
    ['analyze', { summary: 'Analyze this PPT' }],
    ['analyze_file', { filePath: 'deck.pptx', summary: 'Analyze deck.pptx' }],
    ['lock', { summary: 'Lock screen' }],
    ['terminal.run', { command: 'dir', summary: 'Run dir' }],
    ['memory.clear', { summary: 'Clear memory' }],
    ['clipboard.clear', { summary: 'Clear clipboard history' }],
    ['files.delete', { path: 'a.txt', summary: 'Delete a.txt to Trash' }],
    ['folder.organize', { summary: 'Organise Downloads' }],

    // Non-browser closes never ask.
    ['close_app', { app: 'Notepad', summary: 'Close Notepad' }],
    ['close_app', { app: 'Calculator', summary: 'Close Calculator' }],
    ['close_window', { app: 'Notepad', summary: 'Close Notepad window' }],
    ['close_active', { focusedApp: 'Notepad', summary: 'Close Notepad' }],
    ['keys.chord', { targetWindowTitle: 'Notepad', payload: { keys: ['alt', 'f4'] }, summary: 'Press shortcut: alt+f4' }],

    // A single tab does not ask, even in a browser.
    ['close_tab', { app: 'Google Chrome', summary: 'Close tab' }],
    ['close_tab', { app: 'Firefox', summary: 'Close the tab' }],
    ['keys.chord', { targetWindowTitle: 'Google Chrome', payload: { keys: ['ctrl', 'w'] }, summary: 'Press shortcut: ctrl+w' }],
    ['keys.chord', { targetWindowTitle: 'Safari', payload: { keys: ['cmd', 'w'] }, summary: 'Press shortcut: cmd+w' }],

    ['mouse.click', { target: 'Submit', focusedApp: 'Survey' }],
    ['keys.text', { text: 'close Chrome', summary: 'Type close Chrome' }],
    // Typing, scrolling, moving, copying and normal clicks never ask.
    ['type_text', { text: 'hello', summary: 'Type hello' }],
    ['keys.text', { text: 'hello', summary: 'Type text' }],
    ['keys.slow', { text: 'hello', summary: 'Type slowly' }],
    ['keys.copy', { summary: 'Copy selection' }],
    ['copy', { text: 'hello', summary: 'Copy text' }],
    ['keys.press', { targetWindowTitle: 'Notepad', payload: { key: 'enter' }, summary: 'Press Enter' }],
    ['mouse.scroll', { summary: 'Scroll down' }],
    ['mouse.move', { summary: 'Move mouse' }],
    ['mouse.drag', { summary: 'Drag' }],
    ['mouse.click', { target: 'Search icon', summary: 'Click "Search icon"' }],
    ['mouse.click', { target: 'Share button', summary: 'Click the Share button' }],
    ['mouse.click', { target: 'this', focusedApp: 'Notepad', summary: 'Click this' }],
    ['mouse.click', { focusedApp: 'Notepad', summary: 'Click the button' }]
  ];
  for (const [action, context] of AUTO) {
    assert.equal(needsApproval(action, context), false, action + ' should run with no prompt: ' + JSON.stringify(context));
    assert.equal(requiresUserApproval({ action, ...context }), false, 'requiresUserApproval alias agrees for ' + action);
  }

  const ASK = [
    // Closing/quitting a browser app or window asks.
    ['close_app', { app: 'Chrome', summary: 'Close Chrome' }],
    ['close_app', { app: 'Google Chrome', summary: 'Close Google Chrome' }],
    ['close_app', { app: 'Microsoft Edge', summary: 'Close Edge' }],
    ['close_app', { app: 'Firefox', summary: 'Close Firefox' }],
    ['close_app', { app: 'Brave', summary: 'Close Brave' }],
    ['close_app', { app: 'Safari', summary: 'Close Safari' }],
    ['close_window', { app: 'Google Chrome', summary: 'Close the Chrome window' }],
    ['close_active', { focusedApp: 'Google Chrome', summary: 'Close Chrome' }],
    ['quit_app', { app: 'Chrome', summary: 'Quit Chrome' }],
    ['keys.chord', { targetWindowTitle: 'Google Chrome', payload: { keys: ['alt', 'f4'] }, summary: 'Press shortcut: alt+f4' }],
    ['keys.chord', { payload: { keys: ['alt', 'f4'] }, summary: 'Press shortcut: alt+f4' }],
    ['keys.chord', { targetWindowTitle: 'Google Chrome', payload: { keys: ['ctrl', 'shift', 'w'] }, summary: 'Press shortcut: ctrl+shift+w' }],
    ['keys.chord', { targetWindowTitle: 'Google Chrome', payload: { keys: ['ctrl', 'q'] }, summary: 'Press shortcut: ctrl+q' }],
    ['keys.chord', { targetWindowTitle: 'Safari', payload: { keys: ['cmd', 'q'] }, summary: 'Press shortcut: cmd+q' }],

    // Sending a message or email asks, from explicit actions, labels and keys.
    ['send_message', { recipient: 'Priya', text: 'hi' }],
    ['send_email', { recipient: 'a@b.com', text: 'hi' }],
    ['mail.send', { summary: 'Send mail' }],
    ['action.send_message', { summary: 'Send message' }],
    ['mouse.click', { target: 'Send', summary: 'Click Send' }],
    ['mouse.click', { target: 'Send message', summary: 'Click "Send message"' }],
    ['mouse.click', { target: 'Reply', summary: 'Click Reply' }],
    ['mouse.click', { target: 'Post', summary: 'Click Post' }],
    ['mouse.click', { target: 'Publish', summary: 'Click Publish' }],
    ['mouse.click', { target: 'Submit', focusedApp: 'Gmail' }],
    ['mouse.click', { target: 'भेजें', summary: 'Click भेजें' }],
    ['mouse.click', { target: 'भेज दो', summary: 'Click भेज दो' }],
    ['mouse.click', { target: 'जमा करें', focusedApp: 'Gmail' }],
    ['mouse.click', { target: 'पोस्ट करें', summary: 'Click पोस्ट करें' }],
    ['mouse.click', { target: 'Reply', summary: 'Click Reply' }],
    // Unknown click target in a messaging app might send: ask.
    ['mouse.click', { summary: 'Click this', target: '', focusedApp: 'WhatsApp' }],
    ['mouse.click', { summary: 'Click', focusedApp: 'Gmail' }],
    ['mouse.click', { target: 'button', focusedApp: 'Telegram', summary: 'Click button' }],
    ['click', { focusedApp: 'Slack', summary: 'Click the icon' }],
    // Enter in chat apps and Ctrl/Cmd+Enter in mail.
    ['keys.press', { targetWindowTitle: 'WhatsApp', payload: { key: 'enter' }, summary: 'Press Enter' }],
    ['keys.press', { targetWindowTitle: 'Telegram', payload: { key: 'return' }, summary: 'Press Return' }],
    ['keys.press', { focusedApp: 'Slack', key: 'enter', summary: 'Press Enter' }],
    ['keys.chord', { payload: { keys: ['ctrl', 'enter'] }, summary: 'Press shortcut: ctrl+enter' }],
    ['keys.chord', { targetWindowTitle: 'Gmail', payload: { keys: ['cmd', 'enter'] }, summary: 'Press shortcut: cmd+enter' }],
    // A click marked as possibly sending asks even without a label.
    ['mouse.click', { sendsMessage: true, focusedApp: 'Notepad', summary: 'Click' }],
    ['mouse.click', { payload: { maySend: true }, target: 'Share', summary: 'Click Share' }]
  ];
  for (const [action, context] of ASK) {
    assert.equal(needsApproval(action, context), true, action + ' must ask before running: ' + JSON.stringify(context));
    assert.equal(requiresUserApproval({ action, ...context }), true, 'requiresUserApproval alias agrees for ' + action);
  }
});

test('consent.request auto-allows and logs actions that need no approval', async () => {
  const events = [];
  const dbLog = [];
  const cm = createConsentManager({
    notify: (e) => events.push(e),
    db: { logConsent: (action, summary, decision, category) => dbLog.push({ action, summary, decision, category }), logActivity: () => {} }
  });
  const r = await cm.request({ action: 'open_app', summary: 'Open Chrome', app: 'chrome' });
  assert.equal(r.allowed, true);
  assert.equal(r.auto, true);
  assert.equal(r.reason, 'auto_allowed');
  assert.equal(events.some((e) => e.type === 'request'), false, 'auto-allowed actions never show a prompt');
  assert.equal(cm.listPending().length, 0);
  assert.equal(cm.getActionLog().at(-1).decision, 'auto_allowed');
  assert.equal(dbLog.at(-1).decision, 'auto_allowed');
  assert.equal(dbLog.at(-1).action, 'open_app');
});

test('consent.request asks for browser close/send, accepts yes/no, and times out with a reason', async () => {
  const events = [];
  const cm = createConsentManager({ notify: (e) => events.push(e), timeoutMs: 30 });

  // Approve a browser close.
  const pClose = cm.request({ action: 'close_app', app: 'chrome', summary: 'Close Chrome' });
  const reqEvent = events.find((e) => e.type === 'request');
  assert.ok(reqEvent, 'browser close shows a request');
  assert.equal(reqEvent.category, 'close_browser');
  assert.equal(cm.respond(reqEvent.id, true), true);
  const closeRes = await pClose;
  assert.equal(closeRes.allowed, true);
  assert.equal(closeRes.reason, 'allowed');
  assert.equal(events.filter((e) => e.type === 'resolved').at(-1).allowed, true);

  // Deny a send.
  const pSend = cm.request({ action: 'send_message', summary: 'Send message to Priya', target: 'Send' });
  const sendEvent = events.filter((e) => e.type === 'request').at(-1);
  assert.equal(sendEvent.category, 'send_message');
  assert.equal(cm.respond(sendEvent.id, false), true);
  const sendRes = await pSend;
  assert.equal(sendRes.allowed, false);
  assert.equal(sendRes.reason, 'denied');

  // Timeout: deny with reason timeout (the UI says it did not do it).
  // The consent timeout timer is unref'd, so hold the event loop open while waiting.
  const keepAlive = setTimeout(() => {}, 200);
  const pTimeout = cm.request({ action: 'close_app', app: 'firefox', summary: 'Close Firefox' });
  const timeoutRes = await pTimeout;
  clearTimeout(keepAlive);
  assert.equal(timeoutRes.allowed, false);
  assert.equal(timeoutRes.reason, 'timeout');
  assert.equal(events.filter((e) => e.type === 'resolved').at(-1).reason, 'timeout');
  assert.equal(cm.listPending().length, 0);
});

test('voice replies accept yes/haan/no/nahi', () => {
  for (const y of ['yes', 'haan', 'haan ji', 'हाँ', 'allow', 'do it']) assert.equal(parseApprovalReply(y), true, y);
  for (const n of ['no', 'nahi', 'नहीं', 'cancel', 'deny']) assert.equal(parseApprovalReply(n), false, n);
  assert.equal(parseApprovalReply('open Chrome'), null);
});

test('static guard: no other code path can prompt for approval', () => {
  const root = path.join(__dirname, '..');
  const srcDir = path.join(root, 'src');
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.js'));
  const consentCallers = new Set(['consent.js', 'hands.js', 'action-executor.js', 'app-control.js', 'agent-planner.js', 'main.js']);
  for (const file of files) {
    const s = fs.readFileSync(path.join(srcDir, file), 'utf8');
    if (file !== 'consent.js') {
      assert.doesNotMatch(s, /window\.confirm\s*\(/, file + ' must not call window.confirm');
      assert.doesNotMatch(s, /window\.prompt\s*\(/, file + ' must not call window.prompt');
      assert.doesNotMatch(s, /workflow:confirm/, file + ' must not emit workflow:confirm');
      assert.doesNotMatch(s, /\bctx\.confirm\b/, file + ' must not use ctx.confirm');
      assert.doesNotMatch(s, /confirmAction/, file + ' must not use confirmAction');
      assert.doesNotMatch(s, /function\s+needsApproval\b/, file + ' must not define a second approval policy');
      assert.doesNotMatch(s, /approve\s*:\s*async/, file + ' must not define a second approve callback');
    }
    if (!consentCallers.has(file)) {
      assert.doesNotMatch(s, /consent\.request\s*\(/, file + ' must not start its own consent request');
    }
  }
  const consentSrc = fs.readFileSync(path.join(srcDir, 'consent.js'), 'utf8');
  assert.match(consentSrc, /function needsApproval\(action, context = \{\}\) \{\s*return classifyApproval\(action, context\)\.ask;/);
  assert.match(consentSrc, /if \(!promptAll && !needsApproval\(\{ \.\.\.req, action, summary, detail, payload \}\)\)/);

  const mainSrc = fs.readFileSync(path.join(srcDir, 'main.js'), 'utf8');
  assert.equal((mainSrc.match(/handle\('consent:respond'/g) || []).length, 1, 'main answers consent in one place');
  assert.doesNotMatch(mainSrc, /workflow:confirm/);
  assert.doesNotMatch(mainSrc, /confirmAction/);

  // Renderer approval UI only displays consent:event and answers via consentRespond.
  for (const [file, api] of [['renderer/dashboard.js', 'consentRespond'], ['renderer/overlay.js', 'consentRespond'], ['renderer/perch.js', 'consentRespond']]) {
    const s = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(s, /consent:event/, file + ' must listen for consent:event');
    assert.match(s, new RegExp(api), file + ' must answer through the consent channel');
    assert.doesNotMatch(s, /window\.confirm\s*\(/, file + ' must not use window.confirm');
    assert.doesNotMatch(s, /window\.prompt\s*\(/, file + ' must not use window.prompt');
  }
  // Draft/ask wording in the planner cannot bypass consent: no bespoke "are you sure" patterns in source.
  for (const file of files) {
    const s = fs.readFileSync(path.join(srcDir, file), 'utf8');
    assert.doesNotMatch(s, /are you sure\??/i, file + ' must not add another confirmation question');
  }
});

test('unlabelled Enter checks the real foreground before emitting input', async () => {
  const cm = createConsentManager({ notify(e) { if (e.type === 'request') cm.respond(e.id, false); } });
  const hands = require('../src/hands').createHands({ consent: cm, adapter: {
    getWindows: async () => ({ foreground: { title: 'Project', process: 'Slack' } })
  } });
  const r = await hands.execute({ op: 'keys.press', key: 'enter' });
  assert.equal(r.reason, 'denied');
  assert.equal(cm.getActionLog()[0].category, 'send_message');
});
