'use strict';
// Live news fetcher & cited article reader (zero external dependencies).
// Uses public HTTPS RSS feeds (BBC News, The Hindu, TechCrunch, Google News RSS)
// with strict SSRF checks, size/time caps, clean HTML stripping, and mandatory
// source + URL citation on every headline and article readout.

const MAX_FEED_BYTES = 1024 * 1024;
const MAX_ARTICLE_BYTES = 1536 * 1024;
const MAX_REDIRECTS = 4;

const TOPIC_FEEDS = {
  top: [
    { name: 'BBC News', site: 'https://www.bbc.co.uk/news', url: 'https://feeds.bbci.co.uk/news/rss.xml' },
    { name: 'Google News', site: 'https://news.google.com', url: 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en' }
  ],
  world: [
    { name: 'BBC World', site: 'https://www.bbc.co.uk/news/world', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
    { name: 'Google News World', site: 'https://news.google.com', url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-IN&gl=IN&ceid=IN:en' }
  ],
  india: [
    { name: 'The Hindu', site: 'https://www.thehindu.com', url: 'https://www.thehindu.com/news/national/feeder/default.rss' },
    { name: 'Google News India', site: 'https://news.google.com', url: 'https://news.google.com/rss/headlines/section/topic/NATION?hl=en-IN&gl=IN&ceid=IN:en' }
  ],
  tech: [
    { name: 'TechCrunch', site: 'https://techcrunch.com', url: 'https://techcrunch.com/feed/' },
    { name: 'BBC Technology', site: 'https://www.bbc.co.uk/news/technology', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml' }
  ],
  business: [
    { name: 'BBC Business', site: 'https://www.bbc.co.uk/news/business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml' },
    { name: 'Google News Business', site: 'https://news.google.com', url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-IN&gl=IN&ceid=IN:en' }
  ],
  science: [
    { name: 'BBC Science', site: 'https://www.bbc.co.uk/news/science_and_environment', url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml' },
    { name: 'Google News Science', site: 'https://news.google.com', url: 'https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=en-IN&gl=IN&ceid=IN:en' }
  ],
  sports: [
    { name: 'BBC Sport', site: 'https://www.bbc.co.uk/sport', url: 'https://feeds.bbci.co.uk/sport/rss.xml' },
    { name: 'Google News Sports', site: 'https://news.google.com', url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=en-IN&gl=IN&ceid=IN:en' }
  ]
};

const TOPIC_ALIASES = [
  ['tech', /\b(tech|technology|ai|startup|startups|software|gadgets?)\b|टेक|तकनीक/i],
  ['sports', /\b(sports?|cricket|football|soccer|tennis|f1|ipl|nba)\b|खेल|क्रिकेट/i],
  ['business', /\b(business|economy|finance|markets?|stocks?|crypto)\b|बिज़नेस|व्यापार|शेयर/i],
  ['science', /\b(science|space|nasa|isro|climate|research)\b|विज्ञान|अंतरिक्ष/i],
  ['india', /\b(india|indian|national|bharat|delhi|mumbai)\b|भारत|इंडिया|देश/i],
  ['world', /\b(world|global|international)\b|दुनिया|विश्व|इंटरनेशनल/i]
];

function decodeEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'");
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafePublicUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = String(u.hostname || '').toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
  const m172 = /^172\.(\d+)\./.exec(host);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return false;
  if (host === '::1' || host.startsWith('[::1]') || host.startsWith('[fc') || host.startsWith('[fd') || host.startsWith('[fe80')) return false;
  return true;
}

function tagValue(block, tag) {
  const re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'i');
  const m = re.exec(block);
  return m ? decodeEntities(m[1]).trim() : '';
}

function parseRssItems(xml, { defaultSource = 'News', defaultSite = '', limit = 5 } = {}) {
  const items = [];
  const cap = Math.max(1, Math.min(12, Number(limit) || 5));
  const raw = String(xml || '');
  const matches = raw.match(/<item\b[\s\S]*?<\/item>/gi) || raw.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  for (const block of matches) {
    if (items.length >= cap) break;
    let title = stripTags(tagValue(block, 'title'));
    let link = tagValue(block, 'link');
    if (!link) {
      const hm = /<link[^>]+href=["']([^"']+)["']/i.exec(block);
      if (hm) link = decodeEntities(hm[1]).trim();
    }
    if (!title || !link || !isSafePublicUrl(link)) continue;

    // Extract publisher source name + site URL (Google News includes <source url="...">Publisher</source>).
    let source = defaultSource;
    let sourceUrl = defaultSite;
    const srcMatch = /<source(?:\s+url=["']([^"']+)["'])?[^>]*>([\s\S]*?)<\/source>/i.exec(block);
    if (srcMatch) {
      if (srcMatch[2]) source = stripTags(srcMatch[2]) || source;
      if (srcMatch[1] && isSafePublicUrl(srcMatch[1])) sourceUrl = decodeEntities(srcMatch[1]).trim();
    } else {
      try { if (!sourceUrl) sourceUrl = new URL(link).origin; } catch { /* ignore */ }
    }
    // Strip trailing " - Publisher" suffix duplicated in Google News titles.
    if (source && title.endsWith(' - ' + source)) {
      title = title.slice(0, -(source.length + 3)).trim();
    }

    const rawDesc = tagValue(block, 'description') || tagValue(block, 'summary');
    const isGNewsHtmlList = /<ol>[\s\S]*<a\s+href=/i.test(rawDesc);
    const snippet = isGNewsHtmlList ? '' : stripTags(rawDesc).slice(0, 400);
    const pubDate = stripTags(tagValue(block, 'pubDate') || tagValue(block, 'updated'));
    items.push({
      index: items.length + 1,
      title,
      source,
      sourceUrl,
      url: link,
      publishedAt: pubDate,
      snippet
    });
  }
  return items;
}

async function fetchSafeText(url, { fetchImpl = fetch, timeoutMs = 10000, maxBytes = MAX_ARTICLE_BYTES } = {}) {
  let current = String(url || '').trim();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isSafePublicUrl(current)) throw new Error('Blocked unsafe or non-public URL.');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    if (timer.unref) timer.unref();
    let res;
    try {
      res = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; KestrelDesktop/1.0)',
          'Accept': 'application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.5'
        }
      });
    } finally {
      clearTimeout(timer);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers && res.headers.get && res.headers.get('location');
      if (!loc) throw new Error('Redirect missing location header.');
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = (await res.text()).slice(0, maxBytes);
    return { url: current, text, contentType: (res.headers && res.headers.get && res.headers.get('content-type')) || '' };
  }
  throw new Error('Too many redirects.');
}

// Extract clean readable article paragraphs from HTML (zero external deps).
function extractArticleText(html, maxChars = 4200) {
  let body = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|button)\b[\s\S]*?<\/\1>/gi, ' ');
  const artMatch = /<article\b[\s\S]*?<\/article>/i.exec(body);
  if (artMatch && artMatch[0].length > 250) body = artMatch[0];
  else {
    const mainMatch = /<main\b[\s\S]*?<\/main>/i.exec(body);
    if (mainMatch && mainMatch[0].length > 250) body = mainMatch[0];
  }
  const paras = [];
  const seen = new Set();
  const re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(body)) !== null) {
    const p = stripTags(m[1]);
    if (p.length < 40) continue;
    if (/^(cookie|accept all|sign up|subscribe|read more|follow us|copyright|all rights reserved|advertisement)\b/i.test(p)) continue;
    if (seen.has(p)) continue;
    seen.add(p);
    paras.push(p);
    if (paras.join('\n\n').length >= maxChars) break;
  }
  return paras.join('\n\n').slice(0, maxChars).trim();
}

// Parse top-news / topic-news / custom-query news requests (EN / HI / Hinglish).
function parseNewsQuery(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const isNews = /\b((?:top|latest|breaking|today'?s?|big)\s+(?:[a-z]+\s+)?news|headlines?|news\s+today|what(?:'s| is)\s+(?:the\s+)?(?:(?:top|latest|big|today'?s?)\s+)?(?:[a-z]+\s+)?news|give\s+me\s+(?:the\s+)?(?:(?:top|latest)\s+)?(?:[a-z]+\s+)?news|any\s+news|news\s+(?:about|on|for)|tell\s+me\s+(?:the\s+)?(?:(?:top|latest)\s+)?(?:[a-z]+\s+)?news)\b|ताज़ा\s*खबर|ताजा\s*खबर|आज\s*की\s*(?:खबर|खबरें|न्यूज़|न्यूज)|टॉप\s*न्यूज़|मुख्य\s*समाचार|समाचार\s*बताओ|\b(aaj\s+ki\s+(?:khabar|news)|top\s+news\s+batao|latest\s+news\s+batao|khabar\s+batao|news\s+batao|news\s+sunao)\b/i.test(s);
  if (!isNews) return null;

  let topic = 'top';
  for (const [id, re] of TOPIC_ALIASES) {
    if (re.test(s)) { topic = id; break; }
  }
  let query = '';
  const qm = /\bnews\s+(?:about|on|for)\s+([a-z0-9 .&-]{2,60})/i.exec(s);
  if (qm) {
    query = qm[1].replace(/[?.!]+$/, '').trim();
  }
  const label = query ? (query + ' news') : (topic === 'top' ? 'top news' : (topic + ' news'));
  return { topic, query, label };
}

const ORDINALS = {
  first: 1, '1st': 1, one: 1, '1': 1,
  second: 2, '2nd': 2, two: 2, '2': 2,
  third: 3, '3rd': 3, three: 3, '3': 3,
  fourth: 4, '4th': 4, four: 4, '4': 4,
  fifth: 5, '5th': 5, five: 5, '5': 5
};

// Parse follow-up "read that news", "read the second one", "read #2", "wo news padho".
function parseReadNewsRequest(text, hasNewsContext = true) {
  const s = String(text || '').trim();
  if (!s) return null;
  const openOnly = /\b(open)\s+(?:that|the)\s+(?:news|article|story)\b/i.test(s);
  const explicitNews = /\b(read|summarize|summarise|tell\s+me\s+more\s+about|open)\s+(?:me\s+)?(?:that|this|the|full)\s+(?:news|article|story|headline|report)\b|\b(read|open)\s+(?:news|article|story|headline)\s*(?:#?\s*(\d+))?\b|(?:wo|woh|us|ye|yeh)\s+(?:news|khabar)\s+(?:padho|sunao|batao|kholo)|(?:पूरी|वह|वो|उस|यह|ये)\s+(?:खबर|न्यूज़|समाचार)\s+(?:पढ़ो|सुनाओ|बताओ|खोलो)/i.exec(s);
  const ordinalRef = hasNewsContext
    ? /\b(?:read|open|tell\s+me\s+more\s+about)\s+(?:the\s+|number\s+|#)?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|one|two|three|four|five|[1-5])(?:\s+(?:one|news|article|story|headline))?[?.!\s]*$/i.exec(s)
    : null;
  const shortReadIt = hasNewsContext && /^(?:read\s+(?:it|that|this|more)|tell\s+me\s+more|full\s+story|read\s+the\s+rest|padho|ise\s+padho|aur\s+batao)[?.!\s]*$/i.test(s);

  if (!explicitNews && !ordinalRef && !shortReadIt) return null;
  let index = 1;
  if (ordinalRef && ordinalRef[1]) {
    index = ORDINALS[ordinalRef[1].toLowerCase()] || 1;
  } else if (explicitNews && explicitNews[3]) {
    index = Math.max(1, Math.min(10, Number(explicitNews[3]) || 1));
  } else {
    const numM = /#?\b([1-9])\b/.exec(s);
    if (numM) index = Number(numM[1]);
  }
  return { index, open: openOnly };
}

async function fetchTopNews({ topic = 'top', query = '', limit = 5, fetchImpl = fetch } = {}) {
  const feeds = query
    ? [{ name: 'Google News', site: 'https://news.google.com', url: 'https://news.google.com/rss/search?q=' + encodeURIComponent(query) + '&hl=en-IN&gl=IN&ceid=IN:en' }]
    : (TOPIC_FEEDS[topic] || TOPIC_FEEDS.top);

  const errors = [];
  for (const feed of feeds) {
    try {
      const res = await fetchSafeText(feed.url, { fetchImpl, timeoutMs: 9000, maxBytes: MAX_FEED_BYTES });
      const items = parseRssItems(res.text, { defaultSource: feed.name, defaultSite: feed.site, limit });
      if (items.length) {
        return { ok: true, topic, query, feedName: feed.name, feedSite: feed.site, items };
      }
      errors.push(feed.name + ': empty feed');
    } catch (e) {
      errors.push(feed.name + ': ' + String((e && e.message) || e));
    }
  }
  return { ok: false, topic, query, items: [], error: 'Could not fetch live news (' + errors.join('; ') + ').' };
}

async function readNewsArticle(item, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  if (!item || !item.url) return { ok: false, error: 'No news article URL to read.' };
  const isGNewsWrapper = /^https?:\/\/news\.google\.com\/rss\/articles\//i.test(item.url);
  let body = '';
  let finalUrl = item.url;
  let readMode = 'feed_summary';
  let fetchNote = '';

  if (!isGNewsWrapper) {
    try {
      const res = await fetchSafeText(item.url, { fetchImpl, timeoutMs, maxBytes: MAX_ARTICLE_BYTES });
      finalUrl = res.url;
      const extracted = extractArticleText(res.text, 3600);
      if (extracted && extracted.length >= 120) {
        body = extracted;
        readMode = 'full_article';
      } else {
        fetchNote = 'Full article body was not readable (paywall or dynamic page).';
      }
    } catch (e) {
      fetchNote = 'Could not load full article page (' + String((e && e.message) || e) + ').';
    }
  } else {
    fetchNote = 'Source link goes through Google News redirect; showing feed headline and publisher reference.';
  }

  if (!body) {
    body = item.snippet || item.title;
  }

  return {
    ok: true,
    title: item.title,
    source: item.source || 'News',
    sourceUrl: item.sourceUrl || '',
    url: finalUrl,
    publishedAt: item.publishedAt || '',
    readMode,
    fetchNote,
    body
  };
}

function formatHeadlinesReply(newsResult, label = 'top news') {
  if (!newsResult || !newsResult.ok || !newsResult.items.length) {
    return (newsResult && newsResult.error) || 'Could not fetch news right now.';
  }
  const lines = ['Here is the latest ' + label + ':'];
  for (const item of newsResult.items) {
    const src = item.source || 'News';
    lines.push(`${item.index}. ${item.title} [${src}]`);
  }
  lines.push('');
  lines.push('Say "read that news" or "read #2" and I will read the story and cite the source.');
  return lines.join('\n');
}

function formatArticleReply(article, llmSummary = '') {
  if (!article || !article.ok) return (article && article.error) || 'Could not read that article.';
  const site = article.url || article.sourceUrl || '';
  const head = article.title + ' (Source: ' + article.source + (site ? ', ' + site : '') + ')';
  if (llmSummary && llmSummary.trim()) {
    return `${head}\n\n${llmSummary.trim()}\n\nSource: ${article.source}${site ? ' (' + site + ')' : ''}`;
  }
  const note = article.readMode === 'feed_summary' && article.fetchNote ? `\n\nNote: ${article.fetchNote}` : '';
  return `${head}\n\n${article.body.slice(0, 1400)}${note}`;
}

module.exports = {
  TOPIC_FEEDS,
  decodeEntities,
  stripTags,
  isSafePublicUrl,
  parseRssItems,
  extractArticleText,
  parseNewsQuery,
  parseReadNewsRequest,
  fetchTopNews,
  readNewsArticle,
  formatHeadlinesReply,
  formatArticleReply
};
