'use strict';
// Layer 1 connector: Google Docs REST API v1.
// Prefers reversible edits (returns backup snapshot before replace/delete).
// [VERIFY per Google Workspace account & OAuth scope]

const BASE = 'https://docs.googleapis.com/v1/documents';

function matches({ title, app }) {
  return /google\s*docs|\bdocs\b|\.docx/.test(title) || /docs|word|writer/.test(app);
}

function createDocsClient({ token = '', baseUrl = BASE, fetchImpl = fetch } = {}) {
  const headers = () => ({
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json'
  });

  async function req(urlPath, opts = {}) {
    if (!token) return { ok: false, verify: true, error: 'Google Docs OAuth token not configured [VERIFY]. Use Layer 2/3 fallback.' };
    try {
      const res = await fetchImpl(baseUrl + urlPath, { ...opts, headers: { ...headers(), ...(opts.headers || {}) }, redirect: 'manual' });
      if (!res || !res.ok) return { ok: false, status: res && res.status, error: 'Docs API HTTP ' + (res && res.status) };
      return { ok: true, data: await res.json() };
    } catch (e) {
      return { ok: false, error: 'Docs API unreachable: ' + String((e && e.message) || e) };
    }
  }

  return {
    getDocument: (id) => req(`/${encodeURIComponent(id)}`),
    createDocument: (title) => req('', { method: 'POST', body: JSON.stringify({ title }) }),
    batchUpdate: (id, requests) => req(`/${encodeURIComponent(id)}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) })
  };
}

const connector = {
  id: 'docs',
  name: 'Google Docs',
  order: 2,
  verifyNote: '[VERIFY] Requires Google OAuth token with documents scope for Layer 1 API; otherwise uses Layer 2/3.',
  capabilities: ['get_document', 'create_document', 'insert_text', 'append_text', 'replace_all', 'set_heading', 'create_bullets', 'insert_table', 'delete_range', 'style_text'],
  matches,
  available: ({ env = process.env, config = {} } = {}) => !!(config.googleDocsToken || env.GOOGLE_DOCS_TOKEN),
  createClient: createDocsClient,
  async execute(task, { env = process.env, config = {}, fetchImpl = fetch } = {}) {
    const client = createDocsClient({ token: config.googleDocsToken || env.GOOGLE_DOCS_TOKEN || '', baseUrl: config.docsBaseUrl || BASE, fetchImpl });
    const a = task.args || {};
    switch (task.action) {
      case 'get_document': return client.getDocument(a.documentId);
      case 'create_document': return client.createDocument(a.title || 'Untitled Draft Copy');
      case 'insert_text': return client.batchUpdate(a.documentId, [{ insertText: { location: { index: a.index || 1 }, text: String(a.text || '') } }]);
      case 'append_text': return client.batchUpdate(a.documentId, [{ insertText: { endOfSegmentLocation: {}, text: String(a.text || '') } }]);
      case 'replace_all': {
        const prev = await client.getDocument(a.documentId);
        const res = await client.batchUpdate(a.documentId, [{ replaceAllText: { containsText: { text: a.find, matchCase: !!a.matchCase }, replaceText: String(a.replace || '') } }]);
        return res.ok ? { ...res, reversibleBackup: prev.ok ? prev.data : null } : res;
      }
      case 'set_heading': return client.batchUpdate(a.documentId, [{ updateParagraphStyle: { range: { startIndex: a.startIndex || 1, endIndex: a.endIndex || 2 }, paragraphStyle: { namedStyleType: a.style || 'HEADING_1' }, fields: 'namedStyleType' } }]);
      case 'create_bullets': return client.batchUpdate(a.documentId, [{ createParagraphBullets: { range: { startIndex: a.startIndex || 1, endIndex: a.endIndex || 2 }, bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE' } }]);
      case 'insert_table': return client.batchUpdate(a.documentId, [{ insertTable: { rows: a.rows || 2, columns: a.columns || 2, location: { index: a.index || 1 } } }]);
      case 'delete_range': {
        const prev = await client.getDocument(a.documentId);
        const res = await client.batchUpdate(a.documentId, [{ deleteContentRange: { range: { startIndex: a.startIndex, endIndex: a.endIndex } } }]);
        return res.ok ? { ...res, reversibleBackup: prev.ok ? prev.data : null } : res;
      }
      case 'style_text': return client.batchUpdate(a.documentId, [{ updateTextStyle: { range: { startIndex: a.startIndex || 1, endIndex: a.endIndex || 2 }, textStyle: { bold: !!a.bold, italic: !!a.italic }, fields: 'bold,italic' } }]);
      default: return { ok: false, error: 'Unsupported Docs action: ' + task.action };
    }
  }
};

module.exports = { connector, createDocsClient };
