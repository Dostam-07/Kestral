'use strict';
const { scanSecrets } = require('./secrets');
const { normalizeDigits } = require('./i18n');
const { levenshtein } = require('./app-discovery');
function label(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/&(?=\w)/g,'')
    .replace(/\s+(?:button|field|बटन|फ़ील्ड)$/,'').replace(/[.…:]+$/,'').replace(/\s+/g,' ').trim();
}
const translations = new Map(Object.entries({ 'सेव':'save','सहेजें':'save','शेयर':'share','साझा करें':'share','भेजें':'send','खोजें':'search','सर्च':'search', 'सेटिंग्स':'settings','रद्द करें':'cancel' }));
function matchLabels(target, controls, allowTypo = false) {
  const q = label(target);
  if (!q) return [];
  const available = controls.filter(c=>c.enabled!==false && !c.isPassword && c.width>0 && c.height>0 && label(c.name));
  let hits = available.filter(c=>label(c.name)===q);
  if (!hits.length) hits = available.filter(c=>(translations.get(label(c.name)) || label(c.name))===(translations.get(q)||q));
  if (!hits.length && allowTypo && q.length>=5) hits = available.filter(c=>levenshtein(q,label(c.name))===1);
  const actionable = hits.filter(c=>/button|edit|link|menu|tab|combo|check|radio/i.test(c.type));
  return (actionable.length ? actionable : hits).sort((a,b)=>a.y-b.y || a.x-b.x)
    .filter((c,i,list)=>!list.slice(0,i).some(x=>x.x===c.x && x.y===c.y));
}
function parseTsv(tsv) {
  const words = [];
  for (const row of tsv.split(/\r?\n/)) {
    const fields = row.split('\t');
    if (fields[0]!=='5' || !fields[11]?.trim()) continue;
    const [x,y,width,height] = fields.slice(6,10).map(Number);
    words.push({line:fields.slice(1,5).join('/'),x,y,width,height,text:fields[11].trim()});
  }
  return words;
}
function ocrMatches(target, words) {
  const n = label(target).split(' ').length;
  const boxes = [];
  for (let i=0; i+n<=words.length; i++) {
    const group = words.slice(i,i+n);
    const name = group.map(w=>w.text).join(' ');
    if (group[0].line!==group.at(-1).line || label(name)!==label(target)) continue;
    const x = Math.min(...group.map(w=>w.x)), y = Math.min(...group.map(w=>w.y));
    boxes.push({name,x,y,width:Math.max(...group.map(w=>w.x+w.width))-x,height:Math.max(...group.map(w=>w.y+w.height))-y});
  }
  return boxes;
}
function choiceNumber(text) {
  const s = normalizeDigits(text).trim().toLowerCase().replace(/^(?:the |number |option |नंबर )/,'').replace(/(?: one| वाला)?[.!?।]*$/,'');
  if (/^[1-9]\d?$/.test(s)) return Number(s);
  const names = ['one first ek pehla पहला एक','two second do doosra dusra दो दूसरा','three third teen teesra तीन तीसरा','four fourth chaar चार चौथा','five fifth paanch पांच पाँच','six sixth chhe छह छठा','seven seventh saat सात','eight eighth aath आठ','nine ninth nau नौ','ten tenth das दस'];
  return names.findIndex(row=>row.split(' ').includes(s))+1;
}
function numberedControls(items, ocr = false) {
  const seen = new Set();
  return items.map(c=>ocr ? {...c,name:c.text} : c).filter(c=>{
    if (c.enabled===false || c.isPassword || c.offscreen || c.isOffscreen || !(c.width>0 && c.height>0)) return false;
    if (!ocr && !/button|edit|link|menuitem|tabitem|combo|check|radio|listitem|treeitem/i.test(c.type)) return false;
    if (!label(c.name) || !scanSecrets(c.name).clean || /password|passcode|पासवर्ड/i.test(c.name)) return false;
    if (ocr && !/[\p{L}\p{N}][\p{L}\p{N}\p{M}]/u.test(c.name)) return false;
    const key = c.x+','+c.y;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a,b)=>a.y-b.y || a.x-b.x);
}

function numberCommand(input) {
  const s = normalizeDigits(input).trim().toLowerCase().replace(/[?!.।]+$/,'');
  if (/^(?:show|display|hide|clear|remove)\s+(?:the\s+)?numbers?$/.test(s))
    return {kind:/^(show|display)/.test(s)?'show':'hide'};
  const toggle = /^(?:numbers?|नंबर|नम्बर|संख्याएँ)\s+(dikha[o]?|दिखाओ|दिखा|hata[o]?|हटाओ|छुपाओ)$/.exec(s);
  if (toggle) return {kind:/^(?:dik|दि)/.test(toggle[1])?'show':'hide'};
  const prefix = /^(click|tap|point(?: at| to)?|क्लिक)\s+(.+)$/.exec(s);
  const suffix = /^(.+?)\s+(?:(?:par|पर)\s+)?(?:click|क्लिक)(?: karo| करो)?$/.exec(s);
  const number = choiceNumber(prefix?.[2] || suffix?.[1] || s);
  if (!number) return null;
  return {kind:prefix || suffix ? (s.startsWith('point')?'point':'click') : 'select',number};
}
function ocrAgrees(hit,controls) {
  const x=hit.x+hit.width/2,y=hit.y+hit.height/2;
  const underneath = controls.filter(c=>x>=c.x && x<c.x+c.width && y>=c.y && y<c.y+c.height);
  if (underneath.some(c=>c.isPassword || c.enabled===false)) return false;
  return underneath.every(c=> !c.name || !/button|link|menuitem|check|radio|tabitem/i.test(c.type) ||
    label(c.name)===label(hit.label));
}
module.exports = { ocrAgrees, numberedControls, numberCommand, matchLabels, ocrMatches, parseTsv, choiceNumber };
