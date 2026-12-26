'use strict';
// Layer 1 connector: Browser (Chrome / Edge / Firefox).
// Uses local CDP (Chrome DevTools Protocol) endpoint when user launches browser
// with remote debugging enabled [VERIFY port 9222]; falls back to safe URL
// opening + Layers 2/3 otherwise.

const DEFAULT_CDP = 'http://127.0.0.1:9222';

function matches({ title, process: proc, app }) {
  return /chrome|msedge|edge|firefox|brave|safari|opera|chromium/.test(proc + ' ' + app)
    || / - google chrome| - microsoft edge| - mozilla firefox/.test(title);
}

async function fetchJson(url, { fetchImpl = fetch, method = 'GET', timeoutMs = 4000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  if (t.unref) t.unref();
  try {
    const res = await fetchImpl(url, { method, signal: ctrl.signal, redirect: 'manual' });
    if (!res || !res.ok) return { ok: false, status: res && res.status, error: 'HTTP ' + (res && res.status) };
    const text = await res.text();
    try { return { ok: true, data: JSON.parse(text) }; } catch { return { ok: true, data: text }; }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    clearTimeout(t);
  }
}

const connector = {
  id: 'browser',
  name: 'Browser (Chrome / Edge / Firefox)',
  order: 3,
  verifyNote: '[VERIFY] CDP tab actions require browser started with --remote-debugging-port=9222; open_url & search work on all OSes.',
  capabilities: ['list_tabs', 'open_url', 'new_tab', 'close_tab', 'activate_tab', 'search_web', 'fetch_page_title', 'check_status', 'validate_url', 'cdp_version'],
  matches,
  available: () => true, // URL validation/opening & fetch always available; CDP checked dynamically.
  async execute(task, { config = {}, fetchImpl = fetch, openUrl = null } = {}) {
    const cdp = String(config.cdpUrl || DEFAULT_CDP).replace(/\/$/, '');
    const a = task.args || {};
    switch (task.action) {
      case 'validate_url': {
        const u = String(a.url || '').trim();
        const ok = /^https?:\/\/[^\s]+$/i.test(u);
        return ok ? { ok: true, url: u, scheme: u.split(':')[0].toLowerCase() } : { ok: false, error: 'Only http/https URLs are permitted.' };
      }
      case 'open_url': {
        const u = String(a.url || '').trim();
        if (!/^https?:\/\/[^\s]+$/i.test(u)) return { ok: false, error: 'Refused unsafe URL scheme.' };
        if (openUrl) { await openUrl(u); return { ok: true, url: u, verified: true }; }
        return { ok: false, error: 'Browser opener not attached.' };
      }
      case 'search_web': {
        const q = String(a.query || '').trim();
        if (!q) return { ok: false, error: 'Empty search query.' };
        const url = 'https://www.google.com/search?q=' + encodeURIComponent(q);
        if (openUrl) { await openUrl(url); return { ok: true, query: q, url, verified: true }; }
        return { ok: true, query: q, url, verified: false };
      }
      case 'cdp_version': return fetchJson(cdp + '/json/version', { fetchImpl });
      case 'list_tabs': return fetchJson(cdp + '/json/list', { fetchImpl });
      case 'new_tab': {
        const u = String(a.url || 'about:blank');
        if (u !== 'about:blank' && !/^https?:\/\//i.test(u)) return { ok: false, error: 'Unsafe URL.' };
        return fetchJson(cdp + '/json/new?' + encodeURIComponent(u), { fetchImpl, method: 'PUT' });
      }
      case 'activate_tab': return fetchJson(cdp + '/json/activate/' + encodeURIComponent(String(a.targetId || '')), { fetchImpl });
      case 'close_tab': return fetchJson(cdp + '/json/close/' + encodeURIComponent(String(a.targetId || '')), { fetchImpl });
      case 'fetch_page_title': {
        const u = String(a.url || '').trim();
        if (!/^https?:\/\//i.test(u)) return { ok: false, error: 'Only http/https URLs allowed.' };
        try {
          const res = await fetchImpl(u, { redirect: 'manual' });
          if (!res || !res.ok) return { ok: false, error: 'HTTP ' + (res && res.status) };
          const html = await res.text();
          const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
          return { ok: true, url: u, title: m ? m[1].replace(/\s+/g, ' ').trim() : '', status: res.status };
        } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
      }
      case 'check_status': {
        const u = String(a.url || '').trim();
        if (!/^https?:\/\//i.test(u)) return { ok: false, error: 'Only http/https URLs allowed.' };
        try {
          const res = await fetchImpl(u, { redirect: 'manual' });
          return { ok: !!(res && res.ok), status: res && res.status, url: u };
        } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
      }
      default: return { ok: false, error: 'Unsupported browser action: ' + task.action };
    }
  }
};

module.exports = { connector };
