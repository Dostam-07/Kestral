'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeLevelGate, advancePrompt } = require('../renderer/prompter');

test('local sound detection holds over syllable gaps, then stops in silence',()=>{
  const detect = makeLevelGate();
  assert.equal(detect([0,0],0),false);
  assert.equal(detect([0.1,-0.1],100),true);
  assert.equal(detect([0,0],380),true);
  assert.equal(detect([0.001,0],910),false);
});

test('live speed, pause and frame stalls do not skip the script',()=>{
  assert.equal(advancePrompt(5,20,100,true),7);
  assert.equal(advancePrompt(5,60,100,true),11);
  assert.equal(advancePrompt(5,60,100,false),5);
  assert.equal(advancePrompt(5,60,9000,true),11);
});
