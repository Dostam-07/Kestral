'use strict';
// Captures only application renderers with isolated example data. No desktop capture.
const {app,BrowserWindow,session,globalShortcut}=require('electron');
const fs=require('node:fs'), path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const assert=require('node:assert/strict');
fs.mkdirSync('.e2e-data',{recursive:true});
const dir=fs.mkdtempSync(path.resolve('.e2e-data/gallery-'));
const out=process.argv.includes('--publish-media')?path.resolve('docs/media'):path.resolve('.e2e-data/preview');
fs.mkdirSync(out,{recursive:true});
process.argv.push('--data-dir='+dir);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
app.whenReady().then(()=>session.defaultSession.enableNetworkEmulation({offline:true}));
require('../src/main');
async function run(){
  const win=name=>BrowserWindow.getAllWindows().find(w=>!w.webContents.isLoading()&&w.webContents.getURL().endsWith('/'+name+'.html'));
  for(let i=0;i<220&&!(win('dashboard')&&win('overlay')&&win('perch'));i++)await sleep(100);
  const dash=win('dashboard'),orb=win('overlay'),perch=win('perch');
  const d=s=>dash.webContents.executeJavaScript(s),p=s=>perch.webContents.executeJavaScript(s),b=s=>orb.webContents.executeJavaScript(s);
  for(const w of [dash,orb,perch]) w.webContents.setBackgroundThrottling(false);
  async function capture(w,rect) {
    await sleep(120);
    const img=await w.webContents.capturePage(rect);
    assert.ok(!img.isEmpty());
    const {width,height}=rect||w.getContentBounds();
    return img.resize({width,height,quality:'best'}).toPNG();
  }
  async function wait(fn,expression) {
    for(let n=0;n<80;n++){
      if(await fn(expression)) return;
      await sleep(100);
    }
    throw Error('Timed out waiting for '+expression);
  }
  function movie(w,name,rect){
    const folder=path.join(dir,name);
    fs.mkdirSync(folder);
    let frame=0;
    return {
      async hold(count=1) {
        const png=await capture(w,rect);
        for(let i=0;i<count;i++)fs.writeFileSync(path.join(folder,String(frame++).padStart(3,'0')+'.png'),png);
      },
      async type(fn,id,text){
        for(let i=3;i<text.length+3;i+=3){
          await fn("document.getElementById('"+id+"').focus();document.getElementById('"+id+"').value="+JSON.stringify(text.slice(0,i)));
          await this.hold();
        }
        await this.hold(2);
      },
      save(){
        require('node:child_process').execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',
          '-framerate','4','-i',path.join(folder,'%03d.png'),'-filter_complex',
          '[0:v]split[a][b];[a]palettegen=max_colors=192[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
          '-loop','0',path.join(out,name+'.gif')],{windowsHide:true});
        console.log(name,frame,'frames');
      }
    };
  }
  dash.setContentSize(1120,700);
  dash.show();await sleep(700);
  await wait(d,"!$('tour-modal').classList.contains('hidden') && !$('guide-choice').hidden");
  await wait(b,"guideStyle==='rope' && emblem==='guide'");
  const choose=style=>d("document.querySelector('[data-choice="+style+"]').click();true");
  const next=()=>d("$('tour-next').click();true");
  await sleep(1200);
  const bounds=await d("(()=>{const r=document.querySelector('#tour-modal .modal-card').getBoundingClientRect();return {x:Math.floor(r.x)-10,y:Math.floor(r.y)-10,width:Math.ceil(r.width)+20,height:Math.ceil(r.height)+20}})()");
  const preview=movie(dash,'guides',bounds);
  await preview.hold(5);
  for(const style of ['stick','rope']){
    await choose(style);
    for(let i=0;i<9;i++) await preview.hold();
    await preview.hold(5);
  }
  if(!process.argv.includes('--publish-media')) fs.writeFileSync(path.join(out,'tour.png'),await capture(dash));
  await choose('stick');
  await next();
  await wait(b,"guideStyle==='stick' && emblem==='guide'");
  await wait(d,"!$('tour-name-wrap').classList.contains('hidden')");
  await d("$('tour-back').click();true");
  assert.ok(await d("document.querySelector('[data-choice=stick]').getAttribute('aria-pressed')==='true'"));
  await next();
  await wait(d,"!$('tour-name-wrap').classList.contains('hidden')");
  for (const id of ['voice','provider','safety']){
    await next();
    await wait(d,"tourState.steps[tourIdx].id==="+JSON.stringify(id));
  }
  await next();
  await wait(d,"$('tour-modal').classList.contains('hidden')");
  const loaded=new Promise(resolve=>dash.webContents.once('did-finish-load',resolve));
  dash.webContents.reload();
  await loaded;
  await sleep(750);
  assert.ok(await d("$('tour-modal').classList.contains('hidden')"));
  await d("$('home-help').click();true");
  await wait(d,"!$('tour-modal').classList.contains('hidden') && document.querySelector('[data-choice=stick]').getAttribute('aria-pressed')==='true'");
  await choose('rope');
  await d("$('tour-skip').click();true");
  await wait(d,"$('tour-modal').classList.contains('hidden')");
  assert.ok(await b("guideStyle==='stick'"));
  await p("call(window.perch.emblem('night'))");
  await d("document.querySelector('[data-view=settings]').click();selectSettings('guideStyle');document.querySelector('[data-guide-style=rope]').click();true");
  await wait(b,"guideStyle==='rope' && emblem==='guide'");
  await wait(p,"$('emblem').value==='guide'");
  console.log('First-run rope, person, Next, Back, finish, reload, skip and live companion reset passed');
  preview.save();
  await d("document.querySelector('[data-view=chat]').click();$('input').focus();true");
  fs.writeFileSync(path.join(out,'home.png'),await capture(dash));
  await d("document.querySelector('[data-view=settings]').click();true");
  assert.equal(await d("document.querySelectorAll('#settings-tabs button').length"),6);
  assert.equal(await d(`[...document.querySelectorAll('#settings-tabs button')].reduce((count,t)=>{
    t.click();
    const cards=[...document.querySelectorAll('#view-settings>.card')].filter(el=>el.getClientRects().length);
    if(!cards.length||cards.some(c=>c.dataset.category!==t.dataset.section)) throw Error(t.innerText);
    return count+cards.length;
  },0)`),8);
  await d("selectSettings('guideStyle');$('action-speed').value='deliberate';$('action-speed').dispatchEvent(new Event('change'))");
  await wait(d,"$('speed-note').textContent.includes('saved')");
  assert.equal(await d("kestrel.settingsGet().then(r=>r.data.actionSpeed)"),'deliberate');
  fs.writeFileSync(path.join(out,'settings.png'),await capture(dash));
  await d("selectSettings('privacy');$('instructions').value='Use metric units.';$('instructions-save').click();true");
  await wait(d,"$('instruction-status').textContent.includes('Saved')");
  assert.equal(await d("kestrel.instructions().then(r=>r.data)"),'Use metric units.');
  await d("$('instructions').value='';$('instructions-save').click();true");
  await wait(d,"$('instruction-status').textContent.includes('Cleared')");
  console.log('Action speed and custom instruction save and clear passed');
  const original=await d("$('assist-key').value");
  if(original){
    const select=async key=>{
      await d("$('assist-key').value="+JSON.stringify(key)+";$('assist-key').dispatchEvent(new Event('change'))");
      await wait(d,"!$('assist-key').disabled");
    };
    const other='CommandOrControl+Shift+Return';
    assert.ok(globalShortcut.register(other,()=>{}));
    await select(other);
    assert.equal(await d("$('assist-key').value"),original);
    assert.ok(globalShortcut.isRegistered(original));
    globalShortcut.unregister(other);
    await select(other);
    assert.ok(globalShortcut.isRegistered(other)&&!globalShortcut.isRegistered(original));
    await select(original);
    assert.ok(!globalShortcut.isRegistered(other)&&globalShortcut.isRegistered(original));
    console.log('Shortcut conflict, switch and restore passed');
  }
  await d("document.querySelector('[data-view=chat]').click();$('voice-open').click();true");
  assert.ok(await d("$('voice-drawer').offsetHeight>0"));
  await d("$('voice-open').click();true");
  for(const pressed of [true,false]){
    if(pressed) await d("$('guide-mode').click();true");
    else await b("document.getElementById('quick-guide').click();true");
    await wait(b,"document.getElementById('quick-guide').getAttribute('aria-pressed')==='"+pressed+"'");
    await wait(p,"$('guidance').elements.namedItem('only').checked==="+pressed);
    await wait(d,"$('guide-mode').getAttribute('aria-pressed')==='"+pressed+"'");
  }
  await d("$('new-session').click();true");
  await sleep(350);
  const chat=movie(dash,'assistant');
  await chat.hold(4);
  for(const [command,expected] of [['12 km in miles','7.'],['add todo Review the launch checklist','checklist'],['list todos','checklist']]){
    await chat.type(d,'input',command);
    await d("$('chat-send').click();true");
    await wait(d,"!$('input').disabled && !$('input').value");
    const reply=await d("[$('messages').lastElementChild.dataset.answerSource,$('messages').lastElementChild.textContent]");
    console.log(reply);
    assert.equal(reply[0],'local');
    assert.ok(reply[1].toLowerCase().includes(expected));
    await chat.hold(7);
  }
  chat.save();
  await d("window.kestrel.workflowsSave({name:'morning-check',description:'Open the launch checklist and keep a screenshot',steps:[{op:'open',target:'https://example.com'},{op:'wait',ms:500},{op:'screenshot'}]})");
  await d("window.kestrel.workflowsSave({name:'meeting-prep',description:'Summarize priorities for a customer call',steps:[{op:'ask',prompt:'Summarize top three priorities for {{meeting}}.'},{op:'copy',text:'{{meeting}}'}]})");
  await d("document.querySelector('[data-view=workflows]').click();true");
  await wait(d,"$('workflow-list').innerText.includes('morning-check')");
  fs.writeFileSync(path.join(out,'workflows.png'),await capture(dash));
  await d("document.querySelector('[data-view=chat]').click();true");
  dash.hide();
  await p("window.perch.expand('today')");
  await sleep(600);
  const day=movie(perch,'today',{x:0,y:0,width:perch.getContentBounds().width,height:Math.min(540,perch.getContentBounds().height)});
  await day.hold(4);
  await p("$('plan-day').click();true");
  await day.type(p,'plan-title','Prepare the team demo');
  await day.type(p,'plan-project','Launch');
  await p("$('plan-add').click();true");
  await wait(p,"$('today-tasks').innerText.includes('Prepare the team demo')");
  await day.hold(7);
  await p("$('today-tasks').querySelector('button.primary').click();true");
  await wait(p,"!$('today-tasks').children.length");
  await day.hold(4);
  await p("$('plan-wrap').click();true");
  await wait(p,"$('plan-note').textContent.includes('1 completed')");
  await day.hold(8);
  day.save();
  await p("$('plan-title').value='Send client update';$('plan-project').value='Launch';$('plan-add').click();true");
  await wait(p,"$('today-tasks').innerText.includes('Send client update')");
  fs.writeFileSync(path.join(out,'perch.png'),await capture(perch,{x:0,y:0,width:perch.getContentBounds().width,height:Math.min(540,perch.getContentBounds().height)}));
  await p("window.perch.collapse()");
  await b("openAsk();true");
  await sleep(500);
  await wait(b,"!quickWakeMute.classList.contains('hidden')");
  for(const muted of [true,false]){
    await b('quickWakeMute.click();true');
    await wait(b,'aoMuted==='+muted);
    assert.equal(await b("beacon.alwaysOnStatus().then(r=>r.data.muted)"),muted);
  }
  await b("send('45 minutes in seconds')");
  await wait(b,"document.querySelector('#mini-thread [data-answer-source=local]')?.textContent.includes('2700')");
  assert.ok(await b("document.getElementById('live-transcript').classList.contains('hidden')"));
  const y=await b("Math.max(0,Math.floor(quickAsk.getBoundingClientRect().top)-8)");
  const {width,height}=orb.getContentBounds();
  fs.writeFileSync(path.join(out,'companion.png'),await capture(orb,{x:0,y,width,height:height-y}));
  console.log('Settings, voice, guide mode, local commands, planner, companion passed');
}
app.whenReady().then(run).then(()=>app.exit(0),err=>{console.error(err);app.exit(1);});
