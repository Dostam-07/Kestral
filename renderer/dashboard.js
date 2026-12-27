'use strict';
/* global kestrel */
const $ = (id) => document.getElementById(id);
async function unwrap(p) { const r = await p; if (!r || !r.ok) throw new Error((r && r.error) || 'request failed'); return r.data; }
function say(id, text) { const el = $(id); if (el) el.textContent = text || ''; }
function liRow(text, sub, actions) {
  const li = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = text;
  if (sub) { const sm = document.createElement('small'); sm.textContent = sub; label.appendChild(sm); }
  li.appendChild(label);
  if (actions && actions.length) {
    const box = document.createElement('span');
    box.className = 'actions';
    actions.forEach((a) => box.appendChild(a));
    li.appendChild(box);
  }
  return li;
}
function btn(label, fn, cls = 'quiet') {
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls; b.textContent = label;
  b.addEventListener('click', fn);
  return b;
}

// --- navigation ---
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
function show(view) {
  document.querySelectorAll('nav button').forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  if (view === 'tasks') loadTasks();
  if (view === 'workflows') loadWorkflows();
  if (view === 'reminders') loadReminders();
  if (view === 'memory') loadMemory();
  if (view === 'recall') loadRecall();
  if (view === 'folders') loadFolders();
  if (view === 'daily') loadDaily();
  if (view === 'study') loadStudy();
  if (view === 'coach') loadCoach();
  if (view === 'saved') loadSaved();
  if (view === 'map') loadMap();
  if (view === 'overview') loadOverview();
  if (view === 'settings') loadDiagnostics(false);
  if (view === 'activity') loadActivity();
  if (view === 'feedback') loadFeedback();
  if (view === 'permissions' && !permsRan) runPermissionsCheck();
}

let LOCALE = {};
let UI_LANG = 'en';
function tr(key, fallback = '') { return (LOCALE && LOCALE[key] !== undefined) ? LOCALE[key] : (fallback || key); }
function applyLocale(dict, lang) {
  LOCALE = dict || {};
  UI_LANG = lang || 'en';
  document.documentElement.lang = UI_LANG === 'hi' ? 'hi' : 'en';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (LOCALE[key] !== undefined) el.textContent = LOCALE[key];
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (LOCALE[key] !== undefined) el.setAttribute('placeholder', LOCALE[key]);
  });
}
kestrel.on('locale:changed', (payload) => {
  if (payload && payload.dict) applyLocale(payload.dict, payload.lang);
});

// --- kill switch ---
$('rail-kill').addEventListener('click', async () => {
  await kestrel.killSwitch('rail_button');
  say('chat-status', tr('chat.killed', 'Kill switch triggered. Active tasks, automation, and speech stopped.'));
});

// --- chat ---
let streamId = 0;
let activeStreamId = null;
function addMessage(text, role, source = 'AI') {
  const el = document.createElement('div');
  el.className = 'msg ' + role;
  if (role === 'assistant') el.dataset.answerSource = source;
  el.textContent = text;
  $('messages').appendChild(el);
  $('messages').scrollTop = $('messages').scrollHeight;
  return el;
}
async function loadHistory() {
  const rows = await unwrap(kestrel.chatHistory());
  $('messages').replaceChildren();
  for (const m of rows) addMessage(m.text, m.channel === 'assistant' ? 'assistant' : 'user');
}
async function sendChat(rawText, extra = {}) {
  const text = String(rawText || '').trim();
  if (!text) return;
  addMessage(text, 'user');
  const replyEl = addMessage('', 'assistant');
  const id = ++streamId;
  activeStreamId = id;
  $('chat-status').textContent = 'Working...';
  $('chat-stop').classList.remove('hidden');
  $('input').disabled = true;
  let got = false;
  const offToken = kestrel.on('llm:token', (d) => { if (d && d.streamId === id) { replyEl.textContent += d.delta; got = true; } });
  const offRoute = kestrel.on('llm:route', (d) => {
    if (d && d.streamId === id && d.failovers && d.failovers.length) {
      $('chat-status').textContent = 'Answered by ' + d.provider + ' / ' + d.model + ' (failed over)';
    }
  });
  try {
    const r = await kestrel.chatSend({ text, streamId: id, ...extra });
    if (!r.ok) throw new Error(r.error);
    const ans = typeof r.data === 'string' ? r.data : (r.data && r.data.text) || '';
    replyEl.dataset.answerSource = answerSource(r.data);
    if (!got) replyEl.textContent = ans;
    if (r.data && (r.data.kind === 'command' || r.data.kind === 'intent')) replyEl.className = 'msg command';
    if ($('chat-status').textContent === 'Working...') $('chat-status').textContent = '';
  } catch (err) {
    delete replyEl.dataset.answerSource;
    replyEl.className = 'msg error';
    replyEl.textContent = err.message;
    $('chat-status').textContent = '';
  } finally {
    offToken(); offRoute();
    activeStreamId = null;
    $('chat-stop').classList.add('hidden');
    $('input').disabled = false;
    $('input').focus();
  }
}
$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = $('input').value.trim();
  if (!t) return;
  $('input').value = '';
  await sendChat(t);
});
$('chat-stop').addEventListener('click', () => {
  if (activeStreamId !== null) kestrel.chatCancel(activeStreamId);
  kestrel.ttsStop();
});
$('tts-stop').addEventListener('click', () => kestrel.ttsStop());
kestrel.on('tts:state', (d) => $('tts-stop').classList.toggle('hidden', !(d && d.speaking)));
$('new-session').addEventListener('click', async () => {
  await unwrap(kestrel.chatNewSession());
  $('messages').replaceChildren();
  say('chat-status', 'Started a new session.');
});
$('screen-guide').addEventListener('click', async () => {
  const q = $('input').value.trim();
  $('input').value = '';
  $('screen-guide').disabled = true;
  say('chat-status', 'Inspecting screen...');
  try {
    const r = await unwrap(kestrel.screenGuidance({ question: q }));
    addMessage(r.question, 'user');
    addMessage(r.answer, 'assistant');
    const parts = [];
    if (r.window && r.window.title) parts.push(r.window.title.slice(0, 42));
    if (r.controls) parts.push((r.controls.count || 0) + ' controls');
    if (r.ocrChars) parts.push(r.ocrChars + ' OCR chars');
    if (r.grounded && r.grounded.found) parts.push('grounded: ' + r.grounded.source);
    if (r.model) parts.push((r.provider ? r.provider + ' / ' : '') + r.model);
    if (r.ms) parts.push(r.ms + ' ms');
    say('chat-status', 'Screen guidance: ' + parts.join(' · '));
  } catch (err) { addMessage('Screen guidance failed: ' + err.message, 'error'); say('chat-status', 'Screen guidance failed: ' + err.message); }
  finally { $('screen-guide').disabled = false; }
});
if ($('screen-ocr')) {
  $('screen-ocr').addEventListener('click', async () => {
    $('screen-ocr').disabled = true;
    say('chat-status', 'Reading screen text (OCR)...');
    try {
      const r = await unwrap(kestrel.screenOcr({ copy: false }));
      if (!r.ok) {
        addMessage('Read screen text failed: ' + (r.error || 'OCR unavailable.'), 'error');
        say('chat-status', r.error || 'OCR unavailable.');
      } else if (!r.text) {
        addMessage('No readable text found on your screen.', 'assistant', 'local');
        say('chat-status', 'OCR found 0 chars.');
      } else {
        addMessage('Read text from ' + (r.window || 'screen'), 'user');
        addMessage(r.text, 'assistant', 'local');
        say('chat-status', 'OCR (' + (r.engine || 'local') + '): ' + r.lines + ' lines, ' + r.chars + ' chars');
      }
    } catch (err) {
      addMessage('Read screen text failed: ' + err.message, 'error');
      say('chat-status', 'Read screen text failed.');
    } finally {
      $('screen-ocr').disabled = false;
    }
  });
}

// --- push-to-talk voice input (local STT + barge-in) ---
let voiceRec = null;
function setVoice(text, kind) { const el = $('voice-state'); el.textContent = text || ''; el.dataset.kind = kind || 'idle'; }
async function startVoice() {
  if (voiceRec) return;
  kestrel.ttsStop();
  if (!navigator.mediaDevices || !window.MediaRecorder) return setVoice('Voice input unavailable.', 'error');
  show('chat');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (err) { return setVoice('Microphone unavailable: ' + err.message, 'error'); }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const entry = { rec, stream, chunks: [], cancelled: false, mime: rec.mimeType || mime || 'audio/webm' };
  voiceRec = entry;
  rec.ondataavailable = (e) => { if (e.data && e.data.size) entry.chunks.push(e.data); };
  rec.onstop = () => finishVoice(entry);
  rec.start();
  $('ptt').classList.add('recording');
  setVoice('Recording... release or press shortcut again.', 'recording');
}
function stopVoice(cancelled) {
  if (!voiceRec) return;
  voiceRec.cancelled = !!cancelled;
  try { if (voiceRec.rec.state !== 'inactive') voiceRec.rec.stop(); } catch { /* ignore */ }
}
async function finishVoice(entry) {
  if (voiceRec === entry) voiceRec = null;
  $('ptt').classList.remove('recording');
  entry.stream.getTracks().forEach((tr) => tr.stop());
  if (entry.cancelled) return setVoice('Recording cancelled.', 'idle');
  const blob = new Blob(entry.chunks, { type: entry.mime });
  if (blob.size < 500) return setVoice('Recording too short.', 'error');
  setVoice('Transcribing locally...', 'busy');
  try {
    const u8 = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    const r = await unwrap(kestrel.voiceTranscribe({ audioBase64: btoa(bin), mime: entry.mime, final: true, openMic: false }));
    if (!r.ok) throw new Error(r.error);
    if (!r.text) return setVoice('No speech recognized.', 'idle');
    setVoice('"' + r.text + '" (' + r.wallMs + ' ms, local)', 'ok');
    await sendChat(r.text, { source: 'voice', final: true, openMic: false });
  } catch (err) { setVoice(err.message, 'error'); }
}
$('ptt').addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); startVoice(); } });
['pointerup', 'pointercancel'].forEach((ev) => $('ptt').addEventListener(ev, () => { if (voiceRec) stopVoice(false); }));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && voiceRec) stopVoice(true); });
kestrel.on('voice:toggle', () => { if (voiceRec) stopVoice(false); else startVoice(); });

// --- tasks ---
async function loadTasks() {
  try {
    const rows = await unwrap(kestrel.tasksList());
    $('task-list').replaceChildren(...(rows.length ? rows.map((t) => liRow(
      t.title,
      '[' + t.status + '] ' + t.current_step + '/' + t.stepCount,
      [
        btn('Run', async () => { await unwrap(kestrel.tasksRun(t.id)); loadTasks(); }, 'primary'),
        btn('Pause', async () => { await unwrap(kestrel.tasksPause(t.id)); loadTasks(); }),
        btn('Cancel', async () => { await unwrap(kestrel.tasksCancel(t.id)); loadTasks(); }),
        btn('Delete', async () => { await unwrap(kestrel.tasksDelete(t.id)); loadTasks(); }, 'danger-btn')
      ]
    )) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No tasks yet.' })]));
  } catch (err) { say('task-status', 'Failed to load tasks: ' + err.message); }
}
$('task-create').addEventListener('click', async () => {
  try {
    const title = $('task-title').value.trim();
    const steps = $('task-steps').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
      const idx = line.indexOf(':');
      const kind = idx > 0 ? line.slice(0, idx).trim().toLowerCase() : 'note';
      const val = idx > 0 ? line.slice(idx + 1).trim() : line;
      if (kind === 'wait') return { kind: 'wait', label: 'Wait ' + val + ' ms', payload: { ms: Number(val) || 500 } };
      if (kind === 'ask') return { kind: 'ask', label: val, payload: { prompt: val } };
      if (kind === 'copy') return { kind: 'copy', label: 'Copy text', payload: { text: val } };
      if (kind === 'open_url') return { kind: 'open_url', label: 'Open ' + val, payload: { url: val } };
      if (kind === 'open_app') return { kind: 'open_app', label: 'Open ' + val, payload: { app: val } };
      return { kind: 'note', label: val, payload: { text: val } };
    });
    await unwrap(kestrel.tasksCreate({ title, steps }));
    $('task-title').value = ''; $('task-steps').value = '';
    say('task-status', 'Task created.');
    loadTasks();
  } catch (err) { say('task-status', err.message); }
});
$('refresh-tasks').addEventListener('click', loadTasks);
kestrel.on('task:event', () => { if ($('view-tasks').classList.contains('active')) loadTasks(); });

// --- workflows ---
let lastRunId = null;
function stepsToText(steps) {
  return (steps || []).map((s) => s.op === 'open' ? 'open ' + s.target : s.op === 'wait' ? 'wait ' + s.ms : s.op === 'copy' ? 'copy ' + s.text : s.op === 'ask' ? 'ask ' + s.prompt : s.op === 'expect' ? 'expect ' + s.kind + (s.contains ? ' ' + s.contains : '') : s.op).join('\n');
}
function textToSteps(text) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    let m;
    if ((m = /^open\s+(.+)$/i.exec(line))) return { op: 'open', target: m[1] };
    if ((m = /^wait\s+(\d+)$/i.exec(line))) return { op: 'wait', ms: Number(m[1]) };
    if (/^screenshot$/i.test(line)) return { op: 'screenshot' };
    if ((m = /^copy\s+([\s\S]+)$/i.exec(line))) return { op: 'copy', text: m[1] };
    if ((m = /^ask\s+([\s\S]+)$/i.exec(line))) return { op: 'ask', prompt: m[1] };
    if (/^expect\s+result$/i.test(line)) return { op: 'expect', kind: 'result' };
    if (/^expect\s+file$/i.test(line)) return { op: 'expect', kind: 'file' };
    if ((m = /^expect\s+clipboard\s+([\s\S]+)$/i.exec(line))) return { op: 'expect', kind: 'clipboard', contains: m[1] };
    throw new Error('Unknown step: ' + line);
  });
}
async function loadWorkflows() {
  try {
    const list = await unwrap(kestrel.workflowsList());
    $('workflow-list').replaceChildren(...list.map((w) => liRow(w.name, w.steps.length + ' steps', [
      btn('Edit', () => { $('wf-id').value = w.id; $('wf-name').value = w.name; $('wf-desc').value = w.description || ''; $('wf-steps').value = stepsToText(w.steps); }),
      btn('Delete', async () => { await unwrap(kestrel.workflowsDelete(w.id)); loadWorkflows(); }, 'danger-btn')
    ])));
    $('wf-run-select').replaceChildren(...list.map((w) => Object.assign(document.createElement('option'), { value: w.id, textContent: w.name })));
  } catch (err) { say('wf-status', 'Failed to load workflows: ' + err.message); }
}
$('wf-save').addEventListener('click', async () => {
  try {
    const saved = await unwrap(kestrel.workflowsSave({ id: $('wf-id').value || undefined, name: $('wf-name').value.trim(), description: $('wf-desc').value.trim(), steps: textToSteps($('wf-steps').value) }));
    $('wf-id').value = saved.id; say('wf-status', 'Saved "' + saved.name + '".'); loadWorkflows();
  } catch (err) { say('wf-status', err.message); }
});
$('wf-run').addEventListener('click', async () => {
  const id = $('wf-run-select').value;
  if (!id) return say('wf-run-status', 'Save a workflow first.');
  let inputs = {};
  if ($('wf-inputs').value.trim()) { try { inputs = JSON.parse($('wf-inputs').value.trim()); } catch { return say('wf-run-status', 'Inputs must be valid JSON.'); } }
  $('wf-log').replaceChildren();
  const r = await unwrap(kestrel.workflowsRun({ id, inputs }));
  lastRunId = r.runId;
  say('wf-run-status', r.ok ? 'Completed (' + r.results.length + ' steps).' : (r.error || 'Stopped.'));
});
$('wf-resume').addEventListener('click', async () => {
  if (!lastRunId) return say('wf-run-status', 'No previous run.');
  const r = await unwrap(kestrel.workflowsResume(lastRunId));
  say('wf-run-status', r.ok ? 'Completed.' : (r.error || 'Stopped.'));
});
$('wf-cancel').addEventListener('click', () => kestrel.workflowsCancel());
kestrel.on('workflow:event', (e) => {
  if (!e) return;
  const li = document.createElement('li');
  li.textContent = e.type + (e.index !== undefined ? ' step ' + (e.index + 1) : '') + (e.error ? ': ' + e.error : '');
  $('wf-log').prepend(li);
});

// --- reminders (BUG-014 inline error handling) ---
async function loadReminders() {
  try {
    const rows = await unwrap(kestrel.remindersList());
    $('reminder-list').replaceChildren(...(rows.length ? rows.map((r) => liRow(
      r.text,
      new Date(r.fire_at).toLocaleString() + (r.recurrence ? ' (' + r.recurrence + ')' : '') + (r.fired ? ' - done' : ''),
      [
        ...(r.fired ? [] : [btn('Snooze 10m', async () => { await unwrap(kestrel.remindersSnooze(r.id, 10)); loadReminders(); })]),
        btn('Remove', async () => { await unwrap(kestrel.remindersRemove(r.id)); loadReminders(); })
      ]
    )) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No reminders.' })]));
  } catch (err) {
    say('reminder-status', 'Failed to load reminders: ' + err.message);
  }
}
$('reminder-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await unwrap(kestrel.remindersAdd({ text: $('reminder-text').value.trim() })); $('reminder-text').value = ''; say('reminder-status', 'Added.'); loadReminders(); }
  catch (err) { say('reminder-status', err.message); }
});

// --- memory (BUG-014 inline error handling) ---
async function loadMemory() {
  try {
    const rows = await unwrap(kestrel.memoryList({}));
    $('memory-list').replaceChildren(...(rows.length ? rows.map((f) => liRow(
      f.key + ': ' + f.value,
      (f.sensitive ? 'sensitive ' : '') + (f.sources || []).join(', '),
      [btn('Forget', async () => { await unwrap(kestrel.memoryRemove(f.id)); loadMemory(); })]
    )) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No saved facts.' })]));
  } catch (err) {
    $('memory-list').replaceChildren(Object.assign(document.createElement('li'), { className: 'muted', textContent: 'Failed to load memory: ' + err.message }));
  }
}
$('memory-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await unwrap(kestrel.memoryAdd({ key: $('memory-key').value.trim(), value: $('memory-value').value.trim(), sensitive: $('memory-sensitive').checked, source: 'typed' }));
    $('memory-key').value = ''; $('memory-value').value = ''; $('memory-sensitive').checked = false;
    loadMemory();
  } catch (err) { say('chat-status', err.message); }
});
// --- memory clear with error notice when cancelled ---
$('memory-clear').addEventListener('click', async () => {
  try { await unwrap(kestrel.memoryClear()); loadMemory(); }
  catch (err) { say('chat-status', err.message); }
});

// --- recall vault ---
async function loadRecall() {
  const st = await unwrap(kestrel.recallStats());
  const rows = await unwrap(kestrel.recallList());
  say('recall-stats', st.sources + ' sources, ' + st.chunks + ' chunks' + (st.topics.length ? ' | Topics: ' + st.topics.slice(0, 8).join(', ') : ''));
  $('recall-list').replaceChildren(...(rows.length ? rows.map((s) => liRow(
    s.title,
    s.kind + ' - ' + s.chunkCount + ' chunks',
    [btn('Forget', async () => { await unwrap(kestrel.recallForget(s.id)); loadRecall(); }, 'danger-btn')]
  )) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'Import a file to build your local vault.' })]));
}
$('recall-pick').addEventListener('click', async () => {
  try { const r = await unwrap(kestrel.recallPick()); if (r) { say('recall-answer', 'Indexed ' + r.title + ' (' + r.chunks + ' chunks).'); loadRecall(); } }
  catch (err) { say('recall-answer', err.message); }
});
$('recall-search-btn').addEventListener('click', async () => {
  try {
    const hits = await unwrap(kestrel.recallSearch({ query: $('recall-query').value.trim() }));
    $('recall-answer').textContent = hits.length ? hits.map((h, i) => '[' + (i + 1) + '] ' + h.title + ': ' + h.text.slice(0, 200)).join('\n\n') : 'No matching passages.';
  } catch (err) { say('recall-answer', err.message); }
});
$('recall-ask-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  say('recall-answer', 'Searching vault and answering...');
  try {
    const r = await unwrap(kestrel.recallAsk({ question: $('recall-query').value.trim() }));
    $('recall-answer').textContent = r.answer + (r.citations.length ? '\n\nSources: ' + r.citations.map((c) => '[' + c.index + '] ' + c.title).join(', ') : '');
  } catch (err) { say('recall-answer', err.message); }
});

// --- folders ---
async function loadFolders() {
  const d = await unwrap(kestrel.foldersList());
  say('folder-stats', d.stats.folders + ' folders, ' + d.stats.files + ' files, ' + d.stats.chars + ' chars');
  $('folder-list').replaceChildren(...(d.folders.length ? d.folders.map((f) => liRow(
    f.path,
    f.files + ' files' + (f.enabled ? '' : ' (off)'),
    [
      btn(f.enabled ? 'Disable' : 'Enable', async () => { await unwrap(kestrel.foldersToggle(f.id, !f.enabled)); loadFolders(); }),
      btn('Reindex', async () => { await unwrap(kestrel.foldersReindex(f.id)); loadFolders(); }),
      btn('Remove', async () => { await unwrap(kestrel.foldersRemove(f.id)); loadFolders(); }, 'danger-btn')
    ]
  )) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No folders indexed.' })]));
}
$('folder-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await unwrap(kestrel.foldersAdd($('folder-path').value.trim())); $('folder-path').value = ''; say('folder-status', 'Indexed.'); loadFolders(); }
  catch (err) { say('folder-status', err.message); }
});
$('folder-pick').addEventListener('click', async () => { const r = await kestrel.foldersPick(); if (r && r.ok && r.data) loadFolders(); });
$('folder-search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await unwrap(kestrel.foldersSearch({ query: $('folder-search').value.trim() }));
    say('folder-search-status', r.total + ' matches');
    $('folder-results').replaceChildren(...r.results.map((x) => liRow(x.folder + '/' + x.rel + ':' + x.line, x.snippet)));
  } catch (err) { say('folder-search-status', err.message); }
});
$('refresh-folders').addEventListener('click', loadFolders);

// --- daily: morning plan, focus, routines, diary ---
async function loadDaily() {
  const plan = await unwrap(kestrel.morningPlan());
  $('morning-plan-text').textContent = plan.text;
  const f = await unwrap(kestrel.focusStatus());
  say('focus-status', f.active ? ('Active: ' + f.goal + ' (' + Math.ceil(f.remainingMs / 60000) + 'm left, ' + f.nudges + ' nudges)') : 'Not active.');
  $('focus-rules').replaceChildren(...(f.rules || []).map((r) => liRow(r.label || r.pattern, r.pattern, [btn('Remove', async () => { await unwrap(kestrel.focusRemoveRule(r.id)); loadDaily(); })])));
  const wfs = await unwrap(kestrel.workflowsList());
  $('routine-wf').replaceChildren(...wfs.map((w) => Object.assign(document.createElement('option'), { value: w.id, textContent: w.name })));
  const rts = await unwrap(kestrel.routinesList());
  $('routine-list').replaceChildren(...rts.map((r) => liRow(r.name, r.timeHm + ' ' + r.scheduleType + (r.enabled ? '' : ' (off)'), [
    btn(r.enabled ? 'Pause' : 'Enable', async () => { await unwrap(kestrel.routinesToggle(r.id, !r.enabled)); loadDaily(); }),
    btn('Remove', async () => { await unwrap(kestrel.routinesRemove(r.id)); loadDaily(); })
  ])));
  const entries = await unwrap(kestrel.diaryList());
  $('diary-list').replaceChildren(...entries.map((d) => liRow(d.date + (d.mood ? ' (' + d.mood + ')' : ''), d.content.slice(0, 90), [btn('Load', () => { $('diary-text').value = d.content; $('diary-mood').value = d.mood || ''; })])));
}
$('refresh-daily').addEventListener('click', loadDaily);
$('focus-start').addEventListener('click', async () => { await unwrap(kestrel.focusStart({ goal: $('focus-goal').value.trim() || 'Deep work', minutes: Number($('focus-mins').value) || 25 })); loadDaily(); });
$('focus-stop').addEventListener('click', async () => { await unwrap(kestrel.focusStop(false)); loadDaily(); });
$('focus-add-rule').addEventListener('click', async () => { if ($('focus-rule').value.trim()) { await unwrap(kestrel.focusAddRule($('focus-rule').value.trim())); $('focus-rule').value = ''; loadDaily(); } });
$('routine-add').addEventListener('click', async () => {
  try { await unwrap(kestrel.routinesAdd({ name: $('routine-name').value.trim(), workflowId: $('routine-wf').value, timeHm: $('routine-time').value.trim(), scheduleType: $('routine-type').value })); $('routine-name').value = ''; loadDaily(); }
  catch (err) { say('diary-status', err.message); }
});
$('diary-draft').addEventListener('click', async () => { const d = await unwrap(kestrel.diaryDraft()); $('diary-text').value = d.draft; });
$('diary-save').addEventListener('click', async () => {
  try { await unwrap(kestrel.diarySave({ content: $('diary-text').value, mood: $('diary-mood').value.trim() })); say('diary-status', 'Saved.'); loadDaily(); }
  catch (err) { say('diary-status', err.message); }
});

// --- coach ---
let coachPromptList = [];
async function loadCoach() {
  try {
    coachPromptList = await unwrap(kestrel.coachPrompts());
    $('coach-prompt').replaceChildren(...coachPromptList.map((p) => Object.assign(document.createElement('option'), { value: p.id, textContent: p.title })));
    if (coachPromptList[0]) say('coach-prompt-desc', coachPromptList[0].prompt);
    const tr = await unwrap(kestrel.coachTrend());
    say('coach-trend', tr.count ? ('Sessions: ' + tr.count + ' | Avg score: ' + tr.avgScore + '/100 | Avg WPM: ' + tr.avgWpm + ' | Total fillers: ' + tr.totalFillers) : 'No practice sessions yet.');
    const hist = await unwrap(kestrel.coachHistory());
    $('coach-history').replaceChildren(...hist.map((h) => liRow('Score ' + h.clarityScore + '/100 (' + h.wordCount + ' words, ' + h.fillerCount + ' fillers)', h.feedback.slice(0, 120))));
  } catch (err) { say('coach-trend', 'Coach error: ' + err.message); }
}
$('coach-prompt').addEventListener('change', () => {
  const p = coachPromptList.find((x) => x.id === $('coach-prompt').value);
  say('coach-prompt-desc', p ? p.prompt : '');
});
$('coach-submit').addEventListener('click', async () => {
  try {
    const r = await unwrap(kestrel.coachSubmit({ promptId: $('coach-prompt').value, transcript: $('coach-transcript').value, useAi: $('coach-use-ai').checked }));
    say('coach-result', 'Score: ' + r.clarityScore + '/100 | ' + r.feedback);
    $('coach-transcript').value = '';
    loadCoach();
  } catch (err) { say('coach-result', err.message); }
});
$('refresh-coach').addEventListener('click', loadCoach);

// --- saved, map, overview, feedback, activity ---
let savedTab = 'history';
document.querySelectorAll('[data-saved]').forEach((b) => b.addEventListener('click', () => {
  savedTab = b.dataset.saved;
  document.querySelectorAll('[data-saved]').forEach((x) => x.classList.toggle('active', x.dataset.saved === savedTab));
  document.querySelectorAll('.saved-pane').forEach((p) => p.classList.toggle('active', p.id === 'saved-' + savedTab));
  loadSaved();
}));
async function loadSaved() {
  try {
    if (savedTab === 'history') {
      const ss = await unwrap(kestrel.sessionsList());
      $('saved-session').replaceChildren(...ss.map((s) => Object.assign(document.createElement('option'), { value: s.id, textContent: '#' + s.id + ' ' + String(s.started_at || '').slice(0, 16) })));
    } else if (savedTab === 'keeps' || savedTab === 'notes') {
      const rows = (await unwrap(kestrel.memoryList({}))).filter((f) => savedTab === 'notes' ? /^note\s/i.test(f.key) : true);
      $(savedTab === 'notes' ? 'saved-notes-list' : 'saved-keeps-list').replaceChildren(...rows.map((f) => liRow(f.key + ': ' + f.value, '')));
    } else if (savedTab === 'routines') {
      const rows = await unwrap(kestrel.workflowsList());
      $('saved-routines-list').replaceChildren(...rows.map((w) => liRow(w.name, w.steps.length + ' steps')));
    } else {
      const rows = await unwrap(kestrel.activityList());
      $('saved-activity-list').replaceChildren(...rows.slice(0, 50).map((a) => liRow(a.action_type + ' - ' + a.summary, a.created_at)));
    }
  } catch (err) {
    $('saved-transcript').replaceChildren(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Load error: ' + err.message }));
  }
}
$('saved-open').addEventListener('click', async () => {
  const id = $('saved-session').value;
  if (!id) return;
  const rows = await unwrap(kestrel.sessionsMessages(Number(id)));
  $('saved-transcript').replaceChildren(...rows.map((m) => Object.assign(document.createElement('div'), { className: 'msg ' + (m.channel === 'user' ? 'user' : 'assistant'), textContent: m.text })));
});
$('refresh-saved').addEventListener('click', loadSaved);

let mapState = { nodes: [], edges: [], zoom: 1 };
let mapPositions = {};
function drawMap() {
  $('map-world').style.transform = 'scale(' + mapState.zoom + ')';
  $('map-zoom-label').textContent = Math.round(mapState.zoom * 100) + '%';
  const svg = $('map-edges');
  svg.replaceChildren();
  const byId = Object.fromEntries(mapState.nodes.map((n) => [n.id, n]));
  for (const e of mapState.edges) {
    const a = byId[e.from], b = byId[e.to];
    if (!a || !b) continue;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', a.x); line.setAttribute('y1', a.y); line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
    line.setAttribute('stroke', e.kind === 'related' ? '#2dd4bf' : '#223230');
    line.setAttribute('stroke-width', e.kind === 'related' ? '1.6' : '1');
    svg.appendChild(line);
  }
  const box = $('map-nodes');
  box.replaceChildren();
  for (const n of mapState.nodes) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'map-node type-' + n.type;
    el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
    const st = document.createElement('strong'); st.textContent = n.label;
    const sm = document.createElement('small'); sm.textContent = n.sub || n.type;
    el.append(st, sm);
    let drag = null;
    el.addEventListener('pointerdown', (ev) => { drag = { x: ev.clientX, y: ev.clientY, ox: n.x, oy: n.y, moved: false }; el.setPointerCapture(ev.pointerId); });
    el.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const dx = (ev.clientX - drag.x) / mapState.zoom, dy = (ev.clientY - drag.y) / mapState.zoom;
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
      n.x = Math.round(drag.ox + dx); n.y = Math.round(drag.oy + dy); drawMap();
    });
    el.addEventListener('pointerup', async () => {
      if (!drag) return;
      const moved = drag.moved; drag = null;
      if (moved) { mapPositions[n.id] = { x: n.x, y: n.y }; await kestrel.mapSet('positions', mapPositions); }
      else show(n.view || 'chat');
    });
    box.appendChild(el);
  }
}
async function loadMap() {
  try {
    const g = await unwrap(kestrel.mapGet());
    mapState = { nodes: g.nodes || [], edges: g.edges || [], zoom: Number(g.zoom) || 1 };
    mapPositions = Object.fromEntries(mapState.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    drawMap();
    say('map-status', mapState.nodes.length + ' nodes on this computer.');
  } catch (err) { say('map-status', 'Map error: ' + err.message); }
}
$('map-zoom-in').addEventListener('click', () => { mapState.zoom = Math.min(2.5, Math.round((mapState.zoom + 0.15) * 100) / 100); drawMap(); kestrel.mapSet('zoom', mapState.zoom); });
$('map-zoom-out').addEventListener('click', () => { mapState.zoom = Math.max(0.4, Math.round((mapState.zoom - 0.15) * 100) / 100); drawMap(); kestrel.mapSet('zoom', mapState.zoom); });
$('map-fit').addEventListener('click', () => { mapState.zoom = 1; drawMap(); kestrel.mapSet('zoom', 1); });
$('refresh-map').addEventListener('click', loadMap);

async function loadOverview() {
  try {
    const st = await unwrap(kestrel.overviewStats());
    const cards = [['Sessions', st.sessions], ['Messages', st.asks], ['Replies', st.replies], ['Active days', st.activeDays + '/7'], ['AI requests', st.usage.requests], ['Est. cost', '$' + Number(st.usage.costUsd || 0).toFixed(4)]];
    $('overview-stats').replaceChildren(...cards.map(([l, v]) => {
      const c = document.createElement('div'); c.className = 'card stat';
      const sv = document.createElement('strong'); sv.textContent = String(v);
      const sl = document.createElement('span'); sl.className = 'muted'; sl.textContent = l;
      c.append(sv, sl); return c;
    }));
    const max = Math.max(1, ...st.week.map((d) => d.asks));
    $('overview-week').replaceChildren(...st.week.map((d) => {
      const r = document.createElement('div'); r.className = 'week-row';
      const lab = document.createElement('span'); lab.textContent = d.label + ' ' + d.date.slice(5);
      const bar = document.createElement('span'); bar.className = 'week-bar';
      const i = document.createElement('i'); i.style.width = Math.round((d.asks / max) * 100) + '%'; bar.appendChild(i);
      const n = document.createElement('span'); n.className = 'muted'; n.textContent = d.asks + ' asks';
      r.append(lab, bar, n); return r;
    }));
    $('overview-kept').replaceChildren(...st.kept.map((k) => liRow(k.label, String(k.value))));
  } catch (err) { say('overview-status', 'Overview error: ' + err.message); }
}
$('overview-refresh').addEventListener('click', loadOverview);
$('overview-copy').addEventListener('click', async () => { await unwrap(kestrel.overviewCopy({})); say('overview-status', 'Copied weekly summary.'); });

async function loadActivity() {
  try {
    const rows = await unwrap(kestrel.activityList());
    $('activity-list').replaceChildren(...(rows.length ? rows.map((a) => liRow(a.action_type + ' - ' + a.summary, a.created_at)) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No activity recorded yet.' })]));
  } catch (err) {
    $('activity-list').replaceChildren(Object.assign(document.createElement('li'), { className: 'muted', textContent: 'Activity error: ' + err.message }));
  }
}
$('refresh-activity').addEventListener('click', loadActivity);

async function loadFeedback() {
  const rows = await unwrap(kestrel.feedbackList());
  $('feedback-list').replaceChildren(...(rows.length ? rows.map((n) => liRow(n.text, new Date(n.at).toLocaleString(), [
    btn('Copy', () => kestrel.copyText(n.text)),
    btn('Delete', async () => { await unwrap(kestrel.feedbackRemove(n.id)); loadFeedback(); })
  ])) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No notes saved.' })]));
}
$('feedback-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { const r = await unwrap(kestrel.feedbackSend({ text: $('feedback-text').value })); $('feedback-text').value = ''; say('feedback-status', r.message); loadFeedback(); }
  catch (err) { say('feedback-status', err.message); }
});
$('refresh-feedback').addEventListener('click', loadFeedback);

// --- settings & providers ---
let CATALOG = [];
async function loadCatalog() {
  CATALOG = await unwrap(kestrel.providersCatalog());
  for (const id of ['provider', 'pv-provider']) {
    $(id).replaceChildren(...CATALOG.map((p) => Object.assign(document.createElement('option'), { value: p.id, textContent: p.label })));
  }
  $('m-manual-provider').replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: '(active provider)' }), ...CATALOG.map((p) => Object.assign(document.createElement('option'), { value: p.id, textContent: p.label })));
}
function providerSpec(id) {
  return CATALOG.find((p) => p.id === id) || null;
}
function formatCtx(ctx) {
  const n = Number(ctx) || 0;
  if (n >= 1000000) return Math.round(n / 100000) / 10 + 'M ctx';
  if (n >= 1000) return Math.round(n / 1000) + 'k ctx';
  return n ? n + ' ctx' : '';
}
const pvSavedMeta = {};
function updateKeyHint(id) {
  const spec = providerSpec(id);
  const p = pvSavedMeta[id] || null;
  const draft = $('pv-key') ? $('pv-key').value.trim() : '';
  const hint = $('pv-keyhint');
  if (!hint) return;
  if (draft) {
    hint.textContent = p && p.hasKey ? 'unsaved replacement (replaces ' + p.keyHint + ')' : 'unsaved draft';
  } else if (p && p.hasKey) {
    hint.textContent = 'saved ' + p.keyHint;
  } else if (spec && !spec.requiresKey) {
    hint.textContent = 'optional';
  } else {
    hint.textContent = 'no key';
  }
}
function renderDiscoveredModels(models) {
  const list = Array.isArray(models) ? models : [];
  $('pv-models-list').replaceChildren(...list.slice(0, 40).map((m) => {
    const parts = [];
    if (m.recommended) parts.push(m.selectionReason === 'budget-capped' ? 'Recommended (budget-capped)' : 'Recommended');
    else if (m.selectionReason === 'fallback') parts.push('fallback');
    if (m.capabilities && m.capabilities.quality) parts.push('q' + m.capabilities.quality);
    const ctx = formatCtx(m.contextWindow || (m.capabilities && m.capabilities.context));
    if (ctx) parts.push(ctx);
    return liRow(m.id, parts.join(' · '), [
      btn('Use', () => { $('pv-model').value = m.id; say('pv-status', 'Selected ' + m.id + '. Click Validate and save.'); })
    ]);
  }));
}
function fillProviderEditor({ preserveStatus = false } = {}) {
  const id = $('pv-provider').value;
  const spec = providerSpec(id);
  const showBase = id === 'freellmapi' || id === 'custom';
  if ($('pv-base-row')) $('pv-base-row').classList.toggle('hidden', !showBase);
  if ($('pv-base-label')) $('pv-base-label').textContent = id === 'freellmapi' ? 'Base URL (FreeLLMAPI)' : 'Base URL (Custom)';
  if ($('pv-base')) {
    $('pv-base').placeholder = id === 'freellmapi'
      ? 'http://localhost:3001/v1 or http://127.0.0.1:31415/v1'
      : 'https://your-host.example/v1';
    $('pv-base').disabled = !showBase;
  }
  if ($('pv-key')) $('pv-key').placeholder = (spec && !spec.requiresKey) ? 'Optional for this provider' : 'Paste key (blank keeps saved key)';
  if (!preserveStatus) {
    $('pv-models-list').replaceChildren();
    say('pv-status', '');
    hidePvRecovery();
  }
  updateKeyHint(id);
  kestrel.settingsGet().then((r) => {
    if (!r.ok) return;
    const p = (r.data.providers || {})[id];
    pvSavedMeta[id] = p || null;
    updateKeyHint(id);
    if ($('pv-provider').value !== id) return;
    $('pv-model').value = p ? (p.model || '') : '';
    $('pv-base').value = (showBase && p) ? (p.baseUrl || '') : '';
    if ($('pv-expires')) $('pv-expires').value = p && p.expiresAt ? String(p.expiresAt).slice(0, 10) : '';
    $('pv-enabled').checked = p ? p.enabled !== false : true;
  });
}
if ($('pv-key')) {
  $('pv-key').addEventListener('input', () => updateKeyHint($('pv-provider').value));
}
$('pv-provider').addEventListener('change', () => {
  $('pv-key').value = '';
  $('pv-extra').value = '';
  fillProviderEditor();
});
function pvPayload() {
  const id = $('pv-provider').value;
  const showBase = id === 'freellmapi' || id === 'custom';
  const p = {
    provider: id,
    baseUrl: showBase ? $('pv-base').value.trim() : '',
    model: $('pv-model').value.trim(),
    enabled: $('pv-enabled').checked
  };
  if ($('pv-expires')) p.expiresAt = $('pv-expires').value.trim();
  if ($('pv-key').value.trim()) p.apiKey = $('pv-key').value.trim();
  const extras = $('pv-extra').value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (extras.length) p.extraKeys = extras;
  return p;
}
let lastFasterModel = '';
function hidePvRecovery() {
  if ($('pv-recovery-row')) $('pv-recovery-row').classList.add('hidden');
  if ($('pv-save-unverified')) $('pv-save-unverified').classList.add('hidden');
  if ($('pv-try-faster')) $('pv-try-faster').classList.add('hidden');
  lastFasterModel = '';
}
function showPvRecovery({ canRetry = true, canSaveUnverified = false, fasterModel = '' } = {}) {
  if (!$('pv-recovery-row')) return;
  $('pv-recovery-row').classList.remove('hidden');
  if ($('pv-retry')) $('pv-retry').classList.toggle('hidden', !canRetry);
  if ($('pv-save-unverified')) $('pv-save-unverified').classList.toggle('hidden', !canSaveUnverified);
  lastFasterModel = fasterModel || '';
  if ($('pv-try-faster')) {
    $('pv-try-faster').classList.toggle('hidden', !lastFasterModel);
    if (lastFasterModel) $('pv-try-faster').textContent = 'Try ' + lastFasterModel;
  }
}
if ($('pv-retry')) $('pv-retry').addEventListener('click', () => $('pv-validate').click());
if ($('pv-try-faster')) {
  $('pv-try-faster').addEventListener('click', () => {
    if (!lastFasterModel) return;
    $('pv-model').value = lastFasterModel;
    hidePvRecovery();
    $('pv-validate').click();
  });
}
if ($('pv-save-unverified')) {
  $('pv-save-unverified').addEventListener('click', async () => {
    try {
      const payload = pvPayload();
      await unwrap(kestrel.providersSave({ ...payload, enabled: true, makeActive: true, allowUnverified: true }));
      $('pv-key').value = ''; $('pv-extra').value = '';
      hidePvRecovery();
      say('pv-status', 'Saved as Unverified. Ready to use — Kestrel will mark it verified on the first successful reply.');
      await loadProviderView();
      fillProviderEditor({ preserveStatus: true });
    } catch (err) { say('pv-status', err.message); }
  });
}

$('pv-validate').addEventListener('click', async () => {
  hidePvRecovery();
  say('pv-status', 'Listing models and running light probe...');
  try {
    const payload = pvPayload();
    if ((payload.provider === 'freellmapi' || payload.provider === 'custom') && !payload.baseUrl) {
      return say('pv-status', 'Enter the Base URL (e.g. ' + (payload.provider === 'freellmapi' ? 'http://localhost:3001/v1' : 'https://your-host.example/v1') + ') before validating.');
    }
    const r = await unwrap(kestrel.providersValidate(payload));
    if (Array.isArray(r.models) && r.models.length) renderDiscoveredModels(r.models);
    if (!r.ok) {
      const elapsed = r.elapsedMs ? (' (' + (r.elapsedMs / 1000).toFixed(1) + 's)') : '';
      const stageLabel = r.stage === 'probe' ? 'generate' : (r.stage || 'config');
      const tip = r.kind === 'model_unavailable' && Array.isArray(r.models) && r.models.length
        ? ' Clear Preferred model to auto-pick, or click Use on one of the models below.'
        : (r.suggestedFasterModel ? (' A faster model is listed: ' + r.suggestedFasterModel + '.') : '');
      say('pv-status', r.kind + ' at ' + stageLabel + elapsed + ': ' + r.message + tip);
      showPvRecovery({
        canRetry: true,
        canSaveUnverified: !!r.canSaveUnverified || ['timeout', 'network', 'local_offline', 'provider_down'].includes(r.kind),
        fasterModel: r.suggestedFasterModel || ''
      });
      return;
    }
    const savePayload = { ...payload, enabled: true };
    if (!savePayload.model && r.model) {
      savePayload.model = r.model;
      $('pv-model').value = r.model;
    }
    await unwrap(kestrel.providersSave(savePayload));
    $('pv-key').value = ''; $('pv-extra').value = '';
    say('pv-status', r.message + (r.selectionReason ? ' [' + r.selectionReason + ']' : ''));
    await loadProviderView();
    fillProviderEditor({ preserveStatus: true });
  } catch (err) {
    say('pv-status', err.message);
    showPvRecovery({ canRetry: true, canSaveUnverified: false });
  }
});
$('pv-save').addEventListener('click', async () => {
  try {
    const payload = pvPayload();
    await unwrap(kestrel.providersSave(payload));
    $('pv-key').value = ''; $('pv-extra').value = '';
    say('pv-status', 'Saved.');
    await loadProviderView();
    fillProviderEditor({ preserveStatus: true });
  }
  catch (err) { say('pv-status', err.message); }
});
$('pv-models').addEventListener('click', async () => {
  say('pv-status', 'Fetching available models...');
  try {
    const payload = pvPayload();
    const r = await unwrap(kestrel.providersModels({ ...payload, force: true }));
    const rec = r.recommendedModel ? (' Recommended: ' + r.recommendedModel + ' [' + (r.selectionReason || 'auto-selected') + '].') : '';
    say('pv-status', r.models.length + ' chat model(s) discovered.' + rec);
    renderDiscoveredModels(r.models);
  } catch (err) { say('pv-status', err.message); }
});
$('pv-active').addEventListener('click', async () => {
  try { await unwrap(kestrel.providersSave({ provider: $('pv-provider').value, makeActive: true })); say('pv-status', 'Active provider updated.'); loadProviderView(); }
  catch (err) { say('pv-status', err.message); }
});
let revealClearTimer = null;
$('pv-reveal').addEventListener('click', async () => {
  if (revealClearTimer) { clearTimeout(revealClearTimer); revealClearTimer = null; }
  const r = await unwrap(kestrel.providersReveal({ provider: $('pv-provider').value }));
  if (!r.apiKey) return say('pv-status', 'No key saved.');
  say('pv-status', 'Saved key (auto-hides in 15s): ' + r.apiKey);
  revealClearTimer = setTimeout(() => {
    if ($('pv-status').textContent.includes(r.apiKey)) say('pv-status', 'Key hidden.');
    revealClearTimer = null;
  }, 15000);
});
$('pv-remove').addEventListener('click', async () => {
  const id = $('pv-provider').value;
  await unwrap(kestrel.providersRemove({ provider: id }));
  $('pv-key').value = '';
  $('pv-extra').value = '';
  pvSavedMeta[id] = null;
  say('pv-status', 'Removed.');
  await loadProviderView();
  fillProviderEditor({ preserveStatus: true });
});
$('save-mode').addEventListener('click', async () => {
  try {
    await unwrap(kestrel.settingsSet({
      provider: $('provider').value, modelMode: $('model-mode').value, smart: $('smart').checked,
      autoFallback: $('m-autofallback').checked, spendingLimitUsd: Number($('m-spend').value) || 0,
      quotaWarningPct: Number($('m-quota-warn').value) || 15, contextBudget: Number($('m-budget').value) || 6000,
      manualProvider: $('m-manual-provider').value, manualModel: $('m-manual-model').value.trim(),
      examMode: $('s-exam').checked, sensitiveGuard: $('s-sensitive').checked,
      uiLanguage: $('s-ui-lang') ? $('s-ui-lang').value : 'en',
      replyLanguage: $('s-reply-lang') ? $('s-reply-lang').value : 'auto',
      tts: { enabled: $('s-tts').checked }, autoExtractMemory: $('s-auto-mem').checked
    }));
    await unwrap(kestrel.autostartSet($('s-autostart').checked));
    say('mode-status', tr('settings.saved', 'Saved.'));
    loadProviderView();
  } catch (err) { say('mode-status', err.message); }
});
if ($('s-ui-lang')) {
  $('s-ui-lang').addEventListener('change', async () => {
    try {
      const next = $('s-ui-lang').value;
      await unwrap(kestrel.settingsSet({ uiLanguage: next }));
      const loc = await unwrap(kestrel.localeGet(next));
      applyLocale(loc.dict, loc.lang);
      say('lang-status', tr('settings.saved', 'Saved.'));
    } catch (err) { say('lang-status', err.message); }
  });
}
if ($('s-reply-lang')) {
  $('s-reply-lang').addEventListener('change', async () => {
    try {
      await unwrap(kestrel.settingsSet({ replyLanguage: $('s-reply-lang').value }));
      say('lang-status', tr('settings.saved', 'Saved.'));
    } catch (err) { say('lang-status', err.message); }
  });
}

async function loadProviderView() {
  const s = await unwrap(kestrel.settingsGet());
  $('provider').value = s.provider;
  $('model-mode').value = s.modelMode || 'auto';
  $('smart').checked = !!s.smart;
  $('m-autofallback').checked = s.autoFallback !== false;
  $('m-spend').value = s.spendingLimitUsd || 0;
  $('m-quota-warn').value = s.quotaWarningPct || 15;
  $('m-budget').value = s.contextBudget || 6000;
  $('m-manual-provider').value = s.manualProvider || '';
  $('m-manual-model').value = s.manualModel || '';
  $('s-exam').checked = !!s.examMode;
  $('exam-badge').classList.toggle('hidden', !s.examMode);
  $('s-sensitive').checked = s.sensitiveGuard !== false;
  $('s-tts').checked = !!(s.tts && s.tts.enabled);
  $('s-auto-mem').checked = !!s.autoExtractMemory;
  $('s-autostart').checked = !!s.autostart;
  if ($('s-ui-lang')) $('s-ui-lang').value = s.uiLanguage || 'en';
  if ($('s-reply-lang')) $('s-reply-lang').value = s.replyLanguage || 'auto';
  if (s.alwaysOn) {
    if ($('ao-enabled')) $('ao-enabled').checked = !!s.alwaysOn.enabled;
    if ($('ao-mute')) $('ao-mute').checked = !!s.alwaysOn.muted;
    if ($('ao-wake-words')) $('ao-wake-words').value = (s.alwaysOn.wakeWords || ['hey kestrel']).join(', ');
    if ($('mw-enabled')) $('mw-enabled').checked = !(s.alwaysOn.mouseWiggle && s.alwaysOn.mouseWiggle.enabled === false);
    if ($('mw-sensitivity')) {
      const sv = (s.alwaysOn.mouseWiggle && s.alwaysOn.mouseWiggle.sensitivity) || 5;
      $('mw-sensitivity').value = String(sv);
      if ($('mw-sens-val')) $('mw-sens-val').textContent = sv + ' / 10';
    }
    if ($('ao-greeting')) $('ao-greeting').value = s.alwaysOn.greeting || 'At your service, master.';
    if ($('ao-timeout')) $('ao-timeout').value = s.alwaysOn.followUpTimeoutSec || 30;
    if ($('ao-auto-spec')) $('ao-auto-spec').checked = s.alwaysOn.autoSpecialist !== false;
    if ($('ao-web-search')) $('ao-web-search').checked = s.alwaysOn.webSearchEnabled !== false;
  }
  if (s.voice) {
    if ($('v-enabled')) $('v-enabled').checked = s.voice.enabled !== false;
    if ($('v-ptt-enabled')) $('v-ptt-enabled').checked = s.voice.pttEnabled !== false;
    if ($('v-resident')) $('v-resident').checked = s.voice.resident !== false;
    if ($('v-model')) $('v-model').value = s.voice.model || 'tiny';
    if ($('v-lang')) $('v-lang').value = s.voice.language || 'auto';
    if ($('v-python')) $('v-python').value = s.voice.python || '';
    if ($('v-model-dir')) $('v-model-dir').value = s.voice.modelDir || '';
    if ($('v-realtime-provider')) $('v-realtime-provider').value = s.voice.realtimeProvider || 'auto';
    if ($('v-realtime-auto')) $('v-realtime-auto').checked = !!s.voice.realtimeAutoConnect;
    if ($('ptt')) $('ptt').classList.toggle('hidden', s.voice.enabled === false || s.voice.pttEnabled === false);
  }
  if ($('v-tts-enabled')) $('v-tts-enabled').checked = !!(s.tts && s.tts.enabled);
  if ($('tts-rate')) {
    const rate = (s.tts && s.tts.rate) || 1.0;
    $('tts-rate').value = String(rate);
    if ($('tts-rate-val')) $('tts-rate-val').textContent = Number(rate).toFixed(1) + 'x';
  }
  if ($('tts-voice') && s.tts && s.tts.voice) $('tts-voice').value = s.tts.voice;
  setActiveGuideStyleUI(s.guideStyle === 'stick' ? 'stick' : 'rope');
  const info = await unwrap(kestrel.providersList());
  const ready = info.some((p) => p.healthy);
  $('ai-state').textContent = ready ? ('AI ready: ' + info.filter((p) => p.healthy).map((p) => p.id).join(', ')) : 'No ready provider';
  $('ai-state').className = 'badge ' + (ready ? 'on' : 'off');
  const entries = Object.entries(s.providers || {});
  $('pv-list').replaceChildren(...(entries.length ? entries.map(([id, p]) => {
    const st = (s.providerStatus || {})[id];
    const badge = st && st.verificationState === 'unverified' ? 'Unverified' : (st && st.inferenceVerified ? 'Verified' : (p.hasKey ? 'Saved' : 'No key'));
    return liRow(id + (id === s.provider ? ' (active)' : ''), (p.model || 'auto') + ' | ' + badge + ' | ' + (p.hasKey ? p.keyHint : 'no key'));
  }) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No providers configured.' })]));
}

async function loadDiagnostics(force) {
  const voiceJob = (async () => {
    try {
      const [v, ttsSt] = await Promise.all([unwrap(kestrel.voiceStatus()), unwrap(kestrel.ttsStatus())]);
      const keyInfo = !v.enabled || !v.pttEnabled ? 'Off' : !v.registered ? 'Unavailable (shortcut in use)'
        : v.shortcut === v.preferredShortcut ? v.shortcut : v.shortcut + ' (preferred shortcut unavailable)';
      if ($('v-ptt-key')) $('v-ptt-key').textContent = keyInfo;
      if ($('v-dictate-key')) $('v-dictate-key').textContent = v.dictationKey || 'Off or unavailable';
      if ($('v-stop-key')) $('v-stop-key').textContent = v.panicShortcut || 'Unavailable. Use Stop in Kestrel.';
      const vMsg = v.available
        ? ('STT ready: ' + v.engine + ' ' + v.model + (v.model === 'tiny' ? ' [default, pinned]' : ' [custom]') + ' (' + v.language + (v.workerRunning ? ', warm' : '') + (', PTT ' + keyInfo) + ') - benchmark: tiny avg 1583ms/16.4% WER vs base 2371ms/16.8% WER')
        : ('STT: ' + v.note);
      const tMsg = ttsSt.available ? ('TTS ready: ' + ttsSt.engine) : ('TTS fallback: ' + (ttsSt.fallback || 'none'));
      say('voice-info', vMsg + ' | ' + tMsg);
      say('v-status-line', vMsg + ' | ' + tMsg);
      if ($('voice-info')) $('voice-info').setAttribute('data-kind', v.available ? 'ok' : 'warn');
    } catch (err) {
      say('voice-info', 'Voice status error: ' + err.message);
    }
  })();
  const dbJob = (async () => {
    try {
      const dbs = await unwrap(kestrel.dbStats());
      const notes = [];
      if (dbs.recoveredFrom) notes.push('RECOVERED FROM ' + dbs.recoveredFrom.toUpperCase());
      if (dbs.lastPersistError) notes.push('SAVE ERROR: ' + dbs.lastPersistError);
      if (dbs.sizeWarning) notes.push(dbs.sizeWarning);
      if (!dbs.backupExists) notes.push('no backup yet');
      say('db-info', 'Database schema v' + dbs.schemaVersion + ' | ' + Math.round(dbs.bytes / 1024) + ' KB | ' + dbs.sessions + ' sessions, ' + dbs.messages + ' messages' + (notes.length ? ' | ' + notes.join(' | ') : ''));
      if ($('db-info')) $('db-info').setAttribute('data-kind', dbs.lastPersistError ? 'error' : (dbs.recoveredFrom || dbs.sizeWarning ? 'warn' : 'ok'));
    } catch (err) {
      say('db-info', 'Database status error: ' + err.message);
    }
  })();
  const healthJob = (async () => {
    try {
      const h = await unwrap(kestrel.providersHealth({ force: !!force }));
      $('diag-health').replaceChildren(...(h.providers.length ? h.providers.map((p) => liRow(p.provider, p.label + (p.latencyMs ? ' (' + p.latencyMs + ' ms)' : ''))) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No health data yet.' })]));
    } catch (err) {
      $('diag-health').replaceChildren(Object.assign(document.createElement('li'), { className: 'muted', textContent: 'Health check error: ' + err.message }));
    }
  })();
  const usageJob = (async () => {
    try {
      const u = await unwrap(kestrel.usageSummary());
      $('diag-usage').replaceChildren(...Object.entries(u.byProvider).map(([id, x]) => liRow(id, x.requests + ' req | ' + x.inputTokens + '/' + x.outputTokens + ' tokens | $' + x.costUsd.toFixed(4))));
    } catch (err) {
      $('diag-usage').replaceChildren(Object.assign(document.createElement('li'), { className: 'muted', textContent: 'Usage summary error: ' + err.message }));
    }
  })();
  const keysJob = (async () => {
    try { renderKeyExpiry(await unwrap(kestrel.keysExpiryStatus())); }
    catch { /* ignored */ }
  })();
  await Promise.allSettled([voiceJob, dbJob, healthJob, usageJob, keysJob]);
}

let keyExpiryDismissedSig = '';
function renderKeyExpiry(report) {
  if (!report) return;
  const warnings = Array.isArray(report.warnings) ? report.warnings : [];
  const banner = $('key-expiry-banner');
  const sig = warnings.map((w) => w.id + ':' + w.status).join('|');
  if (banner) {
    if (!warnings.length || sig === keyExpiryDismissedSig) {
      banner.classList.add('hidden');
    } else {
      const hasCrit = warnings.some((w) => w.severity === 'critical');
      banner.classList.toggle('critical', hasCrit);
      banner.classList.remove('hidden');
      $('key-expiry-title').textContent = hasCrit
        ? ('Critical key alert (' + warnings.length + ')')
        : ('Key expiration warning (' + warnings.length + ')');
      const top = warnings[0];
      const extra = warnings.length > 1 ? (' (+' + (warnings.length - 1) + ' more)') : '';
      $('key-expiry-text').textContent = top.message + extra + ' - ' + top.rotateHint;
    }
  }
  const list = $('key-expiry-list');
  if (list) {
    const items = Array.isArray(report.items) ? report.items : [];
    list.replaceChildren(...(items.length ? items.map((it) => {
      const badge = document.createElement('span');
      badge.className = 'badge ' + it.status;
      badge.textContent = it.status.replace(/_/g, ' ');
      const sub = [it.maskedHint || 'none', it.expirySource !== 'none' ? ('source: ' + it.expirySource) : '', it.expiresAt ? ('exp: ' + it.expiresAt.slice(0, 10)) : '', it.rotateHint].filter(Boolean).join(' | ');
      const li = liRow(it.label + ' - ' + it.message, sub);
      li.prepend(badge);
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No keys or tokens configured yet.' })]));
  }
}
if ($('key-expiry-manage')) {
  $('key-expiry-manage').addEventListener('click', () => {
    show('settings');
    if ($('pv-provider')) $('pv-provider').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}
if ($('key-expiry-dismiss')) {
  $('key-expiry-dismiss').addEventListener('click', async () => {
    try {
      const r = await unwrap(kestrel.keysExpiryStatus());
      keyExpiryDismissedSig = (r.warnings || []).map((w) => w.id + ':' + w.status).join('|');
    } catch { /* ignore */ }
    if ($('key-expiry-banner')) $('key-expiry-banner').classList.add('hidden');
  });
}
if ($('rotate-hook-token')) {
  $('rotate-hook-token').addEventListener('click', async () => {
    try {
      const r = await unwrap(kestrel.keysRotateHookToken());
      if (r && r.report) renderKeyExpiry(r.report);
      notifyToast('Agent Watch hook token rotated (' + (r.maskedHint || '') + ').');
    } catch (err) {
      say('pv-status', 'Hook token rotation failed: ' + err.message);
    }
  });
}
kestrel.on('keys:expiry-report', (report) => {
  renderKeyExpiry(report);
});
$('diag-refresh').addEventListener('click', () => loadDiagnostics(true));
$('diag-hw').addEventListener('click', async () => {
  try {
    const hw = await unwrap(kestrel.hardwareInfo());
    say('diag-hw-out', hw.cpuCount + ' cores, ' + Math.round(hw.totalRamMb / 1024) + ' GB RAM, GPUs: ' + (hw.gpus.map((g) => g.name).join(', ') || 'none'));
  } catch (err) { say('diag-hw-out', err.message); }
});
$('diag-eval').addEventListener('click', async () => {
  say('diag-eval-out', 'Running local eval...');
  try { const r = await unwrap(kestrel.evalRun()); say('diag-eval-out', 'Passed ' + r.passed + '/' + r.total + ' (avg ' + r.avgLatencyMs + ' ms)'); }
  catch (err) { say('diag-eval-out', err.message); }
});
let voiceInstallBusy = false;
async function runVoiceInstall(statusId) {
  if (voiceInstallBusy) return;
  voiceInstallBusy = true;
  const btns = [$('voice-install'), $('v-install-btn')].filter(Boolean);
  const labels = btns.map((b) => b.textContent);
  btns.forEach((b, i) => { b.disabled = true; b.setAttribute('aria-busy', 'true'); b.textContent = 'Installing…'; });
  say(statusId, 'Downloading pinned speech model…');
  try {
    const r = await kestrel.voiceInstall();
    const ok = !!(r && r.ok && r.data && r.data.ok);
    say(statusId, ok ? 'Speech model installed.' : ('Install failed: ' + ((r && r.data && r.data.error) || (r && r.error) || 'unknown error')));
    if (ok) await loadDiagnostics(false);
  } catch (err) {
    say(statusId, 'Install failed: ' + err.message);
  } finally {
    voiceInstallBusy = false;
    btns.forEach((b, i) => { b.disabled = false; b.removeAttribute('aria-busy'); b.textContent = labels[i]; });
  }
}
kestrel.on('voice:install-done', (r) => {
  if (r && r.ok) {
    say('voice-info', 'Speech model installed in background.');
    say('v-status-line', 'Speech model installed in background.');
    loadDiagnostics(false).catch(() => {});
  }
});

$('voice-install').addEventListener('click', () => runVoiceInstall('voice-info'));

// --- per-action consent modal ---
let currentConsentId = null;
kestrel.on('consent:event', (e) => {
  if (!e) return;
  if (e.type === 'request') {
    currentConsentId = e.id;
    $('consent-summary').textContent = e.summary;
    $('consent-detail').textContent = (e.category ? ('Why: ' + e.category + '\n') : '') + (e.detail || '');
    $('consent-modal').classList.remove('hidden');
  } else if (e.type === 'resolved' && e.id === currentConsentId) {
    currentConsentId = null;
    $('consent-modal').classList.add('hidden');
  }
});
$('consent-allow').addEventListener('click', () => { if (currentConsentId) kestrel.consentRespond(currentConsentId, true); });
$('consent-deny').addEventListener('click', () => { if (currentConsentId) kestrel.consentRespond(currentConsentId, false); });

// --- onboarding tour modal ---
let tourState = null;
let tourIdx = 0;
function renderTourStep() {
  if (!tourState) return;
  const step = tourState.steps[tourIdx];
  $('tour-title').textContent = step.title;
  $('tour-body').textContent = step.body;
  $('tour-name-wrap').classList.toggle('hidden', step.id !== 'name');
  $('tour-step-ind').textContent = (tourIdx + 1) + ' / ' + tourState.steps.length;
  $('tour-next').textContent = tourIdx === tourState.steps.length - 1 ? 'Get started' : 'Next';
}
async function openTour(force) {
  tourState = await unwrap(kestrel.tourStatus());
  if (!force && tourState.completed) return;
  tourIdx = 0;
  $('tour-name').value = tourState.userName || '';
  renderTourStep();
  $('tour-modal').classList.remove('hidden');
}
$('tour-next').addEventListener('click', async () => {
  if (tourIdx < tourState.steps.length - 1) { tourIdx++; renderTourStep(); return; }
  await unwrap(kestrel.tourComplete({ userName: $('tour-name').value.trim() }));
  $('tour-modal').classList.add('hidden');
});
$('tour-skip').addEventListener('click', async () => {
  await unwrap(kestrel.tourComplete({}));
  $('tour-modal').classList.add('hidden');
});
$('replay-tour').addEventListener('click', async () => { await unwrap(kestrel.tourReset()); openTour(true); });

// --- guide style selector (Rope vs Stick Figure, single active style) ---
let currentGuideStyle = 'rope';
let guideActiveFlag = false;
let demoPos = 0;

function setActiveGuideStyleUI(style) {
  currentGuideStyle = style === 'stick' ? 'stick' : 'rope';
  document.querySelectorAll('[data-guide-style]').forEach((b) => {
    const on = b.dataset.guideStyle === currentGuideStyle;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}

function demoCtaScreenRect() {
  const el = $('guide-demo-cta');
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(window.screenX + r.left),
    y: Math.round(window.screenY + (window.outerHeight - window.innerHeight) + r.top),
    width: Math.max(40, Math.round(r.width)),
    height: Math.max(30, Math.round(r.height)),
    label: 'Sample CTA',
    screenCoords: true
  };
}

document.querySelectorAll('[data-guide-style]').forEach((b) => {
  b.addEventListener('click', async () => {
    const next = b.dataset.guideStyle;
    setActiveGuideStyleUI(next);
    try {
      await unwrap(kestrel.settingsSet({ guideStyle: next }));
      say('guide-style-status', 'Active guide style: ' + (next === 'stick' ? 'Stick Figure' : 'Rope') + '.');
    } catch (err) {
      say('guide-style-status', err.message);
    }
  });
});

$('guide-preview-btn').addEventListener('click', async (ev) => {
  ev.stopPropagation();
  try {
    const target = demoCtaScreenRect();
    await unwrap(kestrel.guideShow({ target, ttlMs: 25000, watchClicks: true }));
    guideActiveFlag = true;
    say('guide-style-status', 'Showing ' + (currentGuideStyle === 'stick' ? 'Stick Figure' : 'Rope') + ' guide. Move target, click anywhere, or press Esc.');
  } catch (err) { say('guide-style-status', err.message); }
});

$('guide-move-btn').addEventListener('click', async (ev) => {
  ev.stopPropagation();
  demoPos = (demoPos + 1) % 3;
  const cta = $('guide-demo-cta');
  cta.classList.toggle('moved-right', demoPos === 1);
  cta.classList.toggle('moved-far', demoPos === 2);
  // Push updated target coordinates as the CSS transition completes.
  [60, 150, 280].forEach((delay) => {
    setTimeout(() => {
      if (guideActiveFlag) kestrel.guideUpdateTarget(demoCtaScreenRect()).catch(() => {});
    }, delay);
  });
});

$('guide-retract-btn').addEventListener('click', () => kestrel.guideRetract('button'));
$('guide-demo-cta').addEventListener('click', () => {
  if (guideActiveFlag) kestrel.guideRetract('click');
  say('guide-style-status', 'Sample CTA clicked (guide never blocked your click).');
});

// Passive click detection inside the dashboard (never calls preventDefault or stops clicks).
document.addEventListener('pointerdown', (ev) => {
  if (!guideActiveFlag) return;
  if (ev.target && ev.target.closest && (ev.target.closest('#guide-preview-btn') || ev.target.closest('#guide-move-btn') || ev.target.closest('[data-guide-style]'))) return;
  kestrel.guideRetract('click');
}, { capture: true, passive: true });

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && guideActiveFlag) kestrel.guideRetract('escape');
});

kestrel.on('guide:state', (st) => {
  if (!st) return;
  guideActiveFlag = !!st.active;
  if (st.style) setActiveGuideStyleUI(st.style);
  if (!st.active && st.reason) say('guide-style-status', 'Guide retracted (' + st.reason + ').');
});

kestrel.on('guide:style', (d) => {
  if (d && d.style) setActiveGuideStyleUI(d.style);
});

// --- safe view error wrapper & non-clobbering notifications ---
function notifyToast(text) {
  const bar = $('global-notice') || Object.assign(document.createElement('div'), { id: 'global-notice' });
  if (!bar.parentNode) {
    bar.style.cssText = 'position:fixed;bottom:14px;right:14px;max-width:360px;padding:10px 14px;border-radius:10px;background:#141f1e;border:1px solid #223230;color:#e7f1ee;font-size:12.5px;z-index:60;';
    document.body.appendChild(bar);
  }
  bar.textContent = String(text || '');
  bar.classList.remove('hidden');
  clearTimeout(bar._t);
  bar._t = setTimeout(() => bar.classList.add('hidden'), 6000);
}
kestrel.on('proactive:event', (e) => { if (e) notifyToast(e.title + ': ' + e.body); });
kestrel.on('focus:event', (e) => { if (e) notifyToast(e.message); });
kestrel.on('settings:changed', () => { loadProviderView().catch(() => {}); });
kestrel.on('specialist:changed', (d) => {
  if (d && $('specialist-badge')) $('specialist-badge').textContent = d.label || 'General';
});
kestrel.on('alwayson:state', (st) => {
  if (st && $('ao-status')) $('ao-status').textContent = 'State: ' + st.state + (st.muted ? ' (muted)' : '');
  if (st && $('ao-mute')) $('ao-mute').checked = !!st.muted;
});
kestrel.on('planner:progress', (ev) => {
  if (ev && ev.type === 'step_start') say('chat-status', `Task step ${ev.index}/${ev.total}: ${ev.label}`);
});

async function loadTtsVoices() {
  if (!$('tts-voice')) return;
  try {
    const voices = await unwrap(kestrel.ttsVoices());
    const opts = [Object.assign(document.createElement('option'), { value: '', textContent: 'Auto (feminine default)' })];
    for (const v of (voices || [])) {
      const name = typeof v === 'string' ? v : v.name;
      const meta = typeof v === 'string' ? '' : ` (${v.lang || ''}${v.gender ? ', ' + v.gender : ''})`;
      opts.push(Object.assign(document.createElement('option'), { value: name, textContent: name + meta }));
    }
    $('tts-voice').replaceChildren(...opts);
    const s = await unwrap(kestrel.settingsGet());
    if (s.tts && s.tts.voice) $('tts-voice').value = s.tts.voice;
  } catch { /* ignore */ }
}
if ($('tts-rate')) {
  $('tts-rate').addEventListener('input', () => {
    if ($('tts-rate-val')) $('tts-rate-val').textContent = Number($('tts-rate').value).toFixed(1) + 'x';
  });
}
if ($('v-save')) {
  $('v-save').addEventListener('click', async () => {
    try {
      await unwrap(kestrel.settingsSet({
        voice: {
          enabled: $('v-enabled').checked,
          pttEnabled: $('v-ptt-enabled').checked,
          resident: $('v-resident').checked,
          model: $('v-model').value,
          language: $('v-lang').value,
          python: $('v-python').value.trim(),
          modelDir: $('v-model-dir').value.trim(),
          realtimeProvider: $('v-realtime-provider') ? $('v-realtime-provider').value : 'auto',
          realtimeAutoConnect: $('v-realtime-auto') ? $('v-realtime-auto').checked : false
        },
        tts: {
          enabled: $('v-tts-enabled').checked
        }
      }));
      say('v-status-line', 'Voice settings saved.');
      await loadProviderView();
      await loadDiagnostics(false);
    } catch (err) { say('v-status-line', err.message); }
  });
}
if ($('v-test-tts')) {
  $('v-test-tts').addEventListener('click', async () => {
    say('v-status-line', 'Speaking test phrase...');
    try {
      const r = await unwrap(kestrel.ttsSpeak({ text: 'Kestrel local voice is ready.' }));
      say('v-status-line', r && r.ok ? ('TTS OK via ' + (r.engine || 'os') + '.') : ('TTS failed: ' + ((r && r.error) || 'unknown')));
    } catch (err) { say('v-status-line', err.message); }
  });
}
if ($('v-install-btn')) {
  $('v-install-btn').addEventListener('click', () => runVoiceInstall('v-status-line'));
}
if ($('mw-sensitivity')) {
  $('mw-sensitivity').addEventListener('input', () => {
    if ($('mw-sens-val')) $('mw-sens-val').textContent = $('mw-sensitivity').value + ' / 10';
  });
}
if ($('ao-save')) {
  $('ao-save').addEventListener('click', async () => {
    try {
      const wakeWords = ($('ao-wake-words').value || 'hey kestrel').split(',').map((w) => w.trim()).filter(Boolean);
      await unwrap(kestrel.settingsSet({
        alwaysOn: {
          enabled: $('ao-enabled').checked,
          muted: $('ao-mute').checked,
          wakeWords,
          mouseWiggle: {
            enabled: $('mw-enabled') ? $('mw-enabled').checked : true,
            sensitivity: $('mw-sensitivity') ? Number($('mw-sensitivity').value) || 5 : 5
          },
          greeting: $('ao-greeting').value.trim() || 'At your service, master.',
          followUpTimeoutSec: Math.max(5, Number($('ao-timeout').value) || 30),
          autoSpecialist: $('ao-auto-spec').checked,
          webSearchEnabled: $('ao-web-search').checked
        },
        tts: {
          voice: $('tts-voice') ? $('tts-voice').value : '',
          rate: $('tts-rate') ? Number($('tts-rate').value) || 1.0 : 1.0,
          preferGender: 'female'
        }
      }));
      say('ao-status', 'Saved.');
      try {
        const aoSt = await unwrap(kestrel.alwaysOnStatus());
        if ($('mw-os-note') && aoSt && aoSt.mouseWiggle) $('mw-os-note').textContent = aoSt.mouseWiggle.note || '';
      } catch { /* ignore */ }
    } catch (err) { say('ao-status', err.message); }
  });
}
if ($('ao-wake-now')) {
  $('ao-wake-now').addEventListener('click', () => kestrel.alwaysOnWake('nudge').catch(() => {}));
}
if ($('ao-mute')) {
  $('ao-mute').addEventListener('change', () => kestrel.alwaysOnMute($('ao-mute').checked).catch(() => {}));
}

// --- Real-time Live Voice controller in Dashboard ---
const LV_STATE_LABELS = {
  idle: 'Idle', connecting: 'Connecting', listening: 'Listening',
  thinking: 'Thinking', speaking: 'Speaking', fallback: 'Fallback (local)', error: 'Error'
};
const liveVoiceDash = (typeof LiveVoice !== 'undefined' && $('lv-start')) ? LiveVoice.create(kestrel, {
  onState: (snap) => {
    const stEl = $('lv-state');
    if (stEl) {
      stEl.textContent = (LV_STATE_LABELS[snap.state] || snap.state) + (snap.muted ? ' (muted)' : '');
      stEl.className = 'badge ' + snap.state;
    }
    if ($('lv-provider')) {
      $('lv-provider').textContent = (snap.provider || 'local-whisper') + ' · ' + Math.round((snap.sampleRate || 16000) / 1000) + ' kHz';
    }
    if ($('lv-start')) $('lv-start').disabled = snap.active;
    if ($('lv-stop')) $('lv-stop').disabled = !snap.active;
    if ($('lv-mute')) {
      $('lv-mute').disabled = !snap.active;
      $('lv-mute').textContent = snap.muted ? 'Unmute' : 'Mute';
      $('lv-mute').setAttribute('aria-pressed', snap.muted ? 'true' : 'false');
    }
    if ($('lv-interrupt')) $('lv-interrupt').disabled = !snap.active;
    if ($('lv-reason')) $('lv-reason').textContent = snap.reason || '';
    const box = $('lv-transcript');
    if (box) {
      const rows = (snap.transcripts || []).map((t) => {
        const div = document.createElement('div');
        div.className = 'lv-line ' + (t.role || 'assistant');
        const prefix = t.role === 'user' ? 'You: ' : (t.role === 'system' ? 'Action: ' : 'Kestrel: ');
        div.textContent = prefix + t.text;
        return div;
      });
      box.replaceChildren(...rows);
      box.classList.toggle('hidden', rows.length === 0);
      box.scrollTop = box.scrollHeight;
    }
  },
  onFallback: (fb) => {
    notifyToast('Live Voice fell back to local Whisper: ' + ((fb && fb.reason) || 'unavailable'));
  }
}) : null;

if (liveVoiceDash) {
  $('lv-start').addEventListener('click', () => liveVoiceDash.start());
  $('lv-stop').addEventListener('click', () => liveVoiceDash.stop('dashboard_button'));
  $('lv-mute').addEventListener('click', () => liveVoiceDash.setMuted());
  $('lv-interrupt').addEventListener('click', () => liveVoiceDash.interrupt());
}

// --- Study Planner (syllabus review/edit, calendar, daily brief, daily quests) ---
let studyCalYear = new Date().getFullYear();
let studyCalMonth = new Date().getMonth() + 1;
let studySelectedDate = '';
let studyCalCache = { days: {} };
let studyDraft = null;

function setStudyError(msg) {
  const el = $('study-error');
  if (!el) return;
  if (!msg) { el.textContent = ''; el.classList.add('hidden'); }
  else { el.textContent = tr('study.error_prefix', 'Study error: ') + msg; el.classList.remove('hidden'); }
}

function localDateKey(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function isValidDateKey(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), day = Number(m[3]);
  const d = new Date(y, mo - 1, day);
  return d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === day;
}

function renderStudyReview() {
  const card = $('study-review-card');
  const list = $('study-review-list');
  if (!card || !list) return;
  if (!studyDraft) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  $('study-review-course').value = studyDraft.course || '';
  if (!studyDraft.deadlines.length) {
    list.replaceChildren(Object.assign(document.createElement('p'), { className: 'muted', textContent: tr('study.empty_review', 'No dated deadlines found in that syllabus. You can add rows manually.') }));
    return;
  }
  const rows = studyDraft.deadlines.map((d, idx) => {
    const row = document.createElement('div');
    row.className = 'study-review-row';
    const titleIn = Object.assign(document.createElement('input'), { type: 'text', value: d.title || '' });
    titleIn.setAttribute('aria-label', 'Deadline title');
    titleIn.addEventListener('input', () => { studyDraft.deadlines[idx].title = titleIn.value; });
    const iso = d.dueAt && isValidDateKey(String(d.dueAt).slice(0, 10)) ? String(d.dueAt).slice(0, 10) : localDateKey();
    const dateIn = Object.assign(document.createElement('input'), { type: 'date', value: iso });
    dateIn.setAttribute('aria-label', 'Deadline date');
    dateIn.addEventListener('change', () => { studyDraft.deadlines[idx].dueAt = dateIn.value; });
    const kindSel = document.createElement('select');
    kindSel.setAttribute('aria-label', 'Deadline kind');
    ['assignment', 'exam', 'quiz', 'milestone'].forEach((k) => {
      const opt = Object.assign(document.createElement('option'), { value: k, textContent: tr('study.kind_' + k, k) });
      if ((d.kind || 'assignment') === k) opt.selected = true;
      kindSel.appendChild(opt);
    });
    kindSel.addEventListener('change', () => { studyDraft.deadlines[idx].kind = kindSel.value; });
    const rmBtn = btn(tr('study.delete', 'Delete'), () => { studyDraft.deadlines.splice(idx, 1); renderStudyReview(); }, 'danger-btn');
    row.append(titleIn, dateIn, kindSel, rmBtn);
    return row;
  });
  list.replaceChildren(...rows);
}

function renderStudyCalendarDay(dateKey) {
  studySelectedDate = dateKey;
  const list = $('study-cal-day-list');
  if (!list) return;
  const items = (studyCalCache.days && studyCalCache.days[dateKey]) || [];
  if (!items.length) {
    list.replaceChildren(Object.assign(document.createElement('li'), { className: 'muted', textContent: dateKey + ' - ' + tr('study.empty_day', 'No deadlines on this date.') }));
    return;
  }
  list.replaceChildren(...items.map((d) => liRow(d.title, d.course + ' | ' + d.kind + (d.completed ? ' | done' : ''))));
}

function renderStudyCalendar() {
  const grid = $('study-cal-grid');
  const label = $('study-cal-label');
  if (!grid || !label) return;
  const first = new Date(studyCalYear, studyCalMonth - 1, 1);
  const daysInMonth = new Date(studyCalYear, studyCalMonth, 0).getDate();
  label.textContent = first.toLocaleString(UI_LANG === 'hi' ? 'hi-IN' : 'en-US', { month: 'long', year: 'numeric' });
  const dows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const nodes = dows.map((d) => Object.assign(document.createElement('div'), { className: 'study-cal-dow', textContent: d }));
  for (let i = 0; i < first.getDay(); i++) {
    nodes.push(Object.assign(document.createElement('div'), { className: 'study-cal-cell empty' }));
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${studyCalYear}-${String(studyCalMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const items = (studyCalCache.days && studyCalCache.days[key]) || [];
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'study-cal-cell';
    if (key === studySelectedDate) cell.classList.add('selected');
    if (items.some((x) => !x.completed && x.urgency === 'overdue')) cell.classList.add('has-overdue');
    else if (items.some((x) => !x.completed)) cell.classList.add('has-due');
    cell.appendChild(Object.assign(document.createElement('span'), { textContent: String(day) }));
    if (items.length) {
      cell.appendChild(Object.assign(document.createElement('span'), { className: 'study-cal-dot', textContent: items.length + ' due' }));
    }
    cell.addEventListener('click', () => { renderStudyCalendarDay(key); renderStudyCalendar(); });
    nodes.push(cell);
  }
  grid.replaceChildren(...nodes);
}

async function loadStudy() {
  if (!$('view-study')) return;
  setStudyError('');
  say('study-status', tr('study.loading', 'Loading study data...'));
  try {
    const [brief, cal, dls] = await Promise.all([
      unwrap(kestrel.studyDailyBrief()),
      unwrap(kestrel.studyCalendar({ year: studyCalYear, month: studyCalMonth })),
      unwrap(kestrel.studyDeadlines({ includeCompleted: true }))
    ]);
    studyCalCache = cal || { days: {} };
    if ($('study-streak-badge')) $('study-streak-badge').textContent = tr('study.streak_label', 'Streak') + ': ' + (brief.streak || 0) + 'd';
    if ($('study-xp-badge')) $('study-xp-badge').textContent = tr('study.xp_label', 'XP') + ': ' + (brief.xp || 0);
    if ($('study-brief-text')) $('study-brief-text').textContent = brief.text || '';
    const quests = brief.quests || [];
    $('study-quests-list').replaceChildren(...(quests.length ? quests.map((q) => liRow(
      (q.completed ? '[done] ' : '') + q.title,
      (q.course || 'General') + ' | +' + (q.xp || 20) + ' XP',
      q.completed ? [] : [btn(tr('study.complete', 'Done'), async () => {
        try { await unwrap(kestrel.studyCompleteQuest(q.id)); await loadStudy(); }
        catch (err) { setStudyError(err.message); }
      }, 'primary')]
    )) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: tr('study.empty_quests', 'No quests yet for today.') })]));

    $('study-deadlines-list').replaceChildren(...(dls.length ? dls.map((d) => liRow(
      (d.completed ? '[done] ' : '') + d.title,
      d.course + ' | ' + String(d.dueAt).slice(0, 10) + ' | ' + d.kind + ' (' + d.urgency + ')',
      [
        btn(d.completed ? tr('study.reopen', 'Reopen') : tr('study.complete', 'Done'), async () => {
          try { await unwrap(kestrel.studyCompleteDeadline(d.id, !d.completed)); await loadStudy(); }
          catch (err) { setStudyError(err.message); }
        }),
        btn(tr('study.delete', 'Delete'), async () => {
          try { await unwrap(kestrel.studyRemoveDeadline(d.id)); await loadStudy(); }
          catch (err) { setStudyError(err.message); }
        }, 'danger-btn')
      ]
    )) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: tr('study.empty_deadlines', 'No deadlines saved yet. Import a syllabus or add one above.') })]));

    renderStudyCalendar();
    if (studySelectedDate) renderStudyCalendarDay(studySelectedDate);
    say('study-status', '');
  } catch (err) {
    say('study-status', '');
    setStudyError(err.message);
  }
}

if ($('refresh-study')) $('refresh-study').addEventListener('click', loadStudy);
if ($('study-pick-file')) {
  $('study-pick-file').addEventListener('click', async () => {
    setStudyError('');
    say('study-status', tr('study.extracting', 'Extracting deadlines from syllabus...'));
    try {
      const preview = await unwrap(kestrel.studyPreviewFile());
      say('study-status', '');
      if (!preview) return;
      studyDraft = { ...preview, deadlines: (preview.deadlines || []).slice() };
      renderStudyReview();
    } catch (err) { say('study-status', ''); setStudyError(err.message); }
  });
}
if ($('study-extract-text')) {
  $('study-extract-text').addEventListener('click', async () => {
    const text = $('study-syllabus-text').value.trim();
    if (!text) return setStudyError(tr('study.empty_review', 'Paste syllabus text first.'));
    setStudyError('');
    say('study-status', tr('study.extracting', 'Extracting deadlines from syllabus...'));
    try {
      const preview = await unwrap(kestrel.studyPreviewText({ text }));
      say('study-status', '');
      studyDraft = { ...preview, deadlines: (preview.deadlines || []).slice() };
      renderStudyReview();
    } catch (err) { say('study-status', ''); setStudyError(err.message); }
  });
}
if ($('study-review-add')) {
  $('study-review-add').addEventListener('click', () => {
    if (!studyDraft) return;
    studyDraft.deadlines.push({ title: '', dueAt: localDateKey(), kind: 'assignment' });
    renderStudyReview();
  });
}
if ($('study-review-discard')) {
  $('study-review-discard').addEventListener('click', () => { studyDraft = null; renderStudyReview(); });
}
if ($('study-review-save')) {
  $('study-review-save').addEventListener('click', async () => {
    if (!studyDraft) return;
    setStudyError('');
    say('study-status', tr('study.saving', 'Saving reviewed deadlines...'));
    try {
      const course = $('study-review-course').value.trim() || studyDraft.course || 'Untitled Course';
      const validRows = studyDraft.deadlines.filter((d) => String(d.title || '').trim() && isValidDateKey(String(d.dueAt || '').slice(0, 10)));
      if (!validRows.length) {
        say('study-status', '');
        return setStudyError('Add at least one deadline with a title and valid YYYY-MM-DD date before saving.');
      }
      const res = await unwrap(kestrel.studyCommit({
        course,
        source: studyDraft.source || 'text',
        topics: studyDraft.topics || [],
        deadlines: validRows
      }));
      studyDraft = null;
      renderStudyReview();
      $('study-syllabus-text').value = '';
      say('study-status', tr('study.saved_count', 'Saved {{count}} deadline(s).').replace('{{count}}', String((res.addedDeadlines || []).length)));
      await loadStudy();
    } catch (err) { say('study-status', ''); setStudyError(err.message); }
  });
}
if ($('study-cal-prev')) {
  $('study-cal-prev').addEventListener('click', () => {
    studyCalMonth--;
    if (studyCalMonth < 1) { studyCalMonth = 12; studyCalYear--; }
    loadStudy();
  });
}
if ($('study-cal-next')) {
  $('study-cal-next').addEventListener('click', () => {
    studyCalMonth++;
    if (studyCalMonth > 12) { studyCalMonth = 1; studyCalYear++; }
    loadStudy();
  });
}
if ($('study-add-form')) {
  $('study-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    setStudyError('');
    try {
      const title = $('study-dl-title').value.trim();
      const course = $('study-dl-course').value.trim() || 'General';
      const dateVal = $('study-dl-date').value;
      if (!title || !isValidDateKey(dateVal)) throw new Error('Enter a title and valid YYYY-MM-DD due date.');
      await unwrap(kestrel.studyAddDeadline({ title, course, dueAt: dateVal + 'T23:59:00' }));
      $('study-dl-title').value = '';
      await loadStudy();
    } catch (err) { setStudyError(err.message); }
  });
}

// --- permissions diagnostics ---
let permsRan = false;
async function runPermissionsCheck() {
  const btn = $('perm-check'); const list = $('perm-results');
  if (!btn || !list) return;
  btn.disabled = true; permsRan = true;
  list.innerHTML = '';
  list.appendChild(liRow('Checking microphone, screen, windows, app launch, keyboard and mouse...', ''));
  try {
    const data = await unwrap(kestrel.permissionsDiagnostics());
    list.innerHTML = '';
    const results = (data && data.results) || [];
    results.forEach((r) => {
      const li = liRow((r.ok ? 'PASS: ' : 'FAIL: ') + r.label, (r.detail || '') + (r.fix ? (' Fix: ' + r.fix) : ''));
      li.dataset.status = r.ok ? 'pass' : 'fail';
      list.appendChild(li);
    });
    if (data && data.notes && data.notes.length) say('perm-note', data.notes.join(' '));
    if (!results.length) list.appendChild(liRow('No checks ran', 'Try again.'));
  } catch (err) {
    list.innerHTML = '';
    list.appendChild(liRow('Permission check failed', err.message || 'Unknown error'));
  } finally { btn.disabled = false; }
}
const permBtn = $('perm-check');
if (permBtn) permBtn.addEventListener('click', () => runPermissionsCheck());

// --- analyze anything (drop or named file / Figma link) ---
async function runAnalyzeTarget(target, label) {
  const status = $('analyze-status'); const out = $('analyze-output');
  if (!target) { say('analyze-status', 'Choose a file or paste a Figma link first.'); return; }
  say('analyze-status', 'Analyzing ' + (label || 'file') + '...');
  if (out) out.textContent = '';
  try {
    const d = await unwrap(kestrel.analyzeFile({ filePath: target }));
    say('analyze-status', 'Analyzed ' + (d.name || label || target));
    if (out) out.textContent = (d.analysis || '') + ((d.skipped && d.skipped.length) ? ('\n\nCould not read: ' + d.skipped.join(' ')) : '');
    if (d.spoken) { try { kestrel.ttsSpeak({ text: d.spoken }); } catch { /* ignore */ } }
  } catch (err) {
    say('analyze-status', 'Could not analyze: ' + (err.message || 'Unknown error'));
  }
}
const analyzeFileInput = $('analyze-file');
if (analyzeFileInput) analyzeFileInput.addEventListener('change', () => {
  const f = analyzeFileInput.files && analyzeFileInput.files[0]; if (!f) return;
  const p = kestrel.filePathFor ? kestrel.filePathFor(f) : '';
  if (!p) { say('analyze-status', 'Could not get the file path. Drop the file again.'); return; }
  runAnalyzeTarget(p, f.name);
});
const analyzeRunFile = $('analyze-run-file');
if (analyzeRunFile) analyzeRunFile.addEventListener('click', () => {
  const f = analyzeFileInput && analyzeFileInput.files && analyzeFileInput.files[0];
  if (!f) { say('analyze-status', 'Choose a file first.'); return; }
  const p = kestrel.filePathFor ? kestrel.filePathFor(f) : '';
  if (!p) { say('analyze-status', 'Could not get the file path.'); return; }
  runAnalyzeTarget(p, f.name);
});
const analyzeRunFigma = $('analyze-run-figma');
if (analyzeRunFigma) analyzeRunFigma.addEventListener('click', () => {
  const u = (($('analyze-figma') && $('analyze-figma').value) || '').trim();
  runAnalyzeTarget(u, 'Figma link');
});
const analyzeDrop = $('analyze-drop');
if (analyzeDrop) {
  ['dragenter', 'dragover'].forEach((ev) => analyzeDrop.addEventListener(ev, (e) => { e.preventDefault(); analyzeDrop.style.borderColor = '#22c55e'; }));
  ['dragleave', 'drop'].forEach((ev) => analyzeDrop.addEventListener(ev, () => { analyzeDrop.style.borderColor = ''; }));
  analyzeDrop.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) { say('analyze-status', 'No file was dropped.'); return; }
    const p = kestrel.filePathFor ? kestrel.filePathFor(f) : '';
    if (!p) { say('analyze-status', 'Could not get the file path. Use Choose file instead.'); return; }
    runAnalyzeTarget(p, f.name);
  });
}

// --- boot ---
(async function boot() {
  try { const loc = await unwrap(kestrel.localeGet()); if (loc && loc.dict) applyLocale(loc.dict, loc.lang); } catch { /* ignore */ }
  try { const st = await unwrap(kestrel.status()); $('app-version').textContent = st.version; } catch { /* ignore */ }
  await loadCatalog();
  fillProviderEditor();
  await Promise.all([loadHistory(), loadReminders(), loadMemory(), loadProviderView(), loadTtsVoices()]);
  try { renderKeyExpiry(await unwrap(kestrel.keysExpiryStatus())); } catch { /* ignore */ }
  try {
    const aoSt = await unwrap(kestrel.alwaysOnStatus());
    if ($('mw-os-note') && aoSt && aoSt.mouseWiggle) $('mw-os-note').textContent = aoSt.mouseWiggle.note || '';
  } catch { /* ignore */ }
  await openTour(false);
})();
