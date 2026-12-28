'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchLabels, ocrMatches, choiceNumber, parseTsv } = require('../src/labels');
const { parseScreenAction, findScreenQuestion } = require('../src/screen');
test('retain both actionable labels, never substitute related actions', () => {
  const controls = ['Save','Save as','Send','Save'].map((name,i)=>({ name, type:'Button', x:5, y:100-i*20,width:60,height:18 }));
  assert.deepEqual(matchLabels('सेव', controls).map(x=>x.y),[40,100]);
  assert.deepEqual(matchLabels('Share',controls),[]);
  assert.equal(choiceNumber('दूसरा'),2);
  assert.equal(choiceNumber('second one'),2);
  assert.equal(choiceNumber('नंबर २'),2);
  assert.equal(choiceNumber('click 2'),0);
  assert.equal(parseScreenAction('Where is the Share button?').target,'Share');
  assert.equal(parseScreenAction('स्क्रीन पढ़ो').kind,'ocr');
  assert.ok(findScreenQuestion('Why is this dialog greyed out?'));
});
test('OCR joins adjacent words on the same line only', () => {
  const words = parseTsv('5\t1\t2\t3\t4\t1\t100\t200\t50\t30\t95\tSave\n5\t1\t2\t3\t4\t2\t155\t200\t20\t30\t95\tas');
  assert.equal(ocrMatches('Save as',words)[0].width,75);
  words[1].line = 'next';
  assert.equal(ocrMatches('Save as',words).length,0);
});
test('tab shortcuts preserve platform modifiers and distinct keys', () => {
  for (const [q,key] of [['open a new tab','t'],['टैब बंद करो','w'],['tab wapas kholo','t']]) {
    const act = parseScreenAction(q);
    assert.equal(act.tab,true);
    assert.equal(act.keys.at(-1),key);
  }
});
test('retain marks and embedded app names when resolving installed software', () => {
  const {parseCommand} = require('../src/commands');
  const {normalizeQuery,matchInstalledApp} = require('../src/app-discovery');
  for (const name of ['Notepad++','संगीत','OpenOffice','SnapApp']) {
    assert.deepEqual(parseCommand('open '+name),{action:'open_app',app:name});
    assert.equal(normalizeQuery(name),name.toLowerCase());
    assert.equal(matchInstalledApp(name,[{name}]).name,name);
  }
});
test('Windows discovery preserves Unicode labels and supports single-entry output',()=>{
  const {discoverWindowsStoreApps} = require('../src/app-discovery');
  const apps=discoverWindowsStoreApps({spawnImpl:()=>({status:0,stdout:JSON.stringify({Name:'संगीत',AppID:'Music.App'})})});
  assert.equal(apps[0].name,'संगीत');
  assert.equal(apps[0].kind,'store');
});
test('Windows Start Menu scan requests UTF-8 and fails closed', () => {
  const { discoverWindowsStoreApps } = require('../src/app-discovery');
  let args;
  const apps = discoverWindowsStoreApps({ spawnImpl: (exe, a) => { args = a; return { status: 0, stdout: JSON.stringify([{ Name: 'Calculator', AppID: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }]) }; } });
  assert.match(args.join(' '), /\[Text\.Encoding\]::UTF8/);
  assert.deepEqual(apps.map((a) => a.name), ['Calculator']);
  assert.deepEqual(discoverWindowsStoreApps({ spawnImpl: () => ({ status: 1, stdout: '' }) }), []);
  assert.deepEqual(discoverWindowsStoreApps({ spawnImpl: () => { throw new Error('timeout'); } }), []);
  assert.deepEqual(discoverWindowsStoreApps({ spawnImpl: () => ({ status: 0, stdout: 'not json' }) }), []);
});
test('async Windows app reload returns parsed Store entries and rethrows exec failures', async () => {
  const { loadWindowsApps } = require('../src/app-discovery');
  const seen = [];
  const apps = await loadWindowsApps({
    execImpl: async (exe, args, opts) => { seen.push(exe, opts.encoding, opts.timeout); return { stdout: JSON.stringify({ Name: 'कैलकुलेटर', AppID: 'Calc.App' }) }; }
  });
  assert.deepEqual(apps.map((a) => a.name), ['कैलकुलेटर']);
  assert.deepEqual(seen.slice(0, 2), ['powershell.exe', 'utf8']);
  assert.equal(seen[2], 25000);
  await assert.rejects(() => loadWindowsApps({ execImpl: async () => { throw new Error('ETIMEDOUT'); } }), /ETIMEDOUT/);
});
test('merge keeps discovered shortcut targets and adds missing Store apps', () => {
  const { mergeAppEntries } = require('../src/app-discovery');
  const fresh = [{ name: 'Calculator', target: 'shell:AppsFolder\Calc!App', kind: 'store' }, { name: 'Music', target: 'shell:AppsFolder\Music!App', kind: 'store' }];
  const current = [{ name: 'calculator', target: 'C:\ProgramData\Calculator.lnk', kind: 'shortcut' }];
  const merged = mergeAppEntries(fresh, current);
  assert.deepEqual(merged.map((a) => a.name).sort(), ['Music', 'calculator']);
  assert.equal(merged.find((a) => a.name === 'calculator').kind, 'shortcut');
});

test('number map filters private, duplicated and noninteractive controls in reading order',()=>{
  const { numberedControls, numberCommand } = require('../src/labels');
  const box={x:10,y:10,width:12,height:10,type:'Button',name:'Save'};
  const controls=[{...box,x:32,name:'Share'},box,box,{...box,y:40,enabled:false},
    {...box,y:20,isPassword:true},{...box,y:80,type:'Text'},{...box,y:120,offscreen:true}];
  assert.deepEqual(numberedControls(controls).map(c=>c.name),['Save','Share']);
  assert.deepEqual(numberedControls([{...box,text:'Save'},{...box,x:52,text:'...' }],true).map(c=>c.name),['Save']);
  for (const s of ['show numbers','नंबर दिखाओ','numbers dikhao']) assert.equal(numberCommand(s)?.kind,'show');
  for (const s of ['click 4','चार पर क्लिक करो','click number four']) assert.deepEqual(numberCommand(s),{kind:'click',number:4});
  assert.equal(numberCommand('hide numbers').kind,'hide');
  assert.equal(numberCommand('point at २').number,2);
  assert.equal(numberCommand('open 2 tabs'),null);
  assert.equal(numberCommand('click 4 then send'),null);
});

test('app inventory keeps shortcuts during timeout and retries missing Store names',async()=>{
  const {createInventory}=require('../src/app-discovery');
  let n=0;
  const index=createInventory({windows:true,shortcuts:()=>[{name:'नमस्ते Studio',kind:'shortcut'}],
    load:async()=>{if (++n===1) throw Error('ETIMEDOUT');return [{name:'Calc One',kind:'store'}];}});
  assert.equal((await index.search('नमस्ते'))[0].name,'नमस्ते Studio');
  await assert.rejects(()=>index.search('Calc One'),/timed out/i);
  assert.equal((await index.search('Calc One'))[0].kind,'store');
  assert.deepEqual(await index.search('not installed'),[]);
  assert.equal(n,2);
});

test('offscreen controls never reappear when platform bounds are normalized',async()=>{
  const {getControls}=require('../src/screen');
  const box={name:'Save',type:'Button',width:40,height:20};
  const r=await getControls({adapter:{getControls:async()=>({ok:true,controls:[{...box,isOffscreen:true},box]})}});
  assert.equal(r.controls.length,1);
});
test('OCR words cannot override a disabled, private or differently named control',()=>{
  const {ocrAgrees}=require('../src/labels');
  const box={x:5,y:10,width:50,height:25,type:'Button',name:'Save'};
  const word={...box,label:'Save'};
  for(const fields of [{enabled:false},{isPassword:true},{name:'Send'}]) assert.equal(ocrAgrees(word,[{...box,...fields}]),false);
  assert.equal(ocrAgrees(word,[box]),true);
});
