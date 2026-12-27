'use strict';
// Reminder scheduling across English, Hindi (Devanagari), and Hinglish (Roman).
// Supports relative durations ("in 10 minutes", "10 मिनट में", "10 minute baad"),
// clock times ("at 5:30 pm", "kal subah 9 baje", "कल सुबह 9 बजे"), recurring
// schedules, snooze, completion, and ambiguity detection for "kal"/"कल" (which
// can mean tomorrow or yesterday).
const { normalizeDigits } = require('./i18n');

const DURATION_EN_RE = /\bin\s+(?:(\d+)|(a|an|half\s+an?))\s*(sec|secs|second|seconds|min|mins|minute|minutes|hour|hours|hr|hrs|day|days|week|weeks)\b/i;
const DURATION_HI_RE = /(\d+)\s*(सेकंड|मिनट|मिन्ट|घंटा|घंटे|घण्टे|घण्टा|दिन|हफ़्ते|हफ्ते)\s*(?:में|बाद|के\s*बाद)?/;
const DURATION_HINGLISH_RE = /\b(\d+)\s*(sec|second|min|mins|minat|minute|minutes|ghanta|ghante|hr|hrs|hour|hours|din|day|days)\s*(?:baad|mein|me|ke\s+baad)\b/i;

const AT_EN_RE = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i;
const AT_HI_RE = /(\d{1,2})(?::(\d{2}))?\s*बजे/;
const AT_HINGLISH_RE = /\b(\d{1,2})(?::(\d{2}))?\s*baje\b/i;

const WEEKDAYS = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
const WEEKDAY_RE = /\b(?:on|next)\s+(sunday|sun|monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|saturday|sat)\b/i;
const RECUR_RE = /\b(?:every\s+(day|daily|morning|afternoon|evening|weekday|weekdays)|roz\s+(?:subah|shaam|raat)?)\b/i;

const PART_OF_DAY_RULES = [
  { re: /\b(?:morning|subah)\b|सुबह/i, hour: 9, min: 0 },
  { re: /\b(?:afternoon|dopahar)\b|दोपहर/i, hour: 14, min: 0 },
  { re: /\b(?:noon)\b/i, hour: 12, min: 0 },
  { re: /\b(?:evening|shaam|sham)\b|शाम/i, hour: 18, min: 0 },
  { re: /\b(?:night|raat)\b|रात/i, hour: 21, min: 0 }
];

const KAL_RE = /\bkal\b|कल/i;
const PAST_CLUE_RE = /\b(?:tha|thi|the|gaya|gayi|hua|hui|kiya|missed|forgot|yesterday|beeta|beete|pichla|pichle)\b|था|थी|थे|गया|गई|हुआ|हुई|किया|बीता|पिछला/i;
const FUTURE_CLUE_RE = /\b(?:remind|yaad\s*dila|dilana|bhejna|karna\s*hai|hoga|hogi|tomorrow|aane\s*wala|agle|aaj|baad)\b|याद\s*दिला|रिमाइंडर|आने\s*वाला|करना\s*है|होगा/i;

function parseClockInfo(raw) {
  const s = normalizeDigits(raw);
  let pod = null;
  for (const r of PART_OF_DAY_RULES) {
    if (r.re.test(s)) { pod = r; break; }
  }
  const mEn = AT_EN_RE.exec(s);
  const mHi = AT_HI_RE.exec(s);
  const mHgl = AT_HINGLISH_RE.exec(s);
  const m = mEn || mHi || mHgl;
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] || 0);
    const ampm = mEn && m[3] ? m[3].toLowerCase() : null;
    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;
    else if (!ampm && pod) {
      if ((pod.hour === 14 || pod.hour === 18 || pod.hour === 21) && h >= 1 && h < 12) h += 12;
      if (pod.hour === 9 && h === 12) h = 0;
    }
    if (h > 23 || min > 59) return null;
    return [h, min];
  }
  if (pod) return [pod.hour, pod.min];
  return null;
}

function parseRecurrence(raw) {
  const s = normalizeDigits(raw);
  if (/रोज़|रोज|हर\s*दिन/.test(s)) return 'daily';
  const m = RECUR_RE.exec(s);
  if (!m) return '';
  return /^weekday/i.test(m[1] || '') ? 'weekdays' : 'daily';
}

function nextOccurrence(date, recurrence) {
  const d = new Date(date);
  d.setDate(d.getDate() + 1);
  if (recurrence === 'weekdays') {
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  }
  return d;
}

function unitMs(unit) {
  const u = String(unit || '').toLowerCase();
  if (/^(sec|s|सेकंड)/.test(u)) return 1000;
  if (/^(min|m|मिनट|मिन्ट)/.test(u)) return 60e3;
  if (/^(h|ghant|घंट|घण्ट)/.test(u)) return 3600e3;
  if (/^(w|हफ़्त|हफ्त)/.test(u)) return 7 * 86400e3;
  return 86400e3;
}

// Rich parse returning { date, ambiguousKal, kalMeaning, needsConfirmation, recurrence }.
function parseWhenDetailed(text, now = new Date()) {
  const raw = normalizeDigits(String(text || ''));

  // 1. Relative durations (English, Hindi, Hinglish).
  let dur;
  if ((dur = DURATION_EN_RE.exec(raw))) {
    const n = dur[1] ? Number(dur[1]) : (/half/i.test(dur[2]) ? 0.5 : 1);
    return { date: new Date(now.getTime() + Math.round(n * unitMs(dur[3]))), ambiguousKal: false, kalMeaning: '', needsConfirmation: false, recurrence: '' };
  }
  if ((dur = DURATION_HI_RE.exec(raw))) {
    const n = Number(dur[1]);
    return { date: new Date(now.getTime() + Math.round(n * unitMs(dur[2]))), ambiguousKal: false, kalMeaning: '', needsConfirmation: false, recurrence: '' };
  }
  if ((dur = DURATION_HINGLISH_RE.exec(raw))) {
    const n = Number(dur[1]);
    return { date: new Date(now.getTime() + Math.round(n * unitMs(dur[2]))), ambiguousKal: false, kalMeaning: '', needsConfirmation: false, recurrence: '' };
  }

  const recur = parseRecurrence(raw);
  const clk = parseClockInfo(raw);

  // 2. Explicit "tomorrow" (unambiguous English).
  if (/\btomorrow\b/i.test(raw)) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    const [h, m] = clk || [9, 0];
    d.setHours(h, m, 0, 0);
    return { date: d, ambiguousKal: false, kalMeaning: 'tomorrow', needsConfirmation: false, recurrence: recur };
  }

  // 3. "kal" / "कल" (can mean yesterday OR tomorrow in Hindi/Hinglish!).
  if (KAL_RE.test(raw)) {
    const hasPast = PAST_CLUE_RE.test(raw);
    const hasFuture = FUTURE_CLUE_RE.test(raw);
    const [h, m] = clk || [9, 0];
    const d = new Date(now);
    if (hasPast && !hasFuture) {
      d.setDate(d.getDate() - 1);
      d.setHours(h, m, 0, 0);
      return { date: d, ambiguousKal: false, kalMeaning: 'yesterday', needsConfirmation: false, recurrence: '' };
    }
    d.setDate(d.getDate() + 1);
    d.setHours(h, m, 0, 0);
    // Ambiguous unless a clear future/reminder cue was included.
    const needsConfirmation = !hasFuture;
    return {
      date: d,
      ambiguousKal: needsConfirmation,
      kalMeaning: needsConfirmation ? 'ambiguous' : 'tomorrow',
      needsConfirmation,
      recurrence: recur
    };
  }

  // 4. Weekday names.
  const wd = WEEKDAY_RE.exec(raw);
  if (wd) {
    const targetDay = WEEKDAYS[wd[1].toLowerCase()];
    const d = new Date(now);
    let diff = (targetDay - d.getDay() + 7) % 7;
    if (diff === 0 || /^next\b/i.test(wd[0])) diff += 7;
    d.setDate(d.getDate() + diff);
    const [h, m] = clk || [9, 0];
    d.setHours(h, m, 0, 0);
    return { date: d, ambiguousKal: false, kalMeaning: '', needsConfirmation: false, recurrence: recur };
  }

  // 5. Clock times & today/aaj/आज.
  if (clk && (/\b(today|aaj)\b|आज/i.test(raw) || recur || AT_EN_RE.test(raw) || AT_HI_RE.test(raw) || AT_HINGLISH_RE.test(raw) || PART_OF_DAY_RULES.some((r) => r.re.test(raw)))) {
    const d = new Date(now);
    d.setHours(clk[0], clk[1], 0, 0);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    if (recur === 'weekdays') {
      while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    }
    return { date: d, ambiguousKal: false, kalMeaning: '', needsConfirmation: false, recurrence: recur };
  }

  return null;
}

function parseWhen(text, now = new Date()) {
  const det = parseWhenDetailed(text, now);
  return det ? det.date : null;
}

function findReminderCommand(text) {
  const raw = String(text || '').trim();
  let body = null;
  let m;
  if ((m = /^(?:please\s+)?remind\s+me\s+(.+)$/i.exec(raw))) body = m[1].trim();
  else if ((m = /^(.+?)\s*(?:याद\s*दिला(?:ना|ओ|दो|दें|देना)|रिमाइंडर\s*(?:लगाओ|सेट\s*करो))[।!.,?\s]*$/.exec(raw))) body = m[1].trim();
  else if ((m = /^(?:मुझे\s+)?(.+?)\s*(?:yaad\s*dila(?:na|o|do|dena)?|reminder\s*(?:lagao|set\s*karo))[!.,?\s]*$/i.exec(raw))) body = m[1].trim();
  if (!body) return null;
  const det = parseWhenDetailed(body);
  return {
    text: body,
    when: det ? det.date : null,
    recurrence: det ? det.recurrence : parseRecurrence(body),
    ambiguousKal: !!(det && det.ambiguousKal),
    needsConfirmation: !!(det && det.needsConfirmation),
    kalMeaning: det ? det.kalMeaning : ''
  };
}

function createReminders({ db, notify, intervalMs = 1000 }) {
  let timer = null;
  function tick(now = new Date()) {
    const due = db.dueReminders(now.toISOString());
    for (const r of due) {
      db.markReminderFired(r.id);
      if (r.recurrence === 'daily' || r.recurrence === 'weekdays') {
        let next = nextOccurrence(new Date(r.fire_at), r.recurrence);
        while (next <= now) next = nextOccurrence(next, r.recurrence);
        db.addReminder(r.text, next.toISOString(), r.recurrence);
      }
      try { notify(r.text); } catch { /* notification unavailable */ }
    }
    return due;
  }
  function start() {
    if (timer) return;
    tick();
    timer = setInterval(() => tick(), intervalMs);
    if (timer.unref) timer.unref();
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  function add(text, when = parseWhen(text), recurrence = parseRecurrence(text)) {
    if (!when) throw new Error('Could not tell when. Try "in 10 minutes", "10 मिनट में", "10 minute baad", or "kal subah 9 baje".');
    const id = db.addReminder(text, when.toISOString(), recurrence);
    return { id, text, fireAt: when.toISOString(), recurrence: recurrence || '' };
  }
  function snooze(id, minutes = 10, now = new Date()) {
    const fireAt = new Date(now.getTime() + Math.max(1, Number(minutes) || 10) * 60e3).toISOString();
    if (typeof db.updateReminderTime === 'function') db.updateReminderTime(id, fireAt);
    return { id, fireAt };
  }
  function complete(id) {
    if (typeof db.completeReminder === 'function') db.completeReminder(id);
    else db.markReminderFired(id);
    return true;
  }
  return { tick, start, stop, add, snooze, complete, list: () => db.reminders(), remove: (id) => db.removeReminder(id) };
}

module.exports = { parseWhen, parseWhenDetailed, parseRecurrence, findReminderCommand, createReminders };
