'use strict';
// Kestrel Perch renderer. Pure DOM (no innerHTML), strict CSP, all data comes
// from the main process through the narrow window.perch bridge.

const $ = (id) => document.getElementById(id);
let dict = {};
let state = { expanded: false, tabs: ['today', 'clipboard', 'shelf', 'meetings', 'media', 'tools'], hiddenTabs: [], activeTab: 'today' };
let clockTimer = null;
let disconnectStreams = [];

async function call(promise) {
  const r = await promise;
  if (r && r.ok === true && Object.prototype.hasOwnProperty.call(r, 'data')) return r.data;
  if (r && r.ok === false) throw new Error(r.error || 'Request failed');
  return r;
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'text') node.textContent = v;
    else if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children || []) {
    if (c === null || c === undefined) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

function T(key, fallback) {
  const v = dict && dict[key];
  return v || fallback || key;
}

function applyLocale() {
  for (const node of document.querySelectorAll('[data-i18n]')) {
    const key = node.getAttribute('data-i18n');
    if (dict[key]) node.textContent = dict[key];
  }
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) {
    const key = node.getAttribute('data-i18n-placeholder');
    if (dict[key]) node.setAttribute('placeholder', dict[key]);
  }
}

function showError(nodeId, e) {
  const n = $(nodeId);
  if (n) { n.textContent = String((e && e.message) || e); }
}

// ---------- shell ----------
function setExpanded(expanded) {
  state.expanded = !!expanded;
  $('perch').classList.toggle('expanded', state.expanded);
  $('perch').classList.toggle('collapsed', !state.expanded);
  $('panel').classList.toggle('hidden', !state.expanded);
  if (!state.expanded) { stopCamera(false); if (tpPlaying) stopPrompt(); }
  else renderTabs();
}

function renderTabs() {
  const nav = $('tabs');
  clear(nav);
  const order = (state.tabs || []).filter((t) => !(state.hiddenTabs || []).includes(t));
  if (!order.includes(state.activeTab)) state.activeTab = order[0] || 'today';
  for (const id of order) {
    const label = T('perch.tab.' + id, id[0].toUpperCase() + id.slice(1));
    const btn = el('button', {
      type: 'button', role: 'tab', id: 'tabbtn-' + id, 'aria-selected': state.activeTab === id ? 'true' : 'false',
      'aria-controls': 'tab-' + id, text: label
    }, []);
    btn.addEventListener('click', () => switchTab(id));
    btn.addEventListener('dblclick', () => switchTab(id));
    nav.appendChild(btn);
  }
  for (const id of ['today', 'clipboard', 'shelf', 'meetings', 'media', 'tools']) {
    const panel = $('tab-' + id);
    if (panel) panel.classList.toggle('hidden', id !== state.activeTab || order.indexOf(id) === -1);
  }
  renderCustomize();
}

function switchTab(id) {
  state.activeTab = id;
  renderTabs();
  if (id === 'today') loadToday();
  if (id === 'clipboard') loadClipboard();
  if (id === 'shelf') loadShelf();
  if (id === 'meetings') loadMeetings();
  if (id === 'media') loadMedia();
  if (id === 'tools') loadTools();
  if (id !== 'tools') { stopCamera(false); if (tpPlaying) stopPrompt(); }
}

function renderCustomize() {
  const bar = $('customize-bar');
  if (bar.classList.contains('hidden')) return;
  clear(bar);
  for (const id of state.tabs) {
    const hidden = (state.hiddenTabs || []).includes(id);
    const cb = el('input', { type: 'checkbox' });
    cb.checked = !hidden;
    cb.addEventListener('change', () => {
      const set = new Set(state.hiddenTabs || []);
      if (cb.checked) set.delete(id); else set.add(id);
      state.hiddenTabs = [...set];
      saveTabLayout();
    });
    const up = el('button', { type: 'button', class: 'ghost small', 'aria-label': 'Move ' + id + ' left', text: '<' });
    up.addEventListener('click', () => moveTab(id, -1));
    const down = el('button', { type: 'button', class: 'ghost small', 'aria-label': 'Move ' + id + ' right', text: '>' });
    down.addEventListener('click', () => moveTab(id, 1));
    bar.appendChild(el('span', { class: 'inline' }, [cb, el('span', { text: T('perch.tab.' + id, id) }), up, down]));
  }
}

function moveTab(id, delta) {
  const arr = state.tabs.slice();
  const i = arr.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  state.tabs = arr;
  saveTabLayout();
}
async function saveTabLayout() {
  try { const r = await call(window.perch.tabLayout({ tabs: state.tabs, hiddenTabs: state.hiddenTabs })); state.tabs = r.tabs; state.hiddenTabs = r.hiddenTabs; } catch { /* ignore */ }
  renderTabs();
}

async function loadDisplays() {
  try {
    const list = await call(window.perch.displays());
    const sel = $('display-select');
    clear(sel);
    for (const [index, d] of list.entries()) {
      const label = d.primary ? 'Main display' : 'Display ' + (index + 1);
      const opt = el('option', { value: String(d.id), text: label, title: d.label });
      if (String(d.id) === String(state.displayId)) opt.selected = true;
      sel.appendChild(opt);
    }
  } catch { /* ignore */ }
}

// ---------- Today ----------
let nextMeetingTimer = null;
async function loadToday(refresh=false) {
  try {
    const r = await call(window.perch.calendarEvents({refresh:refresh===true}));
    $('travel').value=r.travel||0;
    $('cal-changes').textContent=r.changes?.length?'Latest changes · '+r.changes.join(' • '):'';
    renderNextMeeting(r.next, r.previousNotes);
    renderTimeline(r.today || []);
    renderFeeds(await call(window.perch.calendarFeeds()));
    $('cal-errors').textContent = (r.errors || []).map((e) => e.name + ': ' + e.error).join(' · ');
    if (!r.connected) $('next-meeting').appendChild(el('p', { class: 'muted small', text: T('perch.calendar.empty', 'No calendar connected. Paste an ICS link to see meetings here.') }));
  } catch (e) { $('cal-errors').textContent = String(e.message || e); }
  loadReminders();
  loadBrief();
  loadTasksSummary();
}

function renderNextMeeting(next, prevNotes) {
  const box = $('next-meeting');
  clear(box);
  if (nextMeetingTimer) { clearInterval(nextMeetingTimer); nextMeetingTimer = null; }
  if (!next) return;
  const info = el('div', { class: 'card' }, []);
  const title = el('div', { class: 'item-title', text: next.title });
  const count = el('div', { class: 'muted small', id: 'meeting-countdown' });
  const actions = el('div', { class: 'row wrap' }, []);
  if (next.joinUrl && /^https?:\/\//i.test(next.joinUrl)) {
    const join = el('button', { type: 'button', class: 'primary small', text: T('perch.calendar.join', 'Join') });
    join.addEventListener('click', () => window.perch.openUrl(next.joinUrl));
    actions.appendChild(join);
  }
  info.appendChild(title);
  info.appendChild(el('div', { class: 'muted small', text: new Date(next.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + (next.location ? ' · ' + next.location : '') }));
  info.appendChild(count);
  if (next.attendees && next.attendees.length) info.appendChild(el('div', { class: 'muted small', text: 'Attendees: ' + next.attendees.join(', ') }));
  if (prevNotes) info.appendChild(el('div', { class: 'muted small', text: 'Last notes: ' + (prevNotes.summary || prevNotes.title).slice(0, 160) }));
  info.appendChild(actions);
  box.appendChild(info);
  const tick = () => {
    const ms = new Date(next.start).getTime() - Date.now();
    const n = $('meeting-countdown');
    if (!n) return;
    if (ms <= 0) n.textContent = T('perch.calendar.now', 'Starting now');
    else {
      const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000);
      n.textContent = T('perch.calendar.starts_in', 'Starts in') + ' ' + m + 'm ' + String(s).padStart(2, '0') + 's';
    }
  };
  tick();
  nextMeetingTimer = setInterval(tick, 1000);
  if (!state.expanded) { clearInterval(nextMeetingTimer); nextMeetingTimer = null; }
}

function renderTimeline(items) {
  const ul = $('today-timeline');
  clear(ul);
  for (const ev of items) {
    const li = el('li', {}, [
      el('div', { class: 'item-row' }, [
        el('div', { class: 'item-main' }, [
          el('div', { class: 'item-title', text: ev.title }),
          el('div', { class: 'item-meta', text: new Date(ev.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + (ev.allDay ? ' (all day)' : '') + (ev.location ? ' · ' + ev.location : '') })
        ]),
        ev.joinUrl && /^https?:\/\//i.test(ev.joinUrl) ? el('button', { type: 'button', class: 'ghost small', text: T('perch.calendar.join', 'Join'), onclick: () => window.perch.openUrl(ev.joinUrl) }) : null
      ])
    ]);
    ul.appendChild(li);
  }
}

function renderFeeds(feeds) {
  const ul = $('cal-feeds');
  clear(ul);
  for (const f of feeds) {
    const cb = el('input', { type: 'checkbox' });
    cb.checked = !!f.enabled;
    cb.addEventListener('change', async () => { await window.perch.calendarToggleFeed({ id: f.id, enabled: cb.checked }); loadToday(); });
    const del = el('button', { type: 'button', class: 'ghost small', text: T('perch.delete', 'Delete') });
    del.addEventListener('click', async () => { await window.perch.calendarRemoveFeed(f.id); loadToday(); });
    ul.appendChild(el('li', {}, [el('div', { class: 'item-row' }, [el('div', { class: 'item-main' }, [cb, ' ', el('span', { text: f.name || 'Calendar' })]), del])]));
  }
}

async function loadReminders() {
  const ul = $('rem-list');
  clear(ul);
  try {
    const list = await call(window.perch.remindersList());
    const now = Date.now();
    for (const r of list.filter((x) => !x.fired)) {
      const when = new Date(r.fire_at);
      const missed = when.getTime() < now;
      const snooze = el('button', { type: 'button', class: 'ghost small', text: T('perch.reminders.snooze', 'Snooze 10m') });
      snooze.addEventListener('click', async () => { await window.perch.remindersSnooze(r.id, 10); loadReminders(); });
      const done = el('button', { type: 'button', class: 'ghost small', text: T('perch.reminders.done', 'Done') });
      done.addEventListener('click', async () => { await window.perch.remindersComplete(r.id); loadReminders(); });
      const del = el('button', { type: 'button', class: 'ghost small', text: T('perch.delete', 'Delete') });
      del.addEventListener('click', async () => { await window.perch.remindersRemove(r.id); loadReminders(); });
      ul.appendChild(el('li', {}, [el('div', { class: 'item-row' }, [
        el('div', { class: 'item-main' }, [
          el('div', { class: 'item-title', text: r.text }),
          el('div', { class: 'item-meta', text: when.toLocaleString() + (r.recurrence ? ' · ' + r.recurrence : '') + (missed ? ' · ' + T('perch.reminders.missed', 'missed') : '') })
        ]),
        el('div', { class: 'item-actions' }, [snooze, done, del])
      ])]));
    }
    if (!ul.children.length) ul.appendChild(el('li', {}, [el('span', { class: 'muted small', text: T('perch.reminders.empty', 'No reminders yet. Type a natural phrase like "kal 5 baje Priya ko call".') })]));
  } catch (e) { ul.appendChild(el('li', {}, [el('span', { class: 'warn', text: String(e.message || e) })])); }
}

async function loadBrief() {
  try {
    const r = await call(window.perch.calendarEvents({}));
    $('morning-brief').textContent = r.dailyBrief || '';
  } catch { /* ignore */ }
}
function dateKey(offset=0) {
  const d=new Date(); d.setDate(d.getDate()+offset);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
async function planAction(promise,message) {
  try {
    await call(promise);
    await loadTasksSummary();
    $('plan-note').textContent=message;
    return true;
  } catch(e) { $('plan-note').textContent=e.message; return false; }
}
async function loadTasksSummary() {
  const box=$('today-tasks');
  try {
    const list=(await call(window.perch.tasksList())).filter(t=>t.goal==='todo' && t.status!=='cancelled');
    const view=$('plan-view').value;
    const open=list.filter(t=>t.status!=='completed');
    const today=dateKey();
    const due=open.filter(t=>t.plan.due && t.plan.due<=today);
    const shown=view==='done'?list.filter(t=>t.status==='completed')
      :view==='inbox'?open.filter(t=>!t.plan.due):view==='today'?due:
      view==='week'?open.filter(t=>t.plan.due && t.plan.due<=dateKey(6)):open;
    clear(box);
    $('plan-note').textContent=shown.length+' tasks · '+due.length+' due by today';
    for (const t of shown.sort((a,b)=>(a.plan.due||'z').localeCompare(b.plan.due||'z'))) {
      const card=el('div',{class:'card stack'},[el('strong',{text:t.title}),
        el('span',{class:'muted small',text:[t.plan.project,t.plan.due||'Inbox',t.plan.repeat].filter(Boolean).join(' · ')})]);
      if (view!=='done') {
        const input=el('input',{type:'date',value:t.plan.due,'aria-label':'Reschedule '+t.title});
        input.onchange=()=>planAction(window.perch.planUpdate({...t.plan,id:t.id,due:input.value}),'Date updated');
        card.append(el('div',{class:'row wrap'},[input,
          el('button',{class:'ghost small','data-plan-focus':t.id,text:'Focus 25 min',onclick:()=>planAction(window.perch.planFocus(t.id),'Focusing on '+t.title)}),
          el('button',{class:'primary small',text:'Complete',onclick:()=>planAction(window.perch.planDone(t.id),'Completed '+t.title)})]));
      }
      box.append(card);
    }
    $('plan-wrap').onclick=()=>{
      const count=list.filter(t=>t.status==='completed' && new Date(t.updated_at).toDateString()===new Date().toDateString()).length;
      $('plan-note').textContent=count+' completed today · '+due.length+' still due · '+open.filter(t=>!t.plan.due).length+' to schedule';
    };
  } catch(e) { $('plan-note').textContent=e.message; }
}
$('plan-view').onchange=loadTasksSummary;
$('plan-day').onclick=()=>{
  $('plan-view').value='today'; $('plan-due').value=dateKey(); loadTasksSummary(); $('plan-title').focus();
};
$('plan-form').onsubmit=async e=>{
  e.preventDefault();
  const ok=await planAction(window.perch.planUpdate({title:$('plan-title').value,project:$('plan-project').value,
    due:$('plan-due').value,repeat:$('plan-repeat').value}),'Task added');
  if (ok) $('plan-title').value='';
};

// ---------- Clipboard ----------
let clipSearchTimer = null;
async function loadClipboard() {
  const st = await call(window.perch.clipboardStatus());
  const consented = !!st.enabled;
  if (state.settings) state.settings.clipboard = { ...(state.settings.clipboard || {}), enabled: consented, paused: !!st.paused, retentionDays: st.retentionDays, maxItems: st.maxItems, exclusions: st.exclusions || [] };
  $('clip-consent').classList.toggle('hidden', consented);
  $('clip-main').classList.toggle('hidden', !consented);
  if (!consented) return;
  $('clip-pause').textContent = st.paused ? T('perch.clipboard.resume', 'Resume') : T('perch.clipboard.pause', 'Pause');
  $('clip-count').textContent = st.count + ' ' + T('perch.clipboard.items', 'items');
  $('clip-days').value = st.retentionDays;
  $('clip-max').value = st.maxItems;
  if (document.activeElement !== $('clip-exclusions')) $('clip-exclusions').value = (st.exclusions || []).join('\n');
  await renderClipList($('clip-search').value);
}

async function renderClipList(query) {
  const ul = $('clip-list');
  clear(ul);
  const items = await call(window.perch.clipboardList({ query: query || '', limit: 300 }));
  $('clip-empty').classList.toggle('hidden', items.length > 0);
  for (const it of items) {
    const title = el('div', { class: 'item-title' }, []);
    if (it.kind === 'image' && it.content && it.content.image) title.appendChild(el('img', { class: 'thumb', src: it.content.image, alt: 'Copied image' }));
    else title.textContent = (it.preview || (it.content && it.content.text) || '').slice(0, 300) || '[empty]';
    const meta = el('div', { class: 'item-meta', text: new Date(it.createdAt).toLocaleString() + (it.sourceApp ? ' · ' + it.sourceApp : '') + ' · ' + it.kind + (it.ocr ? ' · OCR: ' + it.ocr.slice(0, 80) : '') });
    const paste = el('button', { type: 'button', class: 'ghost small', text: T('perch.clipboard.paste', 'Paste') });
    paste.addEventListener('click', () => window.perch.clipboardPaste({ id: it.id }));
    const plain = el('button', { type: 'button', class: 'ghost small', text: T('perch.clipboard.plain', 'Plain') });
    plain.addEventListener('click', () => window.perch.clipboardPaste({ id: it.id, plain: true }));
    const pin = el('button', { type: 'button', class: 'ghost small', text: it.pinned ? T('perch.clipboard.unpin', 'Unpin') : T('perch.clipboard.pin', 'Pin') });
    pin.addEventListener('click', async () => { await window.perch.clipboardPin(it.id); renderClipList($('clip-search').value); });
    const del = el('button', { type: 'button', class: 'ghost small', text: T('perch.delete', 'Delete') });
    del.addEventListener('click', async () => { await window.perch.clipboardRemove(it.id); renderClipList($('clip-search').value); });
    ul.appendChild(el('li', {}, [el('div', { class: 'item-row' }, [
      el('div', { class: 'item-main' }, [title, meta]),
      el('div', { class: 'item-actions' }, [paste, plain, pin, del])
    ])]));
  }
}

// ---------- Shelf ----------
async function shelfAction(fn) {
  try { await fn(); } catch(e) { $('shelf-feedback').textContent=e.message; }
}
async function loadLinks(payload) {
  const list=await call(window.perch.bookmarks(payload));
  $('bookmarks').replaceChildren(...list.map(item=>el('div',{class:'row wrap'},[
    el('button',{class:'ghost small',text:item.name,title:item.url,onclick:()=>window.perch.openUrl(item.url)}),
    el('button',{class:'ghost small',text:'Copy URL',onclick:()=>shelfAction(async()=>{
      await call(window.perch.copyBookmark(item.name));$('shelf-feedback').textContent='Link copied.';
    })}),
    el('button',{class:'ghost small',text:'Remove',onclick:()=>shelfAction(()=>loadLinks({...item,remove:true}))})
  ])));
}
async function loadShots(capture=false) {
  const shots=await call(window.perch.shots({capture}));
  $('shots').replaceChildren(...shots.map(({file,thumb})=>el('button',{class:'ghost small',title:'Copy '+file,onclick:()=>shelfAction(async()=>{
    await call(window.perch.shots({copy:file})); $('shelf-feedback').textContent='Screenshot copied.';
  })},[el('img',{src:thumb,alt:'Copy '+file,width:132})])));
  $('shelf-feedback').textContent=shots.length?'Select a capture to copy it.':'Captures stay on this device.';
}
$('bookmark-form').onsubmit=e=>{
  e.preventDefault();
  shelfAction(async()=>{await loadLinks({name:$('bookmark-name').value,url:$('bookmark-url').value});e.target.reset();});
};
$('shot-take').onclick=()=>shelfAction(()=>loadShots(true));
async function loadShelf() {
  shelfAction(()=>loadLinks());
  shelfAction(()=>loadShots());
  const ul = $('shelf-list');
  clear(ul);
  const items = await call(window.perch.shelfList());
  $('shelf-empty').classList.toggle('hidden', items.length > 0);
  for (const it of items) {
    const cb = el('input', { type: 'checkbox', 'aria-label': 'Select ' + it.name });
    cb.dataset.id = String(it.id);
    const name = el('div', { class: 'item-title' }, [it.name, ' ', it.missing ? el('span', { class: 'badge missing', text: T('perch.shelf.missing', 'missing') }) : null]);
    const meta = el('div', { class: 'item-meta', text: it.path });
    const open = el('button', { type: 'button', class: 'ghost small', text: T('perch.shelf.open', 'Open'), disabled: it.missing });
    open.addEventListener('click', () => window.perch.shelfOpen(it.id));
    const rev = el('button', { type: 'button', class: 'ghost small', text: T('perch.shelf.reveal', 'Reveal'), disabled: it.missing });
    rev.addEventListener('click', () => window.perch.shelfReveal(it.id));
    const del = el('button', { type: 'button', class: 'ghost small', text: T('perch.delete', 'Delete') });
    del.addEventListener('click', async () => { await window.perch.shelfRemove(it.id); loadShelf(); });
    ul.appendChild(el('li', {}, [el('div', { class: 'item-row' }, [
      el('div', { class: 'item-main' }, [el('div', {}, [cb, ' ', name]), meta]),
      el('div', { class: 'item-actions' }, [open, rev, del])
    ])]));
  }
}
function selectedShelfIds() {
  return [...document.querySelectorAll('#shelf-list input[type="checkbox"]:checked')].map((c) => Number(c.dataset.id));
}

// ---------- Meetings ----------
let finishSegments = [];
let meetingStreams = [];
const SEGMENT_MS = 12000;

$('library-export').onclick=async()=>{
  try {
    const url=URL.createObjectURL(new Blob([await call(window.perch.backupNotes())],{type:'application/json'}));
    const link=el('a',{download:'Kestrel-notes-'+dateKey()+'.json',href:url});
    link.click();setTimeout(()=>URL.revokeObjectURL(url),20000);
  } catch(e) { $('library-note').textContent=e.message; }
};
$('library-import').onchange=async e=>{
  try {
    const file=e.target.files[0];if (!file) return;
    if (file.size>16000000) throw Error('Backup exceeds 16 MB.');
    const ids=await call(window.perch.restoreNotes(await file.text()));
    $('library-note').textContent='Imported '+ids.length+' new notes. Originals kept.';
    await loadMeetings();
  } catch(e) { $('library-note').textContent=e.message; }
  finally {e.target.value='';}
};
async function loadMeetings() {
  const st = await call(window.perch.meetingsState());
  setRecordingUi(!!st.recording, !!st.paused);
  try {
    const settings = await call(window.perch.settingsGet());
    const m = (settings.perch && settings.perch.meetings) || {};
    $('meeting-cloud-tx').checked = !!m.cloudTranscription;
    $('meeting-cloud-sum').checked = !!m.cloudSummary;
    $('meeting-capture-visuals').checked = !!m.captureVisuals;
    $('meeting-post-mode').checked = !!m.postMeetingMode;
    $('meeting-delete-audio').checked = m.deleteAudioAfterTranscription !== false;
    $('meeting-vocab').value = Array.isArray(m.vocab) ? m.vocab.join(', ') : '';
    $('meeting-emphasis').value = Array.isArray(m.emphasisPhrases) ? m.emphasisPhrases.join(', ') : '';
    $('meeting-private-windows').value = Array.isArray(m.privateWindows) ? m.privateWindows.join('\n') : '';
    $('meeting-sysaudio').textContent = window.perch.platform === 'win32'
      ? 'System audio capture is available on Windows when you share a screen with audio.'
      : 'System audio capture needs OS loopback setup here [VERIFY]; microphone only by default.';
  } catch { /* ignore */ }
  try {
    const du = await call(window.perch.meetingsDiskUsage());
    const usedMb = ((du.usedBytes || 0) / 1048576).toFixed(1);
    const freeGb = du.freeBytes !== null && du.freeBytes !== undefined ? (du.freeBytes / 1073741824).toFixed(1) + ' GB free' : 'free space unknown';
    $('meeting-disk').textContent = 'Meetings disk: ' + usedMb + ' MB (' + freeGb + ')' + (du.lowDiskWarning ? ' - LOW DISK WARNING' : '');
    $('meeting-disk').classList.toggle('warn', !!du.lowDiskWarning);
  } catch { /* ignore */ }
  const records=await call(window.perch.library());
  $('library-query').oninput=()=>renderLibrary(records);
  renderLibrary(records);
}
function renderLibrary(records) {
  const q=$('library-query').value.trim().toLowerCase();
  const match=t=>String(t||'').toLowerCase().includes(q);
  const list=records.filter(m=>[m.title,m.folder,...m.attendees].some(match)||m.transcript.some(l=>match(l.text)));
  const ul = $('meeting-list');
  clear(ul);
  $('meeting-empty').classList.toggle('hidden', list.length > 0);
  for (const m of list) {
    const open = el('button', { type: 'button', class: 'ghost small', text: T('perch.meetings.open', 'Open') });
    const index=q?m.transcript.findIndex(l=>match(l.text)):-1;
    open.addEventListener('click', () => showMeeting(m.id,index));
    const del = el('button', { type: 'button', class: 'ghost small', text: T('perch.delete', 'Delete') });
    del.addEventListener('click', async () => { await window.perch.meetingsRemove(m.id); loadMeetings(); });
    ul.appendChild(el('li', {}, [el('div', { class: 'item-row' }, [
      el('div', { class: 'item-main' }, [
        el('div', { class: 'item-title', text: m.title }),
        el('div', { class: 'item-meta', text:[m.folder,new Date(m.startedAt).toLocaleString(),m.status,index>=0?Math.floor((m.transcript[index].offsetMs||0)/1000)+'s · '+m.transcript[index].text.slice(0,100):''].filter(Boolean).join(' · ') })
      ]),
      el('div', { class: 'item-actions' }, [open, del])
    ])]));
  }
}

function splitCsv(val) {
  return String(val || '').split(',').map((s) => s.trim()).filter(Boolean);
}

async function saveMeetingSettings() {
  const patch = {
    cloudTranscription: $('meeting-cloud-tx').checked,
    cloudSummary: $('meeting-cloud-sum').checked,
    captureVisuals: $('meeting-capture-visuals').checked,
    postMeetingMode: $('meeting-post-mode').checked,
    deleteAudioAfterTranscription: $('meeting-delete-audio').checked,
    vocab: splitCsv($('meeting-vocab').value),
    emphasisPhrases: splitCsv($('meeting-emphasis').value),
    privateWindows: $('meeting-private-windows').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  };
  try {
    await call(window.perch.meetingsSaveSettings(patch));
    const st = await call(window.perch.meetingsState());
    if (st && st.recording) {
      await call(window.perch.meetingsUpdateNotes({
        typedNotes: $('meeting-typed-notes').value,
        agenda: $('meeting-agenda').value,
        attendees: splitCsv($('meeting-attendees').value),
        template: $('meeting-template').value,
        vocab: patch.vocab,
        emphasisPhrases: patch.emphasisPhrases
      }));
    }
    $('meeting-status').textContent = T('perch.meetings.settings_saved', 'Settings saved.');
  } catch (e) { $('meeting-status').textContent = String(e.message || e); }
}

let activeMeetingPaused = false;
function setRecordingUi(recording, paused = false) {
  activeMeetingPaused = !!paused;
  $('meeting-record').classList.toggle('hidden', recording);
  $('meeting-pause').classList.toggle('hidden', !recording);
  $('meeting-pause').textContent = paused ? T('perch.meetings.resume', 'Resume') : T('perch.meetings.pause', 'Pause');
  $('meeting-off-1').classList.toggle('hidden', !recording);
  $('meeting-off-5').classList.toggle('hidden', !recording);
  $('meeting-mark').classList.toggle('hidden', !recording);
  $('meeting-stop').classList.toggle('hidden', !recording);
  $('meeting-cancel').classList.toggle('hidden', !recording);
  $('pill').dataset.capture = recording ? (paused?'paused':'active') : '';
  $('pill').title = recording ? (paused?'Meeting paused':'Recording meeting') : 'Kestrel Perch';
  $('meeting-indicator').classList.toggle('hidden', !recording);
  $('meeting-indicator').textContent = paused ? T('perch.meetings.paused', 'Paused') : T('perch.meetings.recording', 'Recording');
  $('meeting-live').classList.toggle('hidden', !recording && !$('meeting-live').children.length);
  document.body.dataset.recording = recording ? 'true' : 'false';
}

function appendTranscript(text) {
  const box = $('meeting-live');
  box.classList.remove('hidden');
  box.appendChild(el('p', { text: text }));
  box.scrollTop = box.scrollHeight;
}

async function startRecording(opts = {}) {
  const title = opts.title || $('meeting-title').value.trim() || ('Meeting ' + new Date().toLocaleString());
  $('meeting-status').textContent = '';
  $('meeting-call-banner').classList.add('hidden');
  clear($('meeting-live'));
  try {
    const started = await call(window.perch.meetingsStart({
      title,
      template: $('meeting-template').value || 'standup',
      attendees: splitCsv($('meeting-attendees').value),
      agenda: $('meeting-agenda').value.trim(),
      typedNotes: $('meeting-typed-notes').value,
      vocab: splitCsv($('meeting-vocab').value),
      emphasisPhrases: splitCsv($('meeting-emphasis').value),
      captureVisuals: $('meeting-capture-visuals').checked,
      postMeetingMode: $('meeting-post-mode').checked,
      cloudTx: $('meeting-cloud-tx').checked,
      cloudSum: $('meeting-cloud-sum').checked,
      source: opts.source || 'manual',
      sourceApp: opts.sourceApp || ''
    }));
    if (started && started.lowDiskWarning) $('meeting-status').textContent = T('perch.meetings.low_disk', 'Warning: low disk space for recording.');
  } catch (e) { $('meeting-status').textContent = String(e.message || e); return; }
  try {
    meetingStreams = [];
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    meetingStreams.push({ stream: mic, label: 'mic' });
    disconnectStreams.push(mic);
    if (window.perch.platform === 'win32') {
      try {
        const disp = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        if (disp.getAudioTracks().length) meetingStreams.push({ stream: new MediaStream(disp.getAudioTracks()), label: 'system' });
        for (const t of disp.getVideoTracks()) t.stop();
        disconnectStreams.push(disp);
      } catch { /* system audio optional */ }
    }
    for (const {stream,label} of meetingStreams) for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended',()=>{
        if (!meetingStreams.some(item=>item.stream===stream)) return;
        $('meeting-status').textContent=label+' disconnected. Partial recording.';
        window.perch.meetingsGap({label,capturedAt:Date.now()}).catch(()=>{});
      },{once:true});
    }
    beginSegments();
    setRecordingUi(true, false);

  } catch (e) {
    stopRecordStreams();
    $('meeting-status').textContent = 'Microphone unavailable: ' + String((e && e.message) || e);
    try { await call(window.perch.meetingsCancel()); } catch { /* ignore */ }
    setRecordingUi(false, false);
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || '').split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function beginSegments() {
  for (const { stream, label } of meetingStreams) {
    const gap = error => {
      $('meeting-status').textContent = error.message;
      window.perch.meetingsGap({label,capturedAt:Date.now()}).catch(()=>{});
    };
    finishSegments.push(captureSegments(stream, SEGMENT_MS, async (blob,timing) => {
    if (blob.size > 0) {
      try {
        const b64 = await blobToBase64(blob);
        const r = await call(window.perch.meetingsAddAudio({ label, ...timing, base64: b64, mime: blob.type || 'audio/webm' }));
        if (r && r.deferred) $('meeting-status').textContent = r.note || 'Audio saved; transcription deferred until meeting stops.';
        else if (r && r.ok && r.text) appendTranscript((r.speaker ? r.speaker + ': ' : '') + r.text + (r.emphasisHit ? ' [marked]' : ''));
        else if (r && !r.ok) $('meeting-status').textContent = r.error || 'Transcription failed.';
        if (r && r.lowDiskWarning) $('meeting-status').textContent = T('perch.meetings.low_disk', 'Warning: low disk space for recording.');
      } catch (e) { $('meeting-status').textContent = String(e.message || e); }
    }
    }, gap));
  }
}

async function drainSegments() {
  await Promise.all(finishSegments.splice(0).map(finish => finish()));
}

async function stopRecording() {
  await drainSegments();
  stopRecordStreams();
  try {
    const deleteAudio = $('meeting-delete-audio').checked;
    const m = await call(window.perch.meetingsStop({ deleteAudio }));
    $('meeting-status').textContent = m?.status==='partial' ? 'Saved with gaps. Check the transcript.' : T('perch.meetings.saved', 'Saved.');
    setRecordingUi(false, false);
    await loadMeetings();
    if (m && m.id) showMeeting(m.id);
  } catch (e) { $('meeting-status').textContent = String(e.message || e); }
}

function stopRecordStreams() {
  for (const s of disconnectStreams) { try { for (const t of s.getTracks()) t.stop(); } catch { /* ignore */ } }
  disconnectStreams = [];
  meetingStreams = [];
}

async function cancelRecording() {
  await drainSegments();
  stopRecordStreams();
  try { await call(window.perch.meetingsCancel()); } catch { /* ignore */ }
  setRecordingUi(false, false);
  clear($('meeting-live'));
}

async function showMeeting(id,jump=-1) {
  const m = await call(window.perch.meetingsGet(id));
  if (!m) return;
  const box = $('meeting-detail');
  clear(box);
  box.classList.remove('hidden');
  box.appendChild(el('div', { class: 'card-head' }, [
    el('h3', { text: m.title }),
    el('span', { class: 'muted small', text: new Date(m.startedAt).toLocaleString() + ' | ' + (m.template || 'standup') })
  ]));
  box.appendChild(el('p', { class: 'small', text: m.summary || T('perch.meetings.no_summary', 'No summary') }));

  const folder=el('input',{'aria-label':'Meeting folder',value:m.folder||'',placeholder:'Folder'});
  const source=el('input',{'aria-label':'Source URL',type:'url',value:m.sourceUrl||'',placeholder:'Source URL'});
  const meta=el('div',{class:'row wrap'},[folder,source,el('button',{class:'ghost small',text:'Save details',onclick:async()=>{
    try {await call(window.perch.saveTags({id,folder:folder.value,sourceUrl:source.value}));await loadMeetings();await showMeeting(id);}
    catch(e){$('library-note').textContent=e.message;}
  }})]);
  if (m.sourceUrl) meta.append(el('button',{class:'ghost small',text:'Open source',onclick:()=>window.perch.openUrl(m.sourceUrl)}));
  box.append(meta,el('p',{class:'small muted',text:'Speaker labels are estimates from the audio track. '+(m.sourceApp||'Manual recording')}));
  if (m.versions?.length) {
    const versions=el('details',{},[el('summary',{text:'Previous transcript edits'})]);
    for(const v of m.versions) versions.append(el('p',{text:'Line '+(v.lineIndex+1)+' · '+new Date(v.at).toLocaleString()+' · '+v.text}));
    box.append(versions);
  }
  if (m.attendees && m.attendees.length) {
    box.appendChild(el('p', { class: 'muted small', text: T('perch.meetings.attendees_label', 'Attendees') + ': ' + m.attendees.join(', ') }));
  }
  if (m.agenda) {
    box.appendChild(el('p', { class: 'muted small', text: T('perch.meetings.agenda_label', 'Agenda') + ': ' + m.agenda }));
  }
  if (m.decisions && m.decisions.length) {
    box.appendChild(el('h4', { text: T('perch.meetings.decisions', 'Decisions') }));
    const ul = el('ul', { class: 'list small' });
    for (const d of m.decisions) ul.appendChild(el('li', { text: d.text + (d.time ? ' [' + d.time + ']' : '') + ' (line ' + (d.line + 1) + ')' }));
    box.appendChild(ul);
  }
  if (m.actions && m.actions.length) {
    box.appendChild(el('h4', { text: T('perch.meetings.actions', 'Action items') }));
    const ul = el('ul', { class: 'list small' });
    m.actions.forEach((a, idx) => {
      const btn = el('button', { type: 'button', class: a.approved ? 'ghost small' : 'primary small', text: a.approved ? T('perch.meetings.approved', 'Reminder set') : T('perch.meetings.approve', 'Approve as reminder'), disabled: !!a.approved });
      btn.addEventListener('click', async () => { await call(window.perch.meetingsApproveAction({ meetingId: id, index: idx })); showMeeting(id); });
      const ownerTxt = a.owner || 'not stated';
      const dueTxt = a.due || 'not stated';
      ul.appendChild(el('li', {}, [el('div', { class: 'item-row' }, [
        el('div', { class: 'item-main' }, [
          el('div', { text: a.text }),
          el('div', { class: 'item-meta', text: 'Owner: ' + ownerTxt + ' | Due: ' + dueTxt + (a.time ? ' | ' + a.time : '') + ' | Line ' + (a.line + 1) })
        ]),
        el('div', { class: 'item-actions' }, [btn])
      ])]));
    });
    box.appendChild(ul);
  }

  // Export & audio retention controls
  const expMd = el('button', { type: 'button', class: 'ghost small', text: T('perch.meetings.export', 'Export Markdown') });
  expMd.addEventListener('click', async () => { const r = await call(window.perch.meetingsExport({ meetingId: id })); $('meeting-status').textContent = r.saved ? 'Exported: ' + r.path : ''; });
  const expDocx = el('button', { type: 'button', class: 'ghost small', text: T('perch.meetings.export_docx', 'Export DOCX') });
  expDocx.addEventListener('click', async () => { const r = await call(window.perch.meetingsExportDocx({ meetingId: id })); $('meeting-status').textContent = r.saved ? 'Exported: ' + r.path : ''; });
  const expPdf = el('button', { type: 'button', class: 'ghost small', text: T('perch.meetings.export_pdf', 'Export PDF') });
  expPdf.addEventListener('click', async () => { const r = await call(window.perch.meetingsExportPdf({ meetingId: id })); $('meeting-status').textContent = r.saved ? 'Exported: ' + r.path : ''; });
  const delAud = el('button', { type: 'button', class: 'ghost small', text: T('perch.meetings.delete_stored_audio', 'Delete audio'), disabled: !!m.audioDeleted });
  delAud.addEventListener('click', async () => { await call(window.perch.meetingsDeleteAudio(id)); showMeeting(id); loadMeetings(); });
  box.appendChild(el('div', { class: 'row wrap' }, [expMd, expDocx, expPdf, delAud]));

  // Speaker rename controls (inline input, no window.prompt in sandboxed Electron)
  const uniqueSpeakers = [...new Set((m.transcript || []).map((l) => l.speaker || 'Speaker'))];
  if (uniqueSpeakers.length) {
    box.appendChild(el('h4', { text: T('perch.meetings.speakers', 'Speakers') }));
    const sRow = el('div', { class: 'speaker-row' });
    for (const sp of uniqueSpeakers) {
      const wrap = el('span', { class: 'inline' });
      const inp = el('input', { type: 'text', value: sp, 'aria-label': 'Speaker name for ' + sp });
      inp.style.width = '110px';
      const saveBtn = el('button', { type: 'button', class: 'ghost small', text: T('perch.save', 'Save') });
      saveBtn.addEventListener('click', async () => {
        const next = inp.value.trim();
        if (next && next !== sp) { await call(window.perch.meetingsRenameSpeaker({ meetingId: id, speakerKey: sp, displayName: next })); showMeeting(id); }
      });
      wrap.appendChild(inp);
      wrap.appendChild(saveBtn);
      sRow.appendChild(wrap);
    }
    box.appendChild(sRow);
  }

  // Visual captures timeline
  if (m.visuals && m.visuals.length) {
    box.appendChild(el('h4', { text: T('perch.meetings.visuals', 'Visual captures') }));
    const grid = el('div', { class: 'visuals-grid' });
    for (const v of m.visuals) {
      const card = el('div', { class: 'visual-card' });
      const img = el('img', { alt: v.trigger || 'Meeting capture' });
      if (v.kind === 'screenshot') {
        call(window.perch.meetingsVisualsRead(v.id)).then((res) => { if (res && res.ok && res.base64) img.src = 'data:image/png;base64,' + res.base64; }).catch(() => {});
        card.appendChild(img);
      } else {
        card.appendChild(el('div', { class: 'badge', text: 'Clip (' + (v.trigger || 'mark') + ')' }));
      }
      card.appendChild(el('div', { class: 'item-meta', text: (v.trigger || '') + (v.ocr ? ' | ' + v.ocr.slice(0, 60) : '') }));
      const delV = el('button', { type: 'button', class: 'ghost small', text: T('perch.delete', 'Delete') });
      delV.addEventListener('click', async () => { await call(window.perch.meetingsVisualsDelete(v.id)); showMeeting(id); });
      card.appendChild(delV);
      grid.appendChild(card);
    }
    box.appendChild(grid);
  }

  // Searchable, editable transcript
  const tr = el('details', { class: 'action', open: true }, [el('summary', { text: T('perch.meetings.transcript', 'Transcript') })]);
  const sInp = el('input', { type: 'search', placeholder: T('perch.meetings.search_tx', 'Search transcript'), 'aria-label': 'Search transcript' });
  const body = el('div', { class: 'transcript' });
  const renderTxLines = (lines) => {
    clear(body);
    lines.forEach((l, idx) => {
      const realIdx = (m.transcript || []).indexOf(l);
      const row = el('div', { class: 'tx-line',tabindex:'-1','data-line':realIdx });
      const labelSpan = el('span', { class: 'small', text: (l.speaker || 'Speaker') + ' [' + new Date(l.ts).toLocaleTimeString() + ']: ' + l.text });
      const editBtn = el('button', { type: 'button', class: 'ghost small', text: T('perch.meetings.edit', 'Edit') });
      editBtn.addEventListener('click', () => {
        const inp = el('input', { type: 'text', value: l.text, 'aria-label': 'Edit transcript line' });
        inp.style.flex = '1';
        const saveL = el('button', { type: 'button', class: 'primary small', text: T('perch.save', 'Save') });
        const cancelL = el('button', { type: 'button', class: 'ghost small', text: T('perch.meetings.cancel', 'Cancel') });
        saveL.addEventListener('click', async () => {
          await call(window.perch.meetingsEditLine({ meetingId: id, lineIndex: realIdx >= 0 ? realIdx : idx, text: inp.value }));
          showMeeting(id);
        });
        cancelL.addEventListener('click', () => renderTxLines(lines));
        clear(row);
        row.appendChild(inp);
        row.appendChild(saveL);
        row.appendChild(cancelL);
        inp.focus();
      });
      row.appendChild(labelSpan);
      row.appendChild(editBtn);
      body.appendChild(row);
    });
  };
  sInp.addEventListener('input', () => {
    const q = sInp.value.trim().toLowerCase();
    const filtered = q ? (m.transcript || []).filter((l) => String(l.text || '').toLowerCase().includes(q) || String(l.speaker || '').toLowerCase().includes(q)) : (m.transcript || []);
    renderTxLines(filtered);
  });
  renderTxLines(m.transcript || []);
  tr.appendChild(sInp);
  tr.appendChild(body);
  box.appendChild(tr);
  if(jump>=0) {
    const target=body.querySelector('[data-line="'+jump+'"]');
    target?.focus();target?.scrollIntoView({block:'center'});
  }
}

// ---------- Media & system ----------
let timerTick = null;
async function loadMedia() {
  await updateTimerUi();
  try {
    const np = await call(window.perch.mediaNowPlaying());
    $('np-info').textContent = np.available ? ((np.title || '') + ' - ' + (np.artist || '') + (np.status ? ' (' + np.status + ')' : '')) : (np.reason || 'Transport controls only.');
  } catch { /* ignore */ }
  try {
    const b = await call(window.perch.mediaBattery());
    $('battery-info').textContent = b.available ? ('Battery: ' + b.percent + '%' + (b.charging ? ' (charging)' : '')) : ('Battery: ' + (b.reason || 'unavailable'));
  } catch { /* ignore */ }
  try {
    const s = await call(window.perch.mediaStats());
    $('stats-info').textContent = 'CPU: ' + s.cpuPercent + '% (' + s.processCpuPercent + '% app) · RAM: ' + Math.round(s.memoryUsedBytes / 1048576) + '/' + Math.round(s.memoryTotalBytes / 1048576) + ' MB · App: ' + Math.round(s.processMemoryBytes / 1048576) + ' MB';
  } catch { /* ignore */ }
  try {
    const settings = await call(window.perch.settingsGet());
    $('keep-awake').checked = !!(settings.perch && settings.perch.keepAwake);
  } catch { /* ignore */ }
  loadAgents();
}

async function updateTimerUi() {
  const st = await call(window.perch.timerState());
  const display = $('timer-display');
  const feathers = document.querySelectorAll('#tail span');
  if (!st.active) {
    display.textContent = '25:00';
    feathers.forEach((f) => f.classList.remove('on'));
    if (timerTick) { clearInterval(timerTick); timerTick = null; }
    return;
  }
  const render = async () => {
    const cur = await call(window.perch.timerState());
    if (!cur.active) { if (timerTick) { clearInterval(timerTick); timerTick = null; } display.textContent = '00:00'; return; }
    const ms = cur.kind === 'stopwatch' ? cur.elapsedMs : cur.remainingMs;
    display.textContent = formatMs(ms);
    if (cur.kind === 'timer' && cur.durationMs) {
      const frac = Math.max(0, Math.min(1, cur.remainingMs / cur.durationMs));
      const onCount = Math.ceil(frac * 5);
      feathers.forEach((f, i) => f.classList.toggle('on', i < onCount));
      if (cur.finished) { display.textContent = T('perch.media.finished', 'Done'); }
    } else {
      feathers.forEach((f, i) => f.classList.toggle('on', i < 5));
    }
  };
  await render();
  if (!timerTick) timerTick = setInterval(render, 250);
}

function formatMs(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60), s = total % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

// ---------- Agents ----------
async function loadAgents() {
  try {
    const pending = await call(window.perch.agentsPending());
    const box = $('agent-pending');
    clear(box);
    for (const p of pending) {
      const allow = el('button', { type: 'button', class: 'primary small', text: T('perch.agents.allow', 'Allow once') });
      const deny = el('button', { type: 'button', class: 'danger-btn small', text: T('perch.agents.deny', 'Deny') });
      allow.addEventListener('click', async () => { await window.perch.agentsRespond({ id: p.id, allow: true }); loadAgents(); });
      deny.addEventListener('click', async () => { await window.perch.agentsRespond({ id: p.id, allow: false }); loadAgents(); });
      box.appendChild(el('div', { class: 'card' }, [
        el('div', { class: 'item-title', text: p.tool + ': ' + p.summary }),
        el('pre', { class: 'code', text: p.command || '(no command provided)' }),
        el('div', { class: 'row' }, [allow, deny])
      ]));
    }
    const events = await call(window.perch.agentsEvents());
    const ul = $('agent-events');
    clear(ul);
    for (const ev of events.slice(0, 20)) {
      ul.appendChild(el('li', {}, [el('div', { class: 'item-row' }, [
        el('div', { class: 'item-main' }, [el('div', { class: 'item-title', text: ev.tool + ' · ' + ev.kind }), el('div', { class: 'item-meta', text: (ev.summary || ev.command || '').slice(0, 140) + ' · ' + ev.status })]),
        el('div', { class: 'item-meta', text: new Date(ev.createdAt).toLocaleTimeString() })
      ])]));
    }
    if (!ul.children.length) ul.appendChild(el('li', {}, [el('span', { class: 'muted small', text: T('perch.agents.empty', 'No agent events yet. Set up hooks to watch Claude Code or Codex.') })]));
  } catch { /* ignore */ }
}

// ---------- Tools ----------
let cameraStream = null, cameraEpoch=0;
let tpRaf = null;
let tpPos = 0;
let tpPlaying = false;
let tpScript = '';
let tpPaused = false, tpEpoch = 0, tpMeter = null;

async function loadTools() {
  try { $('scratchpad').value = await call(window.perch.scratchGet()); } catch { /* ignore */ }
  await loadScripts();
  await loadDataSummary();
}

async function loadDataSummary() {
  try {
    const s = await call(window.perch.dataSummary());
    $('data-summary').textContent = 'Encryption: ' + s.encryption + ' · Clipboard: ' + s.clipboard + ' · Shelf: ' + s.shelf + ' · Calendars: ' + s.calendarFeeds + ' · Scripts: ' + s.scripts + ' · Meetings: ' + s.meetings + ' · Agent events: ' + s.agentEvents + ' · Data folder: ' + s.dataDir;
  } catch { /* ignore */ }
}

async function loadScripts() {
  const sel = $('script-select');
  let list = [];
  try { list = await call(window.perch.scriptsList()); } catch { /* ignore */ }
  const current = sel.value;
  clear(sel);
  sel.appendChild(el('option', { value: '', text: T('perch.tools.choose_script', '-- choose a script --') }));
  for (const s of list) sel.appendChild(el('option', { value: String(s.id), text: s.title }));
  if (current) sel.value = current;
  window.__scripts = list;
  $('tp-note').textContent = window.perch.platform === 'linux'
    ? 'Screen-capture exclusion is not reliable on Linux; local sound detection also responds to background noise.'
    : 'Screen-capture exclusion uses the OS content-protection API. Focus the script for Space, Home and speed arrows. Local sound detection responds to noise too.';
}

function stopCamera(updateBtn) {
  cameraEpoch++;
  $('camera-panel').hidden=true;
  $('camera-answer').textContent=$('camera-question').value='';
  $('wave-pause').checked=false;
  window.dispatchEvent(new Event('mirror-ended'));
  if (cameraStream) { for (const t of cameraStream.getTracks()) t.stop(); cameraStream = null; }
  const v = $('camera');
  v.srcObject = null;
  v.classList.add('hidden');
  $('camera-toggle').textContent = T('perch.tools.camera', 'Camera mirror');
}

async function toggleCamera() {
  if (cameraStream) { stopCamera(); return; }
  try {
    const epoch=++cameraEpoch;
    const stream=await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if(epoch!==cameraEpoch||state.activeTab!=='tools'||!state.expanded){ stream.getTracks().forEach(t=>t.stop());return; }
    cameraStream=stream;
    $('camera-panel').hidden=false;
    for(const track of stream.getTracks()) track.onended=()=>{if(cameraStream===stream)stopCamera();};
    const v = $('camera');
    v.srcObject = cameraStream;
    v.classList.remove('hidden');
    $('camera-toggle').textContent = T('perch.tools.camera_off', 'Stop camera');
  } catch (e) { $('tool-result').classList.remove('hidden'); $('tool-result').textContent = 'Camera unavailable: ' + String((e && e.message) || e); }
}

function releaseMeter() {
  tpEpoch++;
  tpMeter?.stop();
  tpMeter = null;
}
async function syncMeter() {
  releaseMeter();
  if (!tpPlaying || !$('tp-voice').checked) return;
  const epoch = tpEpoch;
  try {
    const meter = await openLevelMeter();
    if (tpEpoch !== epoch) meter.stop();
    else tpMeter = meter;
  } catch {
    if (tpEpoch !== epoch) return;
    $('tp-voice').checked = false;
    setPromptPaused(true);
    $('tp-note').textContent = 'Microphone unavailable. Resume for manual scrolling.';
  }
}
function setPromptPaused(paused) {
  tpPaused = paused;
  $('tp-pause').textContent = paused ? 'Resume' : 'Pause';
}
function stopPrompt() {
  tpPlaying = false;
  if (tpRaf) { cancelAnimationFrame(tpRaf); tpRaf = null; }
  releaseMeter();
  for (const id of ['tp-stage','tp-controls','tp-stop']) $(id).classList.add('hidden');
  window.perch.teleprompterProtection(false).catch(() => {});
}

function startPrompt() {
  tpScript = $('script-body').value.trim();
  if (!tpScript) { $('tp-note').textContent = T('perch.tools.empty_script', 'Write or paste a script first.'); return; }
  if (tpPlaying) stopPrompt();
  const stage = $('tp-stage'), script = $('tp-text');
  script.textContent = tpScript;
  for (const id of ['tp-stage','tp-controls','tp-stop']) $(id).classList.remove('hidden');
  tpPos = 0;
  tpPlaying = true;
  setPromptPaused(false);
  stage.focus();
  $('tp-controls').scrollIntoView({block:'nearest'});
  let last = performance.now();
  window.perch.teleprompterProtection($('tp-protect').checked).catch(() => {});
  syncMeter();
  const step = now => {
    if (!tpPlaying) return;
    const speed = Number($('tp-speed').value);
    const mic = $('tp-voice').checked;
    const moving = !tpPaused && (!mic || !!tpMeter?.active(now));
    tpPos = advancePrompt(tpPos, speed, now-last, moving);
    last = now;
    script.style.fontSize = Math.min(64, Math.max(16, Number($('tp-font').value) || 28)) + 'px';
    const end = script.scrollHeight;
    if (tpPos >= end) { stopPrompt(); return; }
    script.style.transform = 'translateY(' + (-tpPos) + 'px)' + ($('tp-mirror').checked ? ' scaleX(-1)' : '');
    $('tp-seek').max = Math.max(0,end-1);
    $('tp-seek').value = Math.floor(tpPos);
    const status = Math.floor(100*tpPos/end) + '% · ' + speed + ' px/s' +
      (tpPaused ? ' · Paused' : mic ? (moving ? ' · Mic active' : ' · Listening') : '');
    $('tp-seek').setAttribute('aria-valuetext',Math.floor(tpPos)+' of '+end+' pixels');
    if ($('tp-progress').textContent !== status) $('tp-progress').textContent = status;
    tpRaf = requestAnimationFrame(step);
  };
  tpRaf = requestAnimationFrame(step);
}

// ---------- Events & boot ----------
function wire() {
  const grip = $('pill');
  let gripStart = null, moved = false;
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    gripStart = { x: e.screenX, offset: innerWidth / 2 - e.clientX };
    moved = false;
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointercancel', () => { gripStart = null; });
  grip.addEventListener('pointerup', e => {
    if (!gripStart) return;
    moved = Math.abs(e.screenX - gripStart.x) >= 4;
    if (moved) window.perch.move(e.screenX + gripStart.offset);
    gripStart = null;
  });
  grip.addEventListener('click', e => {
    if (!moved || e.detail === 0) window.perch.expand(state.activeTab);
  });
  $('pill').addEventListener('pointerenter', () => { notchHovered = true; applyStatus(lastNotchStatus); });
  $('pill').addEventListener('pointerleave', () => { notchHovered = false; applyStatus(lastNotchStatus); });
  $('pill').addEventListener('focus', () => { notchHovered = true; applyStatus(lastNotchStatus); });
  $('pill').addEventListener('blur', () => { notchHovered = false; applyStatus(lastNotchStatus); });
  $('pill').addEventListener('keydown', (ev) => {
    if (!RN) return;
    if (ev.key === 'ArrowRight' || ev.key === ']') { ev.preventDefault(); setNotchFace(RN.nextFace(activeNotchFace, 1), true); }
    if (ev.key === 'ArrowLeft' || ev.key === '[') { ev.preventDefault(); setNotchFace(RN.nextFace(activeNotchFace, -1), true); }
  });
  document.querySelectorAll('[data-face-btn]').forEach((b) => {
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setNotchFace(b.getAttribute('data-face-btn'), true);
    });
  });
  window.perch.on('perch:key-expiry', (st) => {
    if (!st) return;
    notchKeyStatus = { ...notchKeyStatus, ...st };
    applyStatus(lastNotchStatus);
  });
  window.perch.on('perch:db-status', (st) => {
    if (!st) return;
    notchDbStatus = { ...notchDbStatus, ...st };
    if (st.recovered && !notchFacePinned) setNotchFace('recovery', false);
    else applyStatus(lastNotchStatus);
  });
  window.perch.on('perch:voice-status', (st) => {
    if (!st) return;
    notchVoiceStatus = { ...notchVoiceStatus, ...st };
    if (st.installing && !notchFacePinned) setNotchFace('voice', false);
    else applyStatus(lastNotchStatus);
  });
  $('collapse-btn').addEventListener('click', () => { window.perch.collapse(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { window.perch.collapse(); }
  });
  $('customize-tabs').addEventListener('click', () => {
    const bar = $('customize-bar');
    const show = bar.classList.contains('hidden');
    bar.classList.toggle('hidden', !show);
    $('customize-tabs').setAttribute('aria-expanded', show ? 'true' : 'false');
    if (show) renderCustomize();
  });
  $('display-select').addEventListener('change', async (ev) => { await window.perch.setDisplay(ev.target.value); });

  // Today
  $('cal-add').addEventListener('click', async () => {
    try {
      await call(window.perch.calendarAddFeed({ name: $('cal-name').value.trim() || 'Calendar', url: $('cal-url').value.trim() }));
      $('cal-url').value = ''; $('cal-name').value = '';
      loadToday();
    } catch (e) { $('cal-errors').textContent = String(e.message || e); }
  });
  $('refresh-cal').addEventListener('click', async () => { try { await window.perch.calendarEvents({ refresh: true }); } catch { /* ignore */ } loadToday(); });
  $('cal-snooze').addEventListener('click', async () => { await window.perch.calendarSnooze(10); $('alert-bar').classList.add('hidden'); });
  $('rem-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = $('rem-input').value.trim();
    if (!text) return;
    try {
      await call(window.perch.remindersAdd({ text }));
      $('rem-input').value = '';
      $('rem-confirm').classList.add('hidden');
      loadReminders();
    } catch (e) {
      const msg = String(e.message || e);
      if (/कल|kal/i.test(text) && /confirm|ambiguous|confirm/i.test(msg)) {
        $('rem-confirm').classList.remove('hidden');
        clear($('rem-confirm'));
        $('rem-confirm').appendChild(document.createTextNode(msg + ' '));
        const tom = el('button', { type: 'button', class: 'ghost small', text: T('perch.reminders.tomorrow', 'Means tomorrow') });
        tom.addEventListener('click', async () => { try { await call(window.perch.remindersAdd({ text, confirmKal: 'tomorrow' })); $('rem-input').value = ''; $('rem-confirm').classList.add('hidden'); loadReminders(); } catch (err) { $('rem-confirm').textContent = String(err.message || err); } });
        const yes = el('button', { type: 'button', class: 'ghost small', text: T('perch.reminders.yesterday', 'Means yesterday') });
        yes.addEventListener('click', async () => { try { await call(window.perch.remindersAdd({ text, confirmKal: 'yesterday' })); $('rem-input').value = ''; $('rem-confirm').classList.add('hidden'); loadReminders(); } catch (err) { $('rem-confirm').textContent = String(err.message || err); } });
        $('rem-confirm').appendChild(tom);
        $('rem-confirm').appendChild(yes);
      } else { $('rem-confirm').classList.remove('hidden'); $('rem-confirm').textContent = msg; }
    }
  });

  // Clipboard
  $('clip-enable').addEventListener('click', async () => {
    try {
      const st = await call(window.perch.clipboardSetEnabled({ enabled: true, consent: true }));
      if (state.settings) state.settings.clipboard = { ...(state.settings.clipboard || {}), enabled: !!st.enabled };
      await loadClipboard();
    } catch (e) {
      $('clip-consent').classList.remove('hidden');
      const err = el('p', { class: 'warn small', text: String((e && e.message) || e) });
      $('clip-consent').appendChild(err);
    }
  });
  $('clip-decline').addEventListener('click', () => { $('clip-consent').classList.add('hidden'); });
  $('clip-pause').addEventListener('click', async () => { const st = await call(window.perch.clipboardStatus()); await call(window.perch.clipboardSetPaused(!st.paused)); loadClipboard(); });
  $('clip-forget').addEventListener('click', async () => { await window.perch.clipboardForgetLast(); renderClipList($('clip-search').value); });
  $('clip-clear').addEventListener('click', async () => { await call(window.perch.clipboardClearAll()); renderClipList($('clip-search').value); });
  $('clip-save-settings').addEventListener('click', async () => {
    await call(window.perch.clipboardSetEnabled({
      retentionDays: Number($('clip-days').value), maxItems: Number($('clip-max').value),
      exclusions: $('clip-exclusions').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    }));
    loadClipboard();
  });
  $('clip-disable').addEventListener('click', async () => { await call(window.perch.clipboardSetEnabled({ enabled: false })); loadClipboard(); });
  $('clip-search').addEventListener('input', () => { if (clipSearchTimer) clearTimeout(clipSearchTimer); clipSearchTimer = setTimeout(() => renderClipList($('clip-search').value), 200); });

  // Shelf
  const holdOpen = (v) => { if (window.perch && typeof window.perch.setHoldOpen === 'function') window.perch.setHoldOpen(!!v).catch(() => {}); };
  document.addEventListener('dragenter', () => holdOpen(true));
  document.addEventListener('drop', () => holdOpen(false));
  document.addEventListener('dragend', () => holdOpen(false));
  document.addEventListener('focusin', (ev) => { if (ev.target && ev.target.tagName === 'SELECT') holdOpen(true); });
  document.addEventListener('focusout', (ev) => { if (ev.target && ev.target.tagName === 'SELECT') holdOpen(false); });
  $('shelf-pick').addEventListener('click', async () => { await call(window.perch.shelfPick()); loadShelf(); });
  const drop = $('shelf-drop');
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    drop.classList.remove('drag');
    const paths = [];
    for (const f of ev.dataTransfer.files) { const p = window.perch.filePathFor(f); if (p) paths.push(p); }
    if (paths.length) { await call(window.perch.shelfAdd(paths)); loadShelf(); }
    else $('shelf-status').textContent = 'Could not read dropped file paths.';
  });
  $('shelf-compress').addEventListener('click', async () => {
    const ids = selectedShelfIds();
    if (!ids.length) { $('shelf-status').textContent = 'Select files first.'; return; }
    try { const r = await call(window.perch.shelfCompress(ids)); $('shelf-status').textContent = 'Compressed: ' + r.path; } catch (e) { $('shelf-status').textContent = String(e.message || e); }
  });
  $('shelf-summarize').addEventListener('click', async () => {
    const ids = selectedShelfIds();
    if (!ids.length) { $('shelf-status').textContent = 'Select files first.'; return; }
    $('shelf-summary').classList.remove('hidden');
    $('shelf-summary').textContent = 'Summarising...';
    try { $('shelf-summary').textContent = await call(window.perch.shelfSummarize(ids)); } catch (e) { $('shelf-summary').textContent = String(e.message || e); }
  });

  // Meetings
  let detectedCallInfo = null;
  $('meeting-record').addEventListener('click', () => startRecording());
  $('meeting-pause').addEventListener('click', async () => {
    if (!activeMeetingPaused) await drainSegments();
    const r = await call(window.perch.meetingsPause(!activeMeetingPaused));
    if (!r.paused) beginSegments();
    setRecordingUi(true, !!r.paused);
  });
  $('meeting-off-1').addEventListener('click', async () => {
    await drainSegments();
    if (!activeMeetingPaused) beginSegments();
    const r = await call(window.perch.meetingsOffRecord(1));
    $('meeting-status').textContent = 'Off record 1m: removed ' + r.removedChunks + ' audio, ' + r.removedLines + ' lines, ' + r.removedVisuals + ' visuals.';
  });
  $('meeting-off-5').addEventListener('click', async () => {
    await drainSegments();
    if (!activeMeetingPaused) beginSegments();
    const r = await call(window.perch.meetingsOffRecord(5));
    $('meeting-status').textContent = 'Off record 5m: removed ' + r.removedChunks + ' audio, ' + r.removedLines + ' lines, ' + r.removedVisuals + ' visuals.';
  });
  $('meeting-mark').addEventListener('click', async () => {
    const r = await call(window.perch.meetingsMarkMoment({ trigger: 'manual' }));
    $('meeting-status').textContent = r.saved ? 'Moment marked and screenshot saved.' : (r.paused ? 'Capture paused: ' + r.reason : ('Mark: ' + (r.reason || r.error || 'skipped')));
  });
  $('meeting-stop').addEventListener('click', stopRecording);
  $('meeting-cancel').addEventListener('click', cancelRecording);
  $('meeting-save-notes').addEventListener('click', saveMeetingSettings);
  $('meeting-cloud-tx').addEventListener('change', saveMeetingSettings);
  $('meeting-cloud-sum').addEventListener('change', saveMeetingSettings);
  $('meeting-capture-visuals').addEventListener('change', saveMeetingSettings);
  $('meeting-post-mode').addEventListener('change', saveMeetingSettings);
  $('meeting-delete-audio').addEventListener('change', saveMeetingSettings);
  $('meeting-detect-btn').addEventListener('click', async () => {
    const det = await call(window.perch.meetingsDetectCall());
    detectedCallInfo = det;
    if (det && det.detected) {
      $('meeting-call-text').textContent = 'Record this meeting? Detected: ' + (det.appLabel || det.title);
      $('meeting-call-banner').classList.remove('hidden');
    } else {
      $('meeting-call-banner').classList.add('hidden');
      $('meeting-status').textContent = T('perch.meetings.no_call', 'No active call detected.');
    }
  });
  $('meeting-call-record').addEventListener('click', () => {
    startRecording({
      title: (detectedCallInfo && detectedCallInfo.title) || undefined,
      source: 'detected',
      sourceApp: (detectedCallInfo && detectedCallInfo.app) || ''
    });
  });
  $('meeting-call-dismiss').addEventListener('click', () => { $('meeting-call-banner').classList.add('hidden'); });
  $('meeting-notice-btn').addEventListener('click', async () => {
    const r = await call(window.perch.meetingsChatNotice());
    try { await navigator.clipboard.writeText(r.text); $('meeting-status').textContent = T('perch.meetings.notice_copied', 'Recording notice copied for meeting chat.'); }
    catch { $('meeting-status').textContent = r.text; }
  });
  $('meeting-ask-btn').addEventListener('click', async () => {
    const q = $('meeting-ask-input').value.trim();
    if (!q) return;
    const out = $('meeting-ask-result');
    out.classList.remove('hidden');
    const r = await call(window.perch.meetingsAsk(q));
    out.textContent = r.answer + (r.citations && r.citations.length ? '\nSources: ' + r.citations.map((c) => '[' + c.title + ' @ ' + (c.timeLabel || c.time || '') + ']').join(', ') : '');
  });
  $('meeting-ask-input').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') $('meeting-ask-btn').click(); });

  // Media
  $('timer-start').addEventListener('click', async () => { await call(window.perch.timer({ action: 'start', minutes: Number($('timer-min').value) || 25 })); updateTimerUi(); });
  $('timer-pause').addEventListener('click', async () => { const st = await call(window.perch.timerState()); await call(window.perch.timer({ action: st.paused ? 'resume' : 'pause' })); updateTimerUi(); });
  $('timer-reset').addEventListener('click', async () => { await call(window.perch.timer({ action: 'reset' })); updateTimerUi(); });
  $('stopwatch-start').addEventListener('click', async () => { await call(window.perch.timer({ action: 'stopwatch' })); updateTimerUi(); });
  for (const [id, action] of [['np-prev', 'previous'], ['np-play', 'play_pause'], ['np-next', 'next']]) {
    $(id).addEventListener('click', async () => { const r = await call(window.perch.mediaAction(action)); if (!r.ok) $('media-note').textContent = r.error || ''; });
  }
  $('vol-down').addEventListener('click', () => window.perch.mediaVolume('volume_down'));
  $('vol-up').addEventListener('click', () => window.perch.mediaVolume('volume_up'));
  $('vol-mute').addEventListener('click', () => window.perch.mediaVolume('mute'));
  $('bright-down').addEventListener('click', async () => { const r = await call(window.perch.mediaBrightness(-1)); if (!r.ok) $('media-note').textContent = r.error || ''; });
  $('bright-up').addEventListener('click', async () => { const r = await call(window.perch.mediaBrightness(1)); if (!r.ok) $('media-note').textContent = r.error || ''; });
  $('keep-awake').addEventListener('change', async () => { const r = await call(window.perch.keepAwake($('keep-awake').checked)); if (!r.ok) $('media-note').textContent = r.reason || r.error || ''; });
  $('agent-hooks').addEventListener('click', async () => {
    const cfg = await call(window.perch.agentsHookConfig());
    const pre = $('agent-hook-config');
    pre.classList.remove('hidden');
    pre.textContent = JSON.stringify(cfg.claude, null, 2) + '\n\nCodex:\n' + cfg.codex.snippet;
  });

  // Tools
  $('scratchpad').addEventListener('input', () => { window.perch.scratchSet($('scratchpad').value); });
  $('tool-colour').addEventListener('click', async () => {
    try { const r = await call(window.perch.captureColour()); $('colour-result').textContent = 'Copied ' + r.hex; } catch (e) { $('colour-result').textContent = String(e.message || e); }
  });
  $('tool-ocr').addEventListener('click', () => window.perch.regionSelect('ocr'));
  $('tool-explain').addEventListener('click', () => window.perch.regionSelect('explain'));
  $('tool-translate').addEventListener('click', () => window.perch.regionSelect('translate'));
  $('tool-fix').addEventListener('click', () => window.perch.regionSelect('fix'));
  $('camera-toggle').addEventListener('click', toggleCamera);
  $('script-select').addEventListener('change', () => {
    const s = (window.__scripts || []).find((x) => String(x.id) === $('script-select').value);
    if (s) { $('script-title').value = s.title; $('script-body').value = s.body; }
  });
  $('script-new').addEventListener('click', () => { $('script-select').value = ''; $('script-title').value = ''; $('script-body').value = ''; });
  $('script-save').addEventListener('click', async () => {
    const id = $('script-select').value ? Number($('script-select').value) : undefined;
    await call(window.perch.scriptsSave({ id, title: $('script-title').value.trim() || 'Untitled', body: $('script-body').value }));
    await loadScripts();
  });
  $('script-delete').addEventListener('click', async () => {
    if (!$('script-select').value) return;
    await window.perch.scriptsRemove(Number($('script-select').value));
    $('script-select').value = ''; $('script-title').value = ''; $('script-body').value = '';
    await loadScripts();
  });
  $('tp-voice').addEventListener('change',syncMeter);
  $('tp-pause').addEventListener('click',()=>setPromptPaused(!tpPaused));
  $('tp-seek').oninput=()=>{tpPos=Number($('tp-seek').value);};
  $('tp-contrast').onchange=()=>$('tp-stage').classList.toggle('high-contrast',$('tp-contrast').checked);
  $('tp-reset').addEventListener('click',()=>{tpPos=0;});
  $('tp-protect').addEventListener('change',()=>{
    if (tpPlaying) window.perch.teleprompterProtection($('tp-protect').checked).catch(()=>{});
  });
  $('tp-stage').addEventListener('keydown',e=>{
    if (e.key === ' ') setPromptPaused(!tpPaused);
    else if (e.key === 'Home') tpPos=0;
    else if (e.key === 'ArrowUp') $('tp-speed').stepUp(5);
    else if (e.key === 'ArrowDown') $('tp-speed').stepDown(5);
    else return;
    e.preventDefault();
  });
  $('tp-start').addEventListener('click', startPrompt);
  $('tp-stop').addEventListener('click', stopPrompt);
  $('data-export').addEventListener('click', async () => { const r = await call(window.perch.dataExport('all')); $('data-status').textContent = r.saved ? 'Exported to ' + r.path : ''; });
  $('data-delete').addEventListener('click', async () => { const r = await call(window.perch.dataDelete('all')); $('data-status').textContent = r.deleted ? 'Deleted.' : 'Cancelled.'; loadDataSummary(); });

  window.perch.on('perch:state', (s) => {
    state.displayId = s.displayId;
    setExpanded(s.expanded);
    if (s.expanded) loadDisplays();
  });
  window.perch.on('perch:tab', (tab) => { if (tab) switchTab(tab); });
  window.perch.on('perch:clipboard-changed', () => { if (state.expanded && state.activeTab === 'clipboard') renderClipList($('clip-search').value); });
  window.perch.on('perch:meeting', (st) => { setRecordingUi(!!st.recording, !!st.paused); applyStatus(lastNotchStatus); });
  window.perch.on('perch:meeting-visual', () => { if (state.activeTab === 'meetings') loadMeetings(); });
  window.perch.on('perch:timer', () => { updateTimerUi(); });
  window.perch.on('perch:agent', () => { if (state.activeTab === 'media') loadAgents(); });
  window.perch.on('perch:alert', (a) => {
    const bar = $('alert-bar');
    bar.classList.remove('hidden');
    bar.textContent = a.text || '';
  });
  window.perch.on('perch:region-rect', async (payload) => {
    const rect = payload && payload.rect;
    const mode = (payload && payload.mode) || 'ocr';
    $('tool-result').classList.remove('hidden');
    $('tool-result').textContent = 'Reading screen text...';
    try {
      if (mode === 'ocr') { const r = await call(window.perch.ocrRegion(rect)); $('tool-result').textContent = r.text || '(no text found)'; }
      else {
        const r = await call(window.perch.selectAsk({ rect, mode }));
        $('tool-result').textContent = 'Screen text:\n' + r.text + '\n\nKestrel:\n' + r.answer;
      }
    } catch (e) { $('tool-result').textContent = String(e.message || e); }
  });
  window.perch.on('kill:triggered', () => { cancelRecording(); stopPrompt(); stopCamera(); });
  window.perch.on('perch:status', (st) => { if (st) applyStatus(st); });
}

const NOTCH_EYES = {
  focused: {
    left: 'M0 3.2 L19 0.8 L19 11.2 L0 8.8 Z',
    right: 'M0 0.8 L19 3.2 L19 8.8 L0 11.2 Z'
  },
  vibing: {
    left: 'M0 6 A9.5 6 0 0 1 19 6 L19 11.5 Q9.5 9.2 0 11.5 Z',
    right: 'M0 6 A9.5 6 0 0 1 19 6 L19 11.5 Q9.5 9.2 0 11.5 Z'
  },
  proud: {
    left: 'M0 6.5 A9.5 6 0 0 1 19 6.5 L19 11.5 Q9.5 6.8 0 11.5 Z',
    right: 'M0 6.5 A9.5 6 0 0 1 19 6.5 L19 11.5 Q9.5 6.8 0 11.5 Z'
  },
  sleepy: {
    left: 'M0 2.5 L19 2.5 L19 5.5 Q9.5 12 0 5.5 Z',
    right: 'M0 2.5 L19 2.5 L19 5.5 Q9.5 12 0 5.5 Z'
  }
};

let lastNotchStatus = { kind: 'idle', text: 'Ready', detail: '' };
let notchHovered = false;
let activeNotchFace = 'idle';
let notchFacePinned = false;
let notchDbStatus = { schema: 0, ok: true, recovered: false, backupOk: false };
let notchKeyStatus = { total: 0, expired: 0, missing: 0, malformed: 0, expiring: 0, worstSeverity: 'ok' };
let notchVoiceStatus = { installing: false, ok: false, label: 'Mic ready' };
const RN = (typeof RopeNotch !== 'undefined') ? RopeNotch : null;

function setNotchFace(face, pinned = false) {
  activeNotchFace = RN ? RN.normalizeFace(face) : (face || 'idle');
  notchFacePinned = !!pinned && activeNotchFace !== 'idle';
  document.querySelectorAll('[data-face-btn]').forEach((b) => {
    b.setAttribute('aria-selected', b.getAttribute('data-face-btn') === activeNotchFace ? 'true' : 'false');
  });
  applyStatus(lastNotchStatus);
}

function moodForStatus(st) {
  const kind = (st && st.kind) || 'idle';
  const text = String((st && st.text) || '');
  if (activeNotchFace === 'voice') return 'vibing';
  if (activeNotchFace === 'recovery' || activeNotchFace === 'keys' || activeNotchFace === 'prompter') return 'focused';
  if (document.body.dataset.recording === 'true' || kind === 'recording') return 'focused';
  if (kind === 'timer' && /done/i.test(text)) return 'proud';
  if (kind === 'timer' || kind === 'stopwatch' || kind === 'task') return 'focused';
  if (kind === 'voice' || kind === 'media' || kind === 'playing') return 'vibing';
  if (kind === 'meeting' || kind === 'agent') return 'proud';
  if (notchHovered) return 'proud';
  return 'sleepy';
}

function faceReadout(effectiveKind) {
  if (activeNotchFace === 'voice') {
    return { text: notchVoiceStatus.installing ? 'Installing' : (effectiveKind === 'recording' ? 'Recording' : (notchVoiceStatus.label || 'Mic ready')), wave: true };
  }
  if (activeNotchFace === 'recovery') {
    if (notchDbStatus.recovered) return { text: 'Recovered', wave: false };
    if (!notchDbStatus.ok) return { text: 'DB Issue', wave: false };
    return { text: 'DB v' + (notchDbStatus.schema || 4) + (notchDbStatus.backupOk ? ' OK' : ''), wave: false };
  }
  if (activeNotchFace === 'keys') {
    const crit = (notchKeyStatus.expired || 0) + (notchKeyStatus.missing || 0) + (notchKeyStatus.malformed || 0);
    if (crit > 0) return { text: crit + ' key alert', wave: false };
    if ((notchKeyStatus.expiring || 0) > 0) return { text: notchKeyStatus.expiring + ' expiring', wave: false };
    return { text: 'Keys OK', wave: false };
  }
  if (activeNotchFace === 'prompter') {
    const scratch = $('scratchpad') ? $('scratchpad').value.trim().split(/\r?\n/)[0] : '';
    return { text: scratch ? scratch.slice(0, 20) : (lastNotchStatus.detail || 'Pinned note'), wave: false };
  }
  return { text: lastNotchStatus.text || 'Ready', wave: false };
}

function setNotchMood(mood) {
  const notch = $('pill');
  const eyes = NOTCH_EYES[mood] || NOTCH_EYES.sleepy;
  notch.setAttribute('data-mood', mood);
  const left = $('eye-left-path');
  const right = $('eye-right-path');
  if (left) left.setAttribute('d', eyes.left);
  if (right) right.setAttribute('d', eyes.right);
}

function applyStatus(st) {
  lastNotchStatus = st || { kind: 'idle', text: 'Ready', detail: '' };
  const effectiveKind = document.body.dataset.recording === 'true' ? 'recording' : (lastNotchStatus.kind || 'idle');
  const notch = $('pill');
  notch.setAttribute('data-kind', effectiveKind);
  notch.setAttribute('data-face', activeNotchFace);
  notch.setAttribute('data-key-sev', notchKeyStatus.worstSeverity || 'ok');
  const readout = faceReadout(effectiveKind);
  $('pill-status').textContent = readout.text;
  const wave = $('notch-wave');
  if (wave) wave.classList.toggle('hidden', !readout.wave);
  $('pill-dot').setAttribute('data-kind', effectiveKind);
  $('head-status').textContent = lastNotchStatus.text ? (lastNotchStatus.text + (lastNotchStatus.detail ? ' · ' + lastNotchStatus.detail : '')) : 'Ready';
  setNotchMood(moodForStatus({ ...lastNotchStatus, kind: effectiveKind }));
}

function applyBeaconDocked(docked) {
  const m = $('notch-mascot');
  const notch = $('pill');
  if (m) m.classList.toggle('hidden', !docked);
  if (notch) notch.setAttribute('data-beacon-docked', docked ? 'true' : 'false');
}

function wireNotchMascot() {
  const m = $('notch-mascot');
  if (!m || m.dataset.wired) return;
  m.dataset.wired = '1';
  let drag = null;
  m.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    drag = { sx: e.screenX, sy: e.screenY, undocked: false };
    try { m.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  m.addEventListener('pointermove', (e) => {
    if (!drag || drag.undocked) return;
    e.stopPropagation();
    const dy = e.screenY - drag.sy;
    const dist = Math.hypot(e.screenX - drag.sx, dy);
    if (dy > 26 || dist > 48) {
      drag.undocked = true;
      if (typeof window.perch.beaconUndock === 'function') {
        window.perch.beaconUndock(e.screenX, Math.max(80, e.screenY)).catch(() => {});
      }
    }
  });
  m.addEventListener('pointerup', (e) => {
    e.stopPropagation();
    const wasDrag = drag && drag.undocked;
    drag = null;
    if (!wasDrag && typeof window.perch.beaconToggleFromNotch === 'function') {
      window.perch.beaconToggleFromNotch().catch(() => {});
    }
  });
  m.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
  m.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (typeof window.perch.beaconUndock === 'function') {
      window.perch.beaconUndock(e.screenX, Math.max(96, e.screenY + 48)).catch(() => {});
    }
  });
  m.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (typeof window.perch.beaconToggleFromNotch === 'function') {
        window.perch.beaconToggleFromNotch().catch(() => {});
      }
    }
  });
}

async function boot() {
  wire();
  wireNotchMascot();
  const st = await call(window.perch.getState());
  state.settings = st.settings || {};
  state.displayId = st.displayId;
  state.tabs = (st.settings && st.settings.tabs) || state.tabs;
  state.hiddenTabs = (st.settings && st.settings.hiddenTabs) || [];
  document.body.dataset.platform = st.platform || window.perch.platform;
  if (window.perch.platform === 'linux') $('tp-protect').disabled = true;
  try {
    const loc = await call(window.perch.localeGet((st.settings && st.settings.uiLanguage) || 'en'));
    dict = loc.dict || {};
  } catch { dict = {}; }
  applyLocale();
  applyStatus(st.status || { kind: 'idle', text: 'Ready' });
  applyBeaconDocked(!!st.beaconDocked);
  setExpanded(!!st.expanded);
  window.perch.on('perch:beacon-docked', (d) => applyBeaconDocked(!!(d && d.docked)));
  window.perch.on('locale:changed', (e) => { dict = (e && e.dict) || dict; applyLocale(); renderTabs(); });
  window.perch.on('settings:changed', (s) => { if (s && s.perch) { state.settings = s.perch; state.tabs = s.perch.tabs || state.tabs; state.hiddenTabs = s.perch.hiddenTabs || []; renderTabs(); } });
  loadDisplays();
  if (state.expanded) switchTab(state.activeTab);
  else loadToday();
}

// Approval prompt on Perch: click, Y/N, Enter or Escape.
let activeConsentId = null;
function renderConsent(e) {
  const bar = $('consent-bar');
  if (!bar) return;
  if (e && e.type === 'request') {
    activeConsentId = e.id;
    $('consent-cat').textContent = e.category || 'Permission needed';
    $('consent-summary').textContent = e.summary || 'Allow this action?';
    $('consent-detail').textContent = e.detail || '';
    bar.classList.remove('hidden');
    try { if (typeof setExpanded === 'function' && !state.expanded) setExpanded(true); } catch { /* ignore */ }
  } else if (e && e.type === 'resolved') {
    if (!activeConsentId || e.id === activeConsentId) { activeConsentId = null; bar.classList.add('hidden'); }
  }
}
function answerConsent(allow) {
  if (!activeConsentId) return;
  const id = activeConsentId;
  activeConsentId = null;
  $('consent-bar').classList.add('hidden');
  try { Promise.resolve(window.perch.consentRespond(id, !!allow)).catch(() => {}); } catch { /* ignore */ }
}
if (window.perch && typeof window.perch.on === 'function') {
  window.perch.on('consent:event', renderConsent);
  const cb = $('consent-allow'); if (cb) cb.addEventListener('click', () => answerConsent(true));
  const cn = $('consent-deny'); if (cn) cn.addEventListener('click', () => answerConsent(false));
  document.addEventListener('keydown', (e) => {
    if (!activeConsentId) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'y' || k === 'enter') { e.preventDefault(); answerConsent(true); }
    else if (k === 'n' || k === 'escape') { e.preventDefault(); answerConsent(false); }
  }, true);
}

document.addEventListener('DOMContentLoaded', boot);

// B4: drop a file anywhere on Perch (outside the shelf zone) to analyze it.
document.addEventListener('dragover', (ev) => {
  if (ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes('Files')) ev.preventDefault();
});
document.addEventListener('drop', async (ev) => {
  const files = ev.dataTransfer && ev.dataTransfer.files;
  if (!files || !files.length) return;
  if (ev.target && ev.target.closest && ev.target.closest('#shelf-drop')) return; // the shelf zone handles its own drops
  ev.preventDefault();
  const file = files[0];
  const path = window.perch.filePathFor ? window.perch.filePathFor(file) : '';
  setExpanded(true);
  const bar = $('alert-bar');
  if (bar) bar.classList.remove('hidden');
  if (!path) { if (bar) bar.textContent = 'Could not read the dropped file path.'; return; }
  if (bar) bar.textContent = 'Analyzing ' + (file.name || 'file') + '…';
  try {
    const r = await window.perch.analyzeFile({ filePath: path });
    const text = (r && (r.spoken || r.analysis)) || 'Done.';
    if (bar) bar.textContent = String(text).split('\n')[0].slice(0, 180);
    const out = $('tool-result');
    if (out) { out.classList.remove('hidden'); out.textContent = (r && r.analysis) || String(text); }
  } catch (e) { if (bar) bar.textContent = 'Could not analyze: ' + ((e && e.message) || e); }
});
