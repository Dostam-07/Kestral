'use strict';
const {app,BrowserWindow,screen}=require('electron');
const assert=require('node:assert/strict');
app.whenReady().then(async()=>{
  const caption='Layout test '+process.pid;
  const w=new BrowserWindow({frame:false,width:310,height:215,title:caption});
  await w.loadURL('data:text/html,<title>'+caption+'</title>');
  const r=await require('../src/shortcuts').arrange({app:'electron',side:'right',caption});
  assert.ok(r.ok,r.error);
  const {workArea}=screen.getDisplayMatching(w.getBounds());
  const bounds=w.getBounds();
  console.log('Layout fixture',bounds,workArea);
  // Electron reports the client area inside invisible Windows resize borders.
  assert.ok(Math.abs(bounds.x+bounds.width/2-workArea.x-workArea.width*0.75)<2);
  assert.ok(bounds.width<=workArea.width/2+1 && bounds.width>=workArea.width/2-24);
  assert.ok(bounds.height>=workArea.height-24);
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
