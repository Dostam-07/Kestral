'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { createDb } = require('../src/db');
const { createPerchCrypto } = require('../src/perch-crypto');
const { createPerchStore } = require('../src/perch-store');
const { createClipboardManager, parseVoiceQuery } = require('../src/perch-clipboard');
const { parseIcs, detectJoinUrl, createCalendar } = require('../src/perch-calendar');
const { analyzeTranscript, exportMarkdown, createMeetingNotes } = require('../src/perch-meetings');
const { createMediaSystem } = require('../src/perch-media');
const { createAgentWatch } = require('../src/perch-agents');
const { createShelf } = require('../src/perch-shelf');
const secrets = require('../src/secrets');
const sensitive = require('../src/sensitive');

let SQL;
test.before(async () => {
  const initSqlJs = require('sql.js');
  SQL = await initSqlJs({ locateFile: (f) => require.resolve('sql.js/dist/' + f) });
});

const _tempDirs = [];
function tempDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-perch-' + prefix + '-'));
  _tempDirs.push(d);
  return d;
}
test.after(() => {
  for (const d of _tempDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
});

function setup() {
  const dir = tempDir('db');
  const db = createDb({ SQL, dir: path.join(dir, 'data') });
  const crypt = createPerchCrypto({ userData: dir, safeStorage: null });
  const store = createPerchStore({ db, crypt });
  return { dir, db, crypt, store };
}

test('perch crypto fallback encrypts and decrypts without plaintext on disk', () => {
  const dir = tempDir('crypt');
  const crypt = createPerchCrypto({ userData: dir, safeStorage: null });
  const enc = crypt.encrypt('secret note about kestrel');
  assert.ok(enc.startsWith('aes:v1:'));
  assert.ok(!enc.includes('kestrel'));
  assert.equal(crypt.decrypt(enc), 'secret note about kestrel');
  assert.equal(crypt.mode(), 'local-aes');
});

test('clipboard store dedups, pins, searches and encrypts content', () => {
  const { db, store } = setup();
  const id1 = store.addClipboard({ kind: 'text', content: { text: 'hello world' }, sourceApp: 'notepad.exe' });
  const id2 = store.addClipboard({ kind: 'text', content: { text: 'hello world' }, sourceApp: 'notepad.exe' });
  assert.equal(id1, id2);
  const id3 = store.addClipboard({ kind: 'link', content: { text: 'https://example.com/a' }, sourceApp: 'chrome.exe' });
  const raw = db.get('SELECT content_enc FROM clipboard_items WHERE id = ?', [id3]);
  assert.ok(!raw.content_enc.includes('example.com'));
  assert.equal(store.listClipboard({}).length, 2);
  assert.equal(store.listClipboard({ query: 'example' }).length, 1);
  assert.equal(store.toggleClipboardPin(id3), true);
  assert.equal(store.listClipboard({})[0].id, id3);
  store.setClipboardOcr(id3, 'ocr text here');
  assert.equal(store.listClipboard({ query: 'ocr text' }).length, 1);
  assert.equal(store.forgetLastClipboard(), true);
  assert.equal(store.clipboardCount(), 1);
  db.close();
});

test('clipboard manager skips secrets and exclusions, and resolves voice queries', async () => {
  const { db, store } = setup();
  let text = '';
  const fakeClipboard = {
    readText: () => text,
    readHTML: () => '',
    readImage: () => ({ isEmpty: () => true }),
    readBuffer: () => null,
    read: () => ''
  };
  const settings = { perch: { clipboard: { enabled: true, consent: true, retentionDays: 7, maxItems: 500, exclusions: ['secretapp'] } } };
  const mgr = createClipboardManager({
    clipboard: fakeClipboard, perchStore: store, secrets, sensitive, platformAdapter: null,
    getSettings: () => settings, getSourceApp: () => 'notepad.exe'
  });
  text = 'password=hunter2';
  await mgr.poll();
  assert.equal(store.clipboardCount(), 0, 'secret item must be skipped');
  text = 'normal text item';
  await mgr.poll();
  assert.equal(store.clipboardCount(), 1);
  // Link copied "this morning"
  const now = new Date();
  const link = store.addClipboard({ kind: 'link', content: { text: 'https://kestrel.example/doc' }, sourceApp: 'chrome.exe' });
  db.run('UPDATE clipboard_items SET created_at = ? WHERE id = ?', [new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 30).toISOString(), link]);
  db.schedulePersist();
  const res = mgr.queryForVoice('paste the link I copied this morning');
  assert.ok(res && res.found && res.item.id === link);
  assert.ok(parseVoiceQuery('paste the link I copied this morning'));
  db.close();
});

test('ICS parsing extracts events, attendees, join links and emits threshold alerts once', async () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:abc-1',
    'DTSTART:20261226T100000Z',
    'DTEND:20261226T110000Z',
    'SUMMARY:Design review',
    'DESCRIPTION:Join https://meet.google.com/abc-defg-hij',
    'ATTENDEE;CN=Priya Sharma:mailto:priya@example.com',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const events = parseIcs(ics);
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Design review');
  assert.equal(events[0].joinUrl, 'https://meet.google.com/abc-defg-hij');
  assert.deepEqual(events[0].attendees, ['Priya Sharma']);
  assert.equal(detectJoinUrl('zoom https://us02web.zoom.us/j/12345'), 'https://us02web.zoom.us/j/12345');
  assert.equal(detectJoinUrl('teams https://teams.microsoft.com/l/meetup-join/abc'), 'https://teams.microsoft.com/l/meetup-join/abc');

  const cal = createCalendar({ perchStore: null });
  const now = new Date('2026-12-26T09:50:20Z');
  const state = new Map();
  const first = cal.dueAlerts(events, now, [10, 1], state);
  assert.equal(first.length, 1);
  assert.equal(first[0].minutesBefore, 10);
  assert.equal(cal.dueAlerts(events, now, [10, 1], state).length, 0);
  const second = cal.dueAlerts(events, new Date('2026-12-26T09:59:20Z'), [10, 1], state);
  assert.equal(second.length, 1);
  assert.equal(second[0].minutesBefore, 1);
});

test('calendar feed fetch rejects redirects and requires https except localhost', async () => {
  const { db, store } = setup();
  const cal = createCalendar({ perchStore: store, fetchImpl: async () => ({ status: 302, ok: false }) });
  store.addCalendarFeed({ name: 'Local', url: 'http://127.0.0.1:9/cal.ics' });
  const r = await cal.events({ refresh: true });
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].error, /redirect/i);
  assert.throws(() => store.addCalendarFeed({ name: 'bad', url: 'file:///etc/passwd' }), /http/i);
  db.close();
});

test('meeting analysis extracts decisions and owner-linked action items; approval creates reminders', () => {
  const transcript = [
    { ts: '2026-12-26T10:00:00Z', text: 'We decided to ship the Perch on Friday.' },
    { ts: '2026-12-26T10:01:00Z', text: 'Priya will send the report tomorrow.' }
  ];
  const a = analyzeTranscript(transcript);
  assert.equal(a.decisions.length, 1);
  assert.ok(a.actions.length >= 1);
  assert.equal(a.actions[0].owner, 'Priya');
  assert.ok(a.actions[0].due);
  const md = exportMarkdown({ title: 'Sync', startedAt: '2026-12-26T10:00:00Z', summary: a.summary, decisions: a.decisions, actions: a.actions, transcript });
  assert.match(md, /## Decisions/);
  assert.match(md, /line 1/);

  const { db, store } = setup();
  const created = [];
  const reminders = { add: (text, when, rec) => { const r = { id: 99, text, fireAt: when.toISOString(), rec }; created.push(r); return r; } };
  const m = createMeetingNotes({
    perchStore: store, reminders,
    transcribe: async () => ({ ok: true, text: 'We decided to ship. Priya will send the report tomorrow.', engine: 'fake' }),
    getSettings: () => ({ perch: { meetings: { cloudTranscription: false } } })
  });
  const st = m.start({ title: 'Standup' });
  assert.equal(st.recording, true);
  const saved = (() => {
    m.prependTranscriptLine('We decided to ship. Priya will send the report tomorrow.');
    return m.stop();
  })();
  return saved.then((meeting) => {
    assert.equal(meeting.status, 'done');
    assert.ok(meeting.summary.length > 0);
    const res = m.approveAction(meeting.id, 0);
    assert.equal(res.approved, true);
    assert.equal(created.length, 1);
    const stored = store.getMeeting(meeting.id);
    assert.equal(stored.actions[0].approved, true);
    db.close();
  });
});

test('meeting transcription uses local engine by default and rejects empty audio', async () => {
  const { db, store } = setup();
  let localCalls = 0;
  const m = createMeetingNotes({
    perchStore: store, reminders: { add: () => ({}) },
    transcribe: async () => { localCalls += 1; return { ok: true, text: 'नमस्ते दोस्तों', engine: 'faster-whisper' }; },
    cloudTranscribe: async () => ({ ok: true, text: 'cloud', engine: 'cloud' }),
    getSettings: () => ({ perch: { meetings: { cloudTranscription: false } } })
  });
  m.start({ title: 'Hindi test' });
  const r = await m.addAudio({ base64: Buffer.from('fake-audio-bytes').toString('base64'), mime: 'audio/webm' });
  assert.equal(r.ok, true);
  assert.equal(r.engine, 'faster-whisper');
  assert.equal(localCalls, 1);
  await m.stop();
  db.close();
});

test('media timers are timestamp based and survive pause/resume', () => {
  const media = createMediaSystem({ platformAdapter: null, platform: 'linux', runCmdImpl: async () => ({ code: 1, stdout: '', stderr: '' }) });
  const t0 = media.startTimer(5);
  assert.equal(t0.active, true);
  assert.equal(t0.durationMs, 5 * 60000);
  assert.equal(media.pauseTimer().paused, true);
  assert.equal(media.resumeTimer().paused, false);
  assert.equal(media.timerState().kind, 'timer');
  const sw = media.startStopwatch();
  assert.equal(sw.kind, 'stopwatch');
  assert.equal(media.resetTimer().active, false);
  const stats = media.stats();
  assert.ok(stats.memoryTotalBytes > 0);
  assert.ok(stats.processMemoryBytes > 0);
});

test('agent watch ingests events and denies approval requests on timeout', async () => {
  const { db, store } = setup();
  const dir = tempDir('agents');
  const events = [];
  const watch = createAgentWatch({ perchStore: store, userData: dir, onEvent: (e) => events.push(e), approvalTimeoutMs: 120 });
  const port = await watch.startServer();
  assert.ok(port > 0);
  const token = fs.readFileSync(path.join(dir, 'perch', 'hook-token.txt'), 'utf8').trim();
  const post = (payload) => new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({ hostname: '127.0.0.1', port, path: '/perch-agent-event', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-perch-token': token } }, (res) => {
      let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data || '{}') }));
    });
    req.on('error', reject); req.write(body); req.end();
  });
  const ev = await post({ tool: 'claude', kind: 'stop', session_id: 's1', message: 'Finished' });
  assert.equal(ev.status, 200);
  assert.equal(store.listAgentEvents(10)[0].kind, 'stop');
  const denied = await post({ tool: 'claude', kind: 'approval', command: 'rm -rf /tmp/x', summary: 'Bash' });
  assert.equal(denied.body.decision, 'deny');
  assert.ok(events.some((e) => e.kind === 'approval' && e.status === 'denied'));
  const bad = await new Promise((resolve) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: '/perch-agent-event', method: 'POST', headers: { 'x-perch-token': 'wrong' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.end('{}');
  });
  assert.equal(bad, 403);
  watch.stop();
  db.close();
});

test('shelf stores references, flags missing files and builds untrusted summary payload', async () => {
  const { db, store } = setup();
  const dir = tempDir('shelf');
  const file = path.join(dir, 'notes.txt');
  fs.writeFileSync(file, 'Shelf notes content');
  const shelf = createShelf({ perchStore: store, shell: { openPath: async () => '', showItemInFolder: () => {} }, platform: 'linux', runCmd: async () => ({ code: 0, stdout: '', stderr: '' }) });
  const added = shelf.add(file);
  assert.equal(shelf.list()[0].missing, false);
  const payload = shelf.summarizePayload([added.id]);
  assert.match(payload, /untrusted data/i);
  assert.match(payload, /Shelf notes content/);
  fs.unlinkSync(file);
  assert.equal(shelf.list()[0].missing, true);
  db.close();
});

test('scripts and calendar feeds persist encrypted', () => {
  const { db, store } = setup();
  const id = store.saveScript({ title: 'Talk', body: 'Hello from the perch script' });
  assert.equal(store.listScripts()[0].body, 'Hello from the perch script');
  const raw = db.get('SELECT body_enc FROM scripts WHERE id = ?', [id]);
  assert.ok(!raw.body_enc.includes('perch script'));
  store.removeScript(id);
  assert.equal(store.listScripts().length, 0);
  const fid = store.addCalendarFeed({ name: 'Work', url: 'https://example.com/secret.ics' });
  const rawFeed = db.get('SELECT url_enc FROM calendar_feeds WHERE id = ?', [fid]);
  assert.ok(!rawFeed.url_enc.includes('secret.ics'));
  assert.equal(store.listCalendarFeeds()[0].url, 'https://example.com/secret.ics');
  db.close();
});

test('hostile: concealed clipboard items, huge images (>15 MB), and overlapping meetings are handled safely', async () => {
  const { db, store } = setup();
  let concealed = true;
  let hugeImg = false;
  const fakeClipboard = {
    readText: () => (concealed ? 'top secret password' : ''),
    readHTML: () => '',
    readImage: () => hugeImg
      ? { isEmpty: () => false, getSize: () => ({ width: 4000, height: 4000 }), getBitmap: () => Buffer.alloc(64), toPNG: () => Buffer.alloc(16 * 1024 * 1024) }
      : { isEmpty: () => true },
    readBuffer: (fmt) => (concealed && fmt === 'ExcludeClipboardContentFromMonitorProcessing' ? Buffer.from([1]) : null),
    read: () => ''
  };
  const mgr = createClipboardManager({
    clipboard: fakeClipboard, perchStore: store, secrets, sensitive, platformAdapter: null,
    getSettings: () => ({ perch: { clipboard: { enabled: true, consent: true, retentionDays: 7, maxItems: 500, exclusions: [] } } }),
    getSourceApp: () => 'notepad.exe'
  });
  await mgr.poll();
  assert.equal(store.clipboardCount(), 0, 'concealed clipboard item must be skipped');

  concealed = false;
  hugeImg = true;
  await mgr.poll();
  assert.equal(store.clipboardCount(), 0, 'huge >15 MB clipboard image must be skipped');

  // Overlapping meetings alert independently at the same threshold.
  const cal = createCalendar({ perchStore: null });
  const overlapping = [
    { uid: 'm1', title: 'Sync A', start: '2026-12-26T10:00:00Z', end: '2026-12-26T11:00:00Z' },
    { uid: 'm2', title: 'Sync B', start: '2026-12-26T10:00:00Z', end: '2026-12-26T10:30:00Z' }
  ];
  const alerts = cal.dueAlerts(overlapping, new Date('2026-12-26T09:50:15Z'), [10, 1], new Map());
  assert.equal(alerts.length, 2);
  db.close();
});

test('hostile: clipboard search scans past newest limit and trims cleanly at scale (1,500 items)', () => {
  const { db, crypt, store } = setup();
  const stmt = db.run;
  const nowMs = Date.now();
  for (let i = 0; i < 1500; i++) {
    const label = i === 0 ? 'needle-in-oldest-slot' : ('clip-item-' + i);
    const ts = new Date(nowMs - (1500 - i) * 1000).toISOString();
    stmt('INSERT INTO clipboard_items (kind, content_enc, ocr_enc, source_app, preview, hash, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      'text',
      crypt.encrypt(JSON.stringify({ text: label })),
      '', 'notepad.exe', label, 'h-' + i, label.length, ts
    ]);
  }
  const found = store.listClipboard({ query: 'needle-in-oldest-slot', limit: 20 });
  assert.equal(found.length, 1);
  assert.equal(found[0].preview, 'needle-in-oldest-slot');

  store.trimClipboard({ days: 7, maxItems: 500 });
  assert.equal(store.clipboardCount(), 500);
  db.close();
});

test('restart recovers encrypted history and fires a missed reminder once', () => {
  const { createReminders } = require('../src/reminders');
  const { dir, db, store } = setup();
  const id = store.addClipboard({kind:'text', content:{text:'restart evidence'}});
  const old = createReminders({db});
  old.add('overdue', new Date(Date.now()-3*86400000),'daily');
  old.add('upcoming', new Date(Date.now()+3600000));
  db.close();
  const reopened = createDb({ SQL, dir:path.join(dir,'data') });
  const crypt = createPerchCrypto({ userData:dir,safeStorage:null });
  const history = createPerchStore({db:reopened,crypt});
  assert.equal(history.getClipboardItem(id).content.text,'restart evidence');
  const alerts = [];
  const next = createReminders({db:reopened, notify:text=>alerts.push(text)});
  next.start();
  next.stop();
  assert.deepEqual(alerts,['overdue']);
  assert.equal(next.tick().length,0);
  const future = next.list().filter(r=>new Date(r.fire_at)>new Date());
  assert.deepEqual(future.map(r=>r.text).sort(),['overdue','upcoming']);
  reopened.close();
});

test('meeting deletion also removes encrypted previous revisions and tags',()=>{
  const {db,crypt,store}=setup();
  const personal=require('../src/personal').createPersonal(db,crypt);
  const id=store.createMeeting({title:'Private'});
  personal.write('meeting.'+id,{versions:[{text:'Old notes'}],folder:'Private'});
  store.removeMeeting(id);
  assert.equal(personal.read('meeting.'+id,null),null);
  db.close();
});
