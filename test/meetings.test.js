'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const initSqlJs = require('sql.js');
const { createDb } = require('../src/db');
const { createPerchCrypto } = require('../src/perch-crypto');
const { createPerchStore } = require('../src/perch-store');
const { createMeetingNotes } = require('../src/perch-meetings');
const {
  getChatNotice,
  detectActiveCall,
  createCrashSafeRecorder
} = require('../src/meetings-detect');
const {
  computeDHash64,
  hammingDistance,
  findEmphasisPhrase,
  detectVocalEmphasis,
  shouldPauseVisualCapture,
  createRollingClipBuffer,
  createVisualCaptureManager
} = require('../src/meetings-visuals');
const {
  MEETING_TEMPLATES,
  buildStructuredMinutes,
  formatMinutesMarkdown,
  exportDocxBuffer,
  exportPdfBuffer,
  askAcrossMeetings
} = require('../src/meetings-minutes');

const temps = [];
function tmpDir(prefix = 'kestrel-mtg-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(d);
  return d;
}
after(() => {
  for (const d of temps) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

async function setup() {
  const d = tmpDir();
  const SQL = await initSqlJs();
  const db = createDb({ SQL, dir: d });
  const crypt = createPerchCrypto({ userData: d });
  const perchStore = createPerchStore({ db, crypt });
  const recorder = createCrashSafeRecorder({ baseDir: path.join(d, 'meetings'), crypt });
  const visuals = createVisualCaptureManager({ baseDir: path.join(d, 'meetings'), crypt });
  const clipBuffer = createRollingClipBuffer({ preMs: 30000, postMs: 30000 });
  const addedReminders = [];
  const reminders = {
    add: (text, when) => {
      const r = { id: addedReminders.length + 1, text, when };
      addedReminders.push(r);
      return r;
    }
  };
  return { d, db, crypt, perchStore, recorder, visuals, clipBuffer, reminders, addedReminders };
}

function makeRgba(width, height, fn) {
  const buf = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * width + x) * 4;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
    }
  }
  return buf;
}

test('detectActiveCall detects Zoom/Meet/Teams/calendar+mic and never auto-starts', () => {
  const zoom = detectActiveCall({ foreground: { title: 'Zoom Meeting - Q4 Plan', process: 'Zoom.exe' } });
  assert.equal(zoom.detected, true);
  assert.equal(zoom.app, 'zoom');
  assert.equal(zoom.autoStart, false);
  assert.equal(zoom.prompt, 'Record this meeting?');

  const meet = detectActiveCall({ windows: [{ title: 'Meet - abc-defg-hij', process: 'chrome.exe' }] });
  assert.equal(meet.detected, true);
  assert.equal(meet.app, 'meet');
  assert.equal(meet.autoStart, false);

  const teams = detectActiveCall({ windows: [{ title: 'Daily Sync | Microsoft Teams', process: 'ms-teams.exe' }] });
  assert.equal(teams.detected, true);
  assert.equal(teams.app, 'teams');

  const nowMs = Date.now();
  const calOnly = detectActiveCall({
    calendarEvents: [{ title: 'Sprint Review', start: new Date(nowMs).toISOString(), end: new Date(nowMs + 3600e3).toISOString() }],
    micInUse: false,
    nowMs
  });
  assert.equal(calOnly.detected, false);

  const calMic = detectActiveCall({
    calendarEvents: [{ title: 'Sprint Review', start: new Date(nowMs).toISOString(), end: new Date(nowMs + 3600e3).toISOString() }],
    micInUse: true,
    nowMs
  });
  assert.equal(calMic.detected, true);
  assert.equal(calMic.autoStart, false);
});

test('getChatNotice supports English, Hindi and Hinglish', () => {
  assert.match(getChatNotice('en'), /recording local meeting notes/i);
  assert.match(getChatNotice('hi'), /रिकॉर्ड/);
  assert.match(getChatNotice('hinglish'), /record kar raha/i);
});

test('crash-safe recorder keeps encrypted dual tracks, pause, device switch, sleep, off-the-record, and crash recovery', async () => {
  const d = tmpDir();
  const crypt = createPerchCrypto({ userData: d });
  let clock = 1000000;
  const rec = createCrashSafeRecorder({ baseDir: path.join(d, 'meetings'), crypt, lowDiskWarnBytes: 1, now: () => clock });
  const info = rec.startSession(7, { title: 'Sync', source: 'manual' });
  assert.ok(fs.existsSync(path.join(info.dir, 'session.json')));

  const oldMic = rec.appendChunk({ track: 'mic', buffer: Buffer.from('OLD-MIC-DATA'), tsMs: clock });
  assert.equal(oldMic.ok, true);
  clock += 10 * 60 * 1000; // 10 minutes later
  const recentSys = rec.appendChunk({ track: 'system', buffer: Buffer.from('RECENT-SYS-DATA'), tsMs: clock });
  assert.equal(recentSys.ok, true);

  // Encrypted on disk (plaintext must not appear)
  const encRaw = fs.readFileSync(path.join(info.dir, 'chunks', oldMic.chunk.file), 'utf8');
  assert.equal(encRaw.includes('OLD-MIC-DATA'), false);
  assert.equal(rec.readChunkBuffer(7, oldMic.chunk).toString('utf8'), 'OLD-MIC-DATA');

  // Pause skips chunk
  rec.setPaused(true);
  const pausedRes = rec.appendChunk({ track: 'mic', buffer: Buffer.from('SKIP-ME'), tsMs: clock + 1000 });
  assert.equal(pausedRes.skipped, true);
  rec.setPaused(false);

  rec.recordDeviceSwitch('mic', 'AirPods Pro');
  rec.recordSleepEvent('suspend');
  rec.recordSleepEvent('resume');

  // Off the record (1 min) removes recentSys, preserves oldMic
  const otr = rec.offTheRecord(1);
  assert.equal(otr.removedChunks, 1);
  assert.equal(rec.getActive().chunks.length, 1);
  assert.equal(rec.getActive().deviceSwitches.length, 1);
  assert.equal(rec.getActive().sleepEvents.length, 2);

  // Simulate crash by creating a new recorder instance without calling finishSession
  const rec2 = createCrashSafeRecorder({ baseDir: path.join(d, 'meetings'), crypt });
  const recovered = rec2.recoverOrphanedSessions();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].status, 'recovered');
  assert.equal(recovered[0].chunks.length, 1);

  assert.equal(rec2.deleteMeetingAudio(7), 1);
});

test('visual capture: dHash ignores minor cursor jitter, detects slide changes, deduplicates, checks privacy & rolling 30s clips', () => {
  const d = tmpDir();
  const crypt = createPerchCrypto({ userData: d });
  const slideA = makeRgba(90, 80, (x) => (x < 45 ? [240, 240, 240] : [20, 20, 20]));
  const slideACursor = makeRgba(90, 80, (x, y) => ((x >= 10 && x <= 12 && y >= 10 && y <= 12) ? [0, 0, 0] : (x < 45 ? [240, 240, 240] : [20, 20, 20])));
  const slideB = makeRgba(90, 80, (x, y) => (y < 40 ? [30, 30, 30] : [230, 230, 230]));

  const hA = computeDHash64(slideA, 90, 80);
  const hAC = computeDHash64(slideACursor, 90, 80);
  const hB = computeDHash64(slideB, 90, 80);
  assert.ok(hammingDistance(hA, hAC) <= 6, 'cursor jitter should stay within dedup distance');
  assert.ok(hammingDistance(hA, hB) >= 10, 'new slide should exceed slide-change threshold');

  assert.equal(findEmphasisPhrase('Please note the final launch date'), 'please note');
  assert.equal(findEmphasisPhrase('Bhai yeh important hai yaad rakhna'), 'yeh important hai');
  assert.equal(findEmphasisPhrase('ध्यान से सुनो यह तारीख तय है'), 'ध्यान से सुनो');
  assert.equal(findEmphasisPhrase('normal weather talk'), null);

  assert.equal(detectVocalEmphasis([0.02, 0.02, 0.02, 0.02, 0.02], 0.12), true);
  assert.equal(detectVocalEmphasis([0.02, 0.02, 0.02, 0.02, 0.02], 0.03), false);

  const pPriv = shouldPauseVisualCapture({ title: 'My Private Sheet', privateWindows: ['private sheet'] });
  assert.equal(pPriv.pause, true);
  assert.equal(pPriv.reason, 'private_window');

  const pSens = shouldPauseVisualCapture({
    title: 'Sign in - Bank',
    sensitiveCheck: () => ({ sensitive: true, reasons: ['banking'] })
  });
  assert.equal(pSens.pause, true);

  let t = 0;
  const clipBuf = createRollingClipBuffer({ preMs: 30000, postMs: 30000, now: () => t });
  clipBuf.pushFrame(Buffer.from('f1'), { tsMs: t });
  t += 15000;
  clipBuf.pushFrame(Buffer.from('f2'), { tsMs: t });
  clipBuf.triggerClip('mark_moment', { tsMs: t });
  t += 31000;
  const ready = clipBuf.pushFrame(Buffer.from('f3'), { tsMs: t });
  assert.ok(ready.clipReady && ready.clipReady.frames.length >= 2);
  clipBuf.discard();
  assert.equal(clipBuf.status().bufferedFrames, 0);

  const mgr = createVisualCaptureManager({ baseDir: path.join(d, 'meetings'), crypt });
  const s1 = mgr.saveScreenshot(1, { buffer: Buffer.from('PNG1'), phash: hA, trigger: 'slide_change' });
  const s2 = mgr.saveScreenshot(1, { buffer: Buffer.from('PNG2'), phash: hAC, trigger: 'slide_change' });
  assert.equal(s1.saved, true);
  assert.equal(s2.saved, false);
  assert.equal(s2.reason, 'duplicate');
  assert.equal(Buffer.from(mgr.readAssetBase64(s1.path), 'base64').toString('utf8'), 'PNG1');
  assert.equal(mgr.deleteAsset(s1.path), true);
});

test('minutes, 6 templates, strict "not stated", MD/DOCX/PDF export, and cited Ask-Across-Meetings', async () => {
  assert.deepEqual(Object.keys(MEETING_TEMPLATES).sort(), ['1:1', 'client_call', 'interview', 'lecture', 'personal', 'standup']);
  const tx = [
    { ts: '2026-12-26T10:00:00.000Z', speaker: 'Me', text: 'We decided to keep local Whisper as default.' },
    { ts: '2026-12-26T10:02:00.000Z', speaker: 'Remote', text: 'Action item: update the pricing sheet soon.' }
  ];
  const mins = buildStructuredMinutes({
    title: 'Pricing Review',
    date: '2026-12-26T10:00:00.000Z',
    attendees: ['Aarav', 'Meera'],
    agenda: 'Pricing & privacy',
    typedNotes: 'Confirmed enterprise tier stays optional.',
    transcript: tx,
    template: 'client_call'
  });
  assert.equal(mins.template, 'client_call');
  assert.equal(mins.decisions.length >= 1, true);
  assert.equal(mins.actions.length >= 1, true);
  // Must NEVER invent owner or date
  assert.equal(mins.actions[0].owner, 'not stated');
  assert.equal(mins.actions[0].due, 'not stated');

  const md = formatMinutesMarkdown({ title: 'Pricing Review', startedAt: '2026-12-26T10:00:00.000Z', minutes: mins, transcript: tx });
  assert.match(md, /Pricing Review/);
  assert.match(md, /not stated/);
  assert.match(md, /Confirmed enterprise tier/);

  const docx = exportDocxBuffer({ title: 'Pricing Review', startedAt: '2026-12-26T10:00:00.000Z', minutes: mins, transcript: tx });
  assert.equal(docx[0], 0x50); // P
  assert.equal(docx[1], 0x4b); // K
  assert.equal(docx[2], 0x03);
  assert.equal(docx[3], 0x04);

  const pdf = exportPdfBuffer({ title: 'Pricing Review', startedAt: '2026-12-26T10:00:00.000Z', minutes: mins, transcript: tx });
  const pdfStr = pdf.toString('latin1');
  assert.match(pdfStr, /^%PDF-1\.4/);
  assert.match(pdfStr, /%%EOF\s*$/);

  const noEv = await askAcrossMeetings('What about Mars rocket fuel?', [{ id: 1, title: 'Pricing Review', startedAt: '2026-12-26T10:00:00.000Z', transcript: tx }]);
  assert.match(noEv.answer, /no evidence/i);
  assert.equal(noEv.citations.length, 0);

  const hit = await askAcrossMeetings('What did we decide about pricing?', [{ id: 1, title: 'Pricing Review', startedAt: '2026-12-26T10:00:00.000Z', transcript: tx }]);
  assert.ok(hit.citations.length >= 1);
  assert.match(hit.answer, /\[Pricing Review @/);
});

test('perch-meetings integration: speaker rename, inline edit, search, off-the-record, post-meeting mode, approval gate', async () => {
  const { db, perchStore, recorder, visuals, clipBuffer, reminders, addedReminders } = await setup();
  let visualTriggered = false;
  const meetings = createMeetingNotes({
    perchStore,
    recorder,
    visuals,
    clipBuffer,
    reminders,
    onVisualTrigger: () => { visualTriggered = true; },
    transcribe: async () => ({ ok: true, text: 'Please note action item: ship v4 migration' }),
    getSettings: () => ({ perch: { meetings: { deleteAudioAfterTranscription: true } } })
  });

  meetings.start({ title: 'Launch Sync', template: 'standup', captureVisuals: true });
  const seg = await meetings.addAudio({ base64: Buffer.from('FAKE-AUDIO').toString('base64'), label: 'mic' });
  assert.equal(seg.ok, true);
  assert.equal(seg.emphasisHit, 'please note');
  assert.equal(visualTriggered, true);

  const st = meetings.state();
  const renamed = meetings.renameSpeaker(st.id, 'Me', 'Aarav');
  assert.equal(renamed.transcript[0].speaker, 'Aarav');

  const edited = meetings.editTranscriptLine(st.id, 0, 'Action item: ship v4 migration tomorrow');
  assert.equal(edited.transcript[0].edited, true);
  assert.equal(meetings.searchTranscript(st.id, 'migration').length, 1);

  const stopped = await meetings.stop({ deleteAudio: true });
  assert.equal(stopped.status, 'done');
  assert.equal(stopped.audioDeleted, true);
  // Action items are NOT turned into reminders until approved
  assert.equal(addedReminders.length, 0);
  if (stopped.actions.length) {
    const appRes = meetings.approveAction(stopped.id, 0);
    assert.equal(appRes.approved, true);
    assert.equal(addedReminders.length, 1);
  }

  // Test off-the-record + post-meeting deferred mode
  meetings.start({ title: 'Slow PC Test', postMeetingMode: true });
  const def = await meetings.addAudio({ base64: Buffer.from('DEFERRED-AUDIO').toString('base64'), label: 'system' });
  assert.equal(def.deferred, true);
  const otr = meetings.offTheRecord(1);
  assert.equal(otr.removedChunks, 1);
  meetings.cancel();

  db.close();
});

test('a completed meeting is readable by another process before the debounce or graceful exit',async()=>{
  const {d,db,crypt,perchStore}=await setup();
  const id=perchStore.createMeeting({title:'Immediate restart'});
  db.persist();
  perchStore.updateMeeting(id,{status:'done',transcript:[{text:'Spoken words'}],summary:'Review'});
  const other=createDb({SQL:await initSqlJs(),dir:d});
  try {
    const saved=createPerchStore({db:other,crypt}).getMeeting(id);
    assert.equal(saved.status,'done');
    assert.equal(saved.transcript[0].text,'Spoken words');
    assert.equal(saved.summary,'Review');
  } finally { other.close(); db.close(); }
});

test('delayed audio keeps captured track times and failed chunks leave visible gaps',async()=>{
  const x=await setup();
  const m=createMeetingNotes({...x,transcribe:async buf=>buf.toString()==='bad'?{ok:false,error:'lost'}:{ok:true,text:buf.toString()}});
  const id=m.start({title:'Tracks'}).id;
  const start=Date.parse(m.state().startedAt);
  await new Promise(done=>setTimeout(done,80));
  for(const [label,offset,text] of [['mic',40,'later'],['system',10,'first'],['mic',60,'bad']])
    await m.addAudio({label,capturedAt:start+offset,durationMs:10,base64:Buffer.from(text).toString('base64')});
  const result=await m.stop({deleteAudio:false});
  assert.deepEqual(result.transcript.map(l=>l.offsetMs),[10,40,60]);
  assert.equal(result.transcript[2].gap,true);
  assert.equal(result.status,'partial');
  x.db.close();
});
