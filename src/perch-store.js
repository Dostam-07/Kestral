'use strict';
// Perch persistence layer: clipboard history, file shelf references, calendar
// feeds, teleprompter scripts, meeting notes and agent events. All sensitive
// payloads are encrypted with perch-crypto before touching SQLite.

function createPerchStore({ db, crypt }) {
  const nowIso = () => new Date().toISOString();

  // ----- Clipboard history -----
  function addClipboard({ kind = 'text', content = {}, sourceApp = '', ocr = '', bytes = 0 }) {
    const text = typeof content === 'string' ? content : (content.text || content.plain || '');
    const hash = require('crypto').createHash('sha256')
      .update(kind + '\n' + text + '\n' + (content.html || '') + '\n' + (content.image || '').slice(0, 66) + '\n' + JSON.stringify(content.files || []))
      .digest('hex');
    const dup = db.get('SELECT id FROM clipboard_items WHERE hash = ? ORDER BY id DESC LIMIT 1', [hash]);
    const ts = nowIso();
    if (dup) {
      db.run('UPDATE clipboard_items SET created_at = ?, source_app = ? WHERE id = ?', [ts, String(sourceApp || ''), dup.id]);
      db.schedulePersist();
      return dup.id;
    }
    db.run(
      'INSERT INTO clipboard_items (kind, content_enc, ocr_enc, source_app, preview, hash, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [kind, crypt.encrypt(JSON.stringify(content)), ocr ? crypt.encrypt(String(ocr)) : '', String(sourceApp || ''), String(content.preview || ''), hash, Math.max(0, Number(bytes) || 0), ts]
    );
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return id;
  }

  function hydrateClipboard(row) {
    let content = {};
    try { content = JSON.parse(crypt.decrypt(row.content_enc) || '{}'); } catch { content = {}; }
    let ocr = '';
    try { ocr = row.ocr_enc ? crypt.decrypt(row.ocr_enc) : ''; } catch { ocr = ''; }
    return {
      id: row.id, kind: row.kind, content, ocr, sourceApp: row.source_app,
      preview: row.preview, pinned: !!row.pinned, bytes: row.bytes, createdAt: row.created_at
    };
  }

  function listClipboard({ query = '', limit = 200 } = {}) {
    const q = String(query || '').trim().toLowerCase();
    const maxReturn = Math.max(1, Math.min(1000, Number(limit) || 200));
    if (!q) {
      const rows = db.all('SELECT id, kind, content_enc, ocr_enc, source_app, preview, pinned, bytes, created_at FROM clipboard_items ORDER BY pinned DESC, created_at DESC LIMIT ?', [maxReturn]);
      return rows.map(hydrateClipboard);
    }
    // Search across full history in pages so items older than the newest `limit` are found.
    const matches = [];
    const pageSize = 500;
    let offset = 0;
    const hardCap = 10000;
    while (matches.length < maxReturn && offset < hardCap) {
      const rows = db.all('SELECT id, kind, content_enc, ocr_enc, source_app, preview, pinned, bytes, created_at FROM clipboard_items ORDER BY pinned DESC, created_at DESC LIMIT ? OFFSET ?', [pageSize, offset]);
      if (!rows.length) break;
      for (const row of rows) {
        const it = hydrateClipboard(row);
        const hay = [
          it.preview, it.sourceApp, it.ocr,
          it.content && it.content.text, it.content && it.content.plain,
          (it.content && it.content.files || []).join(' ')
        ].join(' ').toLowerCase();
        if (hay.includes(q)) {
          matches.push(it);
          if (matches.length >= maxReturn) break;
        }
      }
      if (rows.length < pageSize) break;
      offset += pageSize;
    }
    return matches;
  }

  function getClipboardItem(id) {
    const row = db.get('SELECT id, kind, content_enc, ocr_enc, source_app, preview, pinned, bytes, created_at FROM clipboard_items WHERE id = ?', [Number(id)]);
    return row ? hydrateClipboard(row) : null;
  }

  function toggleClipboardPin(id) {
    const row = db.get('SELECT pinned FROM clipboard_items WHERE id = ?', [Number(id)]);
    if (!row) return false;
    db.run('UPDATE clipboard_items SET pinned = ? WHERE id = ?', [row.pinned ? 0 : 1, Number(id)]);
    db.schedulePersist();
    return !row.pinned;
  }

  function setClipboardOcr(id, ocr) {
    db.run('UPDATE clipboard_items SET ocr_enc = ? WHERE id = ?', [crypt.encrypt(String(ocr || '')), Number(id)]);
    db.schedulePersist();
  }

  function removeClipboardItem(id) {
    db.run('DELETE FROM clipboard_items WHERE id = ?', [Number(id)]);
    db.schedulePersist();
    return true;
  }

  function forgetLastClipboard() {
    const row = db.get('SELECT id FROM clipboard_items ORDER BY created_at DESC, id DESC LIMIT 1');
    if (!row) return false;
    removeClipboardItem(row.id);
    return true;
  }

  function clearClipboard() {
    db.run('DELETE FROM clipboard_items');
    db.schedulePersist();
    return true;
  }

  function trimClipboard({ days = 7, maxItems = 500 } = {}) {
    const cutoff = new Date(Date.now() - Math.max(1, Number(days) || 7) * 86400e3).toISOString();
    db.run('DELETE FROM clipboard_items WHERE pinned = 0 AND created_at < ?', [cutoff]);
    const keep = Math.max(1, Math.min(5000, Number(maxItems) || 500));
    db.run(
      'DELETE FROM clipboard_items WHERE pinned = 0 AND id NOT IN (SELECT id FROM clipboard_items ORDER BY pinned DESC, created_at DESC LIMIT ?)',
      [keep]
    );
    db.schedulePersist();
    return true;
  }

  function clipboardCount() {
    return (db.get('SELECT COUNT(*) AS n FROM clipboard_items') || {}).n || 0;
  }

  // ----- File shelf -----
  function addShelfItem(filePath, name) {
    const p = String(filePath || '');
    if (!p) throw new Error('No file path provided.');
    const existing = db.get('SELECT id FROM shelf_items WHERE path = ?', [p]);
    if (existing) return existing.id;
    const label = String(name || p.split(/[\\/]/).pop() || p);
    db.run('INSERT INTO shelf_items (path, name, added_at) VALUES (?, ?, ?)', [p, label, nowIso()]);
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return id;
  }

  function listShelfItems(checkExists) {
    return db.all('SELECT id, path, name, added_at FROM shelf_items ORDER BY id DESC').map((r) => ({
      id: r.id, path: r.path, name: r.name, addedAt: r.added_at,
      missing: checkExists ? !checkExists(r.path) : false
    }));
  }

  function removeShelfItem(id) {
    db.run('DELETE FROM shelf_items WHERE id = ?', [Number(id)]);
    db.schedulePersist();
    return true;
  }

  // ----- Calendar feeds -----
  function addCalendarFeed({ name = '', provider = 'ics', url = '' }) {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('Calendar URL must start with http:// or https://.');
    db.run('INSERT INTO calendar_feeds (name, provider, url_enc, enabled, created_at) VALUES (?, ?, ?, 1, ?)',
      [String(name || 'Calendar'), String(provider || 'ics'), crypt.encrypt(String(url)), nowIso()]);
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return id;
  }

  function listCalendarFeeds({ includeUrl = true } = {}) {
    return db.all('SELECT id, name, provider, url_enc, enabled, created_at FROM calendar_feeds ORDER BY id').map((r) => ({
      id: r.id, name: r.name, provider: r.provider, enabled: !!r.enabled, createdAt: r.created_at,
      url: includeUrl ? crypt.decrypt(r.url_enc) : ''
    }));
  }

  function removeCalendarFeed(id) {
    db.run('DELETE FROM calendar_feeds WHERE id = ?', [Number(id)]);
    db.schedulePersist();
    return true;
  }

  function toggleCalendarFeed(id, enabled) {
    db.run('UPDATE calendar_feeds SET enabled = ? WHERE id = ?', [enabled ? 1 : 0, Number(id)]);
    db.schedulePersist();
    return !!enabled;
  }

  // ----- Scripts (teleprompter) -----
  function saveScript({ id, title = '', body = '' }) {
    const ts = nowIso();
    if (id) {
      db.run('UPDATE scripts SET title = ?, body_enc = ?, updated_at = ? WHERE id = ?', [String(title || 'Untitled'), crypt.encrypt(String(body)), ts, Number(id)]);
      db.schedulePersist();
      return Number(id);
    }
    db.run('INSERT INTO scripts (title, body_enc, updated_at) VALUES (?, ?, ?)', [String(title || 'Untitled'), crypt.encrypt(String(body)), ts]);
    const newId = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return newId;
  }

  function listScripts() {
    return db.all('SELECT id, title, body_enc, updated_at FROM scripts ORDER BY updated_at DESC').map((r) => ({
      id: r.id, title: r.title, body: crypt.decrypt(r.body_enc), updatedAt: r.updated_at
    }));
  }

  function removeScript(id) {
    db.run('DELETE FROM scripts WHERE id = ?', [Number(id)]);
    db.schedulePersist();
    return true;
  }

  // ----- Meeting notes -----
  function createMeeting({ title = 'Meeting', startedAt = nowIso() } = {}) {
    db.run('INSERT INTO meeting_notes (title, started_at, status) VALUES (?, ?, ?)', [String(title), startedAt, 'recording']);
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return id;
  }

  function updateMeeting(id, patch = {}) {
    const row = db.get('SELECT id, title, started_at, ended_at, status, transcript_enc, summary, decisions_json, actions_json, audio_deleted FROM meeting_notes WHERE id = ?', [Number(id)]);
    if (!row) throw new Error('Meeting not found.');
    const fields = [];
    const values = [];
    if (patch.title !== undefined) { fields.push('title = ?'); values.push(String(patch.title)); }
    if (patch.endedAt !== undefined) { fields.push('ended_at = ?'); values.push(String(patch.endedAt)); }
    if (patch.status !== undefined) { fields.push('status = ?'); values.push(String(patch.status)); }
    if (patch.transcript !== undefined) { fields.push('transcript_enc = ?'); values.push(crypt.encrypt(JSON.stringify(patch.transcript))); }
    if (patch.summary !== undefined) { fields.push('summary = ?'); values.push(String(patch.summary)); }
    if (patch.decisions !== undefined) { fields.push('decisions_json = ?'); values.push(JSON.stringify(patch.decisions)); }
    if (patch.actions !== undefined) { fields.push('actions_json = ?'); values.push(JSON.stringify(patch.actions)); }
    if (patch.audioDeleted !== undefined) { fields.push('audio_deleted = ?'); values.push(patch.audioDeleted ? 1 : 0); }
    if (!fields.length) return hydrateMeeting(row);
    values.push(Number(id));
    db.run('UPDATE meeting_notes SET ' + fields.join(', ') + ' WHERE id = ?', values);
    if (patch.status || patch.durable) {
      const result = db.persist();
      if (!result.ok) throw new Error('Meeting could not be saved to disk. ' + result.error);
    } else db.schedulePersist();
    return getMeeting(id);
  }

  function hydrateMeeting(row) {
    let transcript = [];
    try { transcript = JSON.parse(crypt.decrypt(row.transcript_enc) || '[]'); } catch { transcript = []; }
    let decisions = [];
    let actions = [];
    try { decisions = JSON.parse(row.decisions_json || '[]'); } catch { decisions = []; }
    try { actions = JSON.parse(row.actions_json || '[]'); } catch { actions = []; }
    const meta = getMeetingMeta(row.id);
    const speakers = listMeetingSpeakers(row.id);
    const visuals = listMeetingVisuals(row.id);
    return {
      id: row.id, title: row.title, startedAt: row.started_at, endedAt: row.ended_at,
      status: row.status, transcript, summary: row.summary, decisions, actions,
      audioDeleted: !!row.audio_deleted,
      ...meta,
      speakers,
      visuals
    };
  }

  function getMeetingMeta(meetingId) {
    const empty = {
      template: 'standup', attendees: [], agenda: '', typedNotes: '', minutes: null,
      audioDir: '', audioRetained: false, cloudTx: false, cloudSum: false,
      captureVisuals: false, fullVideoOptIn: false, postMeetingMode: false,
      sourceApp: '', vocab: [], emphasisPhrases: [], offRecordLog: [], diskBytes: 0
    };
    let r;
    try { r = db.get('SELECT * FROM meeting_meta WHERE meeting_id = ?', [Number(meetingId)]); } catch { return empty; }
    if (!r) return empty;
    const dec = (s) => { try { return s ? crypt.decrypt(s) : ''; } catch { return ''; } };
    const parseJson = (s, fb) => { try { return s ? JSON.parse(s) : fb; } catch { return fb; } };
    return {
      template: r.template || 'standup',
      attendees: parseJson(r.attendees_json, []),
      agenda: dec(r.agenda_enc),
      typedNotes: dec(r.typed_notes_enc),
      minutes: parseJson(dec(r.minutes_enc), null),
      audioDir: r.audio_dir || '',
      audioRetained: !!r.audio_retained,
      cloudTx: !!r.cloud_tx,
      cloudSum: !!r.cloud_sum,
      captureVisuals: !!r.capture_visuals,
      fullVideoOptIn: !!r.full_video_opt_in,
      postMeetingMode: !!r.post_meeting_mode,
      sourceApp: r.source_app || '',
      vocab: parseJson(r.vocab_json, []),
      emphasisPhrases: parseJson(r.emphasis_phrases_json, []),
      offRecordLog: parseJson(r.off_record_log_json, []),
      diskBytes: Number(r.disk_bytes) || 0
    };
  }

  function setMeetingMeta(meetingId, patch = {}) {
    const cur = getMeetingMeta(meetingId);
    const next = { ...cur, ...patch };
    db.run(`
      INSERT INTO meeting_meta (
        meeting_id, template, attendees_json, agenda_enc, typed_notes_enc, minutes_enc,
        audio_dir, audio_retained, cloud_tx, cloud_sum, capture_visuals, full_video_opt_in,
        post_meeting_mode, source_app, vocab_json, emphasis_phrases_json, off_record_log_json,
        disk_bytes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(meeting_id) DO UPDATE SET
        template = excluded.template,
        attendees_json = excluded.attendees_json,
        agenda_enc = excluded.agenda_enc,
        typed_notes_enc = excluded.typed_notes_enc,
        minutes_enc = excluded.minutes_enc,
        audio_dir = excluded.audio_dir,
        audio_retained = excluded.audio_retained,
        cloud_tx = excluded.cloud_tx,
        cloud_sum = excluded.cloud_sum,
        capture_visuals = excluded.capture_visuals,
        full_video_opt_in = excluded.full_video_opt_in,
        post_meeting_mode = excluded.post_meeting_mode,
        source_app = excluded.source_app,
        vocab_json = excluded.vocab_json,
        emphasis_phrases_json = excluded.emphasis_phrases_json,
        off_record_log_json = excluded.off_record_log_json,
        disk_bytes = excluded.disk_bytes,
        updated_at = excluded.updated_at
    `, [
      Number(meetingId), String(next.template || 'standup'), JSON.stringify(next.attendees || []),
      next.agenda ? crypt.encrypt(String(next.agenda)) : '',
      next.typedNotes ? crypt.encrypt(String(next.typedNotes)) : '',
      next.minutes ? crypt.encrypt(JSON.stringify(next.minutes)) : '',
      String(next.audioDir || ''), next.audioRetained ? 1 : 0,
      next.cloudTx ? 1 : 0, next.cloudSum ? 1 : 0,
      next.captureVisuals ? 1 : 0, next.fullVideoOptIn ? 1 : 0,
      next.postMeetingMode ? 1 : 0, String(next.sourceApp || ''),
      JSON.stringify(next.vocab || []), JSON.stringify(next.emphasisPhrases || []),
      JSON.stringify(next.offRecordLog || []), Math.max(0, Number(next.diskBytes) || 0), nowIso()
    ]);
    db.schedulePersist();
    return getMeetingMeta(meetingId);
  }

  function listMeetingSpeakers(meetingId) {
    try {
      return db.all('SELECT speaker_key, display_name, source FROM meeting_speakers WHERE meeting_id = ? ORDER BY id ASC', [Number(meetingId)])
        .map((r) => ({ key: r.speaker_key, name: r.display_name || r.speaker_key, source: r.source }));
    } catch { return []; }
  }

  function renameMeetingSpeaker(meetingId, speakerKey, displayName, source = 'user') {
    const key = String(speakerKey || '').trim();
    const name = String(displayName || '').trim().slice(0, 80);
    if (!key || !name) return false;
    db.run(`
      INSERT INTO meeting_speakers (meeting_id, speaker_key, display_name, source)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(meeting_id, speaker_key) DO UPDATE SET display_name = excluded.display_name, source = excluded.source
    `, [Number(meetingId), key, name, String(source)]);
    db.schedulePersist();
    return true;
  }

  function addMeetingVisual(meetingId, { kind = 'screenshot', trigger = 'manual', ts = nowIso(), offsetMs = 0, fileEncPath = '', phash = '', ocr = '', width = 0, height = 0, bytes = 0 }) {
    db.run(`
      INSERT INTO meeting_visuals (meeting_id, kind, trigger_kind, ts, offset_ms, file_enc_path, phash, ocr_enc, width, height, bytes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      Number(meetingId), String(kind), String(trigger), String(ts), Math.max(0, Number(offsetMs) || 0),
      String(fileEncPath), String(phash), ocr ? crypt.encrypt(String(ocr)) : '',
      Math.max(0, Number(width) || 0), Math.max(0, Number(height) || 0), Math.max(0, Number(bytes) || 0), nowIso()
    ]);
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return id;
  }

  function listMeetingVisuals(meetingId) {
    try {
      return db.all('SELECT * FROM meeting_visuals WHERE meeting_id = ? ORDER BY offset_ms ASC, id ASC', [Number(meetingId)])
        .map((r) => {
          let ocr = '';
          try { ocr = r.ocr_enc ? crypt.decrypt(r.ocr_enc) : ''; } catch { ocr = ''; }
          return {
            id: r.id, meetingId: r.meeting_id, kind: r.kind, trigger: r.trigger_kind, ts: r.ts,
            offsetMs: r.offset_ms, fileEncPath: r.file_enc_path, phash: r.phash,
            ocr, width: r.width, height: r.height, bytes: r.bytes, createdAt: r.created_at
          };
        });
    } catch { return []; }
  }

  function removeMeetingVisual(id) {
    let row = null;
    try { row = db.get('SELECT file_enc_path FROM meeting_visuals WHERE id = ?', [Number(id)]); } catch { row = null; }
    db.run('DELETE FROM meeting_visuals WHERE id = ?', [Number(id)]);
    db.schedulePersist();
    return row ? row.file_enc_path : '';
  }

  function getMeeting(id) {
    const row = db.get('SELECT id, title, started_at, ended_at, status, transcript_enc, summary, decisions_json, actions_json, audio_deleted FROM meeting_notes WHERE id = ?', [Number(id)]);
    return row ? hydrateMeeting(row) : null;
  }

  function listMeetings(limit = 50) {
    return db.all('SELECT id, title, started_at, ended_at, status, transcript_enc, summary, decisions_json, actions_json, audio_deleted FROM meeting_notes ORDER BY id DESC LIMIT ?', [Number(limit) || 50])
      .map(hydrateMeeting);
  }

  function removeMeeting(id) {
    db.run('DELETE FROM app_meta WHERE key=?',['personal.meeting.'+Number(id)]);
    db.run('DELETE FROM meeting_notes WHERE id = ?', [Number(id)]);
    try { db.run('DELETE FROM meeting_meta WHERE meeting_id = ?', [Number(id)]); } catch { /* ignore */ }
    try { db.run('DELETE FROM meeting_speakers WHERE meeting_id = ?', [Number(id)]); } catch { /* ignore */ }
    try { db.run('DELETE FROM meeting_visuals WHERE meeting_id = ?', [Number(id)]); } catch { /* ignore */ }
    db.schedulePersist();
    return true;
  }

  // ----- Agent events -----
  function addAgentEvent({ tool = '', sessionId = '', kind = 'status', summary = '', command = '', status = 'seen' }) {
    db.run('INSERT INTO agent_events (tool, session_id, kind, summary, command, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [String(tool), String(sessionId), String(kind), String(summary).slice(0, 400), String(command).slice(0, 2000), String(status), nowIso()]);
    const id = db.get('SELECT last_insert_rowid() AS id').id;
    db.schedulePersist();
    return id;
  }

  function listAgentEvents(limit = 50) {
    return db.all('SELECT id, tool, session_id, kind, summary, command, status, created_at FROM agent_events ORDER BY id DESC LIMIT ?', [Number(limit) || 50])
      .map((r) => ({ id: r.id, tool: r.tool, sessionId: r.session_id, kind: r.kind, summary: r.summary, command: r.command, status: r.status, createdAt: r.created_at }));
  }

  function setAgentEventStatus(id, status) {
    db.run('UPDATE agent_events SET status = ? WHERE id = ?', [String(status), Number(id)]);
    db.schedulePersist();
    return true;
  }

  return {
    addClipboard, listClipboard, getClipboardItem, toggleClipboardPin, setClipboardOcr,
    removeClipboardItem, forgetLastClipboard, clearClipboard, trimClipboard, clipboardCount,
    addShelfItem, listShelfItems, removeShelfItem,
    addCalendarFeed, listCalendarFeeds, removeCalendarFeed, toggleCalendarFeed,
    saveScript, listScripts, removeScript,
    recoverMeetings(manifests) {
      for (const row of db.all("SELECT id FROM meeting_notes WHERE status='recording'")) {
        const record=getMeeting(row.id);
        const manifest=manifests.find(m=>Number(m.meetingId)===row.id);
        const transcript=record.transcript.slice();
        transcript.push({gap:true,ts:new Date().toISOString(),track:'session',speaker:'Kestrel',
          text:'[Interrupted recording. The end of this meeting may be missing.]',line:transcript.length+1});
        const retained=!!manifest?.chunks?.length;
        setMeetingMeta(row.id,{audioRetained:retained});
        updateMeeting(row.id,{status:'partial',endedAt:manifest?.recoveredAt || new Date().toISOString(),audioDeleted:!retained,transcript});
      }
    },
    createMeeting, updateMeeting, getMeeting, listMeetings, removeMeeting,
    getMeetingMeta, setMeetingMeta, listMeetingSpeakers, renameMeetingSpeaker,
    addMeetingVisual, listMeetingVisuals, removeMeetingVisual,
    addAgentEvent, listAgentEvents, setAgentEventStatus
  };
}

module.exports = { createPerchStore };
