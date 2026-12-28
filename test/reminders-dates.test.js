'use strict';
// A2: reminders accept calendar dates, weekdays and natural phrases; the saved
// text contains only the task; ambiguous clock times pick the next sensible
// reading; the confirmation always names weekday, date and time.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWhen, parseWhenDetailed, findReminderCommand, formatReminderWhen } = require('../src/reminders');

const now = new Date(2026, 0, 15, 10, 0, 0); // Thursday 15 January 2026, 10:00

test('explicit calendar dates parse to the right day and time', () => {
  const d = parseWhen('set a reminder for 3 January at 4pm', now);
  assert.equal(d.getFullYear(), 2027, '3 January has passed this year, so next year');
  assert.equal(d.getMonth(), 0);
  assert.equal(d.getDate(), 3);
  assert.equal(d.getHours(), 16);

  const soon = parseWhen('20 January at 4pm', now);
  assert.equal(soon.getFullYear(), 2026);
  assert.equal(soon.getMonth(), 0);
  assert.equal(soon.getDate(), 20);
  assert.equal(soon.getHours(), 16);

  const mdy = parseWhen('Jan 20 4pm', now);
  assert.equal(mdy.getDate(), 20);
  assert.equal(mdy.getHours(), 16);

  const slash = parseWhen('on 3/2 at 9 am', now);
  assert.equal(slash.getMonth(), 1);
  assert.equal(slash.getDate(), 3);
  assert.equal(slash.getHours(), 9);

  assert.equal(parseWhen('31 February at 4pm', now), null, 'impossible dates are rejected');
});

test('findReminderCommand recognises set-a-reminder for/at/on and keeps only the task', () => {
  const bare = findReminderCommand('set a reminder for 3 January at 4pm', now);
  assert.ok(bare, 'command recognised');
  assert.equal(bare.text, '', 'no task text');
  assert.equal(bare.needsConfirmation, true, 'asks what the reminder is about');
  assert.equal(bare.when.getDate(), 3);

  const cases = [
    ['set a reminder for 3 January at 4pm to call Priya', 'call Priya'],
    ['remind me to call Priya at 5pm', 'call Priya'],
    ['remind me at 9am to pay the bill', 'pay the bill'],
    ['remind me in 20 minutes to stretch', 'stretch'],
    ['remind me on monday at 9 am to send the report', 'send the report'],
    ['kal 5 baje Priya ko call karne ka reminder lagao', 'Priya ko call'],
    ['कल सुबह 9 बजे Priya को call करने का reminder लगाओ', 'Priya को call']
  ];
  for (const [q, want] of cases) {
    const r = findReminderCommand(q, now);
    assert.ok(r, q + ' should be a reminder command');
    assert.equal(r.text, want, q);
  }
});

test('the saved text never keeps time or command words', () => {
  for (const q of [
    'remind me to call Priya at 5pm', 'remind me tomorrow at 8 am to take medicine',
    'kal 5 baje Priya ko call karne ka reminder lagao', 'remind me in 10 minutes to turn off the oven',
    'remind me on friday at 4pm to submit the form'
  ]) {
    const { text } = findReminderCommand(q, now);
    assert.ok(text.length > 0, q);
    assert.doesNotMatch(text, /\b(?:at|on|in|kal|aaj|tomorrow|today|baje|am|pm|remind|reminder|yaad|karne|ka)\b/i, q + ' -> ' + text);
    assert.doesNotMatch(text, /बजे|कल|सुबह|रिमाइंडर|करने/, q + ' -> ' + text);
  }
});

test('"5 baje" without am/pm chooses the next sensible time instead of 05:00', () => {
  const morning = new Date(2026, 0, 15, 10, 0, 0);
  const d1 = parseWhen('5 baje', morning);
  assert.equal(d1.getDate(), 15);
  assert.equal(d1.getHours(), 17, 'the morning has passed, so 5 pm today');

  const early = new Date(2026, 0, 15, 3, 0, 0);
  const d2 = parseWhen('5 baje', early);
  assert.equal(d2.getDate(), 15);
  assert.equal(d2.getHours(), 5, 'at 3 am, 5 am is the next sensible reading');

  const evening = new Date(2026, 0, 15, 18, 0, 0);
  const d3 = parseWhen('5 baje', evening);
  assert.equal(d3.getDate(), 16);
  assert.equal(d3.getHours(), 5);

  const explicitPm = parseWhen('5 pm', morning);
  assert.equal(explicitPm.getHours(), 17);
  const subah = parseWhen('kal subah 5 baje', morning);
  assert.equal(subah.getDate(), 16);
  assert.equal(subah.getHours(), 5, 'subah keeps the morning reading');

  const kal = parseWhenDetailed('kal 5 baje Priya ko call karne ka reminder lagao', morning);
  assert.equal(kal.date.getDate(), 16);
  assert.equal(kal.date.getHours(), 17);
});

test('the confirmation says weekday, date and time', () => {
  const text = formatReminderWhen(new Date(2026, 0, 16, 17, 0, 0).toISOString());
  assert.match(text, /Friday/);
  // Locale order varies by machine (en-GB "16 January 2026" vs en-US "January 16, 2026").
  assert.match(text, /(?:16 January 2026|January 16, 2026)/);
  assert.match(text, /5:00\s*(?:pm|PM)/);
});

test('weekday and recurrence still parse alongside dates', () => {
  const wd = parseWhen('on monday at 9 am', now);
  assert.equal(wd.getDay(), 1);
  assert.equal(wd.getDate(), 19);
  assert.equal(wd.getHours(), 9);
  const rec = parseWhenDetailed('every day at 7 am', now);
  assert.equal(rec.recurrence, 'daily');
  assert.equal(rec.date.getHours(), 7);
  assert.equal(parseWhen('in 2 hours', now).getTime(), now.getTime() + 2 * 3600 * 1000);
});
