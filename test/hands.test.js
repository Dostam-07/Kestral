'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createHands, validateOp } = require('../src/hands');
const { createConsentManager } = require('../src/consent');

function makeConsent(autoAllow = true) {
  const requests = [];
  const cm = createConsentManager({
    notify: (e) => {
      if (e.type === 'request') {
        requests.push(e);
        setImmediate(() => cm.respond(e.id, autoAllow));
      }
    }
  });
  return { cm, requests };
}

function makeSpawn() {
  const calls = [];
  const spawnImpl = (exe, args, opts) => {
    calls.push({ exe, args, opts, stdin: '' });
    const entry = calls[calls.length - 1];
    const p = new EventEmitter();
    p.stdout = new EventEmitter();
    p.stderr = new EventEmitter();
    p.stdin = { end: (d) => { entry.stdin += String(d || ''); } };
    p.killed = false;
    p.kill = () => { p.killed = true; p.emit('close', null); };
    setImmediate(() => {
      if (p.killed) return;
      p.stdout.emit('data', JSON.stringify({ ok: true, op: 'ok' }) + '\n');
      p.emit('close', 0);
    });
    return p;
  };
  return { spawnImpl, calls };
}

test('validateOp allows known ops and rejects unsafe or malformed ops', () => {
  assert.equal(validateOp({ op: 'mouse.click', x: 100, y: 200 }).ok, true);
  assert.equal(validateOp({ op: 'keys.chord', keys: ['ctrl', 't'] }).ok, true);
  assert.equal(validateOp({ op: 'shell.exec', cmd: 'whoami' }).ok, false);
  assert.equal(validateOp({ op: 'keys.text', text: '' }).ok, false);
});

test('hands refuses secrets before asking consent and refuses password fields', async () => {
  const { cm, requests } = makeConsent(true);
  const { spawnImpl, calls } = makeSpawn();
  const hands = createHands({
    platform: 'win32',
    consent: cm,
    spawnImpl,
    adapter: {
      isWayland: false,
      getFocusedControl: async () => ({ ok: true, type: 'Edit', name: 'Login Password', isPassword: true }),
      getWindows: async () => ({ ok: true, foreground: { title: 'Login' } }),
      getIdleMs: async () => 5000,
      findBin: () => null
    }
  });

  // Secret blocked before consent prompt is even shown!
  const sec = await hands.execute({ op: 'keys.text', text: 'sk-1234567890abcdefghijklmnop' });
  assert.equal(sec.ok, false);
  assert.equal(sec.reason, 'secret_detected');
  assert.equal(requests.length, 0);
  assert.equal(calls.length, 0);

  // Password field hard refused!
  const pw = await hands.execute({ op: 'keys.text', text: 'hello world' });
  assert.equal(pw.ok, false);
  assert.equal(pw.reason, 'password_field');
  assert.equal(calls.length, 0);

  // Paste chord into password field refused!
  const paste = await hands.execute({ op: 'keys.chord', keys: ['ctrl', 'v'] });
  assert.equal(paste.ok, false);
  assert.equal(paste.reason, 'password_field');

  // Target element hint also blocks click on password field!
  const clickPw = await hands.execute({ op: 'mouse.click', x: 10, y: 20 }, { targetElement: { isPassword: true } });
  assert.equal(clickPw.ok, false);
  assert.equal(clickPw.reason, 'password_field');
});

test('hands requires consent for browser-close/send, auto-logs typing, enforces idle guard on keys.slow, and respects kill switch mid-action', async () => {
  const denied = makeConsent(false);
  const sp = makeSpawn();
  const handsDeny = createHands({
    platform: 'win32',
    consent: denied.cm,
    spawnImpl: sp.spawnImpl,
    adapter: { isWayland: false, getFocusedControl: async () => ({ ok: true, isPassword: false }), getIdleMs: async () => 2000, getWindows: async () => ({ ok: true, foreground: { title: 'Chrome' } }), findBin: () => null }
  });
  // Closing a browser window MUST ask and respect denial (a single tab does not ask).
  const rDeny = await handsDeny.execute({ op: 'keys.chord', keys: ['alt', 'f4'] }, { targetWindowTitle: 'Google Chrome' });
  assert.equal(rDeny.ok, false);
  assert.equal(rDeny.reason, 'denied');
  assert.equal(sp.calls.length, 0);
  // Plain non-password typing runs immediately without blocking prompt and logs action.
  const rAuto = await handsDeny.execute({ op: 'keys.text', text: 'hello' });
  assert.equal(rAuto.ok, true);
  assert.ok(denied.cm.getActionLog().some((e) => e.decision === 'auto_allowed'));

  // Active user blocks keys.slow
  const allow = makeConsent(true);
  const handsSlow = createHands({
    platform: 'win32',
    consent: allow.cm,
    spawnImpl: sp.spawnImpl,
    adapter: { isWayland: false, getFocusedControl: async () => ({ ok: true, isPassword: false }), getIdleMs: async () => 50, getWindows: async () => ({ ok: true, foreground: { title: 'Editor' } }), findBin: () => null }
  });
  const rSlow = await handsSlow.execute({ op: 'keys.slow', text: 'hello' }, { targetWindowTitle: 'Editor' });
  assert.equal(rSlow.ok, false);
  assert.equal(rSlow.reason, 'user_active');

  // Kill switch terminates running child immediately
  const slowHands = createHands({
    platform: 'win32',
    consent: allow.cm,
    spawnImpl: (exe, args) => {
      const p = new EventEmitter();
      p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
      p.stdin = { end: () => {} };
      p.kill = () => { p.emit('close', null); };
      setTimeout(() => slowHands.kill('panic'), 15);
      return p;
    },
    adapter: { isWayland: false, getFocusedControl: async () => ({ ok: true, isPassword: false }), getIdleMs: async () => 5000, getWindows: async () => ({ ok: true, foreground: { title: 'Editor' } }), findBin: () => null }
  });
  const killedRes = await slowHands.execute({ op: 'mouse.move', x: 50, y: 50 });
  assert.equal(killedRes.ok, false);
  assert.equal(killedRes.reason, 'kill_switch');
  assert.equal(slowHands.isKilled(), true);
  // Subsequent op stays blocked until resetKillSwitch()
  const blocked = await slowHands.execute({ op: 'mouse.move', x: 60, y: 60 });
  assert.equal(blocked.reason, 'kill_switch');
});

test('hands refuses Wayland without portal and executes safely when allowed', async () => {
  const allow = makeConsent(true);
  const waylandHands = createHands({
    platform: 'linux',
    consent: allow.cm,
    adapter: { isWayland: true, getFocusedControl: async () => ({ ok: false }), findBin: () => '/usr/bin/xdotool' }
  });
  const r = await waylandHands.execute({ op: 'mouse.click', x: 10, y: 20 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'wayland_unsupported');
});

test('spoken interrupts cancel pending input but leave the next turn usable and never clear panic', async () => {
  let release;
  const focus = new Promise(r => {release = r;});
  const { cm } = makeConsent(true);
  const h = createHands({platform:'win32',consent:cm,spawnImpl:makeSpawn().spawnImpl,
    adapter:{ getFocusedControl:()=>focus, findBin:()=>null }});
  const task = h.execute({op:'keys.text',text:'pending'});
  h.kill('stop_command');
  release({ok:true});
  assert.equal((await task).reason,'kill_switch');
  assert.equal(h.isKilled(),false);
  assert.equal((await h.execute({op:'keys.text',text:'new'})).ok,true);
  h.kill('panic');
  h.kill('stop_command');
  assert.equal(h.isKilled(),true);
});

test('named clicks are bound to a real foreground handle, even with duplicate titles',async()=>{
  for (const hwnd of [null,72,71]) {
    const spawn=makeSpawn();
    const hands=createHands({platform:'win32',adapter:{
      getWindows:async()=>({foreground:hwnd?{hwnd,title:'Inbox'}:null})
    },consent:makeConsent(true).cm,spawnImpl:spawn.spawnImpl});
    const result=await hands.execute({op:'mouse.click',x:20,y:35},{
      targetWindowTitle:'Inbox',targetHwnd:71,targetElement:{name:'Archive',type:'Button'}
    });
    assert.equal(result.ok,hwnd===71);
    if (hwnd===71) {
      const op=JSON.parse(spawn.calls[0].stdin);
      assert.equal(op.expectedHwnd,71);
      assert.equal(op.expectedLabel,'Archive');
    } else assert.equal(spawn.calls.length,0);
  }
});

test('embedded Enter cannot send a message without consent, ordinary typing stays immediate',async()=>{
  for (const op of ['keys.text','keys.slow']) {
    for (const [title,text,blocked] of [['Slack','Hi\n',true],['Notepad','Hi\n',false],['Slack','Hi',false]]) {
      const consent=makeConsent(false), spawn=makeSpawn();
      const hands=createHands({platform:'win32',adapter:{
        getWindows:async()=>({foreground:{title,hwnd:73}}),getFocusedControl:async()=>({ok:true})
      },consent:consent.cm,spawnImpl:spawn.spawnImpl});
      const r=await hands.execute({op,text},{checkIdle:false});
      assert.equal(consent.requests.length,Number(blocked));
      assert.equal(spawn.calls.length,Number(!blocked));
      assert.equal(r.ok,!blocked);
    }
  }
});

test('an approval does not follow Enter into another field in the same window',async()=>{
  const spawn=makeSpawn(), consent=makeConsent(true);
  let reads=0;
  const hands=createHands({platform:'win32',consent:consent.cm,spawnImpl:spawn.spawnImpl,adapter:{
    getWindows:async()=>({foreground:{title:'Slack',hwnd:7}}),
    getFocusedControl:async()=>({ok:true,name:'Compose',runtimeId:String(++reads)})
  }});
  const r=await hands.execute({op:'keys.press',key:'enter'});
  assert.equal(consent.requests.length,1);
  assert.equal(r.reason,'focus_lost');
  assert.equal(spawn.calls.length,0);
});

test('a caller-provided control cannot mask a live Send button',async()=>{
  const spawn=makeSpawn(), consent=makeConsent(false);
  const hands=createHands({platform:'win32',consent:consent.cm,spawnImpl:spawn.spawnImpl,adapter:{
    getWindows:async()=>({foreground:{title:'Slack',hwnd:7}}),
    getControls:async()=>({controls:[{type:'Button',name:'Send',x:0,y:0,width:100,height:100}]})
  }});
  const r=await hands.execute({op:'mouse.click',x:40,y:40},{targetElement:{name:'Archive'}});
  assert.equal(r.ok,false);
  assert.equal(spawn.calls.length,0);
});

test('dictation cannot type in a replacement input with the same title',async()=>{
  const spawn=makeSpawn();
  const h=createHands({platform:'win32',spawnImpl:spawn.spawnImpl,consent:makeConsent(true).cm,adapter:{
    getWindows:async()=>({foreground:{hwnd:9,title:'Document'}}),
    getFocusedControl:async()=>({ok:true,runtimeId:'replacement'})
  }});
  const r=await h.execute({op:'keys.text',text:'Private draft'},{targetHwnd:9,targetField:'initial'});
  assert.equal(r.reason,'focus_lost');
  assert.equal(spawn.calls.length,0);
});

test('deliberate input can be cancelled during pacing before any desktop access',async()=>{
  const {createHands}=require('../src/hands');
  const ctrl=new AbortController();
  const hands=createHands({actionSpeed:()=> 'deliberate',adapter:{},consent:{request(){throw Error('too late');}}});
  const job=hands.execute({op:'mouse.click',x:42,y:10},{signal:ctrl.signal});
  ctrl.abort();
  assert.equal((await job).reason,'kill_switch');
});

test('independent cursor binds live controls, preserves send approval, refuses physical fallback', async () => {
  const {cm, requests}=makeConsent(false);
  const {spawnImpl,calls}=makeSpawn();
  const control={name:'Updates',type:'CheckBox',enabled:true,x:10,y:20,width:60,height:40,runtimeId:'1,2'};
  const adapter={getWindows:async()=>({foreground:{hwnd:7,title:'Test'}}),getControls:async()=>({controls:[control]})};
  const hands=createHands({adapter,platform:'win32',actionSpeed:()=> 'fast',independentCursor:()=>true,consent:cm,spawnImpl});
  const click={op:'mouse.click',x:40,y:40};
  assert.ok((await hands.execute(click,{targetElement:{...control},targetHwnd:7})).ok);
  const native=JSON.parse(calls[0].stdin);
  assert.equal(native.invokeId,'1,2');
  assert.equal(native.invokeType,'CheckBox');
  assert.equal(native.independent,true);
  const old={...control};
  control.runtimeId='1,3';
  assert.equal((await hands.execute(click,{targetElement:old,targetHwnd:7})).ok,false);
  control.type='Button'; control.name='Send';
  assert.equal((await hands.execute(click)).ok,false);
  assert.equal(requests.length,1);
  control.type='Pane'; control.name='Canvas';
  for(const op of [click,{...click,double:true},{op:'mouse.scroll',deltaY:120},{op:'mouse.drag',fromX:1,fromY:2,toX:30,toY:40}]) {
    assert.equal((await hands.execute({...op,invokeId:'forged',invokeType:'Button',independent:false})).ok,false);
  }
  assert.equal(calls.length,1);
});
