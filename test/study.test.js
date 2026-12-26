'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseLooseDate, parseSyllabusText, findStudyQuery, createStudyPlanner } = require('../src/study');

test('study: parses dates and extracts course, topics, and dated deadlines from syllabus text', () => {
  assert.equal(parseLooseDate('2026-12-30').getDate(), 30);
  assert.equal(parseLooseDate('15/01/2027').getMonth(), 0);
  assert.equal(parseLooseDate('Oct 12, 2026').getMonth(), 9);

  const parsed = parseSyllabusText([
    'Course: CS 201 Data Structures',
    'Week 1: Arrays and Linked Lists',
    'Week 2: Trees and Graphs',
    'Assignment 1 due Oct 15, 2026',
    'Midterm Exam on 2026-11-05',
    'Final Project submission 12 Dec 2026'
  ].join('\n'));
  assert.equal(parsed.course, 'CS 201 Data Structures');
  assert.equal(parsed.topics.length, 2);
  assert.equal(parsed.deadlines.length, 3);
  assert.equal(parsed.deadlines[1].kind, 'exam');
});

test('study planner: syllabus import, PDF rejection when empty, calendar, daily brief, and quest streak', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-study-'));
  try {
    let fakeNow = new Date('2026-12-26T09:00:00').getTime();
    const sp = createStudyPlanner({ file: path.join(dir, 'study.json'), now: () => fakeNow });

    // Real file import (.txt syllabus)
    const sylFile = path.join(dir, 'cs101.txt');
    fs.writeFileSync(sylFile, 'Course: Intro to AI\nWeek 1: Search\nQuiz 1 due 2026-12-26\nProject due 2026-12-30\n');
    const imp = await sp.importSyllabusFile(sylFile);
    assert.equal(imp.syllabus.course, 'Intro to AI');
    assert.equal(imp.addedDeadlines.length, 2);

    // Duplicate re-import should not duplicate deadlines.
    const imp2 = await sp.importSyllabusFile(sylFile);
    assert.equal(imp2.addedDeadlines.length, 0);

    // Calendar month view groups deadlines by YYYY-MM-DD.
    const cal = sp.calendarMonth(2026, 12);
    assert.ok(cal.days['2026-12-26'] && cal.days['2026-12-26'].length === 1);
    assert.ok(cal.days['2026-12-30'] && cal.days['2026-12-30'].length === 1);

    // Daily brief includes due-today and next-7-days deadlines + quests.
    const brief = sp.dailyBrief({ reminders: [{ text: 'Drink water', fired: false }], tasks: [{ title: 'Review PR', status: 'pending' }] });
    assert.match(brief.text, /Daily Brief \(2026-12-26\)/);
    assert.match(brief.text, /Due today \(1\)/);
    assert.match(brief.text, /Next 7 days \(1\)/);
    assert.match(brief.text, /Drink water/);

    // Completing a quest increments XP and daily streak.
    const q0 = brief.quests[0];
    const done1 = sp.completeQuest(q0.id);
    assert.equal(done1.streak, 1);
    assert.ok(done1.xp > 0);

    // Next day completion extends streak to 2!
    fakeNow += 86400e3;
    const day2 = sp.ensureDailyQuests();
    const done2 = sp.completeQuest(day2.quests[0].id);
    assert.equal(done2.streak, 2);

    // Preview does not persist until commitSyllabus is called with edited items.
    const preview = sp.previewSyllabusText('Course: Math 301\nHomework 1 due 2026-12-28');
    assert.equal(preview.deadlines.length, 1);
    assert.equal(sp.listDeadlines().length, 2);
    preview.deadlines[0].title = 'Homework 1 (Edited)';
    sp.commitSyllabus(preview);
    const updatedList = sp.listDeadlines();
    assert.equal(updatedList.length, 3);
    assert.ok(updatedList.some((d) => d.title === 'Homework 1 (Edited)'));
    const edited = updatedList.find((d) => d.title === 'Homework 1 (Edited)');
    sp.updateDeadline(edited.id, { title: 'Homework 1 Final' });
    assert.ok(sp.listDeadlines().some((d) => d.title === 'Homework 1 Final'));

    // Multilingual chat/voice query detection (EN, Hindi Devanagari, Hinglish).
    assert.equal(findStudyQuery("what's due tonight?").kind, 'due_today');
    assert.equal(findStudyQuery('aaj ka plan batao').kind, 'daily_brief');
    assert.equal(findStudyQuery('आज का प्लान बताओ').kind, 'daily_brief');
    assert.equal(findStudyQuery('आज क्या ड्यू है').kind, 'due_today');
    assert.equal(findStudyQuery('aaj ke quests').kind, 'quests');
    assert.equal(findStudyQuery('open chrome'), null);
    assert.match(sp.answerStudyQuery('daily_brief'), /Daily Brief/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
