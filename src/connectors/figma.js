'use strict';
// Layer 1 connector: Figma REST API (read/comments/export).
// Note: direct canvas mutations require a Figma Plugin API bridge [VERIFY];
// without a plugin, canvas edits automatically fall back to Layer 3 (vision + mouse).

const BASE = 'https://api.figma.com/v1';

function matches({ title, process: proc, app }) {
  return /figma/.test(title + ' ' + proc + ' ' + app);
}

function createFigmaClient({ token = '', baseUrl = BASE, fetchImpl = fetch } = {}) {
  const headers = () => ({ 'X-Figma-Token': token, 'Content-Type': 'application/json' });
  async function req(urlPath, opts = {}) {
    if (!token) return { ok: false, verify: true, error: 'Figma personal access token not configured [VERIFY]. Use Layer 3 canvas fallback.' };
    try {
      const res = await fetchImpl(baseUrl + urlPath, { ...opts, headers: { ...headers(), ...(opts.headers || {}) }, redirect: 'manual' });
      if (!res || !res.ok) return { ok: false, status: res && res.status, error: 'Figma API HTTP ' + (res && res.status) };
      return { ok: true, data: await res.json() };
    } catch (e) {
      return { ok: false, error: 'Figma API unreachable: ' + String((e && e.message) || e) };
    }
  }
  return {
    getFile: (key) => req(`/files/${encodeURIComponent(key)}`),
    getNodes: (key, ids) => req(`/files/${encodeURIComponent(key)}/nodes?ids=${encodeURIComponent((ids || []).join(','))}`),
    exportImages: (key, ids, format = 'png', scale = 2) => req(`/images/${encodeURIComponent(key)}?ids=${encodeURIComponent((ids || []).join(','))}&format=${encodeURIComponent(format)}&scale=${Number(scale) || 2}`),
    listComments: (key) => req(`/files/${encodeURIComponent(key)}/comments`),
    postComment: (key, message, nodeId) => req(`/files/${encodeURIComponent(key)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ message: String(message || ''), ...(nodeId ? { client_meta: { node_id: nodeId } } : {}) })
    }),
    getComponents: (key) => req(`/files/${encodeURIComponent(key)}/components`),
    getStyles: (key) => req(`/files/${encodeURIComponent(key)}/styles`),
    getVersions: (key) => req(`/files/${encodeURIComponent(key)}/versions`),
    getProjectFiles: (projectId) => req(`/projects/${encodeURIComponent(projectId)}/files`)
  };
}

const connector = {
  id: 'figma',
  name: 'Figma',
  order: 5,
  verifyNote: '[VERIFY] Requires Figma token for REST API reads/comments/exports. Canvas vector/frame edits require a Figma Plugin bridge or Layer 3 vision.',
  capabilities: ['get_file', 'get_nodes', 'export_images', 'list_comments', 'post_comment', 'get_components', 'get_styles', 'get_versions', 'get_project_files', 'edit_canvas'],
  matches,
  available: ({ env = process.env, config = {} } = {}) => !!(config.figmaToken || env.FIGMA_TOKEN),
  createClient: createFigmaClient,
  async execute(task, { env = process.env, config = {}, fetchImpl = fetch } = {}) {
    const client = createFigmaClient({ token: config.figmaToken || env.FIGMA_TOKEN || '', baseUrl: config.figmaBaseUrl || BASE, fetchImpl });
    const a = task.args || {};
    switch (task.action) {
      case 'get_file': return client.getFile(a.fileKey);
      case 'get_nodes': return client.getNodes(a.fileKey, a.nodeIds);
      case 'export_images': return client.exportImages(a.fileKey, a.nodeIds, a.format, a.scale);
      case 'list_comments': return client.listComments(a.fileKey);
      case 'post_comment': return client.postComment(a.fileKey, a.message, a.nodeId);
      case 'get_components': return client.getComponents(a.fileKey);
      case 'get_styles': return client.getStyles(a.fileKey);
      case 'get_versions': return client.getVersions(a.fileKey);
      case 'get_project_files': return client.getProjectFiles(a.projectId);
      case 'edit_canvas':
        return {
          ok: false,
          fallbackLayer: 3,
          verify: true,
          error: 'Direct Figma canvas edits require a Figma Plugin bridge [VERIFY]; switch to Layer 3 (screenshot + vision + mouse/keyboard).'
        };
      default: return { ok: false, error: 'Unsupported Figma action: ' + task.action };
    }
  }
};

module.exports = { connector, createFigmaClient };
