'use strict';
// Times inside Electron include main module loading and an interactive renderer,
// excluding OS process launch. Sums Electron processes only.
const start=performance.now();
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const sleep=require('node:timers/promises').setTimeout;
const assert=require('node:assert/strict');
fs.mkdirSync('.e2e-data',{recursive:true});
process.argv.push('--data-dir='+fs.mkdtempSync(path.resolve('.e2e-data/performance-')));
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
require('../src/main');
app.whenReady().then(async()=>{
  const win=id=>BrowserWindow.getAllWindows().find(w=>!w.webContents.isLoading()&&w.webContents.getURL().endsWith('/'+id+'.html'));
  for(let n=0;n<400 && !(win('perch')&&win('dashboard')&&win('overlay'));n++) await sleep(50);
  const orb=win('overlay');
  assert.equal((await orb.webContents.executeJavaScript('beacon.status()')).data.aiReady,false);
  const startup=Math.round(performance.now()-start);
  win('dashboard').close();
  await sleep(4000);
  const samples=[];
  app.getAppMetrics();
  for(let i=0;i<10;i++){
    await sleep(1000);
    const m=app.getAppMetrics();
    samples.push([m.reduce((s,p)=>s+p.cpu.percentCPUUsage,0),m.reduce((s,p)=>s+p.memory.workingSetSize,0)/1024]);
  }
  const latency=[];
  for(let i=0;i<21;i++){
    const t=performance.now();
    const result=await orb.webContents.executeJavaScript('beacon.chatSend({text:"'+i+' plus 7"})');
    assert.equal(result.data.text,String(i+7));
    latency.push(performance.now()-t);
  }
  latency.sort((a,b)=>a-b);
  const mean=i=>Number((samples.reduce((sum,x)=>sum+x[i],0)/samples.length).toFixed(2));
  console.log(JSON.stringify({cpu:os.cpus()[0].model,ramGiB:Math.round(os.totalmem()/2**30),startup,cpuPercent:mean(0),workingSetMiB:mean(1),p50:latency[10],p95:latency[19]}));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
