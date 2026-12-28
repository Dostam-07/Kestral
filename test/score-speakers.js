'use strict';
function evaluate(samples,threshold) {
  if(!Array.isArray(samples)||!samples.length||!Number.isFinite(threshold)||Math.abs(threshold)>1) throw Error('Supply trials and a valid cosine threshold.');
  const groups=new Map();
  for(const {language,condition,kind,score} of samples) {
    if(!language||!condition||!['owner','other','replay'].includes(kind)||!Number.isFinite(score)||Math.abs(score)>1) throw Error('Invalid trial');
    const key=JSON.stringify([language,condition]);
    const item=groups.get(key)||{language,condition,owner:0,other:0,replay:0,misses:0,falseAccepts:0,replayAccepts:0};
    item[kind]++;
    if(kind==='owner') item.misses+=Number(score<threshold);
    else if(score>=threshold) item[kind==='other'?'falseAccepts':'replayAccepts']++;
    groups.set(key,item);
  }
  return [...groups.values()].map(row=>({...row,missRate:row.owner?row.misses/row.owner:null,
    falseAcceptRate:row.other?row.falseAccepts/row.other:null,replayRate:row.replay?row.replayAccepts/row.replay:null}));
}
if(require.main===module) console.table(evaluate(JSON.parse(require('node:fs').readFileSync(process.argv[2],'utf8')),Number(process.argv[3])));
module.exports={evaluate};
