'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const I = require('../src/intents');

// Helper: decide with an explicit assessment, as a classifier would return it.
const dec = (clause, assessment, opts) => I.decide(clause, { addressed: 1, ...assessment }, opts);

test('intent catalogue contains the 22 documented intents', () => {
  const documented = [
    'open_app', 'open_site', 'web_search', 'type_text', 'new_item', 'new_tab', 'close_tab', 'next_tab',
    'snap_left', 'snap_right', 'maximize', 'minimize', 'volume_up', 'volume_down', 'mute', 'play_pause',
    'screenshot', 'lock', 'open_folder', 'brief', 'run_routine', 'remember_note',
  ];
  assert.deepEqual(Object.keys(I.INTENTS).sort(), documented.slice().sort());
  for (const k of documented) assert.ok(typeof I.INTENTS[k] === 'string' && I.INTENTS[k].length > 5, k + ' needs a description');
});

test('policy constants match the specification', () => {
  assert.equal(I.POLICY.earlyIntent, 0.8);
  assert.equal(I.POLICY.finalIntent, 0.55);
  assert.equal(I.POLICY.brainBelow, 0.4);
  assert.ok(I.POLICY.addressedMin > 0 && I.POLICY.brainAddressedMin > I.POLICY.addressedMin);
  assert.equal(I.POLICY.carefulMin, 0.7);
  assert.deepEqual(Array.from(I.CAREFUL).sort(), ['close_tab', 'new_item', 'new_tab', 'next_tab']);
  assert.deepEqual(Array.from(I.POLICY.earlyIntents).sort(), ['open_app', 'open_site']);
});

test('finalIntent threshold 0.55: 0.55 fires, 0.54 does not (for a non-text intent)', () => {
  const fire = dec('mute the sound', { intent: 'mute', confidence: 0.55 });
  assert.equal(fire.fire, true);
  const no = dec('mute the sound please now', { intent: 'mute', confidence: 0.54 });
  assert.equal(no.fire, false);
  assert.equal(no.reason, 'below_final_threshold');
  assert.equal(no.brain, true, '4+ words at 0.54 go to the thinking model');
  const short = dec('mute sound', { intent: 'mute', confidence: 0.54 });
  assert.equal(short.brain, false, 'fewer than 4 words are not worth the thinking model');
  assert.equal(I.routeTypedIntent('mute the sound').fire, true);
  assert.equal(I.routeTypedIntent('mute the sound').confidence, 0.93);
});

test('brainBelow 0.4: below it nothing fires and nothing goes to the model', () => {
  const at = dec('please do that thing now', { intent: 'mute', confidence: 0.4 });
  assert.equal(at.brain, true);
  assert.equal(at.reason, 'below_final_threshold');
  const below = dec('please do that thing now', { intent: 'mute', confidence: 0.39 });
  assert.equal(below.fire, false);
  assert.equal(below.brain, false);
  const none = dec('so anyway I was thinking', { intent: 'none', confidence: 0.9 });
  assert.equal(none.fire, false);
  assert.equal(none.brain, false);
  assert.equal(none.reason, 'none');
  // A careful intent below 0.4 is also not sent to the model.
  const careful = dec('new tab', { intent: 'new_tab', confidence: 0.39 });
  assert.equal(careful.brain, false);
  assert.equal(careful.reason, 'careful_low_confidence');
});

test('early clauses: only open_app/open_site may fire, and only at 0.8 or more', () => {
  const app = { key: 'notepad', name: 'notepad' };
  const ok = dec('open note', { intent: 'open_app', confidence: 0.8, app, targetConfidence: 0.9 }, { final: false });
  assert.equal(ok.fire, true);
  assert.equal(ok.intent, 'open_app');
  const low = dec('open note', { intent: 'open_app', confidence: 0.79, app, targetConfidence: 0.9 }, { final: false });
  assert.equal(low.fire, false);
  assert.equal(low.reason, 'below_early_threshold');
  assert.equal(low.brain, false, 'a half sentence is never sent to the model');
  const late = dec('turn the volume up', { intent: 'volume_up', confidence: 0.95 }, { final: false });
  assert.equal(late.fire, false);
  assert.equal(late.reason, 'not_early_intent');
  const site = dec('open you', { intent: 'open_site', confidence: 0.85, site: 'youtube' }, { final: false });
  assert.equal(site.fire, true);
  assert.equal(site.url, 'https://www.youtube.com');
  const weakTarget = dec('open note', { intent: 'open_app', confidence: 0.9, app, targetConfidence: 0.79 }, { final: false });
  assert.equal(weakTarget.fire, false, 'early target confidence is 0.8');
  assert.equal(weakTarget.reason, 'low_target_confidence');
});

test('final target confidence 0.5 for open_app/open_site', () => {
  const app = { key: 'notepad', name: 'notepad' };
  assert.equal(dec('open notepad', { intent: 'open_app', confidence: 0.9, app, targetConfidence: 0.5 }).fire, true);
  const no = dec('open notepad', { intent: 'open_app', confidence: 0.9, app, targetConfidence: 0.49 });
  assert.equal(no.fire, false);
  assert.equal(no.reason, 'low_target_confidence');
  const siteNo = dec('open youtube', { intent: 'open_site', confidence: 0.9, site: 'youtube', targetConfidence: 0.49 });
  assert.equal(siteNo.fire, false);
  const siteOk = dec('open youtube', { intent: 'open_site', confidence: 0.9, site: 'youtube', targetConfidence: 0.5 });
  assert.equal(siteOk.fire, true);
  assert.equal(siteOk.url, 'https://www.youtube.com');
});

test('careful intents need 0.7 and no question phrasing', () => {
  for (const intent of ['new_item', 'new_tab', 'close_tab', 'next_tab']) {
    const ok = dec('do it', { intent, confidence: 0.7 });
    assert.equal(ok.fire, true, intent + ' at 0.70 fires');
    const low = dec('do it', { intent, confidence: 0.69 });
    assert.equal(low.fire, false, intent + ' at 0.69 does not fire');
    assert.equal(low.reason, 'careful_low_confidence');
    assert.equal(low.brain, true, intent + ' at 0.69 goes to the thinking model');
  }
  // A high score does not help when the words read like a question or a how-to.
  for (const q of ['how do I open a new tab', 'where is the new tab button', 'close the tab?', 'what does new tab do', 'show me how to close the tab', 'next tab?']) {
    const r = I.routeTypedIntent(q.replace(/^how do I open a new tab$/, 'how do I open a new tab'));
    const inject = dec(q, { intent: /close/.test(q) ? 'close_tab' : /next/.test(q) ? 'next_tab' : 'new_tab', confidence: 0.95 });
    assert.equal(inject.fire, false, 'question phrasing blocks: ' + q);
    assert.equal(inject.reason, 'careful_question');
    assert.equal(inject.brain, true);
    assert.ok(r.intent !== 'new_tab' || !r.fire, 'rules also never fire on: ' + q);
  }
  // Real typed phrases at the bar fire; vague ones do not.
  assert.equal(I.routeTypedIntent('new tab').fire, true);
  assert.equal(I.routeTypedIntent('new tab').confidence, 0.7);
  assert.equal(I.routeTypedIntent('open a new tab').fire, true);
  assert.equal(I.routeTypedIntent('close the tab').fire, true);
  assert.equal(I.routeTypedIntent('next tab').fire, true);
  assert.equal(I.routeTypedIntent('make a new note').fire, true);
  const table = I.routeTypedIntent('I insert a table');
  assert.equal(table.intent, 'new_item');
  assert.equal(table.confidence, 0.5);
  assert.equal(table.fire, false, 'a clipped "insert" must not open a new document');
  assert.equal(table.brain, true);
  const q = I.routeTypedIntent('new tab?');
  assert.equal(q.fire, false);
  assert.equal(q.reason, 'careful_question');
  assert.equal(q.brain, true);
  const ask = I.routeTypedIntent('can you close the tab?');
  assert.deepEqual([ask.intent, ask.confidence, ask.fire, ask.reason, ask.brain], ['close_tab', 0.7, false, 'careful_question', true]);
  assert.equal(dec('close the tab', { intent: 'close_tab', confidence: 0.7 }).fire, true, 'the same words without the question mark fire');
  const howto = I.routeTypedIntent('how do I make a new note');
  assert.equal(howto.fire, false, 'a how-to question is never a command');
  assert.equal(howto.intent, 'none');
  // Non-careful intents are not blocked by question wording.
  assert.equal(dec('what is the volume up limit?', { intent: 'volume_up', confidence: 0.9 }).fire, true);
});

test('addressed check drops speech aimed at other people', () => {
  const drop = dec('mom, turn the volume up', { intent: 'volume_up', confidence: 0.95, addressed: 0.34 });
  assert.equal(drop.fire, false);
  assert.equal(drop.brain, false);
  assert.equal(drop.drop, true);
  assert.equal(drop.reason, 'not_addressed');
  const edge = dec('turn the volume up for her', { intent: 'volume_up', confidence: 0.95, addressed: 0.35 });
  assert.equal(edge.drop, false);
  // Between addressedMin and brainAddressedMin an unsure clause is neither acted on nor sent on.
  const unsure = dec('turn the thing up maybe', { intent: 'volume_up', confidence: 0.45, addressed: 0.5 });
  assert.equal(unsure.fire, false);
  assert.equal(unsure.brain, false, 'brain needs addressed >= 0.6');
  const unsureHigh = dec('turn the thing up maybe', { intent: 'volume_up', confidence: 0.45, addressed: 0.6 });
  assert.equal(unsureHigh.brain, true);
  // Rules detect some speech for other people on their own.
  const typed = I.routeTypedIntent('mom, can you turn the volume up');
  assert.equal(typed.fire, false);
  assert.equal(typed.drop, true);
  const tell = I.routeTypedIntent('tell him to mute the sound');
  assert.equal(tell.drop, true);
});

test('text intents: prefix rescues a wavering score, dictation rule for keyed typing', () => {
  const dictated = dec('type second run', { intent: 'type_text', confidence: 0.54 });
  assert.equal(dictated.fire, true);
  assert.equal(dictated.text, 'second run');
  const rescued = dec('type second run', { intent: 'type_text', confidence: 0.54, text: 'second run' }, { final: true, keyed: false });
  assert.equal(rescued.fire, true);
  assert.equal(rescued.rescued, true, 'a keyed-off "type ..." at 0.54 is still rescued by its prefix');
  const search = dec('search for cats near me', { intent: 'web_search', confidence: 0.45, text: 'cats near me', query: 'cats near me' });
  assert.equal(search.fire, true);
  assert.equal(search.rescued, true);
  const note = dec('remember the keys are in the drawer', { intent: 'remember_note', confidence: 0.5, text: 'the keys are in the drawer' });
  assert.equal(note.fire, true);
  assert.equal(note.rescued, true);
  const notText = dec('mute please', { intent: 'mute', confidence: 0.54 });
  assert.equal(notText.fire, false, 'only text intents are rescued by their opening words');
  // "type, ..." / "write ..." dictated through the keyboard becomes type_text.
  const d1 = dec('type, I just built an app', { intent: 'none', confidence: 0.95 });
  assert.equal(d1.intent, 'type_text');
  assert.equal(d1.fire, true);
  assert.equal(d1.text, 'I just built an app');
  assert.equal(d1.confidence, 0.95, 'a high score is kept');
  const d2 = dec('type my app is called Kestrel', { intent: 'mute', confidence: 0.1 });
  assert.equal(d2.intent, 'type_text');
  assert.equal(d2.fire, true);
  assert.equal(d2.text, 'my app is called Kestrel');
  assert.equal(dec('type of course', { intent: 'none', confidence: 0 }).intent, 'none', '"type of" is not dictation');
  assert.equal(dec('write the report', { intent: 'none', confidence: 0.2 }).fire, false, 'a composing "write" is not dictation');
  assert.equal(I.routeTypedIntent('write this down the demo is Thursday').text, 'the demo is Thursday');
  // Not keyed (open mic): the scorer keeps its say.
  const mic = dec('type, I just built an app', { intent: 'none', confidence: 0.1 }, { final: true, keyed: false });
  assert.equal(mic.fire, false);
  assert.equal(I.plainDictation('type of thing'), false);
});

test('typed rules: sites, apps, search, folders, brief, routine, note, media, lock, screenshot', () => {
  const t = (s) => I.routeTypedIntent(s);
  assert.deepEqual([t('open youtube').intent, t('open youtube').url], ['open_site', 'https://www.youtube.com']);
  assert.deepEqual([t('visit example dot com').intent, t('visit example dot com').url], ['open_site', 'https://example.com']);
  assert.deepEqual([t('open notepad').intent, t('open notepad').app.name], ['open_app', 'notepad']);
  const unknown = t('open zzznotanapp');
  assert.equal(unknown.fire, false);
  assert.equal(unknown.intent, 'open_app');
  assert.equal(unknown.reason, 'below_final_threshold');
  assert.equal(dec('open notepad', { intent: 'open_app', confidence: 0.9, app: null }).reason, 'unknown_app');
  assert.deepEqual([t('search youtube for lofi beats').intent, t('search youtube for lofi beats').url], ['web_search', 'https://www.youtube.com/results?search_query=lofi%20beats']);
  assert.equal(t('search cats').url, undefined);
  assert.equal(t('search cats').query, 'cats');
  assert.equal(t('find my keys').fire, false, 'weak "find" stays under the final threshold');
  assert.deepEqual([t('open downloads folder').intent, t('open downloads folder').folder], ['open_folder', 'downloads']);
  assert.deepEqual([t('open the pictures folder').intent, t('open the pictures folder').folder], ['open_folder', 'pictures']);
  assert.equal(t('open music').intent, 'open_app', '"open music" without "folder" is not a folder ask');
  assert.equal(t('what is on my plate').intent, 'brief');
  assert.equal(t('what do I have today').intent, 'brief');
  assert.deepEqual([t('run my routine').intent, t('run my routine').name], ['run_routine', '']);
  assert.deepEqual([t('run routine called morning setup').intent, t('run routine called morning setup').name], ['run_routine', 'morning setup']);
  assert.deepEqual([t('do that again').intent, t('do that again').name], ['run_routine', '']);
  assert.deepEqual([t('add a note milk and eggs').intent, t('add a note milk and eggs').text], ['remember_note', 'milk and eggs']);
  assert.deepEqual([t('remember that the demo is Thursday').text], ['the demo is Thursday']);
  for (const [s, intent] of [['volume up', 'volume_up'], ['turn the volume down', 'volume_down'], ['mute', 'mute'], ['turn the sound off', 'mute'], ['pause the music', 'play_pause'], ['take a screenshot', 'screenshot'], ['lock my screen', 'lock'], ['lock the computer', 'lock'], ['maximize the window', 'maximize'], ['minimize', 'minimize'], ['snap left', 'snap_left'], ['move the window to the right half', 'snap_right']]) {
    assert.deepEqual([s, t(s).intent, t(s).fire], [s, intent, true]);
  }
  assert.equal(t('volume up a little').fire, true, 'a mild volume phrase at 0.6 is above the final bar');
});

test('executor carries out supported intents and reports unsupported ones honestly', async () => {
  const calls = [];
  const sys = {
    openUrl: async (u) => calls.push(['url', u]),
    openApp: async (a) => calls.push(['app', a]),
    screenshot: async () => { calls.push(['shot']); return '/tmp/shot.png'; },
    systemAction: async (k) => calls.push(['sys', k]),
    openFolder: async (f) => calls.push(['folder', f]),
    brief: async () => 'On your plate:\n- Pending reminders: 1',
    runRoutine: async (n) => { calls.push(['routine', n]); return { ok: true, message: 'Ran routine.' }; },
    remember: async (t) => calls.push(['note', t]),
  };
  let r = await I.executeIntent(I.routeTypedIntent('open youtube'), sys);
  assert.equal(r.ok, true); assert.equal(r.executed, true);
  r = await I.executeIntent(I.routeTypedIntent('volume up'), sys);
  assert.equal(r.ok, true); assert.equal(r.message, 'Volume up.');
  r = await I.executeIntent(I.routeTypedIntent('add a note buy milk'), sys);
  assert.equal(r.ok, true); assert.equal(r.message, 'Saved note: buy milk');
  r = await I.executeIntent(I.routeTypedIntent('open downloads folder'), sys);
  assert.equal(r.ok, true);
  r = await I.executeIntent(I.routeTypedIntent('what is on my plate'), sys);
  assert.equal(r.ok, true); assert.match(r.message, /Pending reminders: 1/);
  r = await I.executeIntent(I.routeTypedIntent('run my routine'), sys);
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [['url', 'https://www.youtube.com'], ['sys', 'volume_up'], ['note', 'buy milk'], ['folder', 'downloads'], ['routine', '']]);
  // Unsupported automation intents: recognised, not executed, no side effect.
  for (const s of ['new tab', 'new note', 'snap left', 'maximize', 'next tab', 'play']) {
    const d = I.routeTypedIntent(s);
    assert.equal(d.fire, true, s + ' fires at the router');
    const out = await I.executeIntent(d, sys);
    assert.equal(out.executed, false, s + ' is not executed');
    assert.equal(out.supported, false);
    assert.match(out.message, /Nothing was done/);
  }
  const typed = await I.executeIntent(dec('type hello world', { intent: 'type_text', confidence: 0.9, text: 'hello world' }), sys);
  assert.equal(typed.executed, false);
  assert.match(typed.message, /no keyboard or window automation/);
  // Errors from the adapter are reported, not hidden.
  const bad = await I.executeIntent(I.routeTypedIntent('volume up'), { systemAction: async () => { throw new Error('no audio device'); } });
  assert.equal(bad.ok, false);
  assert.equal(bad.message, 'Action failed: no audio device');
  // Not-fired decisions do nothing.
  const noop = await I.executeIntent({ fire: false, intent: 'new_tab' }, sys);
  assert.equal(noop.executed, false);
});

test('main.js wires typed chat to the intent router and keeps the policy fields', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require.resolve('../src/main.js'), 'utf8');
  assert.match(src, /const \{ routeTypedIntent, routeVoiceIntent, executeIntent, literalDictation, splitClauses, INTENTS, POLICY, CAREFUL, SUPPORTED \} = require\('\.\/intents'\)/);
  assert.match(src, /const intent = isVoice\s*\?\s*routeVoiceIntent\(raw, \{ final: true, openMic: isOpenMic, appResolver: resolveInstalledAppName \}\)\s*:\s*routeTypedIntent\(raw, \{ appResolver: resolveInstalledAppName \}\)/);
  assert.match(src, /if \(intent\.fire && intent\.intent !== 'look_at_screen'\) \{[\s\S]*executeIntent\(intent, intentRuntime, \{ consent \}\)/);
  assert.match(src, /if \(intent\.drop\) \{/);
  assert.match(src, /handle\('intents:catalog'/);
  // The intent router runs after the existing commands and guidance triggers, before the AI call.
  const body = src.slice(src.indexOf("async function routeCommand("), src.indexOf("handle('chat:history'"));
  for (const stage of ['localCommand(raw', 'parseCommand(raw)', 'findScreenQuestion(raw)', 'routeTypedIntent(raw', 'chat.ask(raw']) assert.ok(body.includes(stage),stage);
  assert.ok(body.indexOf('parseCommand(raw)') < body.indexOf('routeTypedIntent(raw'));
  assert.ok(body.indexOf('findScreenQuestion(raw)') < body.indexOf('routeTypedIntent(raw'));
  assert.ok(body.indexOf('routeTypedIntent(raw') < body.indexOf('chat.ask(raw'));
});

test('literal dictation preserves punctuation and command-like text across languages',()=>{
  for(const [input,expected] of [
    ['type close Chrome and open Notepad.','close Chrome and open Notepad.'],
    ['टाइप करो पानी  पीना!','पानी  पीना!'],
    ['type karo “Aaj 5 baje!”','“Aaj 5 baje!”'],
    ['dictate stop','stop'],
    ['please type Hello, World!','Hello, World!']
  ]) {
    assert.equal(I.typePayload(input),expected);
    assert.ok(I.plainDictation(input));
    assert.deepEqual(I.splitClauses(input),[input]);
  }
  assert.equal(I.plainDictation('type of keyboard'),false);
});
