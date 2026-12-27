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

const AT_EN_RE = /(?:\bat\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\bat\s+(\d{1,2})(?::(\d{2}))?\b/i;
const AT_HI_RE = /(\d{1,2})(?::(\d{2}))?\s*बजे/;
const AT_HINGLISH_RE = /\b(\d{1,2})(?::(\d{2}))?\s*baje\b/i;

const WEEKDAYS = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
const MONTHS = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
const MONTH_NAMES = Object.keys(MONTHS).join('|');
const DATE_DMY_RE = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MONTH_NAMES + ')(?:\\s*,?\\s*(\\d{4}))?\\b', 'i');
const DATE_MDY_RE = new RegExp('\\b(' + MONTH_NAMES + ')\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\b', 'i');
const DATE_SLASH_RE = /\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/;

// Day/month/year from an explicit date phrase; DD/MM is assumed for slash dates.
function parseExplicitDate(raw, now) {
  let day = 0, month = 0, year = 0;
  let m;
  if ((m = DATE_DMY_RE.exec(raw))) {
    day = Number(m[1]); month = MONTHS[m[2].toLowerCase()]; year = m[3] ? Number(m[3]) : 0;
  } else if ((m = DATE_MDY_RE.exec(raw))) {
    month = MONTHS[m[1].toLowerCase()]; day = Number(m[2]); year = m[3] ? Number(m[3]) : 0;
  } else if ((m = DATE_SLASH_RE.exec(raw))) {
    day = Number(m[1]); month = Number(m[2]);
    if (m[3]) year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  }
  if (!day || !month || day > 31 || month > 12) return null;
  const nowYear = now.getFullYear();
  let y = year || nowYear;
  const d = new Date(y, month - 1, day, 0, 0, 0, 0);
  if (d.getMonth() !== month - 1 || d.getDate() !== day) return null; // e.g. 31 Feb
  if (!year && d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) y += 1;
  return new Date(y, month - 1, day, 0, 0, 0, 0);
}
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
const FUTURE_CLUE_RE = /\b(?:remind(?:er)?|yaad\s*dila|dilana|bhejna|karna\s*hai|hoga|hogi|tomorrow|aane\s*wala|agle|aaj|baad)\b|याद\s*दिला|रिमाइंडर|आने\s*वाला|करना\s*है|होगा/i;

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
    const rawHour = mEn ? (mEn[1] !== undefined ? mEn[1] : mEn[4]) : m[1];
    const rawMin = mEn ? (mEn[1] !== undefined ? mEn[2] : mEn[5]) : m[2];
    let h = Number(rawHour);
    const min = Number(rawMin || 0);
    const ampm = mEn && mEn[3] ? mEn[3].toLowerCase() : null;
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

  // 1b. Explicit calendar date: "3 January at 4pm", "Jan 3 5:30 pm", "3/1 at 4pm".
  const explicit = parseExplicitDate(raw, now);
  if (explicit) {
    const [h, m] = clk || [9, 0];
    explicit.setHours(h, m, 0, 0);
    return { date: explicit, ambiguousKal: false, kalMeaning: '', needsConfirmation: false, recurrence: recur };
  }
  // A date phrase that is not a real date ("31 February") must not fall through
  // to a clock-only guess; let the caller ask instead.
  if (DATE_DMY_RE.test(raw) || DATE_MDY_RE.test(raw) || DATE_SLASH_RE.test(raw)) return null;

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
    const plainHour = !/(?:^|[^a-z])(?:am|pm)\b/i.test(raw) && !PART_OF_DAY_RULES.some((r) => r.re.test(raw));
    d.setDate(d.getDate() + 1);
    // "kal 5 baje" with no am/pm: tomorrow at 5 in the evening is the sensible read.
    d.setHours(plainHour && h >= 1 && h <= 11 ? h + 12 : h, m, 0, 0);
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
    const explicitMeridiem = /(?:^|[^a-z])(?:am|pm)\b/i.test(raw) || PART_OF_DAY_RULES.some((r) => r.re.test(raw));
    // "5 baje" without am/pm: take the next sensible reading (today 17:00 rather
    // than tomorrow 05:00 when the morning has passed). The reply states the exact time.
    if (!explicitMeridiem && clk[0] >= 1 && clk[0] <= 11) {
      const at = (h, dayOffset) => { const c = new Date(now); c.setDate(c.getDate() + dayOffset); c.setHours(h, clk[1], 0, 0); return c; };
      const am = at(clk[0], 0).getTime() > now.getTime() ? at(clk[0], 0) : at(clk[0], 1);
      const pm = at(clk[0] + 12, 0).getTime() > now.getTime() ? at(clk[0] + 12, 0) : at(clk[0] + 12, 1);
      const d = am.getTime() <= pm.getTime() ? am : pm;
      return { date: d, ambiguousKal: false, kalMeaning: '', needsConfirmation: false, recurrence: recur };
    }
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

// Phrases that only say when, not what. Removed from the stored task text so
// "remind me to call Priya at 5pm" is saved as "call Priya".
const WHEN_PHRASES = [
  new RegExp('\\b(?:on\\s+|for\\s+|by\\s+)?(?:\\d{1,2})(?:st|nd|rd|th)?\\s+(?:' + MONTH_NAMES + ')(?:\\s*,?\\s*\\d{4})?\\b', 'gi'),
  new RegExp('\\b(?:on\\s+|for\\s+|by\\s+)?(?:' + MONTH_NAMES + ')\\s+\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,?\\s*\\d{4})?\\b', 'gi'),
  /\b(?:on\s+|for\s+|by\s+)?\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/g,
  /\b(?:on\s+|next\s+|this\s+)?(?:sunday|sun|monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|saturday|sat)\b/gi,
  /\b(?:in\s+)?(?:\d+|a|an|half\s+an?)\s*(?:sec|secs|second|seconds|min|mins|minute|minutes|hour|hours|hr|hrs|day|days|week|weeks)\b(?:\s+(?:baad|mein|me|ke\s+baad))?/gi,
  /(?:\d+)\s*(?:सेकंड|मिनट|मिन्ट|घंटा|घंटे|घण्टे|घण्टा|दिन|हफ़्ते|हफ्ते)\s*(?:में|बाद|के\s*बाद)?/g,
  /\b(?:at|for|by|from|around|se)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|बजे)?\b/gi,
  /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|baje)\b/gi,
  /\d{1,2}(?::\d{2})?\s*बजे/g,
  /\b(?:today|tonight|tomorrow|tmrw|morning|afternoon|evening|night|subah|shaam|sham|raat|dopahar|aaj|kal|agle|next\s+week|weekend|roz|daily|everyday)\b/gi,
  /(?:हर\s*रोज़|रोज़|रोज|हर\s*दिन|आज|कल|सुबह|शाम|रात|दोपहर|आने\s*वाला|अगले)/g,
  /\b(?:karne\s+ka|karne\s+ke\s+liye|ke\s+liye|karne|karna|karni|yaad|dilana|dila\s*do|dilado|kaam)\b/gi,
  /(?:करने\s*का|करने\s*के\s*लिए|के\s*लिए|करना|करनी|याद|दिलाना|दिला\s*दो)/g
];
function cleanReminderText(body) {
  let t = String(body || '').trim();
  for (const re of WHEN_PHRASES) t = t.replace(re, ' ');
  t = t.replace(/\s+/g, ' ').replace(/^[\s,:;\-–]+|[\s,:;\-–]+$/g, '');
  // "to call Priya" → "call Priya"
  t = t.replace(/^(?:to|that|about|ki|ke\s+liye|for|please)\s+/i, '').trim();
  return t;
}

function findReminderCommand(text, now = new Date()) {
  const raw = String(text || '').trim();
  let body = null;
  let m;
  if ((m = /^(?:please\s+)?remind\s+me\s+(.+)$/i.exec(raw))) body = m[1].trim();
  else if ((m = /^(?:please\s+)?(?:set|create|add|make|put)\s+(?:up\s+)?(?:a|an|the|my)?\s*reminder\s*(?:for|at|on|about|to)?\s*(.*)$/i.exec(raw))) body = (m[1] || '').trim();
  else if ((m = /^(?:please\s+)?(?:set|create|add|make|put)\s+(?:up\s+)?(?:a|an|the|my)?\s*(?:timer|alarm|reminder)?\s*$/i.exec(raw))) body = '';
  else if ((m = /^(.+?)\s*(?:याद\s*दिला(?:ना|ओ|दो|दें|देना)|रिमाइंडर\s*(?:लगाओ|सेट\s*करो))[।!.,?\s]*$/.exec(raw))) body = m[1].trim();
  else if ((m = /^(?:मुझे\s+)?(.+?)\s*(?:yaad\s*dila(?:na|o|do|dena)?|reminder\s*(?:lagao|लगाओ|set\s*karo|सेट\s*करो)|रिमाइंडर\s*(?:लगाओ|सेट\s*करो))[।!.,?\s]*$/i.exec(raw))) body = m[1].trim();
  if (body === null) return null;
  const det = parseWhenDetailed(body, now);
  const task = cleanReminderText(body);
  return {
    text: task,
    raw: body,
    when: det ? det.date : null,
    recurrence: det ? det.recurrence : parseRecurrence(body),
    ambiguousKal: !!(det && det.ambiguousKal),
    needsConfirmation: !!(det && det.needsConfirmation) || !!(body && !task),
    kalMeaning: det ? det.kalMeaning : ''
  };
}


// Spoken confirmation: weekday, date and time, so a guessed time is never silent.
function formatReminderWhen(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    + ' at ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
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

module.exports = { parseWhen, parseWhenDetailed, parseRecurrence, findReminderCommand, cleanReminderText, formatReminderWhen, createReminders };
