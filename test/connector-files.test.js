'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {createConnectorRegistry} = require('../src/connectors/registry');
const registry = createConnectorRegistry();
const connectors = registry.loadDefaults();

test('six connectors load and local editor can list the workspace',async () => {
  assert.equal(connectors.length,6);
  const list = await registry.get('code-editor').execute({action:'list_files',args:{dir:'src'}});
  assert.ok(list.entries.some(entry=>entry.name==='main.js'));
});

test('video connector protects previous exports and adjacent files',async t => {
  const video = registry.get('video-editor');
  if (!video.available()) return t.skip('Needs FFmpeg and ffprobe');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'kestrel-video-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const input = path.join(dir,'input.mp4'), output = path.join(dir,'output.mp4');
  assert.equal(spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=red:s=64x64:d=1',input],{windowsHide:true}).status,0);
  assert.equal((await video.execute({action:'probe',args:{input}})).ok,true);
  fs.writeFileSync(output,'previous');
  const r = await video.execute({action:'trim',args:{input,output}});
  assert.equal(r.ok,false);
  assert.equal(fs.readFileSync(output,'utf8'),'previous');
  const joined = path.join(dir,'joined.mp4');
  fs.writeFileSync(joined+'.list.txt','neighbor');
  const joinedResult = await video.execute({action:'concat',args:{inputs:[input,input],output:joined}});
  assert.equal(joinedResult.ok,true,joinedResult.error);
  assert.equal(fs.readFileSync(joined+'.list.txt','utf8'),'neighbor');
});
