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
