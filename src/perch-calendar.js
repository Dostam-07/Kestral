'use strict';
// Read-only calendar support for the Perch: ICS feeds (Google Calendar secret
// iCal address, Outlook published ICS, any ICS URL), plus Google/Microsoft
// OAuth configuration slots that state clearly when credentials are missing.
// Meeting join links are detected for Meet, Zoom and Teams.

function unescapeIcs(s) {
  return String(s || '').replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
}

function parseIcsDate(value, params = '') {
  const v = String(value || '').trim();
  if (params.includes('VALUE=DATE') || /^\d{8}$/.test(v)) {
    const y = Number(v.slice(0, 4)), m = Number(v.slice(4, 6)), d = Number(v.slice(6, 8));
    const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
    return { date: dt, allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  return { date: new Date(+y, +mo - 1, +d, +h, +mi, +s), allDay: false };
}

function unfoldIcs(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
}

function parseIcs(text) {
  const lines = unfoldIcs(text).split('\n');
  const events = [];
  let cur = null;
  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper.startsWith('BEGIN:VEVENT')) { cur = { attendees: [], raw: {} }; continue; }
    if (upper.startsWith('END:VEVENT')) {
      if (cur) {
        const start = cur.dtstart;
        const end = cur.dtend || (start ? { date: new Date(start.date.getTime() + (start.allDay ? 86400e3 : 3600e3)), allDay: start.allDay } : null);
        if (start && cur.summary && !cur.cancelled) {
          const desc = cur.description || '';
          const loc = cur.location || '';
          events.push({
            uid: cur.uid || '',
            title: cur.summary,
            description: desc,
            location: loc,
            start: start.date.toISOString(),
            end: end.date.toISOString(),
            allDay: !!start.allDay,
            attendees: cur.attendees.filter(Boolean),
            joinUrl: detectJoinUrl(desc + ' ' + loc + ' ' + (cur.url || '')),
            url: cur.url || ''
          });
        }
        cur = null;
      }
      continue;
    }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const left = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const semi = left.indexOf(';');
    const key = (semi >= 0 ? left.slice(0, semi) : left).toUpperCase();
    const params = semi >= 0 ? left.slice(semi + 1) : '';
    if(key==='STATUS') cur.cancelled=value.trim().toUpperCase()==='CANCELLED';
    else if (key === 'DTSTART') cur.dtstart = parseIcsDate(value, params);
    else if (key === 'DTEND') cur.dtend = parseIcsDate(value, params);
    else if (key === 'SUMMARY') cur.summary = unescapeIcs(value);
    else if (key === 'DESCRIPTION') cur.description = unescapeIcs(value);
    else if (key === 'LOCATION') cur.location = unescapeIcs(value);
    else if (key === 'UID') cur.uid = value.trim();
    else if (key === 'URL') cur.url = value.trim();
    else if (key === 'ATTENDEE') {
      const cn = /CN=([^;:]+)/i.exec(params);
      if (cn) cur.attendees.push(unescapeIcs(cn[1].replace(/^"|"$/g, '').trim()));
      else if (value.trim()) cur.attendees.push(value.trim().replace(/^mailto:/i, ''));
    }
  }
  events.sort((a, b) => new Date(a.start) - new Date(b.start));
  return events;
}

function detectJoinUrl(text) {
  const s = String(text || '');
  const meet = /https?:\/\/meet\.google\.com\/[a-z0-9-]+/i.exec(s);
  if (meet) return meet[0];
  const zoom = /https?:\/\/[a-z0-9-]*\.?zoom\.(?:us|com)\/(?:j|my|w)\/[^\s<>"']+/i.exec(s);
  if (zoom) return zoom[0].replace(/[.,;)]+$/, '');
  const teams = /https?:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"']+/i.exec(s);
  if (teams) return teams[0].replace(/[.,;)]+$/, '');
  const teamsLive = /https?:\/\/teams\.live\.com\/meet\/[^\s<>"']+/i.exec(s);
  if (teamsLive) return teamsLive[0].replace(/[.,;)]+$/, '');
  return '';
}

function createCalendar({ perchStore, fetchImpl = fetch, getCache }) {
  let cache = getCache ? getCache() : null;
  if (!cache) cache = new Map(); // feedId -> { fetchedAt, events }
  const changes=new Map();
  function compare(id,before,after) {
    const index=list=>new Map(list.map(e=>[e.uid||e.title+'|'+e.start,e]));
    const old=index(before),fresh=index(after);
    const delta=[];
    for(const [uid,event] of fresh) {
      const prev=old.get(uid);
      if(!prev) delta.push('Added · '+event.title);
      else if(['title','start','end','location','joinUrl'].some(k=>event[k]!==prev[k])) delta.push('Changed · '+event.title);
    }
    for(const [uid,event] of old) if(!fresh.has(uid)) delta.push('Removed · '+event.title);
    if(delta.length) changes.set(id,delta.slice(0,12));
  }
  const CACHE_MS = 5 * 60 * 1000;

  async function fetchFeed(feed) {
    const url = String(feed.url || '');
    if (!/^https:\/\//i.test(url) && !/^http:\/\/127\.0\.0\.1\b/i.test(url) && !/^http:\/\/localhost\b/i.test(url)) {
      throw new Error('Calendar feed must use https:// (or a local test address).');
    }
    const res = await fetchImpl(url, { redirect: 'manual', signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
    if (res.status >= 300 && res.status < 400) throw new Error('Calendar feed redirect was refused.');
    if (!res.ok) throw new Error('Calendar feed returned HTTP ' + res.status);
    const text = await res.text();
    return parseIcs(text);
  }

  async function events({ refresh = false } = {}) {
    const feeds = perchStore.listCalendarFeeds({ includeUrl: true }).filter((f) => f.enabled);
    const out = [];
    const errors = [];
    for (const feed of feeds) {
      const hit = cache.get(feed.id);
      if (!refresh && hit && Date.now() - hit.fetchedAt < CACHE_MS) {
        for (const ev of hit.events) out.push({ ...ev, feedId: feed.id, feedName: feed.name });
        continue;
      }
      try {
        const evs = await fetchFeed(feed);
        if(hit) compare(feed.id,hit.events,evs);
        cache.set(feed.id, { fetchedAt: Date.now(), events: evs });
        for (const ev of evs) out.push({ ...ev, feedId: feed.id, feedName: feed.name });
      } catch (e) {
        errors.push({ feedId: feed.id, name: feed.name, error: String((e && e.message) || e) });
        if (hit) for (const ev of hit.events) out.push({ ...ev, feedId: feed.id, feedName: feed.name, stale: true });
      }
    }
    out.sort((a, b) => new Date(a.start) - new Date(b.start));
    return { events: out, errors, connected: feeds.length,changes:feeds.flatMap(f=>changes.get(f.id)||[]) };
  }

  function todayTimeline(evs, now = new Date()) {
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + 86400e3);
    return evs.filter((e) => {
      const s = new Date(e.start), en = new Date(e.end);
      return s < end && en > start;
    });
  }

  function nextMeeting(evs, now = new Date()) {
    const t = now.getTime();
    const upcoming = evs.filter((e) => new Date(e.end).getTime() > t && !e.allDay);
    return upcoming[0] || null;
  }

  // Returns events that just crossed an alert threshold (default 10 and 1 min).
  function dueAlerts(evs, now, leadMinutes = [10, 1], state = new Map()) {
    const t = now.getTime();
    const out = [];
    for (const e of evs) {
      if (e.allDay) continue;
      const mins = (new Date(e.start).getTime() - t) / 60000;
      for (const lead of leadMinutes) {
        const key = (e.uid || e.title) + '|' + e.start + '|' + lead;
        if (mins <= lead && mins > lead - 1 && !state.has(key)) {
          state.set(key, true);
          out.push({ event: e, minutesBefore: lead });
        }
      }
    }
    return out;
  }

  function previousNotesFor(seriesTitle, meetings) {
    const key = String(seriesTitle || '').toLowerCase().replace(/\s+/g, ' ').trim();
    return (meetings || []).find((m) => String(m.title || '').toLowerCase().replace(/\s+/g, ' ').trim() === key) || null;
  }

  return { events, todayTimeline, nextMeeting, dueAlerts, previousNotesFor, parseIcs, fetchFeed };
}

module.exports = { createCalendar, parseIcs, detectJoinUrl, parseIcsDate };
