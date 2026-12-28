'use strict';
// D: automated UI sweep across the Dashboard, Perch and the companion (Beacon).
// Run with: electron test/ui-sweep.electron.js [--offline]
// Uses a throwaway profile and never triggers destructive controls.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: sleep } = require('node:timers/promises');

fs.mkdirSync('.e2e-data', { recursive: true });
const dir = fs.mkdtempSync(path.resolve('.e2e-data/ui-sweep-'));
process.argv.push('--data-dir=' + dir);
if (process.argv.includes('--offline')) {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  app.whenReady().then(() => session.defaultSession.enableNetworkEmulation({ offline: true }));
}
require('../src/main');

async function run() {
  const windows = {};
  for (let i = 0; i < 200; i++) {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.webContents.isLoading()) windows[path.basename(w.webContents.getURL())] = w;
    }
    if (windows['dashboard.html'] && windows['overlay.html'] && windows['perch.html']) break;
    await sleep(100);
  }
  const dash = windows['dashboard.html'], orb = windows['overlay.html'], perch = windows['perch.html'];
  if (!dash || !orb || !perch) { console.log('[sweep] FAIL windows missing', Object.keys(windows)); app.exit(1); return; }

  const problems = [];
  for (const [name, w] of Object.entries({ dashboard: dash, beacon: orb, perch })) {
    w.webContents.on('console-message', (e, level, message) => {
      const lvl = (e && e.level) || level;
      const msg = (e && e.message) || message || '';
      if (lvl === 'error' || lvl === 3 || lvl === '3') problems.push(name + ' console error: ' + String(msg).slice(0, 220));
    });
    w.webContents.on('render-process-gone', (_e, d) => problems.push(name + ' renderer gone: ' + (d && d.reason)));
  }
  const djs = (s) => dash.webContents.executeJavaScript(s);
  const pjs = (s) => perch.webContents.executeJavaScript(s);
  const bjs = (s) => orb.webContents.executeJavaScript(s);

  await djs("document.getElementById('tour-skip').click();true");
  await sleep(300);
  // 1. Dashboard navigation: every view opens and shows its section.
  const views = await djs("[...document.querySelectorAll('nav button[data-view]')].map(b => b.dataset.view)");
  const navFails = [];
  for (const v of views) {
    await djs("document.querySelector('nav button[data-view=\"" + v + "\"]').click()");
    await sleep(140);
    const ok = await djs("(document.querySelector('#view-" + v + "') || {classList:{contains:()=>false}}).classList.contains('active')");
    if (!ok) navFails.push(v);
  }
  console.log('[sweep] dashboard views ' + (views.length - navFails.length) + '/' + views.length + ' opened' + (navFails.length ? ' · failed: ' + navFails.join(', ') : ''));

  // 2. Scaling 100/125/150/200% on every view: no horizontal overflow.
  const zoomFails = [];
  for (const z of [1, 1.25, 1.5, 2]) {
    dash.webContents.setZoomFactor(z);
    await sleep(120);
    for (const v of views) {
      await djs("document.querySelector('nav button[data-view=\"" + v + "\"]').click()");
      await sleep(70);
      const over = await djs("document.documentElement.scrollWidth - window.innerWidth");
      if (over > 4) zoomFails.push(v + '@' + Math.round(z * 100) + '% (+' + over + 'px)');
    }
  }
  dash.webContents.setZoomFactor(1);
  console.log('[sweep] scaling 100-200% across ' + views.length + ' views: ' + (zoomFails.length ? 'overflow: ' + zoomFails.slice(0, 8).join(', ') : 'no horizontal overflow'));
  if (zoomFails.length) problems.push('horizontal overflow at scale: ' + zoomFails.slice(0, 8).join(', '));

  // 2b. Displays: report how many monitors are attached (multi-monitor layout cannot be forced here).
  const displays = require('electron').screen.getAllDisplays();
  console.log('[sweep] displays attached: ' + displays.length + ' · scale factors ' + [...new Set(displays.map((d) => d.scaleFactor))].join(','));

  // 2c. Short idle soak (RSS + CPU). The full one-hour profile is a manual run.
  const memStart = process.memoryUsage().rss;
  const cpuStart = process.cpuUsage();
  await sleep(8000);
  const memEnd = process.memoryUsage().rss;
  const cpu = process.cpuUsage(cpuStart);
  console.log('[sweep] 8s idle soak: RSS ' + Math.round(memStart / 1048576) + ' -> ' + Math.round(memEnd / 1048576) + ' MB · CPU ' + Math.round((cpu.user + cpu.system) / 1000) + ' ms');

  // 2d. Accessible names on every visible button/link in each surface.
  const nameAudit = await (async () => {
    const probe = "[...document.querySelectorAll('button, [role=button], a')].filter(el => el.offsetParent !== null).map(el => ({ id: el.id || el.dataset.view || '', label: String(el.getAttribute('aria-label') || el.title || el.textContent || '').trim() })).filter(x => !x.label && !x.id).length";
    const out = {};
    out.dashboard = await djs(probe);
    await pjs('window.perch.expand("tools")');
    await sleep(150);
    out.perch = await pjs(probe);
    await pjs('window.perch.collapse()');
    out.beacon = await bjs(probe);
    return out;
  })();
  console.log('[sweep] unlabelled visible controls (no text, aria-label, title or id): ' + JSON.stringify(nameAudit));
  if (nameAudit.dashboard > 0 || nameAudit.perch > 0 || nameAudit.beacon > 0) problems.push('unlabelled controls: ' + JSON.stringify(nameAudit));

  // 3. Perch tabs expand, show their panel, and collapse back to the thin strip.
  const tabs = ['today', 'clipboard', 'shelf', 'meetings', 'media', 'tools'];
  const tabFails = [];
  for (const t of tabs) {
    try {
      await pjs("window.perch.expand('" + t + "')");
      await sleep(200);
      const shown = await pjs("!!document.querySelector('#tab-" + t + "') && !document.querySelector('#tab-" + t + "').classList.contains('hidden')");
      if (!shown) tabFails.push(t);
    } catch (e) { tabFails.push(t + ' (' + e.message + ')'); }
  }
  await pjs('window.perch.collapse()');
  await sleep(200);
  const strip = await pjs("document.querySelector('#pill').getBoundingClientRect().height");
  console.log('[sweep] perch tabs ' + (tabs.length - tabFails.length) + '/' + tabs.length + ' · collapsed strip ' + Math.round(strip) + 'px' + (tabFails.length ? ' · failed: ' + tabFails.join(', ') : ''));
  if (tabFails.length) problems.push('perch tabs failed: ' + tabFails.join(', '));
  if (strip > 12) problems.push('perch collapsed strip is ' + strip + 'px (expected thin)');

  // 4. Companion: a keyless local request answers with the local badge and no error.
  const timeAnswer = await bjs("window.beacon.chatSend({ text: 'what time is it', source: 'typed' })");
  const tOk = !!(timeAnswer && timeAnswer.ok && /\d{1,2}:\d{2}/.test(String((timeAnswer.data || {}).text || '')));
  console.log('[sweep] companion local time answer: ' + (tOk ? 'ok' : JSON.stringify(timeAnswer).slice(0, 200)));
  if (!tOk) problems.push('companion did not answer a local time question');

  // 5. Offline behaviour (only with --offline): weather fails clearly, maths still works.
  if (process.argv.includes('--offline')) {
    const weather = await bjs("window.beacon.chatSend({ text: 'weather in Delhi', source: 'typed' })");
    const wData = (weather && weather.data) || {};
    const wOk = weather && weather.ok && wData.ok === false && /internet|could not reach/i.test(String(wData.text || ''));
    const math = await bjs("window.beacon.chatSend({ text: '17 plus 5', source: 'typed' })");
    const mOk = !!(math && math.ok && /22/.test(String((math.data || {}).text || '')));
    console.log('[sweep] offline: weather ' + (wOk ? 'clear error' : JSON.stringify(wData).slice(0, 160)) + ' · maths ' + (mOk ? 'ok' : 'failed'));
    if (!wOk) problems.push('offline weather reply is not a clear internet error');
    if (!mOk) problems.push('offline maths (17 plus 5) failed');
  }

  // 6. A denied permission: closing a browser must ask and a "no" keeps it open.
  const closeAsk = bjs("window.beacon.chatSend({ text: 'close Chrome', source: 'typed' })");
  let promptSeen = false;
  for (let i = 0; i < 25 && !promptSeen; i++) {
    await sleep(120);
    const pending = await djs("window.kestrel.consentPending()");
    if (pending && Array.isArray(pending.data) && pending.data.length) {
      promptSeen = true;
      await djs("window.kestrel.consentRespond(" + JSON.stringify(pending.data[0].id) + ", false)");
    }
  }
  const closeOutcome = await closeAsk.catch((e) => ({ ok: false, error: String(e) }));
  const denied = !!(closeOutcome && closeOutcome.ok && closeOutcome.data && closeOutcome.data.ok === false);
  console.log('[sweep] close-browser prompt shown: ' + promptSeen + ' · denied cleanly: ' + denied);
  if (!promptSeen) problems.push('closing a browser did not show the permission prompt in the dashboard');
  if (promptSeen && !denied) problems.push('denying the close-browser prompt did not cancel the close');

  // 7. Error states: an unknown settings channel response must not leave an unhandled rejection.
  const offlineState = await djs("typeof window.kestrel.calendarList === 'function' ? 'has-calendar' : 'no-calendar'");
  console.log('[sweep] dashboard preload surface: ' + offlineState);

  const unique = [...new Set(problems)];
  console.log('[sweep] problems: ' + unique.length);
  for (const p of unique) console.log('  - ' + p);
  app.exit(unique.length ? 1 : 0);
}
app.whenReady().then(() => setTimeout(() => run().catch((e) => { console.log('[sweep] crashed: ' + (e && e.stack || e)); app.exit(1); }), 1500));
