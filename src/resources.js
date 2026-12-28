'use strict';
const net=require('node:net'),path=require('node:path'),crypto=require('node:crypto');
const {scanSecrets}=require('./secrets');
const token=()=>crypto.randomBytes(24).toString('hex');
function createResources(tasks,library) {
  let active;
  function stop() {
    if(!active) return;
    clearTimeout(active.timer);
    for(const c of active.clients) c.destroy();
    active.server.close();
    active=null;
  }
  async function share({todos,meeting,selection=''}) {
    if(active) throw Error('Stop the current share first.');
    const data={};
    if(todos) data.tasks=tasks.list().filter(t=>t.goal==='todo'&&t.status!=='completed').map(({title,plan})=>({title,plan}));
    if(selection.trim()) data.selection=selection.trim();
    if(meeting) {
      const record=library.get(meeting);
      if(record.status==='recording') throw Error('Select a saved meeting.');
      data.evidence=record.transcript.map(({text,ts,gap,offsetMs})=>({text,ts,gap,offsetMs}));
    }
    if(!Object.keys(data).length) throw Error('Choose at least one resource.');
    const snapshot=JSON.stringify(data);
    if(Buffer.byteLength(snapshot)>1000000||!scanSecrets(snapshot).clean) throw Error('Select less than 1 MB and remove sensitive tokens.');
    const socket=process.platform==='win32'?'\\\\.\\pipe\\kestrel-'+token():path.join('/tmp','kestrel-'+token());
    const secret=token();
    const clients=new Set();
    const server=net.createServer(c=>{
      clients.add(c);
      c.on('error',()=>c.destroy()).once('close',()=>clients.delete(c));
      c.setTimeout(2000,()=>c.destroy());
      let input='';
      c.on('data',chunk=>{
        input+=chunk;
        if(input.length>49) return c.destroy();
        if(input===secret+'\n') c.end(snapshot);
      });
    });
    const session={server,clients};
    active=session;
    try {
      await new Promise((ok,fail)=>server.once('error',fail).listen(socket,ok));
    } catch(e){ stop();throw e; }
    if(active!==session) {server.close();throw Error('Sharing stopped.');}
    session.timer=setTimeout(stop,15*60000);
    return {command:'node',args:[path.join(__dirname,'mcp-client.js').replace(/app\.asar([\\/])/,'app.asar.unpacked$1')],env:{KESTREL_SESSION:socket+'|'+secret}};
  }
  return {share,stop};
}
module.exports={createResources};
