'use strict';
const {scanSecrets}=require('./secrets');
function createLibrary(store,personal) {
  function key(id) {
    if (!Number.isSafeInteger(Number(id)) || Number(id)<1) throw Error('Invalid meeting');
    return 'meeting.'+Number(id);
  }
  function get(id) {
    const m=store.getMeeting(id);
    if (!m) throw Error('Meeting unavailable.');
    return {...m,...personal.read(key(id),{})};
  }
  function tag({id,folder='',sourceUrl=''}) {
    get(id);
    if (sourceUrl) {
      const u=new URL(sourceUrl);
      if (!['http:','https:'].includes(u.protocol)||u.username||u.password||!scanSecrets(sourceUrl).clean) throw Error('Use a web address without credentials.');
      sourceUrl=u.href;
    }
    return personal.write(key(id),{...personal.read(key(id),{}),folder:String(folder).trim().slice(0,60),sourceUrl});
  }
  function revise({meetingId,lineIndex,text}) {
    const m=get(meetingId);
    const l=m.transcript[lineIndex];
    if (!l || m.status==='recording') throw Error('Choose a line from a saved meeting.');
    const data=personal.read(key(meetingId),{});
    const version={lineIndex,text:l.text,at:new Date().toISOString()};
    personal.write(key(meetingId),{...data,versions:[version,...(data.versions||[])].slice(0,30)});
    l.text=String(text).slice(0,12000);
    l.edited=true;
    return store.updateMeeting(meetingId,{transcript:m.transcript,durable:true});
  }
  function backup() {
    const meetings=store.listMeetings(10000).filter(m=>m.status!=='recording').map(m=>{
      const {folder,sourceUrl}=personal.read(key(m.id),{});
      return {title:m.title,startedAt:m.startedAt,attendees:m.attendees,folder,sourceUrl,typedNotes:m.typedNotes,
        summary:m.summary,transcript:m.transcript.map(({ts,offsetMs,speaker,text,gap})=>({ts,offsetMs,speaker,text,gap}))};
    });
    const body=JSON.stringify({format:'kestrel-notes-v1',meetings},null,2);
    if(meetings.length>500 || Buffer.byteLength(body)>16000000) throw Error('Notes exceed the 500 meeting or 16 MB import limit.');
    return body;
  }
  function restore(raw) {
    if(typeof raw!=='string'||Buffer.byteLength(raw)>16000000) throw Error('Choose a notes backup under 16 MB.');
    const data=JSON.parse(raw);
    if(data?.format!=='kestrel-notes-v1'||!Array.isArray(data.meetings)||data.meetings.length>500) throw Error('Invalid Kestrel notes backup.');
    const clean=data.meetings.map(m=>{
      if(!m?.title||!Array.isArray(m.transcript)||!Number.isFinite(Date.parse(m.startedAt))) throw Error('Invalid meeting data.');
      if(m.sourceUrl) {
        const url=new URL(m.sourceUrl);
        if(!/^https?:$/.test(url.protocol)||url.username||url.password||!scanSecrets(m.sourceUrl).clean) throw Error('Unsafe source link.');
      }
      return {...m,transcript:m.transcript.map((l,i)=>({line:i+1,text:String(l.text||''),speaker:String(l.speaker||'Unknown'),
        ts:new Date(l.ts||m.startedAt).toISOString(),offsetMs:Math.max(0,Number(l.offsetMs)||0),gap:!!l.gap}))};
    });
    return clean.map(m=>{
      const id=store.createMeeting({title:String(m.title),startedAt:m.startedAt});
      store.setMeetingMeta(id,{attendees:Array.isArray(m.attendees)?m.attendees.map(String):[],typedNotes:String(m.typedNotes||''),sourceApp:'Imported notes'});
      tag({id,folder:m.folder,sourceUrl:m.sourceUrl});
      store.updateMeeting(id,{status:'imported',transcript:m.transcript,summary:String(m.summary||''),audioDeleted:true});
      return id;
    });
  }
  return {get,tag,revise,backup,restore,forget:id=>personal.write(key(id),{}),
    list:()=>store.listMeetings(500).map(m=>({...m,...personal.read(key(m.id),{})}))};
}
module.exports={createLibrary};
