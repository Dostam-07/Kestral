'use strict';
const {matchLabels}=require('./labels');
function createWatch({inspect,controls,notify,now=Date.now}) {
  let controller;
  function cancel(){
    controller?.abort();
    controller=null;
  }
  async function start(label) {
    cancel();
    controller=new AbortController();
    const {signal}=controller;
    const timeout=AbortSignal.timeout(30000);
    const first=await inspect();
    if(!first?.hwnd||signal.aborted||timeout.aborted) throw Error('Could not lock the active window.');
    const current=fn=>new Promise((resolve,reject)=>{
      const finish=(cb,value)=>{
        signal.removeEventListener('abort',stop);
        timeout.removeEventListener('abort',stop);
        cb(value);
      };
      const stop=()=>finish(reject,Error('Watch ended.'));
      if(signal.aborted||timeout.aborted) return stop();
      signal.addEventListener('abort',stop,{once:true});
      timeout.addEventListener('abort',stop,{once:true});
      Promise.resolve().then(fn).then(value=>finish(resolve,value),err=>finish(reject,err));
    });
    async function check() {
      for(let attempt=0;attempt<12;attempt++){
        const result=await current(()=>controls(first.hwnd));
        if(!result.ok) throw Error('Accessibility unavailable.');
        const active=await current(inspect);
        if(active?.hwnd!==first.hwnd||active.title!==first.title) throw Error('The active window changed.');
        if(matchLabels(label,result.controls).length) return 'The requested label appeared.';
        await current(()=>new Promise(ok=>setTimeout(ok,1000)));
      }
      return 'The requested label did not appear.';
    }
    const finish=text=>{if(!signal.aborted){controller=null;notify(text);}};
    check().then(finish,e=>finish(timeout.aborted?'Watch expired.':e.message));
    return 'Watching this window for “'+label+'” for up to 30 seconds. Say stop to cancel.';
  }
  return {start,cancel};
}
module.exports={createWatch};
