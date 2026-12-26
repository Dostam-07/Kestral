'use strict';
// Feedback outbox. The original sends notes to a remote endpoint; this local-first
// build keeps them on the computer in feedback-outbox.json and never sends them
// anywhere. The view offers "Copy note" so the user can send it by hand.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_CHARS = 4000;

function createFeedback({ dir, appVersion = '', platform = process.platform, osRelease = '', now = () => new Date().toISOString(), fsImpl = fs }) {
  fsImpl.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'feedback-outbox.json');
  const load = () => {
    try {
      const raw = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  };
  const save = (rows) => {
    const temp = file + '.tmp';
    fsImpl.writeFileSync(temp, JSON.stringify(rows, null, 1));
    fsImpl.renameSync(temp, file);
  };
  function send(payload = {}) {
    const text = String(payload.text || '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('Write a short note first.');
    if (text.length > MAX_CHARS) throw new Error('The note is too long (' + text.length + ' of ' + MAX_CHARS + ' characters).');
    const rows = load();
    const entry = {
      id: crypto.randomBytes(6).toString('hex'), at: now(), text,
      appVersion: String(appVersion || ''), platform: String(platform || ''), osRelease: String(osRelease || ''),
      sent: false
    };
    rows.push(entry);
    save(rows);
    return { ok: true, entry, sent: false, message: 'Saved on this computer. This build does not send feedback over the internet; use "Copy note" to send it by hand.' };
  }
  function list() { return load().slice().reverse(); }
  function status() {
    const rows = load();
    return { count: rows.length, unsent: rows.filter((r) => !r.sent).length, lastAt: rows.length ? rows[rows.length - 1].at : '', file, sendsOverNetwork: false };
  }
  function remove(id) {
    const rows = load();
    const keep = rows.filter((r) => r.id !== String(id));
    if (keep.length === rows.length) return false;
    save(keep);
    return true;
  }
  return { file, send, list, status, remove, MAX_CHARS };
}

module.exports = { createFeedback, MAX_CHARS };
