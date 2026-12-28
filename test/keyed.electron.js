'use strict';
// Optional real inference run. Uses an existing local Ollama model. No downloads.
// Temporary loopback gateway enforces an ephemeral bearer key and forwards to Ollama.
const { app, BrowserWindow, net } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const assert = require('node:assert/strict');
const model = 'qwen2.5:1.5b';
const key = randomBytes(32).toString('hex');
let revoked = false, calls = 0, service, backend;
const gateway = http.createServer((req,res) => {
  calls++;
  if (revoked || req.headers.authorization !== 'Bearer '+key) {
    res.writeHead(401,{'content-type':'application/json'});
    res.end(JSON.stringify({error:{message:'Invalid API key'}}));
    return;
  }
  if (!['/v1/models','/v1/chat/completions'].includes(req.url)) {res.writeHead(404);res.end();return;}
  const out = http.request(backend+req.url,{method:req.method,headers:{'content-type':'application/json'}},r=>{
    res.writeHead(r.statusCode,{'content-type':r.headers['content-type'] || 'application/json'});
    let bytes=0;
    r.on('data',b=>bytes+=b.length);
    r.on('end',()=>console.log('Response bytes',bytes));
    r.pipe(res);
  });
  out.on('error',()=>{res.writeHead(502);res.end();});
  if(req.method==='POST'){
    let body='';
    req.on('data',chunk=>body+=chunk);
    req.on('end',()=>console.log('Requested model',JSON.parse(body).model));
  }
  req.pipe(out);
});
fs.mkdirSync('.e2e-data',{recursive:true});
const dir = fs.mkdtempSync(path.resolve('.e2e-data/keyed-'));
process.argv.push('--data-dir='+dir);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
require('../src/main');
const listen = server => new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));
async function run(){
  const port = await listen(gateway);
  const baseUrl = 'http://127.0.0.1:'+port+'/v1';
  const sock = http.createServer();
  const ollamaPort = await listen(sock);
  await new Promise(resolve=>sock.close(resolve));
  const host = '127.0.0.1:'+ollamaPort;
  backend = 'http://'+host;
  service = spawn('ollama',['serve'],{windowsHide:true,stdio:'ignore',env:{...process.env,OLLAMA_HOST:host,OLLAMA_NO_CLOUD:'1',OLLAMA_KEEP_ALIVE:'30s'}});
  for (let i=0;i<100;i++){
    if (service.exitCode!==null) throw Error('Ollama not running');
    const list = await fetch(backend+'/api/tags').then(r=>r.json()).catch(()=>null);
    if (list) {assert.ok(list.models.some(m=>m.name===model),'missing cached model '+model);break;}
    await sleep(300);
  }
  const windows = {};
  for (let i=0;i<150;i++){
    for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isLoading()) windows[path.basename(w.webContents.getURL())]=w;
    if (windows['dashboard.html'] && windows['overlay.html']) break;
    await sleep(100);
  }
  const dashboard=windows['dashboard.html'],orb=windows['overlay.html'];
  const cfg={provider:'custom',apiKey:key,model,makeActive:true,baseUrl};
  const setup=op=>dashboard.webContents.executeJavaScript('window.kestrel.'+op+'('+JSON.stringify(cfg)+')');
  const probe=await setup('providersValidate');
  console.log('probe',probe.ok,probe.data?.kind,probe.data?.model,probe.data?.inferenceVerified);
  assert.ok(probe.data?.inferenceVerified);
  const saved=await setup('providersSave');
  assert.ok(saved.ok && saved.data?.ok!==false);
  const privateWindow=new BrowserWindow({frame:false,width:500,height:300,alwaysOnTop:true});
  await privateWindow.loadURL('data:text/html,<title>InPrivate</title><div>Private test window</div>');
  privateWindow.show();privateWindow.focus();await sleep(400);
  assert.ok(privateWindow.isFocused());
  const beforePrivate=calls;
  const blocked=await dashboard.webContents.executeJavaScript("window.kestrel.screenGuidance({question:'What is visible?',ocr:false})");
  console.log('private screen',blocked.error);
  assert.match(blocked.error,/private window/i);
  assert.equal(calls,beforePrivate);
  privateWindow.destroy();
  const call=expr=>dashboard.webContents.executeJavaScript('window.kestrel.'+expr);
  const beforeMode=calls;
  await call("settingsSet({modelMode:'local_only'})");
  const live=await call("realtimeConnect({preferred:'gemini-live'})");
  assert.equal(live.data?.provider,'local-whisper');
  const arithmetic=await orb.webContents.executeJavaScript("window.beacon.chatSend({text:'17 plus 5'})");
  assert.equal(arithmetic.data?.text,'22');
  assert.equal(calls,beforeMode);
  console.log('Local-only mode forced local speech and no inference for arithmetic.');
  await call("settingsSet({modelMode:'auto'})");
  const p=windows['perch.html'];
  const toggle=await p.webContents.executeJavaScript("window.perch.privacy({scope:'display',privateChat:true})");
  assert.ok(toggle.ok,toggle.error);
  const count=(await call('chatHistory()')).data.length;
  const privateReply=await orb.webContents.executeJavaScript("window.beacon.chatSend({text:'Write a five-word greeting to a new colleague.'})");
  console.log('Private response length',privateReply.data?.length);
  assert.ok(privateReply.ok && privateReply.data?.trim().length>0,privateReply.error);
  assert.equal((await call('chatHistory()')).data.length,count);
  const draft=await p.webContents.executeJavaScript("window.perch.draft('Hello, please let the team know what information you need for our upcoming workshop. Thanks, Jo.')");
  console.log('Local draft',draft.ok,draft.data?.length,draft.error);
  assert.ok(draft.ok && draft.data?.length>5,draft.error);
  assert.equal((await call('chatHistory()')).data.length,count);
  console.log('Draft-only reply generated without saving');
  console.log('Private local model reply left chat history unchanged');
  dashboard.close(); await sleep(400);
  assert.ok(dashboard.isDestroyed());
  const send=text=>orb.webContents.executeJavaScript('send('+JSON.stringify(text)+').then(()=>({badge:miniThread.lastElementChild.dataset.answerSource,text:miniThread.lastElementChild.textContent}))');
  const local=async()=>{
    const start=calls;
    const answer=await send('17 plus 5');
    assert.deepEqual(answer,{badge:'local',text:'22'});
    assert.equal(calls,start);
    console.log('local utility passed without inference, revoked',revoked);
  };
  await local();
  const reply=await send('Write a one sentence greeting for a new colleague.');
  console.log('reply',reply.badge,reply.text.slice(0,170));
  assert.ok(reply.badge==='AI' && reply.text.length>5);
  const priorCalls=calls;
  const busy=orb.webContents.executeJavaScript("window.beacon.chatSend({text:'Write a long essay about the history of railways.'})");
  for(let i=0;i<150 && calls===priorCalls;i++) await sleep(20);
  assert.ok(calls>priorCalls);
  const change=await orb.webContents.executeJavaScript("window.beacon.chatSend({text:'instead, 17 plus 5'})");
  assert.equal(change.data?.text,'22');
  assert.equal((await busy).data?.ok,false);
  console.log('Stopped an in-flight local model response and answered the replacement command.');
  revoked=true;
  const start=calls;
  const denial=await orb.webContents.executeJavaScript("window.beacon.chatSend({text:'Explain why birds migrate.'})");
  assert.equal(denial.ok,false);
  assert.ok(calls>start);
  console.log('credential revocation enforced');
  await local();
  const {runWebSearch}=require('../src/agent-planner');
  const {fetchTopNews}=require('../src/news');
  const fetchImpl=(u,o)=>net.fetch(u,o);
  const web=await runWebSearch('Kestrel',{fetchImpl});
  const news=await fetchTopNews({topic:'top',limit:3,fetchImpl});
  console.log('public lookups',web.ok,web.results?.length,web.error,news.ok,news.items?.length,news.error);
}
function finish(code){
  gateway.closeAllConnections();
  gateway.close();
  if (service) service.kill();
  app.exit(code);
}
app.whenReady().then(run).then(()=>finish(0),err=>{console.error(String(err.stack).replaceAll(key,'[redacted]'));finish(1);});
