'use strict';
// Grammar coverage: everyday requests in English, Hindi, Hinglish and likely
// speech errors must resolve locally (local utility, command, or screen question)
// without any AI key. The set is generated from small grammars, not copied sentences.
const test = require('node:test');
const assert = require('node:assert/strict');
const { localCommand, clean } = require('../src/local-commands');
const { parseCommand } = require('../src/commands');
const { findScreenQuestion } = require('../src/screen');

const now = new Date(2026, 0, 15, 10, 0, 0);
const calls = [];
const ctx = {
  now,
  reminders: { add: (...a) => calls.push(a), list: () => [], remove() {} },
  tasks: { create: () => {}, list: () => [], run: async () => {} },
  workflows: { list: () => [{ name: 'work day' }, { name: 'evening routine' }] },
  runRoutine: async () => ({ ok: true, message: 'Started.' }),
  media: {
    brightness: async () => ({ ok: true }), volume: async () => ({ ok: true }),
    mediaAction: async () => ({ ok: true }), startTimer() {}, resetTimer() {}
  },
  search: async () => ['file.txt'],
  calendar: { events: async () => ({ events: [] }), todayTimeline: () => [] },
  openTab: () => {}, openUrl: async () => {}
};

const bases = {
  time: [
    'what time is it', "what's the time", 'tell me the time', 'current time', 'time now', 'time please',
    'time kya hai', 'time kya hua hai', 'abhi time kya hai', 'kitne baje hain', 'abhi kitne baje hain',
    'abhi kitne baje hai', 'samay kya hai', 'abhi samay kya hua', 'batao kitne baje hain',
    'कितने बजे हैं', 'अभी कितने बजे हैं', 'समय क्या है', 'टाइम क्या हुआ है', 'samay batao',
    'what time is it now', 'time is it right now', 'kitna baj raha hai', 'baj kitne baje hai'
  ],
  date: [
    "what's today's date", 'what is the date', 'today date', 'what day is it', 'tell me the date',
    'aaj ki date', 'aaj ki date batao', 'aaj ka din kya hai', 'tarikh batao', 'aaj ki tarikh kya hai',
    'आज की तारीख', 'आज कौन सा दिन है', 'aaj konsa din hai', 'today date batao', 'tareekh batao'
  ],
  math: [
    '17 plus 5', 'what is 2 plus 3', '10 minus 4', '6 times 7', '20 divided by 4', '(3 + 5) * 4',
    "what's 15% of 2400", '15 percent of 2400', '20% of 50', '2400 ka 15%', '2400 ka 15 percent',
    '50 ka 10%', "what's 12.5 percent of 80", 'do plus teen', 'दो प्लस तीन', '5 + 5', '8 * 8',
    'what is 100 divided by 5', 'kitna hai 45 minus 15', '45 minus 15 kitna hai'
  ],
  units: [
    '5 km in m', '2 kg in grams', '32 F to C', '100 c to f', '10 miles in km', '1 hour in minutes',
    '2 liters to ml', 'दो किलो को ग्राम में बदलो', '5 kilometer in meter', '45 min to seconds'
  ],
  timer: [
    '2 minute timer', 'set a 5 minute timer', 'timer for 10 minutes', 'set timer for 30 seconds',
    '5 मिनट का टाइमर लगाओ', '10 minute ka timer', '2 min ka timer lagao', 'set a timer for 1 hour',
    'alarm at 9 am', 'set alarm for 7:30 am', 'alarm lagao 6 baje', '२ मिनट का टाइमर', 'focus timer 25 minutes'
  ],
  volume: [
    'volume up', 'turn volume up', 'volume badhao', 'sound tez karo', 'awaaz badhao',
    'volume down', 'lower the volume', 'volume kam karo', 'awaaz kam karo', 'awaaz kam kar do',
    'sound kam karo', 'आवाज़ बढ़ाओ', 'आवाज़ कम करो', 'brightness up', 'brightness down',
    'brightness badhao', 'brightness kam karo', 'screen ki brightness kam karo'
  ],
  openApp: [
    'open Chrome', 'open notepad', 'launch calculator', 'open vs code', 'open edge please',
    'vs code kholo yaar', 'chrome khol do', 'notepad kholo', 'calculator open karo',
    'क्रोम खोलो', 'नोटपैड खोल दो', 'कैलकुलेटर चलाओ', 'vscode kholo', 'spotify kholo yaar',
    'firefox kholo', 'open visual studio code', 'edge open karo', 'chrome kholo na', 'open paint',
    'paint khol do'
  ],
  closeApp: [
    'close notepad', 'quit chrome', 'close the calculator', 'notepad band karo', 'chrome band kar do',
    'नोटपैड बंद करो', 'band karo notepad', 'close calc', 'close spotify please'
  ],
  search: [
    'search cats', 'google weather in Delhi', 'search for flights', 'cats dhundo', 'khojo flights',
    'cats search karo', 'cricket scores dhundo', 'बिल्लियाँ खोजो', 'flight search karo yaar'
  ],
  misc: [
    'take a screenshot', 'screenshot', 'screenshot lo', 'स्क्रीनशॉट लो', 'take screenshot please',
    'copy hello world', 'hello copy karo', 'add todo buy milk', 'add todo call mom',
    'list todos', 'show my todos', 'complete todo 1', 'finish todo 1',
    'show clipboard', 'show clipboard history', 'open file shelf', 'show calendar',
    'start my work day', 'start work day', 'run evening routine', 'start routine work day',
    'search files for report', 'find apps calculator'
  ],
  screen: [
    "what's on my screen", "what's on the screen", 'what am I looking at', 'look at my screen',
    "what's on it", 'what is this', 'read the screen', 'read my screen', 'describe this screen',
    'what does the screen say', 'screen pe kya hai', 'meri screen dekho', 'screen par kya hai',
    'dekho ye kya hai', 'zara dekho ye kya hai', 'ye kya hai', 'ye kya dikh raha hai',
    'what is this window', 'what is this dialog', 'why is this button greyed out',
    'why is the button disabled', 'why is this option greyed out', 'this button is greyed out why',
    'इस स्क्रीन पर क्या है', 'स्क्रीन देखो', 'why is the save button disabled',
    'what is on this page', 'what does this error mean', 'read the error',
    "what's this error on my screen"
  ]
};

const prefixes = ['', 'please ', 'zara ', 'hey kestrel ', 'yaar ', 'kestrel '];
const suffixes = ['', ' yaar', ' please', ' na', ', bhai'];
// Common speech-recognition spellings.
const speechErrors = [
  ['time', 'tajm'], ['what', 'whaat'], ['please', 'pls'], ['kholo', 'kolo'], ['baje', 'bajey'],
  ['volume', 'volum'], ['screenshot', 'screnshot'], ['timer', 'timar'], ['chrome', 'crome'],
  ['notepad', 'notpad'], ['calculator', 'calclator'], ['search', 'serch']
];

function vary(base) {
  const out = new Set();
  for (const p of prefixes) for (const sx of suffixes) {
    out.add(p + base + sx);
    if (base.length > 1) out.add(p + base[0].toUpperCase() + base.slice(1) + sx);
  }
  return [...out];
}

function withSpeechErrors(list) {
  const out = [];
  for (const s of list) {
    out.push(s);
    for (const [from, to] of speechErrors) {
      if (new RegExp('\\b' + from + '\\b', 'i').test(s)) out.push(s.replace(new RegExp('\\b' + from + '\\b', 'gi'), to));
    }
  }
  return out;
}

async function resolves(q) {
  const r = await localCommand(q, ctx);
  if (r) return 'utility';
  const c = clean(q);
  const cmd = parseCommand(c) || parseCommand(q);
  if (cmd && cmd.action !== 'invalid') return 'command';
  if (findScreenQuestion(q)) return 'screen';
  return null;
}

test('everyday grammar resolves locally in English, Hindi, Hinglish and speech errors (>=300 set)', async () => {
  const cases = [];
  for (const [cat, list] of Object.entries(bases)) {
    for (const b of list) for (const v of withSpeechErrors(vary(b))) cases.push({ cat, q: v });
  }
  const unique = [...new Map(cases.map((c) => [c.q, c])).values()];
  assert.ok(unique.length >= 300, 'utterance set must be at least 300, got ' + unique.length);

  const miss = [];
  const perCat = {};
  for (const { cat, q } of unique) {
    const hit = await resolves(q);
    perCat[cat] = perCat[cat] || { n: 0, hit: 0 };
    perCat[cat].n++;
    if (hit) perCat[cat].hit++; else miss.push({ cat, q });
  }
  const rate = (unique.length - miss.length) / unique.length;
  const summary = Object.entries(perCat).map(([k, v]) => k + ' ' + v.hit + '/' + v.n).join(', ');
  console.log('[grammar] ' + (unique.length - miss.length) + '/' + unique.length + ' (' + (rate * 100).toFixed(1) + '%) · ' + summary);
  const families = [...new Set(miss.map((m) => m.q.replace(/^(?:please |zara |hey kestrel |yaar |kestrel )/i,'').replace(/(?: yaar| please| na|, bhai)$/i,'').toLowerCase()))];
  console.log('[grammar] distinct failing templates:', JSON.stringify(families.slice(0, 80)));
  if (miss.length) console.log('[grammar] misses:', JSON.stringify(miss.slice(0, 40).map((m) => m.cat + ': ' + m.q)));
  assert.ok(rate >= 0.97, 'hit rate ' + (rate * 100).toFixed(1) + '% is below 97%; ' + miss.length + ' misses: ' + JSON.stringify(miss.slice(0, 30)));
});

test('the reported utterances resolve locally', async () => {
  for (const q of ['time kya hua hai', 'abhi kitne baje hain', "what's 15% of 2400", 'vs code kholo yaar', 'awaaz kam karo']) {
    const r = await localCommand(q, ctx);
    const cmd = parseCommand(clean(q));
    assert.ok(r || (cmd && cmd.action !== 'invalid'), q + ' did not resolve');
  }
  assert.match((await localCommand("what's 15% of 2400", ctx)).text, /^360$/);
  assert.match((await localCommand('time kya hua hai', ctx)).text, /10:00/);
  assert.equal(parseCommand(clean('vs code kholo yaar')).action, 'open_app');
  for (const q of ["what's on it", 'dekho ye kya hai', 'why is this button greyed out']) assert.ok(findScreenQuestion(q), q);
});
