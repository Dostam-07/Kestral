'use strict';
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
  const names = ['one first ek pehla पहला एक','two second do doosra dusra दो दूसरा','three third teen teesra तीन तीसरा','four fourth chaar चार चौथा','five fifth paanch पांच पाँच'];
  return names.findIndex(row=>row.split(' ').includes(s))+1;
}
module.exports = { matchLabels, ocrMatches, parseTsv, choiceNumber };
