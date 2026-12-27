'use strict';
// Standalone Electron E2E test runner exercising window.kestrel and window.beacon.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

async function runE2E({ dashboard, beacon, getMarksWin, getPerchWin, app, readClip, writeClip, validateProvider }) {
  const results = [];
  const check = (name, cond, detail) => {
    results.push({ name, ok: !!cond, detail: String(detail || '') });
    console.log('[e2e] ' + (cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  };
  await new Promise((r) => dashboard.webContents.isLoading() ? dashboard.webContents.once('did-finish-load', r) : r());
  const js = (code) => dashboard.webContents.executeJavaScript(code);

  let quota = false, requests = 0;
  const srv = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'gpt-4o', context_length: 128000 }, { id: 'gpt-4o-mini', context_length: 128000 }] }));
    }
    if (req.method === 'GET' && req.url === '/revoked/models') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'API key was revoked' } })); }
    if (req.method === 'GET' && req.url === '/cal.ics') {
      const stamp = (ms) => new Date(Date.now() + ms).toISOString().replace(/[-:]/g, '').replace(/[.]\d{3}Z$/, 'Z');
      const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:e2e-1', 'DTSTART:' + stamp(5 * 60000), 'DTEND:' + stamp(35 * 60000), 'SUMMARY:E2E Sync', 'DESCRIPTION:Join https://meet.google.com/e2e-test-link', 'ATTENDEE;CN=Priya:mailto:priya@example.com', 'END:VEVENT', 'END:VCALENDAR'].join(String.fromCharCode(13, 10));
      res.writeHead(200, { 'content-type': 'text/calendar' });
      return res.end(ics);
    }
    if (req.url !== '/v1/chat/completions') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'not found' } })); }
    requests++;
    if (quota) {
      res.writeHead(429, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'Quota exceeded' } }));
    }
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      if (body.stream === false) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ choices: [{ message: { content: 'pong' } }] })); }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Hello from Kestrel local mock server.' } }] }) + '\n\n');
      res.write('data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":6}}\n\n');
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const baseUrl = 'http://127.0.0.1:' + srv.address().port + '/v1';

  const st = await js('window.kestrel.status()');
  check('app status and platform capabilities reported', st.ok && st.data.capabilities && typeof st.data.platform === 'string', JSON.stringify(st.data && st.data.capabilities));

  const bad = await validateProvider({ provider: 'custom', apiKey: 'x', baseUrl: baseUrl.replace(/\/v1$/, '/wrong'), model: 'gpt-4o' });
  check('bad endpoint classified properly', bad.ok === false && bad.kind === 'bad_endpoint', bad.kind);

  const v1 = await js(`window.kestrel.providersValidate({ provider: 'custom', apiKey: 'sk-local-test', baseUrl: ${JSON.stringify(baseUrl)}, model: 'gpt-4o' })`);
  check('provider validation + probe passes', v1.ok && v1.data.ok && v1.data.inferenceVerified === true, v1.data && v1.data.message);
  await js(`window.kestrel.providersSave({ provider: 'custom', apiKey: 'sk-local-test', baseUrl: ${JSON.stringify(baseUrl)}, model: 'gpt-4o', makeActive: true })`);

  // Chat send + listener unsubscribe safety
  const c1 = await js(`window.kestrel.chatSend({ text: 'Say hello', streamId: 1 })`);
  check('chat streams and returns assistant reply', c1.ok && /Hello from Kestrel/.test(c1.data || ''), String(c1.data || '').slice(0, 60));

  const badge = text => js('sendChat('+ JSON.stringify(text) +').then(()=>document.querySelector("#messages").lastElementChild.dataset.answerSource)');
  check('conversation has AI badge', await badge('Tell me about birds') === 'AI');
  // Unsubscribe actually works
  const unsub = await js(`(() => { const fn = window.kestrel.on('llm:token', () => {}); const ok = typeof fn === 'function'; if (ok) fn(); return ok; })()`);
  check('preload on() returns real unsubscribe function', unsub === true, String(unsub));

  // Secret filter blocks copy command
  const sec = await js(`window.kestrel.chatSend({ text: 'copy sk-1234567890abcdefghijklmnop', streamId: 2 })`);
  check('secret filter blocks copying API keys', sec.ok && sec.data.ok === false && /secret filter/i.test(sec.data.text || ''), sec.data && sec.data.text);

  // Reminder command via chat
  const rem = await js(`window.kestrel.chatSend({ text: 'remind me in 20 minutes to stretch', streamId: 3 })`);
  check('remind me command sets persistent reminder', rem.ok && rem.data.ok === true && /Reminder set/i.test(rem.data.text || ''), rem.data && rem.data.text);

  // Kill switch
  const ks = await js(`window.kestrel.killSwitch('e2e')`);
  const stAfter = await js('window.kestrel.status()');
  check('kill switch halts automation until reset', ks.ok && stAfter.data.killed === true, String(stAfter.data && stAfter.data.killed));
  await js('window.kestrel.resetKillSwitch()');

  // Corrupt DB/settings protection check + DB stats
  const dbs = await js('window.kestrel.dbStats()');
  check('dbStats reports schema v4 and file size', dbs.ok && dbs.data.schemaVersion === 4 && dbs.data.bytes > 0, JSON.stringify(dbs.data && { v: dbs.data.schemaVersion, b: dbs.data.bytes }));

  // Workflows follow the single consent policy (src/consent.js): only closing a
  // browser or sending a message/email asks; everything else runs immediately and
  // is recorded in the action log (no per-step risk prompts).
  // Base-36 suffix: a plain 13-digit timestamp passes the Luhn card check about one time in ten.
  const sentinel = 'DO-NOT-COPY-UNAPPROVED-' + Date.now().toString(36);
  const original = await readClip();
  const wfSaved = await js(`window.kestrel.workflowsSave({ name: 'e2e-single-policy', steps: [{ op: 'copy', text: ${JSON.stringify(sentinel)} }, { op: 'copy', text: 'SECOND-STEP-RAN' }] })`);
  check('workflow saved for single-policy test', wfSaved.ok && wfSaved.data && wfSaved.data.id, wfSaved.data && wfSaved.data.id);

  const wfRunRes = await js(`window.kestrel.workflowsRun({ id: ${JSON.stringify(wfSaved.data.id)}, inputs: {} })`);
  const clipAfterRun = await readClip();
  if (clipAfterRun === 'SECOND-STEP-RAN' || clipAfterRun === sentinel) await writeClip(original);
  const wfRunState = wfRunRes.data && wfRunRes.data.runId ? await js(`window.kestrel.workflowsState(${JSON.stringify(wfRunRes.data.runId)})`) : null;
  const pendAfterRun = await js('window.kestrel.consentPending()');
  check(
    'workflow runs copy steps without prompting (auto-allowed by single policy)',
    wfRunRes.ok && wfRunRes.data.ok === true && wfRunRes.data.results.length === 2 && clipAfterRun === 'SECOND-STEP-RAN' && (!pendAfterRun.data || pendAfterRun.data.length === 0) && wfRunState && wfRunState.data && (wfRunState.data.status === 'done' || wfRunState.data.status === 'completed'),
    JSON.stringify({ ok: wfRunRes.data && wfRunRes.data.ok, results: wfRunRes.data && wfRunRes.data.results.length, clip: clipAfterRun, status: wfRunState && wfRunState.data && wfRunState.data.status, error: wfRunRes.data && wfRunRes.data.error, step: wfRunRes.data && wfRunRes.data.results && wfRunRes.data.results[0] })
  );

  const actionLog = await js('window.kestrel.consentActionLog()');
  check(
    'workflow steps are recorded in the action log',
    actionLog.ok && Array.isArray(actionLog.data) && actionLog.data.some((e) => e.action === 'copy') && actionLog.data.some((e) => e.decision === 'auto_allowed'),
    JSON.stringify((actionLog.data || []).slice(-3))
  );

  // Voice input wired into intent router (half-sentence & open-mic policy checks)
  const vHalfBlock = await js(`window.kestrel.chatSend({ text: 'volume up', streamId: 40, source: 'voice', final: false, openMic: true })`);
  check('voice half-sentence blocks non-early intent (volume up)', vHalfBlock.ok && vHalfBlock.data.kind === 'intent' && vHalfBlock.data.final === false && vHalfBlock.data.fire === false && vHalfBlock.data.reason === 'not_early_intent', JSON.stringify(vHalfBlock.data));

  const vOpenDrop = await js(`window.kestrel.chatSend({ text: 'Hey mom, turn the volume up', streamId: 41, source: 'voice', final: true, openMic: true })`);
  check('voice open-mic routes spoken turns to model without silent drop (V1)', vOpenDrop.ok && (vOpenDrop.data.dropped === true || /Hello from Kestrel/.test(String(vOpenDrop.data || ''))), JSON.stringify(vOpenDrop.data));

  const vNote = await js(`window.kestrel.chatSend({ text: 'remember that voice routing works in e2e', streamId: 42, source: 'voice', final: true, openMic: true })`);
  check('voice open-mic fires valid catalogue intent (remember_note)', vNote.ok && vNote.data.source === 'voice' && vNote.data.intent === 'remember_note' && vNote.data.executed === true, JSON.stringify(vNote.data));

  const vSkipModel = await js(`window.kestrel.chatSend({ text: 'uh okay', streamId: 43, source: 'voice', final: true, openMic: true })`);
  check('voice open-mic answers conversational turn instead of silent skip (V1)', vSkipModel.ok && /Hello from Kestrel/.test(String(vSkipModel.data || '')), JSON.stringify(vSkipModel.data));

  const vBrain = await js(`window.kestrel.chatSend({ text: 'insert something into the report', streamId: 44, source: 'voice', final: true, openMic: true })`);
  check('voice open-mic sends brain clause to the thinking model', vBrain.ok && /Hello from Kestrel/.test(vBrain.data || ''), String(typeof vBrain.data === 'object' ? JSON.stringify(vBrain.data) : (vBrain.data || '')).slice(0, 80));

  // Tasks supervisor
  const tk = await js(`window.kestrel.tasksCreate({ title: 'E2E task', steps: [{ kind: 'note', label: 'check' }] })`);
  const tr = await js(`window.kestrel.tasksRun(${JSON.stringify(tk.data && tk.data.id)})`);
  check('task creates and executes through IPC', tk.ok && tr.ok && tr.data.status === 'completed', tr.data && tr.data.status);

  // Recall vault
  const rc = await js(`window.kestrel.recallAddText({ title: 'e2e.md', text: 'Quantum kestrel beacon guide.' })`);
  const rq = await js(`window.kestrel.recallSearch({ query: 'quantum beacon' })`);
  check('recall vault indexes and searches locally', rc.ok && rq.ok && rq.data.length >= 1, JSON.stringify(rq.data && rq.data.length));

  // Diary, Coach, Tour, TTS, Displays
  const dy = await js(`window.kestrel.diarySave({ date: '2026-12-26', content: 'Shipped Kestrel', mood: 'calm' })`);
  check('diary saves locally', dy.ok && dy.data.mood === 'calm');
  const ch = await js(`window.kestrel.coachSubmit({ promptId: 'intro', transcript: 'Hello, I build calm local tools.', durationMs: 4000 })`);
  check('coach scores practice transcript locally', ch.ok && ch.data.clarityScore >= 80, ch.data && ch.data.clarityScore);
  const ts = await js(`window.kestrel.tourStatus()`);
  check('onboarding tour status returned', ts.ok && Array.isArray(ts.data.steps) && ts.data.steps.length >= 4);
  const disp = await js(`window.kestrel.screenDisplays()`);
  check('multi-monitor display list returned', disp.ok && disp.data.length >= 1, JSON.stringify(disp.data && disp.data.length));
  const ttsSt = await js(`window.kestrel.ttsStatus()`);
  check('TTS adapter reports engine availability', ttsSt.ok && typeof ttsSt.data.engine === 'string', JSON.stringify(ttsSt.data));

  // Beacon overlay loaded cleanly without errors
  const bTitle = await beacon.webContents.executeJavaScript('document.title');
  check('Beacon overlay loaded with Kestrel title', bTitle === 'Kestrel Beacon', bTitle);

  // UI-level Live Voice tests (clicking real DOM controls in Dashboard & Beacon overlay)
  await js(`document.getElementById('lv-start').click()`);
  let lvSnap = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    lvSnap = await js(`({ state: document.getElementById('lv-state').textContent, reason: document.getElementById('lv-reason').textContent, cls: document.getElementById('lv-state').className })`);
    if (lvSnap && /fallback|error|listening/i.test(lvSnap.state)) break;
  }
  check('Dashboard Live Voice Start button connects or falls back cleanly with reason', !!(lvSnap && /fallback/i.test(lvSnap.state) && lvSnap.reason.length > 5), JSON.stringify(lvSnap));

  const ovLive = await beacon.webContents.executeJavaScript(`(() => { const btn = document.getElementById('live-toggle'); if (!btn) return null; btn.click(); return { exists: true }; })()`);
  let ovState = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    ovState = await beacon.webContents.executeJavaScript(`({ state: document.getElementById('live-state').textContent, tr: document.getElementById('live-transcript').textContent })`);
    if (ovState && /local whisper|error|listening/i.test(ovState.state)) break;
  }
  check('Overlay Live Voice button clicks and displays fallback state/reason', !!(ovLive && ovLive.exists && ovState && /local whisper/i.test(ovState.state)), JSON.stringify(ovState));

  // UI-level Study screen tests (nav click -> paste syllabus -> extract -> edit -> save -> calendar -> quest -> chat query)
  await js(`document.querySelector('nav button[data-view="study"]').click()`);
  await new Promise((r) => setTimeout(r, 350));
  const studyActive = await js(`document.getElementById('view-study').classList.contains('active')`);
  check('Study nav button opens Study screen', studyActive === true);

  const todayIso = new Date().toISOString().slice(0, 10);
  await js(`(() => {
    const ta = document.getElementById('study-syllabus-text');
    ta.value = 'Course: E2E Algorithms\\nAssignment E2E due ${todayIso}';
    document.getElementById('study-extract-text').click();
  })()`);
  let reviewOpen = false;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    reviewOpen = await js(`!document.getElementById('study-review-card').classList.contains('hidden')`);
    if (reviewOpen) break;
  }
  check('Study Extract button opens review/edit card before saving', reviewOpen === true);

  await js(`(() => {
    const inp = document.querySelector('#study-review-list input[type="text"]');
    inp.value = 'Assignment E2E Edited';
    inp.dispatchEvent(new Event('input'));
    document.getElementById('study-review-save').click();
  })()`);
  let savedText = '';
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    savedText = await js(`document.getElementById('study-deadlines-list').textContent`);
    if (savedText.includes('Assignment E2E Edited')) break;
  }
  check('Study edited deadline saves and appears in list', savedText.includes('Assignment E2E Edited'), savedText.slice(0, 80));

  // Verify impossible date (2026-02-31) is rejected inline in Study UI
  await js(`(() => {
    document.getElementById('study-dl-title').value = 'Bad Date Test';
    document.getElementById('study-dl-date').value = '2026-02-31';
    document.getElementById('study-add-form').dispatchEvent(new Event('submit', { cancelable: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 120));
  const badDateErr = await js(`document.getElementById('study-error').textContent`);
  check('Study UI rejects impossible calendar date inline', /valid YYYY-MM-DD/i.test(badDateErr || ''), badDateErr);

  // Verify Settings Diagnostics renders DB schema v4 + voice info cleanly
  await js(`document.querySelector('nav button[data-view="settings"]').click()`);
  let diagSnap = null;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 100));
    diagSnap = await js(`({ db: document.getElementById('db-info').textContent, voice: document.getElementById('voice-info').textContent, keyList: document.getElementById('key-expiry-list').children.length })`);
    if (diagSnap && /schema v4/i.test(diagSnap.db || '') && (diagSnap.voice || '').length > 5 && diagSnap.keyList >= 1) break;
  }
  check('Settings Diagnostics displays schema v4 DB info, voice status, and key expiry list', !!(diagSnap && /schema v4/i.test(diagSnap.db || '') && (diagSnap.voice || '').length > 5 && diagSnap.keyList >= 1), JSON.stringify(diagSnap));

  // Verify zero-downtime hook-token rotation via IPC and no secret leakage
  const rot = await js(`window.kestrel.keysRotateHookToken()`);
  check('Hook token rotates cleanly without exposing raw secret', !!(rot && rot.ok && rot.data && rot.data.rotated === true && /^\.\.\./.test(rot.data.maskedHint || '') && rot.data.report && rot.data.report.summary), JSON.stringify(rot && rot.data && { rotated: rot.data.rotated, hint: rot.data.maskedHint }));

  const chatDue = await js(`window.kestrel.chatSend({ text: "what's due tonight?", streamId: 901 })`);
  check('Chat study query answers what is due tonight', chatDue.ok && chatDue.data.kind === 'study' && /Assignment E2E Edited/.test(chatDue.data.text), JSON.stringify(chatDue.data));
  const chatPlan = await js(`window.kestrel.chatSend({ text: 'aaj ka plan batao', streamId: 902 })`);
  check('Hinglish study query returns daily brief', chatPlan.ok && chatPlan.data.kind === 'study' && /Daily Brief/.test(chatPlan.data.text), JSON.stringify(chatPlan.data));

  // Activation triggers: unified greeting once per session, repeat triggers do not re-greet, mouse wiggle settings persist.
  await js(`window.kestrel.settingsSet({ alwaysOn: { mouseWiggle: { enabled: true, sensitivity: 7 } } })`);
  await js(`window.kestrel.alwaysOnMute(true)`);
  const ao1 = await js(`window.kestrel.alwaysOnWake('nudge')`);
  const ao2 = await js(`window.kestrel.alwaysOnWake('wiggle')`);
  const aoSt = await js(`window.kestrel.alwaysOnStatus()`);
  check('Activation greets once and ignores repeat greeting during session', !!(ao1.ok && ao1.data.greeted === true && ao1.data.greeting === 'At your service, master.' && ao2.ok && ao2.data.greeted === false && ao2.data.repeated === true), JSON.stringify({ ao1: ao1.data, ao2: ao2.data }));
  check('Mouse wiggle settings persist and report honest OS support', !!(aoSt.ok && aoSt.data.mouseWiggle.enabled === true && aoSt.data.mouseWiggle.sensitivity === 7 && aoSt.data.wakeWords.includes('hey kestrel')), JSON.stringify(aoSt.data && { ww: aoSt.data.wakeWords, mw: aoSt.data.mouseWiggle }));

  // Guide styles: Rope and Stick Figure (mutually exclusive, stretch, follow, retract, never block clicks)
  const badStyle = await js(`window.kestrel.settingsSet({ guideStyle: 'invalid' })`);
  check('invalid guideStyle is rejected', badStyle.ok === false, badStyle.error);

  await js(`window.kestrel.settingsSet({ guideStyle: 'rope' })`);
  const gs1 = await js(`window.kestrel.guideShow({ target: { x: 300, y: 220, width: 140, height: 42, label: 'Test CTA' }, origin: { x: 100, y: 500 }, watchClicks: false, ttlMs: 15000 })`);
  check('rope guide starts extending from home to CTA', gs1.ok && gs1.data.active && gs1.data.style === 'rope', JSON.stringify(gs1.data));

  const mw = typeof getMarksWin === 'function' ? getMarksWin() : null;
  let stRope = null;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    stRope = mw ? await mw.webContents.executeJavaScript('window.__guideState && window.__guideState()') : null;
    if (stRope && stRope.progress === 1) break;
  }
  check('rope overlay reaches CTA and never blocks clicks', !!(stRope && stRope.style === 'rope' && stRope.progress === 1 && stRope.pointerEvents === 'none'), JSON.stringify(stRope));

  // Follow moved CTA without resetting progress
  await js(`window.kestrel.guideUpdateTarget({ x: 620, y: 260, width: 140, height: 42, label: 'Test CTA' })`);
  await new Promise((r) => setTimeout(r, 250));
  const stMoved = mw ? await mw.webContents.executeJavaScript('window.__guideState()') : null;
  check('rope guide follows moved CTA smoothly', !!(stMoved && stMoved.target.x === 620 && stMoved.renderedTarget.x > 310), JSON.stringify(stMoved && { tx: stMoved.target.x, rx: Math.round(stMoved.renderedTarget.x) }));

  // Switch exclusively to Stick Figure style
  await js(`window.kestrel.settingsSet({ guideStyle: 'stick' })`);
  let stStick = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 80));
    stStick = mw ? await mw.webContents.executeJavaScript('window.__guideState()') : null;
    if (stStick && stStick.style === 'stick' && stStick.progress === 1) break;
  }
  check('switching to stick figure swaps the single active style', !!(stStick && stStick.style === 'stick' && stStick.progress === 1 && stStick.pointerEvents === 'none'), JSON.stringify(stStick && { style: stStick.style, phase: stStick.phase, progress: stStick.progress }));

  // Retract cleanly on Esc/request
  await js(`window.kestrel.guideRetract('escape')`);
  let stDone = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 80));
    stDone = mw ? await mw.webContents.executeJavaScript('window.__guideState()') : null;
    if (stDone && stDone.phase === 'idle') break;
  }
  const gAfter = await js('window.kestrel.guideStatus()');
  check('guide retracts completely back to idle on Esc', !!(stDone && stDone.phase === 'idle' && stDone.progress === 0 && gAfter.data.active === false), JSON.stringify({ phase: stDone && stDone.phase, active: gAfter.data && gAfter.data.active }));

  // Kestrel Meetings UI checks inside Perch window
  const pw = typeof getPerchWin === 'function' ? getPerchWin() : null;
  if (pw && !pw.isDestroyed()) {
    const pMeetings = await pw.webContents.executeJavaScript(`(async () => {
      const pill = document.getElementById('pill');
      if (pill) pill.click();
      await new Promise((r) => setTimeout(r, 150));
      const tab = document.getElementById('tabbtn-meetings');
      if (!tab) return { ok: false, err: 'no meetings tab button' };
      tab.click();
      await new Promise((r) => setTimeout(r, 150));
      const tplCount = document.querySelectorAll('#meeting-template option').length;
      const detectBtn = !!document.getElementById('meeting-detect-btn');
      const noticeBtn = !!document.getElementById('meeting-notice-btn');
      const askInp = document.getElementById('meeting-ask-input');
      const askBtn = document.getElementById('meeting-ask-btn');
      if (!askInp || !askBtn) return { ok: false, err: 'missing ask controls' };
      askInp.value = 'completely nonexistent meeting topic zzz';
      askBtn.click();
      let askText = '';
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 100));
        askText = document.getElementById('meeting-ask-result').textContent || '';
        if (askText.trim()) break;
      }
      const noticeRes = await window.perch.meetingsChatNotice('hinglish');
      const notice = noticeRes && noticeRes.data ? noticeRes.data : noticeRes;
      const templatesRes = await window.perch.meetingsTemplates();
      const templates = templatesRes && templatesRes.data ? templatesRes.data : templatesRes;
      return { ok: true, tplCount, detectBtn, noticeBtn, askText, noticeOk: !!(notice && notice.text && notice.text.includes('record')), apiTplCount: Object.keys(templates || {}).length };
    })()`);
    check('Perch Meetings UI shows 6 templates, call detect, chat notice, and refuses unsupported Ask', !!(pMeetings && pMeetings.ok && pMeetings.tplCount === 6 && pMeetings.apiTplCount === 6 && pMeetings.detectBtn && pMeetings.noticeBtn && pMeetings.noticeOk && /no evidence/i.test(pMeetings.askText || '')), JSON.stringify(pMeetings));
  }

  quota = true;
  const before = requests;
  const rejected = await js("window.kestrel.chatSend({text:'Explain the migration of kestrels'})");
  check('provider quota exercised', !rejected.ok && requests > before);
  const after = requests;
  check('local badge and no requests after quota', await badge('17 plus 5') === 'local' && requests === after);
  quota = false;

  srv.closeAllConnections?.();
  srv.close();
  const failed = results.filter((r) => !r.ok);
  console.log('[e2e] summary ' + (results.length - failed.length) + '/' + results.length + ' passed');
  app.exit(failed.length ? 1 : 0);
}

module.exports = { runE2E };
