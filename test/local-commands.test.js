'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { localCommand, calculate } = require('../src/local-commands');
test('English, Hindi and mixed numbers, calendar and math work without providers', async () => {
  const now = new Date(2026, 4, 1, 8, 30);
  for (const q of ['what time is it?', 'कितने बजे हैं?', 'abhi time kya hai']) assert.match((await localCommand(q,{now})).text,/8:30/);
  assert.match((await localCommand('aaj ki date batao',{now})).text,/2026/);
  for (const [q,v] of [['दो प्लस तीन','5'],['(3 + 5) * 4','32'],['32 F to C','0 c'],['2 kg in grams','2000 g'],['5 km in m','5000 m']]) assert.equal((await localCommand(q)).text,v);
  assert.equal(calculate('1+process.exit()'),null);
  assert.equal((await localCommand('2 / 0')).ok,false);
  const calls = [];
  const ctx = {now, reminders:{add:(...args)=>calls.push(args)}};
  for (const t of ['2 minute timer','5 मिनट का टाइमर लगाओ','alarm at 9 am']) await localCommand(t,ctx);
  assert.deepEqual(calls.map(x=>(x[1]-now)/60000),[2,5,30]);
  assert.equal(await localCommand('type 2 plus 3'),null);
  assert.equal(!!require.cache[require.resolve('../src/llm')], false);
});
test('network failure is attributed and never switches to a model',async () => {
  for (const text of ['weather in Delhi','10 USD to INR']) {
    const r = await localCommand(text,{fetch:async()=>{throw Error('offline');}});
    assert.equal(r.ok,false);
    assert.match(r.text,/internet/);
  }
});
test('speech correction preserves pointing verbs and literal control names', () => {
  const { clean } = require('../src/local-commands');
  for (const q of ['point at Save','point to Save','click Point','click Timerz','open Paint']) assert.equal(clean(q), q);
});

test('listing reminders, timers and alarms stays local even with speech correction',async()=>{
  const reminders = {list:()=>[{text:'पानी पीना',fire_at:Date.now()+60000}]};
  for (const noun of ['reminders','alarms','timers']) {
    const reply = await localCommand('list '+noun,{reminders});
    assert.match(reply?.text || '', /पानी पीना/);
  }
});
