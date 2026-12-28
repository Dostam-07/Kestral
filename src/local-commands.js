'use strict';
// A miss is null. Errors from a matched command stay local, including network errors.
const { normalizeDigits } = require('./i18n');
const { parseWhen } = require('./reminders');
const { scanSecrets } = require('./secrets');

const words = new Map();
for (const row of ['zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
  'shunya ek do teen chaar paanch chhe saat aath nau das', 'शून्य एक दो तीन चार पांच छह सात आठ नौ दस']) {
  row.split(' ').forEach((w,i) => words.set(w,i));
}
const LEAD_FILLER = /^(?:(?:please|pls|plz|can you|could you|would you|will you|hey kestrel|kestrel|ok(?:ay)?|suno|zara|jara|ji|yaar|yar|bhai|bro|na|कृपया|ज़रा|सुनो)[ ,]+)+/i;
const TAIL_FILLER = /(?:[\s,]+(?:yaar|yar|bhai|bro|please|pls|plz|ji|zara|jara|suno|na|कृपया|यार|ना|भाई))+$/i;
function clean(text) {
  let s = normalizeDigits(String(text || '')).replace(/[‘’]/g, "'").trim();
  s = s.replace(LEAD_FILLER, '');
  s = s.replace(TAIL_FILLER, '').replace(/[?!.।]+$/, '').trim();
  // A control name is literal user input. A vocabulary match can target another button.
  if (/^(?:point|click|tap|press|highlight|show me|double click|right click)\s/i.test(s)) return s;
  return fixAsr(s);
}

// Speech recognisers make small spelling errors on the words commands depend on.
// Exact-word corrections first, then edit distance 1 (2 for long words) against
// the command vocabulary so new mishearings still land.
const ASR_EXACT = { tajm:'time', tim:'time', whaat:'what', volum:'volume', volyum:'volume', screnshot:'screenshot', screensot:'screenshot', screnshoot:'screenshot', serch:'search', timar:'timer', crome:'chrome', notpad:'notepad', calclator:'calculator', calender:'calendar', bajey:'baje', kolo:'kholo', awaz:'awaaz', aawaj:'awaaz', brighness:'brightness', brigtness:'brightness', meeting:'meeting', remindar:'reminder', ask:'ask' };
const ASR_VOCAB = ['dikh','dikha','dikh','khojo','dhundo','search','google','khol','kar','karo','de','do','lo','le','bhej','dikha','chala','nikal','badal','chalu','kholna','kholo','band','time','what','date','timer','alarm','volume','brightness','sound','screenshot','search','open','close','copy','reminder','chrome','notepad','calculator','firefox','spotify','calendar','clipboard','weather','tasks','start','stop','cancel','kholo','band','baje','kitne','abhi','samay','tarikh','please','karo','play','pause','mute','message','meeting','folder','downloads','documents','desktop','youtube','google','paint','code','edge','settings','camera','photos','workflow','routine','notes'];
function editDistance(a, b) {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
function fixAsr(s) {
  if (!s) return s;
  return String(s).split(/(\s+)/).map((tok) => {
    const lower = tok.toLowerCase();
    if (!/[a-z]/.test(lower) || lower.length < 4) return tok;
    if (ASR_EXACT[lower]) return ASR_EXACT[lower];
    const core = lower.replace(/['’]s$/, '');
    if (core !== lower && ASR_EXACT[core]) return ASR_EXACT[core] + "'s";
    if (ASR_VOCAB.includes(lower) || (lower.endsWith('s') && ASR_VOCAB.includes(lower.slice(0,-1)))) return tok;
    let best = null, bestD = lower.length >= 8 ? 2 : 1;
    for (const w of ASR_VOCAB) {
      if (Math.abs(w.length - lower.length) > bestD) continue;
      const d = editDistance(lower, w);
      if (d <= bestD) { bestD = d; best = w; }
    }
    return best || tok;
  }).join('');
}

// Every token must be either filler/question noise or about time/date, so
// "time kya hua hai", "abhi kitne baje hain" and "what's the time" all land.
const TIME_WORDS = new Set(['time','samay','waqt','वक्त','समय','टाइम','baje','baj','बजे','ghadi','घड़ी','bajey']);
const DATE_WORDS = new Set(['date','tarikh','tareekh','tareek','तारीख','तारीख़','din','दिन','day','तपस्या']);
const NOISE_WORDS = new Set(['what',"what's",'whats','is','it','now','right','the','current','tell','me','show','abhi','अभी','kya','क्या','hai','hain','है','हैं','hua','हुआ','hui','हुई','kitne','कितने','kitna','batao','बताओ','bata','do','ki','ka','का','की','ke','my','please','today',"today's",'todays','aaj','आज','aa','bhai','yaar','kaun','konsa','konsi','aaj','kya','huwa','hoya','baje','raha','rha','rahi','rahe','ho','chuka','chuki','कौन','सा','कौनसा','वाला','किस','किसका','कौन-सा','हुई','हुए','tareekh','tarikh']);
function timeDateKind(s) {
  const toks = String(s || '').toLowerCase().replace(/[?!.,।]/g, ' ').split(/\s+/).filter(Boolean);
  if (!toks.length) return null;
  let time = false, date = false;
  for (const t of toks) {
    if (TIME_WORDS.has(t)) { time = true; continue; }
    if (DATE_WORDS.has(t)) { date = true; continue; }
    if (!NOISE_WORDS.has(t)) return null;
  }
  if (time && !date) return 'time';
  if (date && !time) return 'date';
  if (date && time) return /date|tarikh|tareekh|तारीख|din|दिन|day/.test(toks.join(' ')) ? 'date' : 'time';
  return null;
}

// "15% of 2400", "2400 ka 15 percent", "what is 15 percent of 2400".
function percentageOf(s) {
  const n = numbers(String(s || '').replace(/,/g, ''))
    .replace(/^(?:what(?:'s| is)|calculate|solve|compute|kitna(?: hai)?|kitne(?: hai)?)\s+/i, '');
  let m = /(-?\d+(?:\.\d+)?)\s*(?:%|percent|प्रतिशत|फ़ीसदी|फीसदी)\s*(?:of|ka|का|ki|की|from|mein se|में से)?\s*(-?\d+(?:\.\d+)?)/.exec(n);
  if (m) return format((+m[1]) / 100 * (+m[2]));
  m = /(-?\d+(?:\.\d+)?)\s*(?:ka|का|of|ki|की)?\s*(-?\d+(?:\.\d+)?)\s*(?:%|(?:percent|प्रतिशत|फ़ीसदी|फीसदी)\b)/.exec(n);
  if (m) return format((+m[2]) / 100 * (+m[1]));
  return null;
}

const BRIGHT_RE = /brightness|ब्राइटनेस|चमक|screen\s+(?:ki\s+)?(?:roshni|light)/i;
const VOLUME_RE = /volume|(?:^|\s)(?:awaaz|awaz|aawaz|sound|bolne\s+ki\s+awaaz)(?:\s|$)|आवाज़|आवाज|वॉल्यूम|ध्वनि/i;
const UP_RE = /\b(?:up|increase|raise|badhao|badha|badhaao|tez|teez|zyada|jada|more|full|max|unmute|barhao|bada)\b|बढ़ाओ|बढ़ा|तेज़|ज़्यादा|तेज/i;
const DOWN_RE = /\b(?:down|decrease|lower|kam|kamm|gata|ghata|ghatado|less|min|mute|halka|halwa|dhima|aste)\b|कम|घटा|धीमा/i;
function volumeDirection(s) {
  const bright = BRIGHT_RE.test(s), vol = VOLUME_RE.test(s);
  if (!bright && !vol) return null;
  const up = UP_RE.test(s), down = DOWN_RE.test(s);
  if (up && !down) return { kind: bright ? 'brightness' : 'volume', dir: 'up' };
  if (down && !up) return { kind: bright ? 'brightness' : 'volume', dir: 'down' };
  return null;
}
function numbers(s) {
  return s.split(/\s+/).map(w => words.get(w) ?? w).join(' ');
}
const format = n => String(Number(n.toPrecision(12)));
function calculate(s) {
  s = numbers(s.replace(/^(?:what(?:'s| is)|calculate|solve|compute|kitna hai|kitne hai|kitna|kitne|गणना करो)\s+/, '').replace(/\s+(?:kitna|kitne|kya|कितना|कितने)(?: hai| होगा| है)?$/, ''))
    .replace(/plus|जोड़|प्लस/g,'+').replace(/minus|माइनस|घटा/g,'-').replace(/times|multiplied by|गुणा|×|x/g,'*').replace(/divided by|over|भाग|÷/g,'/');
  if (!/^[\d.\s+\-*/()]+$/.test(s) || !/[+\-*/]/.test(s) || s.length > 180) return null;
  // Recursive descent over a closed grammar. Never evaluate JavaScript.
  const tokens = s.match(/\d+(?:\.\d+)?|\.\d+|[^\s]/g);
  let pos = 0;
  function factor() {
    const token = tokens[pos++];
    if (token === '-') return -factor();
    if (token === '(') {
      const n = sum();
      return tokens[pos++] === ')' ? n : NaN;
    }
    return Number(token);
  }
  function product() {
    let n = factor();
    while (['*','/'].includes(tokens[pos])) n = tokens[pos++] === '*' ? n * factor() : n / factor();
    return n;
  }
  function sum() {
    let n = product();
    while (['+','-'].includes(tokens[pos])) n = tokens[pos++] === '+' ? n + product() : n - product();
    return n;
  }
  const result = sum();
  return pos === tokens.length && Number.isFinite(result) ? format(result) : 'Cannot calculate that expression.';
}

const units = new Map();
for (const [kind, group] of Object.entries({
  length: { 'm meter metre मीटर':1, 'km kilometer kilometre किलोमीटर':1000, 'mi mile मील':1609.344, 'ft feet foot':0.3048, 'in inch inches':0.0254, cm:0.01, mm:0.001 },
  mass: { 'kg kilo kilogram किलो':1, 'g gram':0.001, 'lb pound':0.45359237, oz:0.028349523125 },
  time: { 's sec second सेकंड':1, 'min minute मिनट':60, 'h hr hour घंटा':3600, 'day दिन':86400 },
  volume: { 'l liter litre':1, 'ml milliliter':0.001 },
  temperature: { 'c celsius':1, 'f fahrenheit':5/9 }
})) {
  for (const [aliases, scale] of Object.entries(group)) {
    const name = aliases.split(' ')[0];
    for (const alias of aliases.split(' ')) units.set(alias, {kind,scale,name,offset:name === 'f' ? 32 : 0});
  }
}
const unit = s => units.get(s) || units.get(s.replace(/s$/,''));
const currencies = new Map(Object.entries({ dollars:'USD', dollar:'USD', डॉलर:'USD', rupee:'INR', rupees:'INR', रुपये:'INR', रुपए:'INR', euro:'EUR', euros:'EUR', yen:'JPY' }));
const currency = s => currencies.get(s) || (/^[a-z]{3}$/.test(s) && Intl.supportedValuesOf('currency').includes(s.toUpperCase()) ? s.toUpperCase() : '');
const result = (text, ok = true) => ({text,ok});
async function lookup(source, request, ctx) {
  if (ctx.network === false) return result('Online lookup disabled. Source: ' + source, false);
  try {
    const get = async url => {
      const r = await ctx.fetch(url, { signal: AbortSignal.timeout(8000), redirect:'error' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    };
    const answer = await request(get);
    return result((answer || 'No matching data.') + ' · Source: ' + source, !!answer);
  } catch {
    return result('Could not reach ' + source + '. This lookup needs internet.', false);
  }
}

async function localCommand(text, ctx = {}) {
  const raw = clean(text);
  const s = raw.toLowerCase();
  const now = ctx.now || new Date();
  const lang = /[\u0900-\u097f]/.test(s) ? 'hi-IN' : 'en-IN';
  const td = timeDateKind(s);
  if (td) return result(td === 'time' ? now.toLocaleTimeString(lang,{hour:'numeric',minute:'2-digit'}) : now.toLocaleDateString(lang,{dateStyle:'full'}));
  const pct = percentageOf(s);
  if (pct !== null) return result(pct);
  const value = calculate(s);
  if (value !== null) return result(value, !value.startsWith('Cannot'));
  const n = numbers(s).replace(/किलो\s*ग्राम/g, 'kg').replace(/किलोग्राम/g, 'kg').replace(/ग्राम/g, 'g').replace(/लीटर/g, 'l').replace(/मीटर/g, 'm').replace(/सेकंड/g, 's');
  let m = /^(?:convert )?(-?\d+(?:\.\d+)?)\s*°?(\S+)\s+(?:in|into|to|mein|में|ko|को)\s+°?(\S+?)(?:\s+(?:mein\s+|में\s*)?(?:badlo|badal\s*do|बदलो|बदल\s*दो|convert\s*karo|करो))?$/.exec(n);
  if (m) {
    const a = unit(m[2]), b = unit(m[3]);
    if (a && b) return a.kind !== b.kind ? result('Those units measure different things.',false) :
      result(format((+m[1] - a.offset)*a.scale/b.scale+b.offset) + ' ' + b.name);
    const from = currency(m[2]), to = currency(m[3]);
    if (from && to) return lookup('Frankfurter', async get => {
      const [rate] = await get('https://api.frankfurter.dev/v2/rates?base='+from+'&quotes='+to);
      if (rate?.quote === to && rate.base === from && Number.isFinite(rate.rate)) return (+m[1]*rate.rate).toFixed(2)+' '+to+' ('+rate.date+')';
    }, ctx);
  }
  if(ctx.utilitiesOnly) return null;
  m = /^(?:what(?:'s| is) (?:the )?)?(?:weather|temperature|mausam|मौसम)(?: in| for| at)? (.+?)$|^(.+?) (?:ka |का )?(?:weather|mausam|मौसम)(?: batao| बताओ| kaisa hai| कैसा है)?$/.exec(s);
  if (m) {
    const city = m[1] || m[2];
    if (scanSecrets(city).findings.length) return result('Blocked by secret filter.',false);
    return lookup('Open-Meteo', async get => {
      const place = (await get('https://geocoding-api.open-meteo.com/v1/search?count=1&name='+encodeURIComponent(city))).results?.[0];
      if (!place) return;
      const data = await get('https://api.open-meteo.com/v1/forecast?latitude='+place.latitude+'&longitude='+place.longitude+'&current=temperature_2m,wind_speed_10m,precipitation');
      const c = data.current;
      if (Number.isFinite(c?.temperature_2m)) return place.name+', '+place.country+' · '+c.temperature_2m+' °C, wind '+c.wind_speed_10m+' km/h, precipitation '+c.precipitation+' mm';
    }, ctx);
  }
  if (/^(?:(?:set|start|a|an|for|focus|timer|alarm|ka|ki|lagao|baje|at|in|tomorrow|सुबह|बजे|का|की|लगाओ|टाइमर|अलार्म|\d+)\s+)*(?:timer|alarm|टाइमर|अलार्म)(?: |$)/.test(n) ||
      /^(?:(?:set|start|a|an|focus) )*\d+[\s-]*(?:minutes?|seconds?|hours?|mins?|मिनट|घंटे|सेकंड).*(?:timer|टाइमर)/.test(n)) {
    const alarm = /alarm|अलार्म/.test(s);
    const duration = /(\d+)[ -]*(minutes?|mins?|seconds?|secs?|hours?|hrs?|मिनट|घंटे|सेकंड)/.exec(n);
    const seconds = duration ? Number(duration[1]) * (/^h|घंटे/.test(duration[2]) ? 3600 : /^s|सेकंड/.test(duration[2]) ? 1 : 60) : 0;
    const when = seconds ? new Date(+now+seconds*1000) : alarm ? parseWhen(n.replace(/(?:alarm|for) (\d)/,'at $1'),now) : null;
    if (!when || !(when > now)) return result(alarm ? 'What time should the alarm ring?' : 'How long should the timer run?',false);
    const name = alarm ? 'Alarm' : /focus/.test(n) ? 'Focus timer' : 'Timer';
    if (name !== 'Focus timer') ctx.reminders.add(name,when);
    if (name === 'Focus timer') ctx.media.startTimer(seconds/60);
    return result(name+' set for '+when.toLocaleString(lang)+'.');
  }
  if (/^(?:list|show|read)(?: my)? (?:timers|alarms|reminders)$/.test(s)) return result(ctx.reminders.list().filter(r=>!r.fired).map(r=>r.text+' · '+new Date(r.fire_at).toLocaleString(lang)).join('\n') || 'No reminders pending.');
  if ((m = /^(?:cancel|stop|remove) (?:the |my )?(timer|alarm|focus timer)$/.exec(s))) {
    if (m[1] === 'focus timer') {
      ctx.media.resetTimer();
      return result('Focus timer stopped.');
    }
    const item = ctx.reminders.list().find(r=>!r.fired && r.text.toLowerCase()===m[1]);
    if (!item) return result('No active '+m[1]+'.',false);
    ctx.reminders.remove(item.id);
    return result('Cancelled '+m[1]+'.');
  }
  if ((m = /^(?:add |create )?(?:a |new )?(?:to-?do|task|काम)[: ]+(.+)$|^add (.+?) to (?:my )?to-?do list$/i.exec(raw))) {
    const title = m[1] || m[2];
    ctx.tasks.create({title,goal:'todo',steps:[{kind:'note',label:title}]});
    return result('Added '+title+'.');
  }
  if ((m = /^(?:(?:show|read|list) (?:my )?to-?dos?|(?:finish|complete|done) (?:task|to-?do) (.+))$/.exec(s))) {
    const items = ctx.tasks.list().filter(t=>t.goal==='todo' && t.status!=='completed');
    if (!m[1]) return result(items.map((t,i)=> (i+1)+'. '+t.title).join('\n') || 'No open to-dos.');
    const hits = items.filter((t,i)=>t.title.toLowerCase()===m[1] || i+1===Number(m[1]));
    if (hits.length!==1) return result('Say the number from your to-do list.',false);
    await ctx.tasks.run(hits[0].id);
    return result('Completed '+hits[0].title+'.');
  }
  if ((m = /^(?:start|run|begin) (?:my )?(?:routine |workflow )?(.+)$/.exec(s))) {
    const name = x => x.replace(/[-_]+/g,' ').replace(/^(?:start |run )?(?:my )?/,'').replace(/\s+/g,'');
    const routine = ctx.workflows.list().find(w=>name(w.name.toLowerCase())===name(m[1]));
    if (routine) {
      const r = await ctx.runRoutine(routine.name);
      return result(r.message,r.ok);
    }
  }
  if ((m = /^(?:show|open) (?:my )?(clipboard(?: history)?|file shelf|shelf|teleprompter|meetings|calendar)$/.exec(s))) {
    ctx.openTab(m[1].split(' ')[0] === 'clipboard' ? 'clipboard' : ({'file shelf':'shelf',calendar:'today',teleprompter:'tools'})[m[1]] || m[1]);
    return result('Opened '+m[1]+'.');
  }
  if (/^(?:(?:show|read|list) (?:my )?(?:calendar events|meetings today|today.s meetings)|(?:join|show|when is) (?:my |the )?next meeting)$/.test(s)) {
    const { events, errors } = await ctx.calendar.events();
    if (s.includes('next meeting')) {
      const e = ctx.calendar.nextMeeting(events);
      if (!e) return result('No upcoming meeting found.',false);
      if (s.startsWith('join')) {
        if (!/^https:\/\//i.test(e.joinUrl)) return result('No meeting link found.',false);
        await ctx.openUrl(e.joinUrl);
      }
      return result(e.title+' · '+new Date(e.start).toLocaleString(lang)+' '+(e.joinUrl||''));
    }
    return result(ctx.calendar.todayTimeline(events).map(e=>new Date(e.start).toLocaleTimeString(lang)+' '+e.title).join('\n') || (errors?.length ? 'Could not refresh your calendar.' : 'No events today.'));
  }
  if ((m = /^(?:search|find|look up) (?:my )?(apps?|files?|folders?) (?:for |named |called )?(.+)$/.exec(s))) {
    const hits = await ctx.search(m[1].replace(/s$/,''),m[2]);
    return result(hits.slice(0,8).join('\n') || 'No local matches.');
  }
  const vd = volumeDirection(s);
  if (vd) {
    const down = vd.dir === 'down';
    const res = vd.kind === 'brightness' ? await ctx.media.brightness(down ? -1 : 1) : await ctx.media.volume(down ? 'volume_down' : 'volume_up');
    return result(res.ok ? vd.kind + (down ? ' down.' : ' up.') : res.error, res.ok);
  }
  if ((m = /^(play|pause|next|previous) (?:music|song|track|media)$/.exec(s))) {
    const action = /play|pause/.test(m[1]) ? 'play_pause' : m[1];
    const r = await ctx.media.mediaAction(action);
    return result(r.ok ? 'Media '+action.replace('_',' ')+'.' : r.error, r.ok);
  }
  return null;
}
module.exports = { localCommand, calculate, clean, fixAsr };
