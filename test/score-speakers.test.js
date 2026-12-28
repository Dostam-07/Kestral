'use strict';
const {evaluate}=require('./score-speakers');
const assert=require('node:assert/strict');
require('node:test')('speaker trial report isolates playback and never invents missing denominators',()=>{
  const trials=[['owner',.5],['owner',.91],['other',.2],['replay',.94]].map(([kind,score])=>({language:'hi',condition:'headset',kind,score}));
  const [hi,en]=evaluate([...trials,{...trials[0],language:'en'}],.8);
  assert.equal(hi.missRate,.5);
  assert.equal(hi.falseAcceptRate,0);
  assert.equal(hi.replayRate,1);
  assert.equal(en.falseAcceptRate,null);
  assert.throws(()=>evaluate([{...trials[0],score:NaN}],.8));
});
