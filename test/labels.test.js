'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchLabels, ocrMatches, choiceNumber, parseTsv } = require('../src/labels');
const { parseScreenAction, findScreenQuestion } = require('../src/screen');
test('retain both actionable labels, never substitute related actions', () => {
  const controls = ['Save','Save as','Send','Save'].map((name,i)=>({ name, type:'Button', x:5, y:100-i*20,width:60,height:18 }));
  assert.deepEqual(matchLabels('सेव', controls).map(x=>x.y),[40,100]);
  assert.deepEqual(matchLabels('Share',controls),[]);
  assert.equal(choiceNumber('दूसरा'),2);
  assert.equal(choiceNumber('second one'),2);
  assert.equal(choiceNumber('नंबर २'),2);
  assert.equal(choiceNumber('click 2'),0);
  assert.equal(parseScreenAction('Where is the Share button?').target,'Share');
  assert.equal(parseScreenAction('स्क्रीन पढ़ो').kind,'ocr');
  assert.ok(findScreenQuestion('Why is this dialog greyed out?'));
});
test('OCR joins adjacent words on the same line only', () => {
  const words = parseTsv('5\t1\t2\t3\t4\t1\t100\t200\t50\t30\t95\tSave\n5\t1\t2\t3\t4\t2\t155\t200\t20\t30\t95\tas');
  assert.equal(ocrMatches('Save as',words)[0].width,75);
  words[1].line = 'next';
  assert.equal(ocrMatches('Save as',words).length,0);
});
