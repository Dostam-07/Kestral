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

window.perch.on('guide:changed',prefs=>{
  document.getElementById('guidance').elements.namedItem('only').checked=prefs.only;
});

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

call(window.perch.emblem()).then(value=>$('emblem').value=value);
window.perch.on('beacon:emblem',value=>$('emblem').value=value);
$('emblem').onchange=()=>call(window.perch.emblem($('emblem').value));
let noiseContext=null;
function stopNoise(){
  noiseContext?.close().catch(()=>{});
  noiseContext=null;
  $('ambient').textContent='Play soft noise';
}
$('ambient').onclick=()=>{
  if(noiseContext) return stopNoise();
  const audio=noiseContext=new AudioContext();
  const buffer=audio.createBuffer(1,audio.sampleRate*4,audio.sampleRate);
  const data=buffer.getChannelData(0);
  for(let i=0;i<data.length;i++) data[i]=(Math.random()*2-1)*0.035;
  const filter=audio.createBiquadFilter();
  filter.type='lowpass';
  filter.frequency.value=1100;
  const source=audio.createBufferSource();
  source.buffer=buffer;
  source.loop=true;
  source.connect(filter).connect(audio.destination);
  source.start();
  $('ambient').textContent='Stop noise';
};
async function cameraAnswer(ai) {
  const epoch=cameraEpoch, video=$('camera'), answer=$('camera-answer');
  if(!cameraStream||!video.videoWidth) {answer.textContent='Wait for the camera to start.';return;}
  const question=$('camera-question').value.trim();
  if(ai&&!question){answer.textContent='Enter a question first.';return;}
  const c=document.createElement('canvas');
  const ratio=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
  c.width=video.videoWidth*ratio;c.height=video.videoHeight*ratio;
  c.getContext('2d').drawImage(video,0,0,c.width,c.height);
  answer.textContent='Reading frame…';
  try {
    const text=await call(window.perch.frame({ai,question,frame:c.toDataURL('image/jpeg',0.88)}));
    if(cameraEpoch===epoch) answer.textContent=(ai?'AI · ':'Local · ')+text;
  }catch(e){if(cameraEpoch===epoch) answer.textContent=e.message;}
}
$('camera-read').onclick=()=>cameraAnswer(false);
$('camera-ask').onclick=()=>cameraAnswer(true);
let waveTimer;
window.addEventListener('mirror-ended',()=>{
  clearInterval(waveTimer);
  if(!state.expanded||state.activeTab!=='tools') stopNoise();
});
window.perch.on('kill:triggered',stopNoise);
$('wave-pause').onchange=()=>{
  clearInterval(waveTimer);
  if(!$('wave-pause').checked) return;
  const c=document.createElement('canvas');
  c.width=36;c.height=24;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  let last,stage=0,until=0;
  waveTimer=setInterval(()=>{
    if(!cameraStream||!tpPlaying||tpPaused){last=null;stage=0;return;}
    ctx.drawImage($('camera'),0,0,36,24);
    const pixels=ctx.getImageData(0,0,36,24).data;
    const zones=[0,0,0];
    if(last) for(let i=0;i<pixels.length;i+=4){
      if(Math.abs(pixels[i+1]-last[i+1])>38) zones[2-Math.floor((i/4%36)/12)]++;
    }
    last=pixels;
    if(Date.now()>until) stage=0;
    if(zones[stage]>24 && zones[stage]>Math.max(...zones.filter((_,i)=>i!==stage))*1.2){
      if(stage===0) until=Date.now()+1400;
      if(++stage===3){setPromptPaused(true);stage=0;}
    }
  },90);
};
