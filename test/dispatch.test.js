'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createActionExecutor}=require('../src/action-executor');

test('unchanged screen and inaccessible input never cause duplicate actions',async()=>{
  let clicks=0, typed=0;
  const executor=createActionExecutor({captureHash:async()=>'same',sleep:async()=>{},
    platformAdapter:{getFocusedControl:async()=>({ok:true,value:''})},
    hands:{execute:async()=>{typed++;return {ok:true};}}});
  const click=await executor.clickControl('Share',{clickFn:async()=>{clicks++;return {ok:true};}});
  const text=await executor.typeText('Hello');
  assert.deepEqual([clicks,typed],[1,1]);
  assert.equal(click.verified,false);
  assert.equal(text.verified,false);
});

test('sensitive window titles and credentials in screen context stay private',()=>{
  const {checkSensitiveScreen}=require('../src/sensitive');
  for(const evidence of [{windows:[{title:'InPrivate'}]}, {ocrText:'AIza'+'a'.repeat(36)},
    {controls:[{name:'sk-'+'b'.repeat(40)}]}]) assert.equal(checkSensitiveScreen(evidence).sensitive,true);
});

test('live transcription distinguishes model, user and local action',()=>{
  require('../renderer/live-voice');
  assert.equal(globalThis.LiveVoice.line({role:'user',text:'hey'}),'You · hey');
  assert.equal(globalThis.LiveVoice.line({role:'assistant',text:'hi'}),'AI · hi');
  assert.equal(globalThis.LiveVoice.line({role:'system',text:'ready'}),'local · ready');
});
