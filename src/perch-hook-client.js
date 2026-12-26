#!/usr/bin/env node
'use strict';
// Hook relay invoked by official agent hooks (Claude Code / Codex notify).
// Reads hook JSON from stdin and forwards it to the local Perch listener.
// For approval requests, exits 0 to allow and 2 to block (Claude Code contract).
const fs = require('fs');
const http = require('http');

function arg(name, fallback = '') {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

(async () => {
  const tool = arg('tool', 'agent');
  const kind = arg('kind', 'status');
  const endpoint = arg('endpoint', '');
  const tokenFile = arg('token-file', '');
  if (!endpoint) process.exit(0);
  let stdin = '';
  try { stdin = fs.readFileSync(0, 'utf8'); } catch { stdin = ''; }
  let hook = {};
  try { hook = JSON.parse(stdin || '{}'); } catch { hook = {}; }
  let token = '';
  try { token = fs.readFileSync(tokenFile, 'utf8').trim(); } catch { token = ''; }
  const command = (hook.tool_input && (hook.tool_input.command || hook.tool_input.cmd)) || hook.command || '';
  const payload = {
    tool,
    kind,
    session_id: hook.session_id || hook.sessionId || '',
    summary: hook.message || (hook.tool_name ? hook.tool_name + (command ? ': ' + command.slice(0, 160) : '') : kind),
    command: String(command || ''),
    requires_approval: kind === 'approval',
    hook_event_name: hook.hook_event_name || ''
  };
  const url = new URL(endpoint);
  const body = JSON.stringify(payload);
  const req = http.request({
    hostname: url.hostname, port: url.port, path: url.pathname, method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-perch-token': token },
    timeout: 125000
  }, (res) => {
    let data = '';
    res.on('data', (c) => { data += c; });
    res.on('end', () => {
      if (kind !== 'approval') process.exit(0);
      let decision = 'deny';
      try { decision = JSON.parse(data || '{}').decision || 'deny'; } catch { decision = 'deny'; }
      process.exit(decision === 'allow' ? 0 : 2);
    });
  });
  req.on('error', () => {
    // If the Perch is not reachable, deny approval rather than silently allowing.
    process.exit(kind === 'approval' ? 2 : 0);
  });
  req.on('timeout', () => { req.destroy(); process.exit(kind === 'approval' ? 2 : 0); });
  req.write(body);
  req.end();
})();
