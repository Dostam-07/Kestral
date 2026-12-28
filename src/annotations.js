'use strict';

// Only invoked on final user input. Neither a screen label nor note text is parsed again.
function annotation(text) {
  const input=String(text||'').trim().replace(/^(?:(?:please|hey kestrel|kestrel|zara|कृपया)[,\s]+)+/i,'');
  if(/^(?:(?:hide|remove|clear|dismiss) (?:the |all )?(?:guide|pointer|marks?|drawings?|annotations?|screen notes?|highlights?|circle)|nishan hatao|निशान हटाओ)[.!?।]*$/i.test(input)) return {kind:'clear'};
  if(/^(?:(?:click|press|tap) (?:it|that|that one)|(?:isko|ise|usko) click (?:kar|karo|kar do)|इसे क्लिक करो|इस पर क्लिक करो)[.!?।]*$/i.test(input)) return {kind:'follow'};
  const note=/^(?:note on|annotate|label|नोट लगाओ)\s+(.{1,80}?)(?:\s*[:：]\s*|\s+(?:saying|with)\s+)(.{1,140})$/iu.exec(input);
  if(note) return {kind:'point',target:note[1].trim(),shape:'note',note:note[2].trim()};
  const match=/^(?:draw (?:a |an )?)?(circle|ring|underline|box|rectangle|घेरा लगाओ|gola lagao)(?: around| under| on)?\s+(?:the )?(.{1,80}?)\s*[.!?।]*$/iu.exec(input);
  if(!match) return null;
  const shape=/^(box|rectangle)$/i.test(match[1])?'box':/^underline$/i.test(match[1])?'underline':'circle';
  return {kind:'point',shape,target:match[2].trim()};
}
module.exports={annotation};
