'use strict';
const {scanSecrets}=require('./secrets');
const styles=['literal','roman','native','sentence','lower'];
function pairs(text='') {
  if (typeof text!=='string'||text.length>24000||!scanSecrets(text).clean) throw Error('Keep lists under 24,000 characters and omit credentials.');
  return text.split(/\r?\n/).filter(x=>x.trim()).map(line=>{
    const at=line.indexOf('=');
    const a=line.slice(0,at).trim(),b=line.slice(at+1).trim();
    if(at<1||!a||!b||/[\t\r\n]/.test(line)) throw Error('Enter one pair per line with = between the two parts.');
    return [a,b];
  });
}
const fold=x=>String(x||'').toLowerCase().replace(/\.exe$/,'');
function validate({words='',phrases='',scripts='',apps='',style='literal'}={}) {
  pairs(words); pairs(phrases); pairs(scripts);
  if(!styles.includes(style)||pairs(apps).some(([,value])=>!styles.includes(value))) throw Error('Unknown dictation style.');
  return {words,phrases,scripts,apps,style};
}
function format(text,app,options) {
  if(!options) return text;
  const {words,phrases,scripts,apps,style}=options;
  const trigger=pairs(phrases).find(([key])=>key.toLowerCase()===text.toLowerCase());
  if(trigger) return trigger[1];
  const mode=pairs(apps).find(([name])=>fold(name)===fold(app))?.[1]||style;
  const dict=new Map(pairs(words).map(([a,b])=>[a.toLowerCase(),b]));
  for(const [roman,native] of pairs(scripts)) {
    if(mode==='native') dict.set(roman.toLowerCase(),native);
    if(mode==='roman') dict.set(native.toLowerCase(),roman);
  }
  const out=text.replace(/[\p{L}\p{M}\p{N}_]+/gu,w=>dict.get(w.toLowerCase())??w);
  if(mode==='lower') return out.toLowerCase();
  if(mode==='sentence') return out.replace(/^\p{L}/u,w=>w.toUpperCase()).replace(/([\p{L}\p{M}\p{N}])$/u,'$1.');
  return out;
}
module.exports={validate,format,pairs};
