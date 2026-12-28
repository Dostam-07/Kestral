'use strict';
// Run with electron test/companion.electron.js [--offline]. Never use the user's profile.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
fs.mkdirSync(".e2e-data", { recursive: true });
const reopen = process.argv.find(arg=>arg.startsWith('--reopen='))?.slice(9);
if (reopen && !/^companion-[a-zA-Z0-9]{6}$/.test(reopen)) throw Error('Use the folder name of a --voice test profile.');
const dir = reopen ? path.resolve('.e2e-data',reopen) : fs.mkdtempSync(path.resolve('.e2e-data/companion-'));
if (reopen) assert.ok(fs.existsSync(path.join(dir,process.argv.includes('--interrupt')?'interrupt.fixture':'wake.wav')),'Use an existing --voice fixture.');
process.argv.push('--data-dir=' + dir);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
if (process.argv.includes('--offline')) {
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  app.whenReady().then(() => session.defaultSession.enableNetworkEmulation({ offline: true }));
  require('node:net').Socket.prototype.connect = function () { throw new Error('Offline test'); };
}
if (process.argv.includes('--inventory')) {
  process.env.APPDATA=dir;
  const shortcuts=path.join(dir,'Microsoft','Windows','Start Menu','Programs');
  fs.mkdirSync(shortcuts,{recursive:true});
  for (const name of ['नमस्ते Studio','Skylark Studio']) {
    assert.ok(require('electron').shell.writeShortcutLink(path.join(shortcuts,name+'.lnk'),{target:process.execPath}));
  }
}
require('../src/main');
async function run() {
  const windows = {};
  for (let i = 0; i < 150; i++) {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.webContents.isLoading()) windows[path.basename(w.webContents.getURL())] = w;
    }
    if (windows['dashboard.html'] && windows['overlay.html'] && windows['perch.html']) break;
    await sleep(100);
  }
  const dash = windows['dashboard.html'], orb = windows['overlay.html'], perch = windows['perch.html'];
  const js = s => orb.webContents.executeJavaScript(s);
  const ask = text => js('window.beacon.chatSend(' + JSON.stringify({ text }) + ')');
  console.log('aiReady', (await js('window.beacon.status()')).data.aiReady, 'Perch bounds', perch.getBounds());
  if (process.argv.includes('--interrupt')) {
    dash.close();
    const ipc=op=>perch.webContents.executeJavaScript('window.perch.'+op);
    if (!reopen) {
      const saved=await ipc("meetingsStart({title:'Interruption fixture',transcript:[{text:'Before interruption',line:1}]})");
      assert.ok(saved.data?.recording);
      await sleep(150);
      assert.equal(await perch.webContents.executeJavaScript("$('pill').dataset.capture"),'active');
      await ipc('meetingsPause(true)');
      await sleep(150);
      assert.equal(await perch.webContents.executeJavaScript("$('pill').dataset.capture"),'paused');
      await ipc('meetingsPause(false)');
      fs.writeFileSync(path.join(dir,'interrupt.fixture'),'1');
      console.log('Exiting during capture',path.basename(dir));
    } else {
      const item=(await ipc('meetingsList()')).data[0];
      console.log('Restored interrupted meeting',item.status,item.transcript.length);
      assert.equal(item.status,'partial');
      assert.equal(item.transcript[0].text,'Before interruption');
      assert.equal(item.transcript.at(-1).gap,true);
    }
    return;
  }
  if (reopen) {
    dash.close();
    await sleep(500);
    const pending = await ask('list reminders');
    assert.match(pending.data.text,/पानी पीना/);
    const history = await perch.webContents.executeJavaScript('window.perch.meetingsList()');
    const meeting = history.data.find(m=>m.title==='Audio regression');
    assert.ok(meeting);
    const record = await perch.webContents.executeJavaScript('window.perch.meetingsGet('+JSON.stringify(meeting.id)+')');
    assert.equal(record.data.status,'done');
    assert.match(JSON.stringify(record.data.transcript),/what time is it/i);
    console.log('Restart recovered Hindi reminder, meeting and local transcript.');
    return;
  }
  if (process.argv.includes('--cancel')) {
    await js("startOverlayVoice(); stopOverlayVoice(true);true");
    await sleep(900);
    const recording = await js("!!voiceEntry || !!voiceRec");
    console.log('recording after immediate cancel',recording);
    assert.equal(recording,false);
    return;
  }
  const shortcuts = require('electron').globalShortcut;
  const voice = (await dash.webContents.executeJavaScript('window.kestrel.voiceStatus()')).data;
  console.log('emergency shortcut',voice.panicShortcut);
  assert.ok(voice.panicShortcut && shortcuts.isRegistered(voice.panicShortcut),'Emergency shortcut must be usable on the test desktop');
  assert.equal(voice.registered,shortcuts.isRegistered(voice.shortcut));
  const probeKey = 'Control+Alt+Shift+F11';
  if (!shortcuts.isRegistered('CommandOrControl+Shift+Space')) {
    const change = await dash.webContents.executeJavaScript('window.kestrel.settingsSet('+JSON.stringify({shortcuts:{ptt:probeKey}})+')');
    console.log('alternate PTT',change.ok,shortcuts.isRegistered(probeKey));
    assert.equal(shortcuts.isRegistered(probeKey),true);
  }
  const pj = s => perch.webContents.executeJavaScript('window.perch.'+s);
  if (process.argv.includes('--voice')) await dash.webContents.executeJavaScript("window.kestrel.settingsSet({voice:{language:'en',model:'base'}})");
  if (process.argv.includes('--inventory')) {
    for(const name of ['नमस्ते Studio','Skylark Studio','Calculator','noappabcxyz']) {
      const r=await ask('find app '+name);
      console.log(name,r.data.text);
      assert.ok(r.data.text.toLowerCase().includes(name==='noappabcxyz'?'no local matches':name.toLowerCase()));
    }
    return;
  }
  if (process.argv.includes('--continuous-settings')) {
    const call = code=>dash.webContents.executeJavaScript('window.kestrel.'+code);
    const d = code=>dash.webContents.executeJavaScript(code);
    const status = async()=>(await js('window.beacon.alwaysOnStatus()')).data;
    const waitFor = async(fn,label,ms=10000)=>{
      for(let i=0;i<ms/100;i++){ if(await fn()) return; await sleep(100); }
      throw Error('Timed out waiting for '+label);
    };
    await d("document.querySelector('[data-view=settings]').click();selectSettings('voice');true");
    await waitFor(()=>d("$('ao-continuous').checked===false"),'default Continuous voice off');
    assert.equal((await status()).continuous,false);
    const save = async()=>{
      await d("$('ao-status').textContent='';$('ao-save').click();true");
      await waitFor(()=>d("$('ao-status').textContent==='Saved.'"),'Saved.');
    };
    const reload = async()=>{
      const loaded=new Promise(r=>dash.webContents.once('did-finish-load',r));
      dash.webContents.reload();
      await loaded;
      await waitFor(()=>d("!!document.getElementById('ao-continuous')"),'dashboard reload');
      await d("document.querySelector('[data-view=settings]').click();selectSettings('voice');true");
    };
    await d("$('ao-continuous').checked=true;true");
    await save();
    assert.equal(await d("$('ao-continuous').checked"),true,'checkbox stays checked after save refresh');
    assert.equal((await status()).continuous,true,'running controller applies Continuous voice');
    assert.equal((await call('settingsGet()')).data.alwaysOn.continuous,true);
    await reload();
    await waitFor(()=>d("$('ao-continuous').checked===true"),'checkbox restored checked after reload');
    assert.equal((await status()).continuous,true);
    await d("$('ao-continuous').checked=false;true");
    await save();
    assert.equal(await d("$('ao-continuous').checked"),false,'checkbox stays unchecked after save refresh');
    assert.equal((await status()).continuous,false,'running controller clears Continuous voice');
    assert.equal((await call('settingsGet()')).data.alwaysOn.continuous,false);
    await reload();
    await waitFor(()=>d("$('ao-continuous').checked===false"),'checkbox restored unchecked after reload');
    assert.equal((await status()).continuous,false);
    console.log('Hands-free Continuous voice save, apply and reload passed.');
    return;
  }
  if (process.argv.includes('--skydive')) {
    const call = code=>dash.webContents.executeJavaScript('window.kestrel.'+code);
    const setBg=await ask('change the background to blue');
    assert.equal(setBg.data.ok,true,setBg.data.text);
    assert.match(setBg.data.text,/#2563eb/);
    assert.equal((await js("getComputedStyle(document.documentElement).getPropertyValue('--overlay-bg').trim()")),'#2563eb');
    const setText=await ask('make the text white');
    assert.equal(setText.data.ok,true);
    assert.equal((await js("getComputedStyle(document.documentElement).getPropertyValue('--overlay-text').trim()")),'#ffffff');
    assert.deepEqual((await call('settingsGet()')).data.overlayStyle,{backgroundColor:'#2563eb',textColor:'#ffffff'});
    assert.equal((await ask('reset overlay colors')).data.ok,true);
    assert.deepEqual((await call('settingsGet()')).data.overlayStyle,{backgroundColor:'#1e1b30',textColor:'#f4f2ff'});
    const wf=await call("workflowsSave({name:'Escape stop',steps:[{op:'wait',ms:2500},{op:'wait',ms:2500}]})");
    const run=call('workflowsRun({id:'+JSON.stringify(wf.data.id)+'})');
    await sleep(350);
    await dash.webContents.executeJavaScript("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    await sleep(80);
    await dash.webContents.executeJavaScript("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true");
    const out=(await run).data;
    assert.equal(out.ok,false,'two Escape presses stop the active workflow');
    assert.match(out.error||'',/cancel|stop/i);
    const quick=await call("workflowsSave({name:'After escape',steps:[{op:'wait',ms:10}]})");
    const after=await call('workflowsRun({id:'+JSON.stringify(quick.data.id)+'})');
    assert.ok(after.data.ok,'a stopped task does not latch Stop all');
    console.log('Overlay ask-colors and double-Escape stop passed.');
    return;
  }
  if (process.argv.includes('--continuous')) {
    const call = code=>dash.webContents.executeJavaScript('window.kestrel.'+code);
    const tts = require('../src/tts').createTTS();
    const audio = async (text,name) => {
      const file=path.join(dir,name+'.wav');
      const made=await tts.synthesizeWav(text,file,{lang:'en'});
      assert.ok(made.ok,made.error);
      return fs.readFileSync(file).toString('base64');
    };
    assert.ok((await call('settingsSet({alwaysOn:{continuous:true}})')).ok);
    const status=async()=>(await js('window.beacon.alwaysOnStatus()')).data;
    assert.equal((await status()).continuous,true);
    const waitStatus=async(test,label,ms=90000)=>{
      for(let i=0;i<ms/100;i++){ const st=await status(); if(test(st)) return st; await sleep(100); }
      throw Error('Timed out waiting for '+label+': '+JSON.stringify(await status()));
    };
    const say = async (text,name) => js('window.beacon.alwaysOnAudio('+JSON.stringify({audioBase64:await audio(text,name),mime:'audio/wav'})+')');
    const wakeBase=await audio('Hey Kestrel!','continuous-wake');
    await js('window.beacon.voiceTranscribe('+JSON.stringify({audioBase64:wakeBase,mime:'audio/wav'})+')');
    const wake=await js('window.beacon.alwaysOnAudio('+JSON.stringify({audioBase64:wakeBase,mime:'audio/wav'})+')');
    assert.equal(wake.data.action,'woke',JSON.stringify(wake));
    await waitStatus(st=>st.state==='conversing','greeting');
    const first=await say('What time is it right now?','continuous-first');
    console.log('continuous first',first.data?.action,first.data?.transcript);
    assert.equal(first.data.action,'follow_up');
    let reply='';
    for(let i=0;i<900;i++){ reply=await js("miniThread.lastElementChild?.textContent||''"); if(/\d+:\d\d/.test(reply)) break; await sleep(100); }
    assert.match(reply,/\d+:\d\d/,'first voice command answered');
    await waitStatus(st=>st.state==='conversing','listening after first reply');
    const second=await say('17 plus 5','continuous-second');
    console.log('continuous second',second.data?.action,second.data?.transcript);
    assert.equal(second.data.action,'follow_up');
    for(let i=0;i<900;i++){ reply=await js("miniThread.lastElementChild?.textContent||''"); if(/22/.test(reply)) break; await sleep(100); }
    assert.match(reply,/22/,'second voice command ran without the wake word');
    await waitStatus(st=>st.state==='conversing','listening after second reply');
    const editAudio=await audio('change step 2 to wait 1 second','continuous-edit');
    const wf=await call("workflowsSave({name:'Voice edit',steps:[{op:'wait',ms:20000},{op:'wait',ms:4000},{op:'wait',ms:400}]})");
    const run=call('workflowsRun({id:'+JSON.stringify(wf.data.id)+'})');
    await sleep(350);
    const edit=await js('window.beacon.alwaysOnAudio('+JSON.stringify({audioBase64:editAudio,mime:'audio/wav'})+')');
    console.log('continuous edit',edit.data?.action,edit.data?.transcript);
    assert.equal(edit.data.action,'follow_up');
    const out=(await run).data;
    assert.ok(out.ok,out.error);
    const checkpoint=(await call('workflowsState('+JSON.stringify(out.runId)+')')).data;
    assert.deepEqual(checkpoint.steps.map(step=>step.ms),[20000,1000,400]);
    assert.equal(checkpoint.results.length,3);
    const template=(await call('workflowsList()')).data.find(s=>s.id===wf.data.id);
    assert.deepEqual(template.steps.map(step=>step.ms),[20000,4000,400]);
    await sleep(600);
    const after=await status();
    assert.equal(after.state,'conversing');
    assert.equal(after.continuous,true);
    console.log('Continuous voice follow-ups and spoken mid-task edit passed.');
    return;
  }
  if (process.argv.includes('--revise')) {
    const call = code=>dash.webContents.executeJavaScript('window.kestrel.'+code);
    const wf=await call("workflowsSave({name:'Edit test',steps:[{op:'wait',ms:20},{op:'wait',ms:2600},{op:'wait',ms:6000},{op:'wait',ms:7000},{op:'wait',ms:30}]})");
    const run=call('workflowsRun({id:'+JSON.stringify(wf.data.id)+'})');
    await sleep(500);
    assert.equal((await ask('change step 1 to wait 2 seconds')).data.ok,false);
    const edit=await ask('change step 3 to wait 1 second');
    assert.equal(edit.data.ok,true,edit.data.text);
    assert.equal((await ask('स्टेप 4 छोड़ो')).data.ok,true);
    assert.equal((await ask('change step 5 to send email')).data.ok,false);
    const out=(await run).data;
    assert.ok(out.ok);
    const checkpoint=(await call('workflowsState('+JSON.stringify(out.runId)+')')).data;
    assert.deepEqual(checkpoint.steps.map(step=>step.ms),[20,2600,1000,30]);
    assert.equal(checkpoint.results.length,4);
    const template=(await call('workflowsList()')).data.find(s=>s.id===wf.data.id);
    assert.deepEqual(template.steps.map(step=>step.ms),[20,2600,6000,7000,30]);
    console.log('Edited and skipped future steps in place, preserved prior work, checkpoint and template.');
    return;
  }
  if (process.argv.includes('--stop-run')) {
    const call = code=>dash.webContents.executeJavaScript('window.kestrel.'+code);
    const wf=await call("workflowsSave({name:'Stop test',steps:[{op:'wait',ms:1800},{op:'wait',ms:20}]})");
    for(const command of ['instead, 17 plus 5','iske badle 17 plus 5','इसकी जगह 17 plus 5']){
      const prior=call('workflowsRun({id:'+JSON.stringify(wf.data.id)+'})');
      await sleep(200);
      const partial=await js("window.beacon.chatSend({text:'instead 100 plus 100',source:'voice',final:false})");
      assert.ok(!partial.data.executed);
      assert.equal((await ask(command)).data.text,'22');
      const interrupted=await prior;
      assert.ok(interrupted.data.cancelled);
      assert.equal(interrupted.data.results.length,0);
    }
    console.log('All three workflow redirections passed');
    const run=call('workflowsRun({id:'+JSON.stringify(wf.data.id)+'})');
    await sleep(350);
    await ask('ruk jao');
    const result=await run;
    assert.equal(result.data.cancelled,true);
    await sleep(1900);
    const state=await call('workflowsState('+JSON.stringify(result.data.runId)+')');
    console.log('after stop',state.data.status,state.data.results.length);
    assert.equal(state.data.status,'cancelled');
    assert.equal(state.data.results.length,0);
    assert.equal((await js('window.beacon.status()')).data.killed,false,'spoken stop must leave future commands usable');
    dash.close();
    await sleep(250);
    assert.ok(dash.isDestroyed() || !dash.isVisible());
    await ask('stop');
    assert.equal((await js('window.beacon.status()')).data.killed,false);
    await js("document.querySelector('#task-stop').click()");
    assert.equal((await js('window.beacon.status()')).data.killed,false,'task Stop is not the emergency lock');
    await js("window.beacon.killSwitch('panic')");
    await ask('bas');
    assert.equal((await js('window.beacon.status()')).data.killed,true,'speech must not clear panic');
    assert.equal((await ask('17 plus 5')).data.text,'22');
    await js("openAsk()");
    await sleep(500);
    assert.ok(await js("document.querySelector('#quick-unlock')?.getClientRects().length"), 'show emergency recovery in companion');
    await js("document.querySelector('#quick-unlock').click()");
    await sleep(200);
    assert.equal((await js('window.beacon.status()')).data.killed,false);
    assert.equal(await js("document.querySelector('#quick-unlock').getClientRects().length"),0);
    console.log('Emergency lock survives speech, then clears from the companion');
    return;
  }
  const initial = perch.getBounds();
  const gripHeight = () => perch.webContents.executeJavaScript("document.querySelector('#pill').getBoundingClientRect().height");
  assert.equal(await gripHeight(),6);
  await pj('move(' + (initial.x + 160) + ')');
  assert.ok(perch.getBounds().x > initial.x);
  await pj('expand("clipboard")');
  assert.ok(perch.getBounds().height > 300);
  await pj('collapse()');
  await sleep(150);
  assert.equal(await gripHeight(),6);
  if (process.argv.includes('--prompter')) {
    const runScript = code => perch.webContents.executeJavaScript(code);
    await pj('expand("tools")');
    await sleep(800);
    await runScript("$('script-body').value='First sentence. '.repeat(100); $('tp-start').click();true");
    await sleep(500);
    await runScript("$('tp-pause').click();true");
    const pos = await runScript('tpPos');
    assert.ok(pos>0);
    await sleep(350);
    assert.equal(await runScript('tpPos'),pos);
    await runScript("$('tp-reset').click(); $('tp-font').value=42; $('tp-speed').value=90; true");
    await sleep(200);
    assert.equal(await runScript('tpPos'),0);
    await runScript("$('tp-seek').value=75;$('tp-seek').dispatchEvent(new Event('input'));$('tp-contrast').click();true");
    await sleep(200);
    assert.equal(await runScript('tpPos'),75);
    assert.equal(await runScript("getComputedStyle($('tp-stage')).backgroundColor"),'rgb(0, 0, 0)');
    assert.equal(await runScript("$('tp-text').style.fontSize"),'42px');
    await runScript("$('tp-pause').click(); $('tp-voice').click();true");
    for(let n=0;n<40 && !await runScript('!!tpMeter');n++) await sleep(150);
    assert.ok(await runScript('!!tpMeter'),'Local microphone meter should open');
    await pj('collapse()');
    await sleep(300);
    assert.ok(await runScript('!tpPlaying && !tpMeter'));
    console.log('Perch pause, restart, font, offline sound meter and collapse passed');
    return;
  }
  const routine = await dash.webContents.executeJavaScript("window.kestrel.workflowsSave({name:'Work day',steps:[{op:'wait',ms:10}]})");
  assert.ok(routine.ok,routine.error);
  await pj('clipboardSetPaused(true)');
  assert.equal((await pj('settingsGet()')).data.perch.clipboard.paused,true);
  await pj('clipboardSetPaused(false)');
  dash.close();
  await sleep(300);
  assert.ok(dash.isDestroyed());
  if (process.argv.includes('--approval-field')) {
    app.setAccessibilitySupportEnabled(true);
    const win=new BrowserWindow({frame:false,width:460,height:260,alwaysOnTop:true});
    await win.loadURL('data:text/html,'+encodeURIComponent('<title>Slack fixture</title><input aria-label="First" autofocus><input aria-label="Second"><script>window.keys=0;document.onkeydown=()=>window.keys++</script>'));
    win.show();win.focus();
    await sleep(500);
    const adapter=require('../src/platform').createPlatformAdapter();
    const before=await adapter.getFocusedControl();
    assert.ok(before.ok && before.runtimeId,before.error);
    const consent=require('../src/consent').createConsentManager({notify:e=>{
      if(e.type==='request') win.webContents.executeJavaScript("document.querySelectorAll('input')[1].focus()").then(()=>consent.respond(e.id,true));
    }});
    const hands=require('../src/hands').createHands({adapter,consent});
    const result=await hands.execute({op:'keys.press',key:'enter'});
    console.log('switch field after approval',result.reason);
    assert.equal(result.reason,'focus_lost');
    assert.equal(await win.webContents.executeJavaScript('window.keys'),0);
    win.destroy();
    return;
  }
  if (process.argv.includes('--corners')) {
    for (const pos of ['tl','tr','bl','br','island','dock']) {
      await js(pos==='dock'?'window.beacon.dockToNotch(true)':"window.beacon.setCorner('"+pos+"')");
      await sleep(250);
      const prompt=ask('close Chrome');
      for(let i=0;i<50 && !await js('!!activeConsentId');i++) await sleep(100);
      const rect=await js("(()=>{const r=document.getElementById('consent-deny').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
      const frame=orb.getBounds();
      const area=require('electron').screen.getDisplayMatching(frame).bounds;
      await js("window.beacon.chatSend({text:'nahi',source:'voice'})");
      assert.equal((await prompt).data.ok,false);
      console.log('denied',pos,rect);
      assert.ok(rect.w>0 && rect.h>0 && frame.x+rect.x>=area.x && frame.y+rect.y>=area.y &&
        frame.x+rect.x+rect.w<=area.x+area.width && frame.y+rect.y+rect.h<=area.y+area.height);
    }
    return;
  }
  if (process.argv.includes('--safety')) {
    app.setAccessibilitySupportEnabled(true);
    const win = new BrowserWindow({frame:false,width:480,height:260,alwaysOnTop:true});
    await win.loadURL('data:text/html,'+encodeURIComponent('<title>Kestrel safety</title><button style="width:300px;height:140px" onclick="window.hits++">Share</button><script>window.hits=0</script>'));
    win.show(); win.focus();
    await sleep(600);
    const adapter=require('../src/platform').createPlatformAdapter();
    const consent=require('../src/consent').createConsentManager({});
    const hands=require('../src/hands').createHands({adapter,consent});
    const executor=require('../src/action-executor').createActionExecutor({platformAdapter:adapter,hands});
    const count=()=>win.webContents.executeJavaScript('window.hits');
    assert.ok(win.isFocused());
    const one=await executor.clickControl('Share');
    await sleep(250);
    console.log('single dispatch',one.message || one.error,await count());
    assert.equal(await count(),1);
    assert.equal(one.verified,false);
    const cover=new BrowserWindow({...win.getBounds(),frame:false,show:false,focusable:false,alwaysOnTop:true});
    await cover.loadURL('data:text/html,<title>Cover</title><script>window.hits=0;document.onclick=()=>window.hits++</script>');
    cover.setAlwaysOnTop(true,'screen-saver');
    cover.showInactive();
    await sleep(450);
    assert.ok(win.isFocused());
    const blocked=await executor.clickControl('Share');
    console.log('covered',blocked.ok,blocked.error);
    assert.equal(blocked.ok,false);
    assert.equal(await count(),1);
    assert.equal(await cover.webContents.executeJavaScript('window.hits'),0);
    cover.destroy(); win.destroy();
    return;
  }
  if (process.argv.includes('--dictate')) {
    assert.ok(voice.dictationKey && shortcuts.isRegistered(voice.dictationKey));
    const field = new BrowserWindow({width:460,height:220,frame:false});
    await field.loadURL('data:text/html,<title>Kestrel Dictation</title><textarea autofocus></textarea><textarea></textarea>');
    field.show();
    field.focus();
    await sleep(600);
    assert.ok(field.isFocused());
    const target = (await js('window.beacon.dictationTarget()')).data;
    assert.equal(target.title,'Kestrel Dictation');
    console.log('focused IDs',target.field,(await js('window.beacon.dictationTarget()')).data?.field);
    const say = () => js('window.beacon.chatSend('+JSON.stringify({
      text:'dictate Hello  दोस्त! What time is it?',source:'voice',final:true,dictationTarget:target
    })+')');
    const typed = await say();
    console.log('dictation',typed.data?.text);
    assert.equal(typed.data?.intent,'type_text');
    assert.equal(typed.data?.ok,true);
    await sleep(200);
    const read = () => field.webContents.executeJavaScript("document.querySelector('textarea').value");
    assert.equal(await read(),'Hello  दोस्त! What time is it?');
    await field.webContents.executeJavaScript("document.querySelectorAll('textarea')[1].focus();true");
    await sleep(300);
    assert.equal((await say()).data?.ok,false);
    assert.equal(await field.webContents.executeJavaScript("document.querySelectorAll('textarea')[1].value"),'');
    await field.webContents.executeJavaScript("document.querySelector('textarea').focus();document.title='Different conversation';true");
    await sleep(350);
    assert.equal((await say()).data?.ok,false);
    assert.equal(await read(),'Hello  दोस्त! What time is it?');
    await field.webContents.executeJavaScript("document.title='Kestrel Dictation';document.querySelector('textarea').value='';true");
    const saved=await perch.webContents.executeJavaScript("window.perch.dictation({phrases:'my phrase = close Chrome',scripts:'namaste = नमस्ते',style:'native'})");
    assert.ok(saved.ok,saved.error);
    const writeLiteral=async text=>js('window.beacon.chatSend('+JSON.stringify({text:'dictate '+text,dictationTarget:target})+')');
    assert.ok((await writeLiteral('my phrase')).data?.ok);
    assert.ok((await writeLiteral('namaste')).data?.ok);
    await sleep(300);
    assert.equal(await read(),'close Chromeनमस्ते');
    console.log('dictation exact text and changed window refusal passed');
    field.close();
    return;
  }
  if (!process.argv.includes('--screen-only')) {
    for (const q of ['what time is it?', '17 plus 5', 'set a two minute timer', 'start my work day', 'aaj ka plan batao']) {
      const answer = await ask(q);
      console.log(q, JSON.stringify(answer).slice(0,200));
      assert.ok(answer.data?.ok);
    }
    assert.equal(!!require.cache[require.resolve('../src/llm')], false, 'no LLM client loaded');
    await js("send('17 plus 5')");
    assert.equal(await js("miniThread.lastElementChild.dataset.answerSource"),'local');
    assert.equal(!!require.cache[require.resolve('../src/realtime-voice')],false);
    const close = ask('close Chrome');
    await sleep(500);
    const card = await js("(() => {const r=document.querySelector('#consent-deny').getBoundingClientRect(); updateHitTest(r.x+4,r.y+4);return {inside:r.width>0 && r.y+r.height<=innerHeight,ignored:lastMouseIgnore}})()");
    console.log('approval',card);
    await js("window.beacon.chatSend({text:'yes',source:'voice',final:false})");
    assert.equal(await js("!!activeConsentId"), true);
    await js("window.beacon.chatSend({text:'no',source:'voice'})");
    assert.equal((await close).data.ok, false);
    assert.equal(card.inside, true);
    assert.equal(card.ignored, false);
    for (const q of ['add todo test item','list todos','complete todo 1','5 km in m','कल सुबह 9 बजे याद दिलाना','tomorrow','पानी पीना','list reminders','find app calculator','weather in Delhi','10 USD to INR']) {
      const r = await ask(q);
      console.log(q,JSON.stringify(r).slice(0,220));
      if (q==='tomorrow') assert.equal(r.data.ok,true);
      if (q==='list reminders') assert.match(r.data.text,/पानी पीना/);
      if (process.argv.includes('--offline') && /weather|USD/.test(q)) assert.equal(r.data.ok,false);
    }
    if (process.argv.includes('--voice')) {
      const tts = require('../src/tts').createTTS();
      const file = path.join(dir,'voice.wav');
      const synth = await tts.synthesizeWav('What time is it right now?',file,{lang:'en'});
      assert.equal(synth.ok,true,synth.error);
      const audio = fs.readFileSync(file).toString('base64');
      const tr = await js("window.beacon.voiceTranscribe("+JSON.stringify({audioBase64:audio,mime:'audio/wav'})+")");
      console.log('local speech',tr.data?.text,tr.error);
      assert.match(tr.data.text,/time/i);
      const wakeFile = path.join(dir,'wake.wav');
      const wake = await tts.synthesizeWav('Hey Kestrel!',wakeFile,{lang:'en'});
      assert.ok(wake.ok);
      const ao = data => js('window.beacon.alwaysOnAudio('+JSON.stringify({audioBase64:data,mime:'audio/wav'})+')');
      await js("window.beacon.alwaysOnMute(true)");
      await js("window.beacon.alwaysOnMute(false)");
      assert.equal((await js('window.beacon.alwaysOnStatus()')).data.state,'idle_wake');
      const hit = await ao(fs.readFileSync(wakeFile).toString('base64'));
      console.log('wake word',hit.data?.action,hit.data?.transcript,hit.data?.reason);
      assert.equal(hit.data.action,'woke');
      const nudge = await js("window.beacon.alwaysOnWake('nudge')");
      assert.ok(nudge.data.ok);
      for(let i=0;i<100;i++) {
        if ((await js('window.beacon.alwaysOnStatus()')).data.conversing) break;
        await sleep(100);
      }
      const turn = await ao(audio);
      console.log('nudge turn',turn.data.action,turn.data.transcript);
      assert.equal(turn.data.action,'follow_up');
      await sleep(600);
      const reply = await js("({data:{text:miniThread.lastElementChild.textContent,ok:miniThread.lastElementChild.dataset.answerSource==='local'}})");
      assert.match(reply.data.text,/\d+:\d\d/);
      console.log('voice answer',reply);
      assert.equal(reply.data.ok,true);
      assert.ok((await pj('meetingsStart({title:"Audio regression"})')).ok);
      const line = await pj('meetingsAddAudio('+JSON.stringify({base64:audio,mime:'audio/wav'})+')');
      console.log('meeting',line.data?.text,line.error);
      const note = await pj('meetingsStop({deleteAudio:false})');
      assert.ok(note.ok,note.error);
      assert.match(line.data.text,/time/i);
    }
  }
  if (process.argv.includes('--labels') || process.argv.includes('--screen-only')) {
    app.setAccessibilitySupportEnabled(true);
    const surface = new BrowserWindow({frame:false,width:660,height:380,webPreferences:{backgroundThrottling:false}});
    await surface.loadURL('data:text/html,'+encodeURIComponent('<title>Label Test</title><style>button{font:32px Arial;margin:32px}</style><button>Save</button><button>Save</button><button>Share</button>'));
    surface.setAlwaysOnTop(true);
    surface.focus();
    await sleep(600);
    let image;
    for (let i=0;i<10;i++) {
      await surface.webContents.executeJavaScript("new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true))))");
      try {
        image = await surface.webContents.capturePage();
        if (!image.isEmpty()) break;
      } catch (e) {
        if (!/display surface/.test(e.message) || i===9) throw e;
      }
      await sleep(250);
    }
    assert.ok(image && !image.isEmpty());
    const png = path.join(dir,'labels.png');
    fs.writeFileSync(png,image.toPNG());
    const ocr = await require('../src/platform').createPlatformAdapter().runOcr(png);
    console.log('OCR fixture',ocr.ok,ocr.text,ocr.words?.length,ocr.error);
    assert.ok(ocr.ok);
    assert.match(ocr.text,/Share/i);
    surface.show();
    surface.focus();
    await sleep(350);
    assert.ok(surface.isFocused(),'Fixture must be foreground to test label targeting');
    const first = await ask('point at Save');
    console.log('labels',first);
    assert.equal(first.data?.needsChoice,true);
    await sleep(500);
    const marks = BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/marks.html'));
    assert.equal(await marks.webContents.executeJavaScript("document.querySelectorAll('.choice').length"),2);
    if (!surface.isFocused()) {
      console.log('restoring label fixture focus before selection');
      surface.focus();
      await sleep(350);
    }
    assert.ok(surface.isFocused());
    const second = await ask('दूसरा');
    console.log('selection',second);
    assert.equal(second.data?.ok,true);
    await surface.webContents.executeJavaScript("document.querySelectorAll('button')[2].onclick=()=>{window.hits=(window.hits||0)+1;document.title='Share selected'};true");
    // Explicitly activate the click fixture. The new action must clear the old overlay.
    await sleep(500);
    surface.show();
    surface.focus();
    for (let i=0; i<30 && !surface.isFocused(); i++) await sleep(100);
    assert.ok(surface.isFocused(), 'No click attempted outside the fixture');
    if(process.argv.includes('--guide')) {
      const guide=only=>perch.webContents.executeJavaScript('window.perch.guide({only:'+only+',outline:true})');
      assert.ok((await guide(true)).ok);
      const pointed=await ask('click Share');
      assert.match(pointed.data?.text,/Pointing/);
      assert.equal(await surface.webContents.executeJavaScript("window.hits||0"),0);
      assert.match((await ask('dictate literal')).data?.text,/Guide only/);
      assert.equal((await ask('8 plus 3')).data?.text,'11');
      assert.ok((await guide(false)).ok);
      console.log('Guide-only click and typing blocked, arithmetic available');
    }
    const click = await ask('click Share');
    console.log('single click',click.data?.text,surface.getTitle());
    await sleep(300);
    assert.ok(click.data?.ok);
    assert.equal(surface.getTitle(),'Share selected');
    assert.equal(await surface.webContents.executeJavaScript("window.hits"),1);
    assert.equal(click.data.verified,false);
    const numbers = async command => {
      surface.focus();
      await sleep(400);
      assert.ok(surface.isFocused());
      const map = await ask(command);
      console.log('number map',map.data?.text);
      assert.ok(map.data?.needsChoice);
      await sleep(500);
      assert.equal(await marks.webContents.executeJavaScript("document.querySelectorAll('.choice').length"),3);
    };
    await numbers('show numbers');
    assert.ok((await ask('hide numbers')).data?.ok);
    await sleep(400);
    assert.equal(marks.isVisible(),false);
    assert.equal((await ask('click 3')).data?.ok,false);
    assert.equal((await ask('point at MissingControl')).data?.ok,false);
    await numbers('नंबर दिखाओ');
    await surface.webContents.executeJavaScript("document.body.style.paddingTop='30px';true");
    await sleep(500);
    const moved = await ask('click 3');
    console.log('moved selection',moved.data?.text);
    assert.equal(moved.data?.ok,false);
    assert.equal(await surface.webContents.executeJavaScript("window.hits"),1);
    await numbers('numbers dikhao');
    const numberedClick = await ask('click 3');
    console.log('numbered click',numberedClick.data?.text);
    assert.ok(numberedClick.data?.ok);
    await sleep(300);
    assert.equal(await surface.webContents.executeJavaScript("window.hits"),2);
    if (process.argv.includes('--expiry')) {
      await numbers('show numbers');
      await sleep(31500);
      assert.equal(marks.isVisible(),false);
      const stale=await ask('click 3');
      console.log('expired',stale.data?.text);
      assert.equal(stale.data?.ok,false);
      assert.equal(await surface.webContents.executeJavaScript("window.hits"),2);
    }
    surface.close();
  }
  assert.equal(!!require.cache[require.resolve('../src/llm')],false);
}
app.whenReady().then(run).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
