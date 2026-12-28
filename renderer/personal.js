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
