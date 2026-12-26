'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { routeTypedIntent, routeVoiceIntent } = require('../src/intents');

test('routeTypedIntent supports final and keyed options for voice path', () => {
  // Half-sentence (final: false): only early intents >= 0.8 fire.
  const earlyBlock = routeTypedIntent('volume up', { final: false, keyed: false });
  assert.equal(earlyBlock.fire, false);
  assert.equal(earlyBlock.brain, false);
  assert.equal(earlyBlock.reason, 'not_early_intent');

  const earlyAllow = routeTypedIntent('open youtube', { final: false, keyed: false });
  assert.equal(earlyAllow.fire, true);
  assert.equal(earlyAllow.intent, 'open_site');

  // Keyed dictation rescue vs open-mic speech.
  const keyedDict = routeTypedIntent('type, hello world', { final: true, keyed: true });
  assert.equal(keyedDict.fire, true);
  assert.equal(keyedDict.intent, 'type_text');

  // routeVoiceIntent delegates cleanly through routeTypedIntent.
  const v = routeVoiceIntent('open youtube', { final: false, openMic: true });
  assert.equal(v.fire, true);
  assert.equal(v.source, 'voice');
  assert.equal(v.openMic, true);
});

test('voice policy drops unaddressed speech and routes only brain clauses to the model', () => {
  // Unaddressed speech -> drop: true, never fires, never sent to model.
  const unaddr = routeVoiceIntent('Hey mom, turn the volume up', { final: true, openMic: true });
  assert.equal(unaddr.drop, true);
  assert.equal(unaddr.fire, false);
  assert.equal(unaddr.brain, false);
  assert.equal(unaddr.reason, 'not_addressed');

  // Low-confidence / filler noise -> neither fires nor sent to model.
  const filler = routeVoiceIntent('uh okay', { final: true, openMic: true });
  assert.equal(filler.fire, false);
  assert.equal(filler.drop, false);
  assert.equal(filler.brain, false);

  // Weak careful intent with confidence 0.5 (>= brainBelow 0.4) -> brain: true.
  const brainInsert = routeVoiceIntent('insert something into the report', { final: true, openMic: true });
  assert.equal(brainInsert.fire, false);
  assert.equal(brainInsert.drop, false);
  assert.equal(brainInsert.brain, true);

  // Unknown app request (>= 4 words, confidence 0.52 >= brainBelow 0.4) -> brain: true (sent to model).
  const brainUnknownApp = routeVoiceIntent('open mycustomapp on the laptop please', { final: true, openMic: true });
  assert.equal(brainUnknownApp.fire, false);
  assert.equal(brainUnknownApp.brain, true);
  assert.equal(brainUnknownApp.reason, 'below_final_threshold');

  // Weak search request with >= 4 words -> brain: true.
  const brainWeak = routeVoiceIntent('look for nice coding music', { final: true, openMic: true });
  assert.equal(brainWeak.fire, false);
  assert.equal(brainWeak.brain, true);

  // Clear command -> fire: true.
  const clear = routeVoiceIntent('take a screenshot', { final: true, openMic: true });
  assert.equal(clear.fire, true);
  assert.equal(clear.intent, 'screenshot');
});
