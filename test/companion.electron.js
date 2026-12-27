'use strict';
// Run with electron test/companion.electron.js [--offline]. Never use the user's profile.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
fs.mkdirSync(".e2e-data", { recursive: true });
const dir = fs.mkdtempSync(path.resolve('.e2e-data/companion-'));
process.argv.push('--data-dir=' + dir);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
if (process.argv.includes('--offline')) {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  app.whenReady().then(() => session.defaultSession.enableNetworkEmulation({ offline: true }));
  require('node:net').Socket.prototype.connect = function () { throw new Error('Offline test'); };
}
require('../src/main');
async function run() {
  const windows = {};
  for (let i = 0; i < 150; i++) {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.webContents.isLoading()) windows[path.basename(w.webContents.getURL())] = w;
    }
    if (windows['dashboard.html'] && windows['overlay.html'] && windows['perch.html']) break;
    await sleep(100);
  }
  const dash = windows['dashboard.html'], orb = windows['overlay.html'], perch = windows['perch.html'];
  const js = s => orb.webContents.executeJavaScript(s);
  const ask = text => js('window.beacon.chatSend(' + JSON.stringify({ text }) + ')');
  console.log('aiReady', (await js('window.beacon.status()')).data.aiReady, 'Perch bounds', perch.getBounds());
  dash.close();
  await sleep(300);
  assert.ok(dash.isDestroyed());
  for (const q of ['what time is it?', '17 plus 5', '2 minute timer', 'aaj ka plan batao']) {
    const answer = await ask(q);
    console.log(q, JSON.stringify(answer).slice(0,200));
    assert.ok(answer.data?.ok);
  }
  assert.equal(!!require.cache[require.resolve('../src/llm')], false, 'no LLM client loaded');
  const close = ask('close Chrome');
  await sleep(500);
  const card = await js("(() => {const r=document.querySelector('#consent-deny').getBoundingClientRect(); updateHitTest(r.x+4,r.y+4);return {inside:r.width>0 && r.y+r.height<=innerHeight,ignored:lastMouseIgnore}})()");
  console.log('approval',card);
  await js("window.beacon.chatSend({text:'yes',source:'voice',final:false})");
  assert.equal(await js("!!activeConsentId"), true);
  await js("window.beacon.chatSend({text:'no',source:'voice'})");
  assert.equal((await close).data.ok, false);
  assert.equal(card.inside, true);
  assert.equal(card.ignored, false);
}
app.whenReady().then(run).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
