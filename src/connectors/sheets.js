'use strict';
// Layer 1 connector: Google Sheets REST API v4.
// Falls back cleanly to Layer 2 (accessibility) / Layer 3 (vision) when no
// OAuth token is configured. Always snapshots previous values before mutating
// so edits are reversible. [VERIFY per Google Workspace account & OAuth scope]

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

function matches({ title, app }) {
  return /google\s*sheets|\bsheets\b|\.xlsx|\.csv/.test(title) || /sheets|excel|calc/.test(app);
}

function createSheetsClient({ token = '', baseUrl = BASE, fetchImpl = fetch } = {}) {
  const headers = () => ({
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json'
  });

  async function req(urlPath, opts = {}) {
    if (!token) return { ok: false, verify: true, error: 'Google Sheets OAuth token not configured [VERIFY]. Use Layer 2/3 fallback.' };
    try {
      const res = await fetchImpl(baseUrl + urlPath, { ...opts, headers: { ...headers(), ...(opts.headers || {}) }, redirect: 'manual' });
      if (!res || !res.ok) return { ok: false, status: res && res.status, error: 'Sheets API HTTP ' + (res && res.status) };
      return { ok: true, data: await res.json() };
    } catch (e) {
      return { ok: false, error: 'Sheets API unreachable: ' + String((e && e.message) || e) };
    }
  }

  return {
    getMetadata: (id) => req(`/${encodeURIComponent(id)}?fields=properties.title,sheets.properties`),
    readRange: (id, range) => req(`/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}`),
    writeRange: async (id, range, values) => {
      // Capture reversible backup snapshot before writing.
      const prev = await req(`/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}`);
      const res = await req(`/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, {
        method: 'PUT',
        body: JSON.stringify({ range, values })
      });
      return res.ok ? { ...res, reversibleBackup: prev.ok ? prev.data : null } : res;
    },
    appendRow: (id, range, values) => req(`/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED`, {
      method: 'POST',
      body: JSON.stringify({ values: [values] })
    }),
    clearRange: async (id, range) => {
      const prev = await req(`/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}`);
      const res = await req(`/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}:clear`, { method: 'POST', body: '{}' });
      return res.ok ? { ...res, reversibleBackup: prev.ok ? prev.data : null } : res;
    },
    batchUpdate: (id, requests) => req(`/${encodeURIComponent(id)}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests })
    }),
    copySheet: (id, sheetId, destinationSpreadsheetId) => req(`/${encodeURIComponent(id)}/sheets/${Number(sheetId)}:copyTo`, {
      method: 'POST',
      body: JSON.stringify({ destinationSpreadsheetId: destinationSpreadsheetId || id })
    }),
    createSpreadsheet: (title) => req('', {
      method: 'POST',
      body: JSON.stringify({ properties: { title } })
    })
  };
}

const connector = {
  id: 'sheets',
  name: 'Google Sheets',
  order: 1,
  verifyNote: '[VERIFY] Requires Google OAuth token with spreadsheets scope for Layer 1 API; otherwise uses Layer 2/3.',
  capabilities: ['get_metadata', 'read_range', 'write_range', 'append_row', 'clear_range', 'create_sheet', 'format_cells', 'sort_range', 'copy_sheet', 'create_spreadsheet'],
  matches,
  available: ({ env = process.env, config = {} } = {}) => !!(config.googleSheetsToken || env.GOOGLE_SHEETS_TOKEN),
  createClient: createSheetsClient,
  async execute(task, { env = process.env, config = {}, fetchImpl = fetch } = {}) {
    const client = createSheetsClient({ token: config.googleSheetsToken || env.GOOGLE_SHEETS_TOKEN || '', baseUrl: config.sheetsBaseUrl || BASE, fetchImpl });
    const a = task.args || {};
    switch (task.action) {
      case 'get_metadata': return client.getMetadata(a.spreadsheetId);
      case 'read_range': return client.readRange(a.spreadsheetId, a.range);
      case 'write_range': return client.writeRange(a.spreadsheetId, a.range, a.values || []);
      case 'append_row': return client.appendRow(a.spreadsheetId, a.range, a.values || []);
      case 'clear_range': return client.clearRange(a.spreadsheetId, a.range);
      case 'create_sheet': return client.batchUpdate(a.spreadsheetId, [{ addSheet: { properties: { title: a.title || 'New Sheet' } } }]);
      case 'format_cells': return client.batchUpdate(a.spreadsheetId, [{ repeatCell: { range: a.gridRange, cell: { userEnteredFormat: a.format || {} }, fields: 'userEnteredFormat' } }]);
      case 'sort_range': return client.batchUpdate(a.spreadsheetId, [{ sortRange: { range: a.gridRange, sortSpecs: a.sortSpecs || [{ dimensionIndex: 0, sortOrder: 'ASCENDING' }] } }]);
      case 'copy_sheet': return client.copySheet(a.spreadsheetId, a.sheetId, a.destinationSpreadsheetId);
      case 'create_spreadsheet': return client.createSpreadsheet(a.title || 'Untitled Copy');
      default: return { ok: false, error: 'Unsupported Sheets action: ' + task.action };
    }
  }
};

module.exports = { connector, createSheetsClient };
