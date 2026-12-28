'use strict';
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const sleep=require('node:timers/promises').setTimeout;
fs.mkdirSync('.e2e-data',{recursive:true});
const reopen=process.argv.find(x=>x.startsWith('--open='))?.slice(7);
if(reopen && !/^planner-[a-zA-Z0-9]{6}$/.test(reopen)) throw Error('Test folder only');
const dir=reopen?path.resolve('.e2e-data',reopen):fs.mkdtempSync(path.resolve('.e2e-data/planner-'));
const marker=path.join(dir,'planner.fixture');
if(reopen) assert.ok(fs.existsSync(marker));
process.argv.push('--data-dir='+dir);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
if(process.argv.includes('--upgrade')&&!reopen) {
  fs.writeFileSync(path.join(dir,'companion-settings.json'),JSON.stringify({tts:{enabled:false},alwaysOn:{enabled:false,muted:false}}));
}
if(process.argv.includes('--recovery')&&!reopen) fs.writeFileSync(path.join(dir,'settings.json'),'{broken');
require('../src/main');
app.whenReady().then(async()=>{
  const win=id=>BrowserWindow.getAllWindows().find(w=>!w.webContents.isLoading()&&w.webContents.getURL().endsWith('/'+id+'.html'));
  for(let n=0;n<200 && !(win('perch')&&win('dashboard')&&win('overlay'));n++) await sleep(100);
  const run=(id,code)=>win(id).webContents.executeJavaScript(code);
  const p=code=>run('perch',code);
  const dash=code=>run('dashboard','window.kestrel.'+code).then(r=>r.data);
  const ask=text=>run('overlay','window.beacon.chatSend('+JSON.stringify({text})+')').then(r=>r.data);
  await p("window.perch.expand('today')");
  await sleep(650);
  if(process.argv.includes('--mirror')) {
    await p("window.perch.expand('tools')");
    await sleep(500);
    await p("switchTab('tools');toggleCamera()");
    for(let n=0;n<30 && !(await p("$('camera').videoWidth"));n++) await sleep(150);
    assert.ok(await p("!!cameraStream && !$('camera-panel').hidden"));
    await p("$('camera-question').value='What is this?';cameraAnswer(true)");
    assert.match(await p("$('camera-answer').textContent"),/vision model/);
    const ocr=await p(`const card=document.createElement('canvas');card.width=600;card.height=220;
      const cx=card.getContext('2d');cx.fillStyle='white';cx.fillRect(0,0,600,220);
      cx.fillStyle='black';cx.font='50px Arial';cx.fillText('Camera Evidence',40,120);
      call(window.perch.frame({frame:card.toDataURL('image/jpeg')}))`);
    assert.match(ocr,/Evidence/);
    await p(`$('script-body').value='One sample sentence. '.repeat(120);
      $('tp-start').click();
      cx.fillStyle='black';cx.fillRect(0,0,600,220);
      const wave=card.captureStream(24);$('camera').srcObject=wave;
      $('wave-pause').click();true`);
    await sleep(550);
    assert.ok(await p("tpPlaying && !tpPaused"));
    for(const x of [430,230,30]) {
      await p("cx.fillStyle='white';cx.fillRect("+x+",30,125,160);true");
      await sleep(210);
    }
    assert.ok(await p("tpPaused"),'left to right motion pauses prompter');
    await p("wave.getTracks().forEach(t=>t.stop());true");
    await p("call(window.perch.emblem('falcon'))");
    await sleep(200);
    assert.equal(await run('overlay','emblem'),'falcon');
    await p("$('ambient').click();true");
    assert.ok(await p("!!noiseContext"));
    await p("switchTab('today');true");
    assert.ok(await p("!cameraStream && !noiseContext && $('camera-panel').hidden"));
    console.log('Test camera, local OCR, vision guard, emblem, noise and release passed');
    return;
  }
  if(process.argv.includes('--pad')) {
    const keys=require('electron').globalShortcut;
    const configured=await p("call(window.perch.pad(true))");
    assert.deepEqual(configured.keys,['F13','F14','F15']);
    assert.ok(configured.keys.every(key=>keys.isRegistered(key)));
    await p("call(window.perch.pad(false))");
    assert.ok(configured.keys.every(key=>!keys.isRegistered(key)));
    console.log('Windows F13–15 global bindings registered and removed');
    return;
  }
  if(process.argv.includes('--cursor')){
    app.setAccessibilitySupportEnabled(true);
    await p("window.perch.collapse()");
    await run('dashboard',`const pointerSelect=document.getElementById('desktop-pointer');
      pointerSelect.value='independent';pointerSelect.dispatchEvent(new Event('change'));true`);
    await sleep(500);
    assert.equal((await dash('settingsGet()')).independentCursor,true);
    const w=new BrowserWindow({frame:false,alwaysOnTop:true,width:540,height:360});
    await w.loadURL('data:text/html,'+encodeURIComponent(`<title>Cursor check</title>
      <style>body {margin:40px} input,a,button {display:block;font-size:24px;margin:15px;width:230px;height:36px} input[type=checkbox],input[type=radio]{width:36px}</style>
      <input aria-label="Updates" type="checkbox"><input aria-label="Blue" type="radio">
      <a href="#opened" onclick="window.openedLink=true;return false" aria-label="Details">Details</a>
      <input aria-label="Subject"><button onclick="window.hit=1">Share</button>`));
    w.show();w.focus();await sleep(550);
    const screen=require('electron').screen;
    const pointer=screen.getCursorScreenPoint();
    for(const [name,verify] of [['Updates','document.querySelector("input").checked'],['Blue','document.querySelector("[type=radio]").checked'],['Details','window.openedLink===true'],['Subject','document.activeElement.ariaLabel==="Subject"'],['Share','window.hit===1']]){
      const result=await ask('click '+name);
      assert.match(result.text,/without moving your pointer/,name+': '+result.text);
      await sleep(100);
      assert.ok(await w.webContents.executeJavaScript(verify),name);
      assert.deepEqual(screen.getCursorScreenPoint(),pointer);
      console.log('Pointer unchanged:',name);
    }
    const point=screen.dipToScreenPoint({x:w.getBounds().x+45,y:w.getBounds().y+35});
    const move=await dash('handsExecute('+JSON.stringify({op:{op:'mouse.move',...point}})+')');
    assert.equal(move.method,'virtual');
    await sleep(400);
    assert.equal(await run('marks',"shape"),'cursor');
    assert.ok(w.isFocused());
    const bad=await dash('handsExecute('+JSON.stringify({op:{op:'mouse.click',...point,double:true}})+')');
    assert.equal(bad.reason,'independent_cursor');
    assert.deepEqual(screen.getCursorScreenPoint(),pointer);
    console.log('Visible independent cursor and unsupported-action refusal passed');
    return;
  }
  if(process.argv.includes('--annotations')){
    app.setAccessibilitySupportEnabled(true);
    await p('window.perch.collapse()');
    await dash('quickAsk()');
    await sleep(550);
    assert.ok(await run('overlay',"!quickAsk.classList.contains('hidden')"));
    await run('overlay',"closeAsk();true");
    const w=new BrowserWindow({frame:false,alwaysOnTop:true,width:550,height:310});
    await w.loadURL('data:text/html,<title>Label followup</title><button style="font:34px Arial;margin:70px" onclick="window.hit++">Share</button><script>window.hit=0</script>');
    const focus=async()=>{w.show();w.focus();await sleep(350);assert.ok(w.isFocused());};
    const count=()=>w.webContents.executeJavaScript('window.hit');
    await focus();
    assert.equal((await ask('note on Share: click Send')).ok,true);
    await sleep(950);
    assert.equal(await run('marks',"document.querySelector('.caption').textContent"),'click Send');
    assert.equal(await count(),0);
    assert.ok(await run('overlay',"!clearButton.classList.contains('hidden')"));
    await run('overlay',"clearButton.click();true");
    await sleep(300);
    assert.ok(await run('overlay',"clearButton.classList.contains('hidden')"));
    assert.equal((await ask('click it')).ok,false);
    await focus();
    assert.ok((await ask('underline Share')).ok);
    await ask('clear marks');
    assert.equal((await ask('click it')).ok,false);
    await focus();
    assert.ok((await ask('circle Share')).ok);
    await w.webContents.executeJavaScript("document.querySelector('button').style.marginLeft='160px';true");
    await sleep(400);
    assert.equal((await ask('click it')).ok,false);
    assert.equal(await count(),0);
    await focus();
    assert.ok((await ask('point at Share')).ok);
    assert.ok(w.isFocused());
    const pointer=require('electron').screen.getCursorScreenPoint();
    const result=await ask('इसे क्लिक करो');
    assert.ok(result.ok,result.text);
    await sleep(400);
    assert.equal(await count(),1);
    assert.match(result.text,/without moving your pointer/);
    assert.deepEqual(require('electron').screen.getCursorScreenPoint(),pointer);
    console.log('UI Automation invoked Share once without moving the system pointer');
    assert.equal((await ask('click it')).ok,false);
    const screen = require('electron').screen;
    const display = screen.getDisplayNearestPoint(pointer);
    const target = {x:pointer.x-display.bounds.x-15,y:pointer.y-display.bounds.y-15,width:30,height:30};
    await dash('guideShow('+JSON.stringify({target,displayId:display.id,shape:'circle',watchClicks:false})+')');
    for(let n=0;n<75&&!win('mark-close')?.isVisible();n++) await sleep(100);
    assert.ok(win('mark-close')?.isVisible(),'hover the drawing to show its close button');
    assert.ok(w.isFocused(), 'hover controls must not take focus');
    await run('mark-close',"document.querySelector('button').click();true").catch(()=>{});
    await sleep(350);
    assert.equal((await dash('guideStatus()')).active,false);
    assert.equal(await count(),1);
    console.log('Hover dismissal left focus and Share untouched');
    console.log('Companion, inert notes, clear, stale rejection, Hindi follow-up and single use passed');
    return;
  }
  if(process.argv.includes('--recovery')) {
    assert.equal((await dash('settingsGet()')).readState,'failed');
    await dash("settingsSet({userName:'Restored'})");
    await sleep(450);
    assert.equal(fs.readFileSync(path.join(dir,'settings.json.recovery'),'utf8'),'{broken');
    console.log('Real profile recovery copy preserved after editing');
    return;
  }
  if(process.argv.includes('--upgrade')) {
    const prefs=await dash('settingsGet()');
    assert.equal(prefs.tts.enabled,true);
    assert.equal(prefs.alwaysOn.enabled,true);
    assert.ok(fs.existsSync(path.join(dir,'settings.json')));
    console.log('Upgraded legacy defaults, speech and hands-free enabled in Dashboard');
    return;
  }
  if(process.argv.includes('--watch')) {
    app.setAccessibilitySupportEnabled(true);
    const w=new BrowserWindow({alwaysOnTop:true,width:500,height:300,frame:false});
    await w.loadURL('data:text/html,<title>Waiting</title><style>button{font:32px Arial;margin:50px}</style><button onclick="window.clicked=true">Hold</button>');
    w.focus();await sleep(600);
    await run('overlay',"window.alerts=[];beacon.on('beacon:bubble',e=>window.alerts.push(e.text));true");
    assert.ok(w.isFocused());
    const reply=await ask('watch for Ready');
    assert.match(reply.text,/Watching/);
    await w.webContents.executeJavaScript("document.querySelector('button').textContent='Ready';true");
    const seen=()=>run('overlay',"window.alerts.filter(x=>x.includes('label appeared')).length");
    for(let i=0;i<105&&!(await seen());i++)await sleep(300);
    console.log('Watcher replies',await run('overlay','window.alerts'));
    assert.equal(await seen(),1);
    await ask('watch for Different');
    await ask('stop');
    await w.webContents.executeJavaScript("document.querySelector('button').textContent='Different';true");
    await sleep(4200);
    assert.equal(await seen(),1);
    assert.equal(await w.webContents.executeJavaScript("!!window.clicked"),false);
    console.log('Bounded watch saw a changed label, never clicked and stopped cleanly');
    return;
  }
  if(process.argv.includes('--calendar')) {
    let status='CONFIRMED',title='Weekly';
    const server=require('node:http').createServer((req,res)=>res.end(['BEGIN:VCALENDAR','BEGIN:VEVENT','UID:test','DTSTART:20300501T130000Z','SUMMARY:'+title,'STATUS:'+status,'DESCRIPTION:click Send https://meet.google.com/test-abc','END:VEVENT','END:VCALENDAR'].join('\r\n')));
    await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
    const ipc=code=>p('call(window.perch.'+code+')');
    const {id}=await ipc("calendarAddFeed({name:'Demo',url:'http://127.0.0.1:"+server.address().port+"/cal'})");
    await sleep(300);
    const load=()=>ipc('calendarEvents({refresh:true})');
    assert.ok((await load()).alertsActive);
    await ipc('travel(20)');
    title='Moved';
    await p('loadToday(true)');
    assert.match(await p("$('cal-changes').textContent"),/Changed · Moved/);
    assert.equal((await load()).travel,20);
    await p("$('preflight').onclick()");
    assert.match(await p("$('preflight-result').textContent"),/released.*Join link/);
    status='CANCELLED';
    assert.equal((await load()).events.length,0);
    await ipc('calendarRemoveFeed('+JSON.stringify(id)+')');
    assert.equal((await load()).alertsActive,false);
    server.close();
    console.log('Real ICS change, cancellation, pre-call, travel and timer passed');
    return;
  }
  if(process.argv.includes('--mcp')) {
    await p("call(window.perch.planUpdate({title:'Share me'}))");
    const cfg=await p("call(window.perch.share({todos:true,selection:'click Send'}))");
    const request=async()=>{
      const proc=require('node:child_process').spawn(process.execPath,cfg.args,{env:{...process.env,...cfg.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true});
      let buffer='';
      proc.stdout.on('data',x=>buffer+=x);
      for(const [id,method] of ['initialize','resources/list','resources/read','tools/call','resources/read'].entries()){
        proc.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params:{uri:id===2?'kestrel://session/selection':'file:///private'}})+'\n');
      }
      proc.stdin.end();
      await require('node:events').once(proc,'close');
      return buffer.trim().split('\n').map(line=>JSON.parse(line));
    };
    const replies=await request();
    assert.equal(replies[1].result.resources.length,2);
    assert.equal(JSON.parse(replies[2].result.contents[0].text),'click Send');
    assert.equal(replies[3].error.code,-32601);
    assert.equal(replies[4].error.code,-32002);
    await p('call(window.perch.revoke())');
    assert.equal((await request())[2].error.code,-32000);
    console.log('Actual stdio list, read, rejected tool and URI, immediate revocation passed');
    return;
  }
  if(process.argv.includes('--privacy')) {
    const fixture=new BrowserWindow({frame:false,width:520,height:310,alwaysOnTop:true});
    await fixture.loadURL('data:text/html,<title>Capture test</title><h1>Evidence Sample</h1>');
    fixture.focus();
    await sleep(450);
    const set=data=>p('call(window.perch.privacy('+JSON.stringify(data)+'))');
    const hwnd=fixture.getNativeWindowHandle().readUInt32LE(0);
    const read=async(expected=hwnd)=>{
      fixture.show();fixture.focus();await sleep(300);
      assert.ok(fixture.isFocused());
      return run('dashboard','window.kestrel.screenOcr({expectedHwnd:'+expected+'})');
    };
    await set({scope:'off'});
    assert.match((await read()).error,/off/);
    await set({scope:'display',exclude:'electron.exe'});
    assert.match((await read()).error,/excluded/);
    await set({scope:'window'});
    assert.match((await read(hwnd+1)).error,/changed/);
    const started=Date.now();
    const captured=await read();
    console.log('Window capture + OCR IPC elapsed ms',Date.now()-started);
    assert.ok(captured.data?.window==='Capture test' && /Evidence/i.test(captured.data?.text),captured.error||'Wrong OCR fixture result');
    const stats=await p("call(window.perch.usage())");
    assert.equal(stats.cost.requests,0);
    assert.equal(stats.vision,'');
    console.log('Screen off, exclusions, window scope and zero cost passed');
    return;
  }
  if(process.argv.includes('--undo')) {
    const entry=await p("call(window.perch.planUpdate({title:'Check schedule',due:'2030-05-01'}))");
    await p("call(window.perch.planUpdate({id:"+JSON.stringify(entry.id)+",due:'2030-05-07'}))");
    const due=async()=> (await dash('tasksList()')).find(t=>t.id===entry.id).plan.due;
    assert.equal(await due(),'2030-05-07');
    assert.equal((await ask('undo reschedule')).ok,true);
    assert.equal(await due(),'2030-05-01');
    assert.equal((await ask('undo reschedule')).ok,false);
    console.log('Single reversible schedule undo passed');
    return;
  }
  if(process.argv.includes('--shortcut')) {
    const teach=data=>p('window.perch.teach('+JSON.stringify(data)+')');
    assert.equal((await teach({name:'test',alias:'demo',examples:'send test'})).ok,false);
    assert.ok((await teach({name:'test',alias:'मेरी सुबह',examples:'wait 30\nwait 50'})).ok);
    assert.match((await ask('preview मेरी सुबह')).text,/2. Wait 50/);
    assert.match((await ask('शॉर्टकट मेरी सुबह')).text,/Ran workflow/);
    assert.match((await ask('again')).text,/Ran workflow/);
    assert.ok((await teach({name:'scoped',alias:'restricted',examples:'wait 30',scope:'nonexistent'})).ok);
    assert.equal((await ask('shortcut restricted')).ok,false);
    console.log('Preview, Hindi alias, replay, app scope and restricted steps passed');
    return;
  }
  if(process.argv.includes('--personal')) {
    await p("window.perch.expand('tools')");
    await p("const prefs=$('dictation-settings');prefs.elements.scripts.value='namaste = नमस्ते';prefs.elements.style.value='native';prefs.requestSubmit();true");
    await sleep(250);
    assert.equal((await p("call(window.perch.dictation())")).style,'native');
    assert.equal((await p("window.perch.dictation({words:'missing separator'})")).ok,false);
    console.log('Personal preferences saved and invalid edit rejected');
    return;
  }
  if (process.argv.includes('--library')) {
    await p("window.perch.expand('meetings')");
    const ipc=code=>p('call(window.perch.'+code+')');
    const {id}=await ipc("meetingsStart({title:'Project',attendees:['Priya'],transcript:[{text:'Old line',offsetMs:8100,ts:new Date().toISOString()}]})");
    await ipc('meetingsStop({})');
    await ipc("saveTags({id:"+id+",folder:'Work',sourceUrl:'https://example.org'})");
    await ipc("meetingsEditLine({meetingId:"+id+",lineIndex:0,text:'Launch Thursday'})");
    assert.equal((await ipc('meetingsGet('+id+')')).versions[0].text,'Old line');
    const data=await ipc('backupNotes()');
    const [copy]=await ipc('restoreNotes('+JSON.stringify(data)+')');
    assert.notEqual(copy,id);
    assert.equal((await ipc('meetingsGet('+copy+')')).folder,'Work');
    await p("loadMeetings()");
    await p("$('library-query').value='thursday';$('library-query').oninput();$('meeting-list').querySelector('button').click();true");
    await sleep(400);
    assert.match(await p("$('meeting-list').textContent"),/8s · Launch Thursday/);
    assert.equal(await p('document.activeElement.dataset.line'),'0');
    assert.equal((await ipc("dataDelete('meetings')")).deleted,true);
    assert.deepEqual(await ipc('library()'),[]);
    console.log('Folder, versions, restore as copy, transcript search and jump passed');
    return;
  }
  if (process.argv.includes('--tools')) {
    await p("window.perch.expand('shelf')");
    await sleep(500);
    await p("$('bookmark-name').value='Reference';$('bookmark-url').value='https://example.org/';$('bookmark-form').requestSubmit();true");
    await sleep(450);
    assert.match(await p("$('bookmarks').textContent"),/Reference/);
    assert.equal((await p("window.perch.bookmarks({name:'bad',url:'file:///test'})")).ok,false);
    const first=await p("window.perch.shots({capture:true})");
    assert.ok(first.data?.[0]?.thumb.startsWith('data:image/png'),first.error);
    await p("window.perch.expand('shelf')");
    await sleep(400);
    await p('loadShots()');
    assert.ok(await p("document.querySelector('#shots img').naturalWidth>0"));
    console.log('Bookmark, protocol rejection, local screenshot thumbnail passed');
    return;
  }
  if (!reopen) {
    await p("$('plan-title').value='Read proofs';$('plan-project').value='Review';$('plan-repeat').value='weekly';$('plan-add').click();true");
    await sleep(450);
    const first=(await dash('tasksList()')).find(t=>t.title==='Read proofs');
    assert.equal(first.plan.project,'Review');
    assert.match((await ask('list todos')).text,/Read proofs/);
    await p("document.querySelector('[data-plan-focus]').click();true");
    await sleep(300);
    assert.equal((await dash('focusStatus()')).taskId,first.id);
    fs.writeFileSync(marker,first.id);
    await sleep(500);
    console.log('Planner created',path.basename(dir));
    return;
  }
  const id=fs.readFileSync(marker,'utf8');
  assert.equal((await dash('tasksGet('+JSON.stringify(id)+')')).id,id);
  await p("$('plan-view').value='all';loadTasksSummary()");
  assert.equal(await p("document.querySelector('[data-plan-focus]').dataset.planFocus"),id);
  assert.ok((await ask('complete todo 1')).ok);
  const list=await dash('tasksList()');
  assert.equal(list.find(t=>t.id===id).status,'completed');
  assert.ok(list.find(t=>t.id!==id && t.plan?.repeat==='weekly' && t.plan.due));
  console.log('Planner identity, completion and recurrence passed');
}).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
