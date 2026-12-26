'use strict';
// Syllabus PDF/text import, Deadline Calendar, Daily Brief, and Daily Quests.
// Stored cleanly on-device as atomic JSON (`study.json`) with zero cloud lock-in
// and zero extra npm dependencies (reuses recall.js's PDF/DOCX/text extractor).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { extractFileText } = require('./recall');

const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8,
  september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
};

function isoDate(d) {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function parseLooseDate(str, refYear = new Date().getFullYear()) {
  const s = String(str || '').trim();
  let m;
  if ((m = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(s))) {
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 0);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  if ((m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(s))) {
    const dt = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 23, 59, 0);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  if ((m = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:,?\s*(20\d{2}))?\b/i.exec(s))) {
    const dt = new Date(Number(m[3] || refYear), MONTHS[m[1].toLowerCase()], Number(m[2]), 23, 59, 0);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  if ((m = /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(20\d{2}))?\b/i.exec(s))) {
    const dt = new Date(Number(m[3] || refYear), MONTHS[m[2].toLowerCase()], Number(m[1]), 23, 59, 0);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  return null;
}

function classifyDeadlineKind(line) {
  const s = String(line || '').toLowerCase();
  if (/\b(midterm|final|exam|viva|test)\b/.test(s)) return 'exam';
  if (/\b(quiz)\b/.test(s)) return 'quiz';
  if (/\b(project|presentation|demo|milestone|capstone|lab)\b/.test(s)) return 'milestone';
  return 'assignment';
}

// Parse syllabus plain text into course title, topics, and dated deadlines.
function parseSyllabusText(rawText, { fallbackCourse = 'Untitled Course', refYear = new Date().getFullYear() } = {}) {
  const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let course = fallbackCourse;
  for (const l of lines.slice(0, 6)) {
    const cm = /^(?:course|subject|syllabus)\s*[:\-–]\s*(.+)$/i.exec(l);
    if (cm) { course = cm[1].trim().slice(0, 100); break; }
  }
  if (course === fallbackCourse && lines[0] && lines[0].length <= 80) {
    course = lines[0];
  }

  const topics = [];
  const deadlines = [];
  const seenKey = new Set();

  for (const line of lines) {
    const dt = parseLooseDate(line, refYear);
    if (dt && /\b(due|deadline|exam|midterm|final|quiz|submit|assignment|project|lab|presentation|homework|paper)\b/i.test(line)) {
      const title = line.replace(/\s+/g, ' ').slice(0, 140);
      const key = isoDate(dt) + '|' + title.toLowerCase();
      if (!seenKey.has(key)) {
        seenKey.add(key);
        deadlines.push({
          title,
          course,
          dueAt: dt.toISOString(),
          kind: classifyDeadlineKind(line)
        });
      }
      continue;
    }
    if (/^(?:week|unit|module|chapter|topic)\s*\d+/i.test(line) && topics.length < 40) {
      topics.push(line.slice(0, 120));
    }
  }
  deadlines.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return { course, topics, deadlines };
}

function createStudyPlanner({ file, now = () => Date.now() } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });

  function emptyState() {
    return { syllabi: [], deadlines: [], quests: [], streak: { count: 0, lastCompletedDate: '' }, xp: 0 };
  }

  function load() {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { ...emptyState(), ...d };
    } catch { return emptyState(); }
  }

  function save(st) {
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return st;
  }

  function addDeadline({ title, course = 'General', dueAt, kind = 'assignment', source = 'manual' }) {
    if (!title || !dueAt) throw new Error('Deadline needs title and dueAt.');
    const dt = new Date(dueAt);
    if (Number.isNaN(dt.getTime())) throw new Error('Invalid due date: ' + dueAt);
    const st = load();
    const rec = {
      id: crypto.randomUUID(),
      title: String(title).trim().slice(0, 160),
      course: String(course || 'General').trim().slice(0, 100),
      dueAt: dt.toISOString(),
      kind: ['exam', 'assignment', 'quiz', 'milestone'].includes(kind) ? kind : 'assignment',
      source,
      completed: false,
      createdAt: new Date(now()).toISOString()
    };
    st.deadlines.push(rec);
    st.deadlines.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    save(st);
    return rec;
  }

  function importSyllabusText(text, opts = {}) {
    const parsed = parseSyllabusText(text, opts);
    const st = load();
    const sid = crypto.randomUUID();
    const syllabus = {
      id: sid,
      course: parsed.course,
      source: opts.source || 'text',
      topics: parsed.topics,
      importedAt: new Date(now()).toISOString(),
      deadlinesCount: 0
    };
    const existingKeys = new Set(st.deadlines.map((d) => isoDate(d.dueAt) + '|' + d.title.toLowerCase()));
    const added = [];
    for (const d of parsed.deadlines) {
      const k = isoDate(d.dueAt) + '|' + d.title.toLowerCase();
      if (existingKeys.has(k)) continue;
      existingKeys.add(k);
      const rec = {
        id: crypto.randomUUID(),
        ...d,
        source: 'syllabus:' + sid,
        completed: false,
        createdAt: new Date(now()).toISOString()
      };
      st.deadlines.push(rec);
      added.push(rec);
    }
    syllabus.deadlinesCount = added.length;
    st.syllabi.push(syllabus);
    st.deadlines.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    save(st);
    return { syllabus, addedDeadlines: added, topics: parsed.topics };
  }

  async function importSyllabusFile(filePath, opts = {}) {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('Syllabus file not found.');
    const extracted = extractFileText(filePath);
    if (!extracted || !extracted.text || !extracted.text.trim()) throw new Error('No readable text found in syllabus file (scanned image PDFs need OCR).');
    return importSyllabusText(extracted.text, {
      ...opts,
      fallbackCourse: opts.fallbackCourse || path.basename(filePath, path.extname(filePath)),
      source: path.basename(filePath)
    });
  }

  function listDeadlines({ includeCompleted = true } = {}) {
    const st = load();
    const tNow = now();
    const startOfToday = new Date(tNow);
    startOfToday.setHours(0, 0, 0, 0);
    return st.deadlines
      .filter((d) => includeCompleted || !d.completed)
      .map((d) => {
        const dueDay = new Date(d.dueAt);
        dueDay.setHours(0, 0, 0, 0);
        const diffDays = Math.round((dueDay.getTime() - startOfToday.getTime()) / 86400e3);
        const urgency = d.completed ? 'done' : (diffDays < 0 ? 'overdue' : (diffDays === 0 ? 'today' : (diffDays <= 3 ? 'soon' : 'upcoming')));
        return { ...d, daysLeft: diffDays, urgency };
      });
  }

  function completeDeadline(id, completed = true) {
    const st = load();
    const item = st.deadlines.find((d) => d.id === id);
    if (!item) return null;
    item.completed = !!completed;
    save(st);
    return item;
  }

  function removeDeadline(id) {
    const st = load();
    const before = st.deadlines.length;
    st.deadlines = st.deadlines.filter((d) => d.id !== id);
    save(st);
    return st.deadlines.length !== before;
  }

  function calendarMonth(year, month1Indexed) {
    const y = Number(year);
    const m = Number(month1Indexed) - 1;
    const byDate = {};
    for (const d of listDeadlines({ includeCompleted: true })) {
      const dt = new Date(d.dueAt);
      if (dt.getFullYear() === y && dt.getMonth() === m) {
        const key = isoDate(dt);
        if (!byDate[key]) byDate[key] = [];
        byDate[key].push(d);
      }
    }
    return { year: y, month: m + 1, days: byDate };
  }

  function ensureDailyQuests(dateStr = isoDate(now())) {
    const st = load();
    const todays = st.quests.filter((q) => q.date === dateStr);
    if (todays.length) return { date: dateStr, quests: todays, streak: st.streak.count, xp: st.xp };

    const openDeadlines = listDeadlines({ includeCompleted: false }).slice(0, 3);
    const generated = [];
    for (const d of openDeadlines) {
      generated.push({
        id: crypto.randomUUID(),
        date: dateStr,
        title: d.urgency === 'overdue' ? `Catch up: ${d.title}` : `Progress on: ${d.title}`,
        course: d.course,
        xp: d.kind === 'exam' ? 40 : 25,
        completed: false,
        deadlineId: d.id
      });
    }
    if (generated.length < 3) {
      const fallbacks = [
        { title: 'Review key notes for 20 minutes', course: 'General', xp: 20 },
        { title: 'Complete one focused 25-minute deep work block', course: 'Focus', xp: 25 },
        { title: 'Plan tomorrow’s top priority', course: 'Planning', xp: 15 }
      ];
      for (const f of fallbacks) {
        if (generated.length >= 3) break;
        generated.push({ id: crypto.randomUUID(), date: dateStr, ...f, completed: false, deadlineId: null });
      }
    }
    st.quests.push(...generated);
    // Keep last 30 days of quests to stay compact.
    if (st.quests.length > 150) st.quests = st.quests.slice(-150);
    save(st);
    return { date: dateStr, quests: generated, streak: st.streak.count, xp: st.xp };
  }

  function completeQuest(id) {
    const st = load();
    const q = st.quests.find((x) => x.id === id);
    if (!q) return null;
    if (!q.completed) {
      q.completed = true;
      st.xp = (st.xp || 0) + (q.xp || 20);
      const today = isoDate(now());
      const yest = isoDate(now() - 86400e3);
      if (st.streak.lastCompletedDate !== today) {
        st.streak.count = st.streak.lastCompletedDate === yest ? (st.streak.count + 1) : 1;
        st.streak.lastCompletedDate = today;
      }
      save(st);
    }
    return { quest: q, streak: st.streak.count, xp: st.xp };
  }

  function dailyBrief({ reminders = [], tasks = [] } = {}) {
    const today = isoDate(now());
    const dls = listDeadlines({ includeCompleted: false });
    const overdue = dls.filter((d) => d.urgency === 'overdue');
    const dueToday = dls.filter((d) => d.urgency === 'today');
    const upcoming = dls.filter((d) => d.daysLeft > 0 && d.daysLeft <= 7);
    const qInfo = ensureDailyQuests(today);
    const openQuests = qInfo.quests.filter((q) => !q.completed);
    const pendingRem = (reminders || []).filter((r) => !r.fired).slice(0, 5);
    const activeTasks = (tasks || []).filter((t) => t.status === 'running' || t.status === 'pending').slice(0, 5);

    const lines = [`Daily Brief (${today})`];
    lines.push(`Streak: ${qInfo.streak} day(s) | XP: ${qInfo.xp}`);
    if (overdue.length) lines.push(`Overdue (${overdue.length}): ` + overdue.map((d) => `${d.title} [${d.course}]`).join('; '));
    if (dueToday.length) lines.push(`Due today (${dueToday.length}): ` + dueToday.map((d) => `${d.title} [${d.course}]`).join('; '));
    if (upcoming.length) lines.push(`Next 7 days (${upcoming.length}): ` + upcoming.map((d) => `${d.title} (${d.daysLeft}d)`).join('; '));
    if (!overdue.length && !dueToday.length && !upcoming.length) lines.push('Deadlines: none in the next 7 days.');
    lines.push(`Quests (${openQuests.length} left): ` + (openQuests.length ? openQuests.map((q) => q.title).join('; ') : 'all complete!'));
    if (pendingRem.length) lines.push(`Reminders (${pendingRem.length}): ` + pendingRem.map((r) => r.text).join('; '));
    if (activeTasks.length) lines.push(`Tasks (${activeTasks.length}): ` + activeTasks.map((t) => t.title).join('; '));

    return {
      date: today,
      streak: qInfo.streak,
      xp: qInfo.xp,
      overdue, dueToday, upcoming,
      quests: qInfo.quests,
      reminders: pendingRem,
      tasks: activeTasks,
      text: lines.join('\n')
    };
  }

  function previewSyllabusText(text, opts = {}) {
    const parsed = parseSyllabusText(text, opts);
    return { ...parsed, source: opts.source || 'text' };
  }

  function previewSyllabusFile(filePath, opts = {}) {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('Syllabus file not found.');
    const extracted = extractFileText(filePath);
    if (!extracted || !extracted.text || !extracted.text.trim()) throw new Error('No readable text found in syllabus file (scanned image PDFs need OCR).');
    return previewSyllabusText(extracted.text, {
      ...opts,
      fallbackCourse: opts.fallbackCourse || path.basename(filePath, path.extname(filePath)),
      source: path.basename(filePath)
    });
  }

  function commitSyllabus({ course = 'Untitled Course', source = 'text', topics = [], deadlines = [] } = {}) {
    const st = load();
    const sid = crypto.randomUUID();
    const cleanCourse = String(course || 'Untitled Course').trim().slice(0, 100);
    const syllabus = {
      id: sid,
      course: cleanCourse,
      source: String(source || 'text').slice(0, 160),
      topics: Array.isArray(topics) ? topics.map((t) => String(t).slice(0, 120)).slice(0, 40) : [],
      importedAt: new Date(now()).toISOString(),
      deadlinesCount: 0
    };
    const existingKeys = new Set(st.deadlines.map((d) => isoDate(d.dueAt) + '|' + d.title.toLowerCase()));
    const added = [];
    for (const d of (Array.isArray(deadlines) ? deadlines : [])) {
      const title = String((d && d.title) || '').trim().slice(0, 160);
      if (!title || !d.dueAt) continue;
      const dt = parseLooseDate(d.dueAt) || new Date(d.dueAt);
      if (Number.isNaN(dt.getTime())) continue;
      const k = isoDate(dt) + '|' + title.toLowerCase();
      if (existingKeys.has(k)) continue;
      existingKeys.add(k);
      const rec = {
        id: crypto.randomUUID(),
        title,
        course: String(d.course || cleanCourse).trim().slice(0, 100),
        dueAt: dt.toISOString(),
        kind: ['exam', 'assignment', 'quiz', 'milestone'].includes(d.kind) ? d.kind : 'assignment',
        source: 'syllabus:' + sid,
        completed: false,
        createdAt: new Date(now()).toISOString()
      };
      st.deadlines.push(rec);
      added.push(rec);
    }
    syllabus.deadlinesCount = added.length;
    st.syllabi.push(syllabus);
    st.deadlines.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    save(st);
    return { syllabus, addedDeadlines: added, topics: syllabus.topics };
  }

  function updateDeadline(id, patch = {}) {
    const st = load();
    const item = st.deadlines.find((d) => d.id === id);
    if (!item) return null;
    if (patch.title !== undefined) item.title = String(patch.title).trim().slice(0, 160);
    if (patch.course !== undefined) item.course = String(patch.course).trim().slice(0, 100);
    if (patch.dueAt !== undefined) {
      const dt = parseLooseDate(patch.dueAt) || new Date(patch.dueAt);
      if (Number.isNaN(dt.getTime())) throw new Error('Invalid due date: ' + patch.dueAt);
      item.dueAt = dt.toISOString();
    }
    if (patch.kind !== undefined && ['exam', 'assignment', 'quiz', 'milestone'].includes(patch.kind)) item.kind = patch.kind;
    if (patch.completed !== undefined) item.completed = !!patch.completed;
    st.deadlines.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    save(st);
    return item;
  }

  function answerStudyQuery(kind, opts = {}) {
    const brief = dailyBrief(opts);
    if (kind === 'due_today') {
      if (!brief.overdue.length && !brief.dueToday.length) {
        if (brief.upcoming.length) {
          return 'Nothing due today. Upcoming in the next 7 days:\n' + brief.upcoming.map((d) => `- ${d.title} [${d.course}] (${d.daysLeft}d)`).join('\n');
        }
        return 'Nothing due tonight or in the next 7 days.';
      }
      const lines = [];
      if (brief.overdue.length) lines.push('Overdue:\n' + brief.overdue.map((d) => `- ${d.title} [${d.course}]`).join('\n'));
      if (brief.dueToday.length) lines.push('Due today:\n' + brief.dueToday.map((d) => `- ${d.title} [${d.course}]`).join('\n'));
      return lines.join('\n');
    }
    if (kind === 'quests') {
      return `Daily Quests (${brief.date}) | Streak: ${brief.streak}d | XP: ${brief.xp}\n` +
        brief.quests.map((q) => `- [${q.completed ? 'done' : 'open'}] ${q.title} (+${q.xp} XP)`).join('\n');
    }
    return brief.text;
  }

  return {
    listSyllabi: () => load().syllabi,
    previewSyllabusText,
    previewSyllabusFile,
    commitSyllabus,
    importSyllabusText,
    importSyllabusFile,
    listDeadlines,
    addDeadline,
    updateDeadline,
    completeDeadline,
    removeDeadline,
    calendarMonth,
    ensureDailyQuests,
    completeQuest,
    dailyBrief,
    answerStudyQuery
  };
}

function findStudyQuery(rawText) {
  const s = String(rawText || '').trim().toLowerCase();
  if (!s || s.length > 140) return null;
  // Daily brief / plan in English, Hindi Devanagari, and Hinglish
  if (/\b(daily\s+brief|today'?s?\s+plan|my\s+plan\s+today|study\s+plan\s+today|aaj\s+ka\s+plan(\s+batao)?|mera\s+plan)\b/.test(s) ||
      /(आज\s+का\s+प्लान|आज\s+की\s+योजना|मेरा\s+दिन)/.test(rawText)) {
    return { kind: 'daily_brief' };
  }
  // Due today / tonight / deadlines
  if (/\b(what'?s?\s+due(\s+tonight|\s+today)?|what\s+is\s+due|due\s+tonight|due\s+today|my\s+deadlines|upcoming\s+deadlines|aaj\s+kya\s+due\s+hai|kya\s+submit\s+karna\s+hai)\b/.test(s) ||
      /(आज\s+क्या\s+ड्यू\s+है|क्या\s+जमा\s+करना\s+है|डेडलाइन)/.test(rawText)) {
    return { kind: 'due_today' };
  }
  // Daily quests
  if (/\b(daily\s+quests?|my\s+quests?|aaj\s+ke?\s+quests?)\b/.test(s) ||
      /(आज\s+के?\s+क्वेस्ट|डेली\s+क्वेस्ट)/.test(rawText)) {
    return { kind: 'quests' };
  }
  return null;
}

module.exports = { parseLooseDate, parseSyllabusText, findStudyQuery, createStudyPlanner, isoDate };
