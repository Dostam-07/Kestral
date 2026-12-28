'use strict';
const {normalizeDigits}=require('./i18n');

// Parse only a new, final user turn. A replacement is one validated step,
// never a list or a command extracted from a previous result.
function taskEdit(raw) {
  const text=String(raw).trim();
  const number='([0-9०-९]+|one|two|three|four|five|six|seven|eight|nine|ten)';
  const index=value=>Number(normalizeDigits(value)) ||
    'one two three four five six seven eight nine ten'.split(' ').indexOf(value.toLowerCase())+1;
  const skip=new RegExp('^(?:skip|omit|drop) (?:the )?step '+number+'[.!?]?$', 'iu').exec(text)
    || new RegExp('^(?:step|स्टेप|चरण) '+number+' (?:skip karo|छोड़ो|हटाओ)[।.!]?$', 'iu').exec(text);
  if(skip) return {kind:'skip',number:index(skip[1])};
  if(/^(?:skip (?:the )?next step|agla step skip karo|अगला चरण छोड़ो)[.!।]?$/iu.test(text)) return {kind:'skip'};
  const replace=new RegExp('^(?:change|replace|update) (?:the )?step '+number+' (?:to|with) (.+)$','iu').exec(text)
    || new RegExp('^(?:step|स्टेप|चरण) '+number+' (?:ki jagah|की जगह) (.+)$','iu').exec(text);
  if(replace) return {kind:'change',number:index(replace[1]),body:replace[2]};
  const next=/^(?:change|replace) (?:the )?next step (?:to|with) (.+)$/iu.exec(text);
  if(next) return {kind:'change',body:next[1]};
  const adjust=/^(?:adjust (?:the )?task|update (?:the )?plan|change instructions|plan badlo|योजना बदलो)[,:।]?\s+(.+)$/iu.exec(text);
  if(adjust || /^keep .+?,?\s+but\s+.+/iu.test(text)) return {kind:'adjust',body:adjust?.[1] || text};
  return null;
}

function workflowStep(body){
  const wait=/^(?:wait|ruko|रुको)\s+(\d+(?:\.\d+)?)\s*(ms|seconds?|sec|s|सेकंड)?[.!।]?$/iu.exec(body);
  if(wait) return {op:'wait',ms:Number(wait[1])*(wait[2]==='ms'?1:1000)};
  const match=/^(open|kholo|खोलो|ask|copy|कॉपी)\s+(.+)$/iu.exec(body);
  if(match){
    if(/{{/.test(match[2])) throw Error('Use a concrete value for this run.');
    if(/^(copy|कॉपी)$/iu.test(match[1])) return {op:'copy',text:match[2]};
    if(/^ask$/i.test(match[1])) return {op:'ask',prompt:match[2]};
    return {op:'open',target:match[2]};
  }
  throw Error('Use wait, copy, open or ask for a replacement step.');
}
module.exports={taskEdit,workflowStep};
