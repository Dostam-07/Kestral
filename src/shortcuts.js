'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
const {scanSecrets}=require('./secrets');
function parseExamples(text) {
  if(typeof text!=='string'||!scanSecrets(text).clean||text.includes('{{')) throw Error('Use literal examples without secrets.');
  return text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(line=>{
    let m;
    if((m=/^open (.+)$/i.exec(line))) return {op:'open',target:m[1]};
    if((m=/^wait (\d+)$/i.exec(line))) return {op:'wait',ms:Number(m[1])};
    if((m=/^(left|right) ([\p{L}\p{N}_. -]+)$/iu.exec(line))) return {op:'layout',side:m[1].toLowerCase(),app:m[2].replace(/\.exe$/i,'')};
    throw Error('Use open, wait, left or right, one step per line.');
  });
}
function arrange({app,side,caption=''},signal) {
  if(process.platform!=='win32'||!/^[\p{L}\p{N}_. -]{1,80}$/u.test(app)||!['left','right'].includes(side)) throw Error('Layout needs a Windows process name and side.');
  const file=path.join(__dirname,'layout.ps1').replace(/app\.asar([\\/])/,'app.asar.unpacked$1');
  return new Promise(resolve=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file,side,app,...(caption?[caption]:[])],
    {windowsHide:true,timeout:10000,signal},err=>resolve(err?{ok:false,error:'Choose one restored '+app+' main window.'}:{ok:true,action:'layout',detail:'Requested '+side+' position for '+app})));
}
function createShortcuts(personal,workflows) {
  let previous;
  function save({name,alias,examples,scope=''}) {
    const phrase=alias.toLowerCase().trim();
    if(!/^[\p{L}\p{M}\p{N} -]{1,64}$/u.test(phrase)) throw Error('Give the shortcut a short spoken alias.');
    const steps=parseExamples(examples);
    if(workflows.get(name.trim().toLowerCase().replace(/ +/g,'-'))) throw Error('Choose a new workflow name.');
    const wf=workflows.save({name,steps});
    const item={phrase,id:wf.id,steps:wf.steps,scope:scope.toLowerCase().trim().replace(/\.exe$/,'')};
    personal.write('aliases',[item,...personal.read('aliases',[]).filter(x=>x.phrase!==phrase)]);
    return wf;
  }
  function match(text) {
    const request=/^(preview|shortcut|शॉर्टकट|चलाओ) (.+)$/iu.exec(text.toLowerCase());
    const repeat=/^(again|repeat shortcut|फिर से|phir se)$/iu.test(text);
    if(!request&&!repeat) return;
    const item=request?personal.read('aliases',[]).find(x=>x.phrase===request[2]):previous?.until>Date.now()?previous.item:null;
    if(!item) return request?{error:'No such shortcut.'}:null;
    const wf=workflows.get(item.id);
    if(!wf||JSON.stringify(wf.steps)!==JSON.stringify(item.steps)||wf.steps.some(x=>!['open','wait','layout'].includes(x.op))) return {error:'Shortcut changed. Teach a new shortcut.'};
    const preview=wf.steps.map((x,i)=>(i+1)+'. '+(x.op==='open'?'Open '+x.target:x.op==='wait'?'Wait '+x.ms+' ms':x.side+' '+x.app)).join(' · ');
    return {item,wf,preview,show:request?.[1]==='preview',remember:()=>{previous={item,until:Date.now()+30000};}};
  }
  return {save,match,clear:()=>{previous=null;}};
}
module.exports={parseExamples,arrange,createShortcuts};
