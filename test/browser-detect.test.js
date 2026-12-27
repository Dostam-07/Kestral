'use strict';
// B5: closing a browser the product has never heard of must still ask for
// permission. Detection reads the browsers the OS has registered.
const test = require('node:test');
const assert = require('node:assert/strict');
const browsers = require('../src/browsers');
const { classifyApproval } = require('../src/consent');

test('Windows StartMenuInternet registry entries are discovered', () => {
  const reg = (exe, args) => {
    if (args[1].endsWith('\\StartMenuInternet')) {
      return { status: 0, stdout: '\r\nHKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\Comet\r\nHKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\Arc\r\nHKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\MSEdge\r\n' };
    }
    if (String(args[1]).includes('UserChoice')) return { status: 0, stdout: '    ProgId    REG_SZ    CometHTML.ABCD\r\n' };
    return { status: 1, stdout: '' };
  };
  const found = browsers.discoverWindowsBrowsers({ spawnImpl: reg });
  assert.ok(found.includes('Comet'));
  assert.ok(found.includes('Arc'));
  assert.ok(found.includes('CometHTML'));
});

test('a registered browser such as Comet triggers the close-browser approval', () => {
  browsers.resetBrowserCache();
  browsers.setBrowserDiscovery(() => ['Comet', 'Arc', 'MSEdge']);
  try {
    for (const req of [
      { action: 'close_app', app: 'Comet', summary: 'Close Comet' },
      { action: 'close_app', app: 'Arc.exe', summary: 'Close Arc' },
      { action: 'close_window', focusedApp: 'comet.exe Comet - Inbox', summary: 'Close the window' }
    ]) {
      const r = classifyApproval(req);
      assert.equal(r.ask, true, JSON.stringify(req));
      assert.equal(r.reason, 'close_browser', JSON.stringify(req));
    }
    // A non-browser app must not ask.
    assert.equal(classifyApproval({ action: 'close_app', app: 'Notepad', summary: 'Close Notepad' }).ask, false);
    // Known browsers still work without discovery.
    assert.equal(classifyApproval({ action: 'close_app', app: 'Chrome', summary: 'Close Chrome' }).reason, 'close_browser');
  } finally {
    browsers.setBrowserDiscovery(null);
  }
});

test('app search and unknown names never throw', () => {
  browsers.resetBrowserCache();
  const list = browsers.discoverBrowsers('plan9');
  assert.deepEqual(list, []);
  assert.equal(browsers.isRegisteredBrowser(''), false);
});
