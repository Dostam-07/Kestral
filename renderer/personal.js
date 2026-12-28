'use strict';
function bindPersonal(id,load,save) {
  const form=document.getElementById(id);
  const output=form.querySelector('output');
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    try {
      await save(Object.fromEntries(new FormData(form)));
      output.textContent='Saved locally.';
    } catch(e){ output.textContent=e.message; }
  });
  load().then(data=>{
    for(const [key,value] of Object.entries(data||{})){
      const input=form.elements.namedItem(key);
      if(!input) continue;
      if(input.type==='checkbox') input.checked=!!value;
      else input.value=value;
    }
  }).catch(e=>output.textContent=e.message);
}
bindPersonal('dictation-settings',()=>call(window.perch.dictation()),data=>call(window.perch.dictation(data)));

bindPersonal('teach',async()=>({}),data=>call(window.perch.teach(data)));

bindPersonal('guidance',()=>call(window.perch.guide()),data=>call(window.perch.guide(data)));

bindPersonal('privacy',()=>call(window.perch.privacy()),data=>call(window.perch.privacy(data)));
$('privacy-panel').ontoggle=async()=>{
  if(!$('privacy-panel').open) return;
  const info=$('usage-detail');
  info.textContent='Checking local speech and model settings…';
  try{
    const {providers,mode,vision,speech,cost}=await call(window.perch.usage());
    const routes=providers.map(p=>p.id+' '+p.model+' ('+(p.local?'local':'remote')+')');
    info.textContent='Local speech model '+(speech?'found':'not detected')+'. Vision route: '+(vision||'none')+'. Mode: '+mode+'. '+(routes.join(', ')||'No model configured')+'. Estimated USD '+cost.costUsd+' across '+cost.requests+' requests, '+cost.costUnknown+' unpriced. Local commands work without an API key. Weather, rates and search use the internet.';
  }catch(e){info.textContent=e.message;}
};

$('sharing').ontoggle=async()=>{
  if(!$('sharing').open) return;
  const list=await call(window.perch.library());
  $('share-meeting').replaceChildren(new Option('None',''),...list.filter(m=>m.status!=='recording').map(m=>new Option(m.title+' · '+m.startedAt,m.id)));
};
let shareTimeout;
const clearShare=()=>{
  $('client').value='';
  $('client').hidden=true;
  $('share').reset();
  $('share').querySelector('output').textContent='Sharing stopped.';
};
$('share').onsubmit=async e=>{
  e.preventDefault();
  const out=$('share').querySelector('output');
  try {
    const cfg=await call(window.perch.share(Object.fromEntries(new FormData(e.target))));
    $('client').value=JSON.stringify({mcpServers:{kestrel:cfg}},null,2);
    $('client').hidden=false;
    out.textContent='Active for 15 minutes. Use this configuration with a trusted local client and Node.js.';
    shareTimeout=setTimeout(clearShare,900000);
  } catch(e){out.textContent=e.message;}
};
$('revoke').onclick=async()=>{await call(window.perch.revoke());clearTimeout(shareTimeout);clearShare();};

$('cal-refresh').onclick=()=>loadToday(true);
$('travel-save').onclick=async()=>{
  try {await call(window.perch.travel($('travel').value));$('preflight-result').textContent='Travel alert saved.';}
  catch(e){$('preflight-result').textContent=e.message;}
};
$('preflight').onclick=async()=>{
  const result=$('preflight-result');
  try {
    const s=await navigator.mediaDevices.getUserMedia({audio:true});
    const available=s.getAudioTracks().some(t=>t.readyState==='live');
    s.getTracks().forEach(t=>t.stop());
    const cal=await call(window.perch.calendarEvents({}));
    result.textContent=(available?'Microphone opened and released. ':'No active microphone. ')+(cal.next?.joinUrl?'Join link detected.':'No upcoming join link.');
  } catch(e){result.textContent=e.message;}
};
$('draft-btn').onclick=async()=>{
  $('draft-result').value='';
  $('draft-state').textContent='Drafting…';
  try {
    $('draft-result').value=await call(window.perch.draft($('draft-source').value));
    $('draft-state').textContent='AI draft · Nothing sent.';
  }catch(e){$('draft-state').textContent=e.message;}
};

async function setPad(enabled){
  try{
    const state=await call(window.perch.pad(enabled));
    $('pad-enabled').checked=state.enabled;
    $('pad-status').textContent=state.enabled?'Registered keys · '+(state.keys.join(', ')||'none'):'Pad shortcuts off';
  }catch(e){$('pad-status').textContent=e.message;}
}
$('pad-enabled').onchange=e=>setPad(e.target.checked);
setPad();
