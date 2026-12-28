'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCalendar,parseIcs}=require('../src/perch-calendar');
test('cancelled meetings do not produce join links or alerts',()=>{
  assert.deepEqual(parseIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nSTATUS:CANCELLED\nDTSTART:20300501T130000Z\nSUMMARY:Deleted\nEND:VEVENT\nEND:VCALENDAR'),[]);
});
test('failed fetches preserve stale events without false calendar removals',async()=>{
  const c=createCalendar({perchStore:{listCalendarFeeds:()=>[{enabled:true,id:3,url:'https://example.org'}]},getCache:()=>new Map([[3,{events:[{uid:'1',title:'stay'}],fetchedAt:0}]]),fetchImpl:async()=>{throw Error('Network offline');}});
  const result=await c.events({refresh:true});
  assert.deepEqual(result.changes,[]);
  assert.equal(result.events[0].stale,true);
});
