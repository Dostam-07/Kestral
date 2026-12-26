'use strict';
// Agent watch for the Perch. Listens on a loopback-only HTTP endpoint that
// official hook commands (Claude Code PreToolUse/PostToolUse/Notification/Stop,
// Codex notify) call. Approval requests are surfaced to the user with the full
// command and are never auto-approved; a timeout denies.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

function createAgentWatch({ perchStore, userData, onEvent, approvalTimeoutMs = 120000 }) {
  const dir = path.join(userData, 'perch');
  fs.mkdirSync(dir, { recursive: true });
  const tokenFile = path.join(dir, 'hook-token.txt');
  let token = '';
  try { token = fs.readFileSync(tokenFile, 'utf8').trim(); } catch { token = ''; }
  if (!token) { token = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(tokenFile, token, { mode: 0o600 }); }
  const pending = new Map();
  let server = null;
  let port = 0;

  function emit(ev) {
    if (onEvent) onEvent(ev);
  }

  function handleEvent(payload) {
    const tool = String(payload.tool || 'agent').slice(0, 40);
    const sessionId = String(payload.session_id || payload.sessionId || '').slice(0, 120);
    const kind = String(payload.kind || payload.event || 'status').slice(0, 40);
    const summary = String(payload.summary || payload.message || '').slice(0, 400);
    const command = String(payload.command || payload.tool_input && payload.tool_input.command || '').slice(0, 2000);
    const id = perchStore.addAgentEvent({ tool, sessionId, kind, summary, command, status: kind === 'approval' ? 'pending' : 'seen' });
    emit({ id, tool, sessionId, kind, summary, command, status: kind === 'approval' ? 'pending' : 'seen' });
    return id;
  }

  function createPending(payload) {
    const tool = String(payload.tool || 'agent').slice(0, 40);
    const sessionId = String(payload.session_id || '').slice(0, 120);
    const command = String(payload.command || '').slice(0, 2000);
    const summary = String(payload.summary || ('Permission request: ' + (payload.tool_name || 'tool'))).slice(0, 400);
    const id = perchStore.addAgentEvent({ tool, sessionId, kind: 'approval', summary, command, status: 'pending' });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        perchStore.setAgentEventStatus(id, 'denied');
        emit({ id, tool, sessionId, kind: 'approval', summary, command, status: 'denied', reason: 'timeout' });
        resolve({ decision: 'deny', reason: 'Approval timed out; denied by default.' });
      }, approvalTimeoutMs);
      if (timer.unref) timer.unref();
      pending.set(id, { resolve, timer, meta: { id, tool, sessionId, summary, command } });
      emit({ id, tool, sessionId, kind: 'approval', summary, command, status: 'pending' });
    });
  }

  function respond(id, allow) {
    const p = pending.get(Number(id));
    if (!p) return false;
    clearTimeout(p.timer);
    pending.delete(Number(id));
    const status = allow ? 'allowed' : 'denied';
    perchStore.setAgentEventStatus(Number(id), status);
    emit({ ...p.meta, status });
    p.resolve({ decision: allow ? 'allow' : 'deny' });
    return true;
  }

  function listPending() {
    return [...pending.values()].map((p) => p.meta);
  }

  function startServer() {
    if (server) return Promise.resolve(port);
    return new Promise((resolve) => {
      server = http.createServer((req, res) => {
        if (req.method !== 'POST' || req.url !== '/perch-agent-event') { res.writeHead(404); res.end(); return; }
        if (String(req.headers['x-perch-token'] || '') !== token) { res.writeHead(403); res.end('forbidden'); return; }
        let raw = '';
        req.on('data', (c) => { raw += c; if (raw.length > 20000) req.destroy(); });
        req.on('end', async () => {
          let payload = {};
          try { payload = JSON.parse(raw || '{}'); } catch { res.writeHead(400); res.end('bad json'); return; }
          const requiresApproval = payload.kind === 'approval' || payload.requires_approval === true;
          if (!requiresApproval) {
            handleEvent(payload);
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          const decision = await createPending(payload);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(decision));
        });
      });
      server.on('error', () => resolve(0));
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        try { fs.writeFileSync(path.join(dir, 'hook-port.txt'), String(port), { mode: 0o600 }); } catch { /* ignore */ }
        resolve(port);
      });
    });
  }

  function stop() {
    for (const [, p] of pending) { clearTimeout(p.timer); try { p.resolve({ decision: 'deny', reason: 'Kestrel is shutting down.' }); } catch { /* ignore */ } }
    pending.clear();
    if (server) { try { server.close(); } catch { /* ignore */ } server = null; }
  }

  function hookConfig() {
    const endpoint = 'http://127.0.0.1:' + (port || '<port from layout below>') + '/perch-agent-event';
    const hookClientPath = path.join(__dirname, 'perch-hook-client.js').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    const client = 'node "' + hookClientPath + '"';
    return {
      claude: {
        tool: 'Claude Code',
        official: true,
        configFile: '~/.claude/settings.json',
        snippet: {
          hooks: {
            PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: client + ' --tool claude --kind approval --endpoint ' + endpoint + ' --token-file "' + tokenFile + '"', timeout: 130 }] }],
            PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: client + ' --tool claude --kind tool --endpoint ' + endpoint + ' --token-file "' + tokenFile + '"' }] }],
            Notification: [{ matcher: '*', hooks: [{ type: 'command', command: client + ' --tool claude --kind notification --endpoint ' + endpoint + ' --token-file "' + tokenFile + '"' }] }],
            Stop: [{ matcher: '*', hooks: [{ type: 'command', command: client + ' --tool claude --kind stop --endpoint ' + endpoint + ' --token-file "' + tokenFile + '"' }] }]
          }
        }
      },
      codex: {
        tool: 'Codex',
        official: 'notify only (Codex notifications cover turn completion; tool-permission approval hooks are not available [VERIFY])',
        configFile: '~/.codex/config.toml',
        snippet: 'notify = ["' + client.replace(/"/g, '\\"') + '", "--tool", "codex", "--kind", "stop", "--endpoint", "' + endpoint + '", "--token-file", "' + tokenFile + '"]'
      }
    };
  }

  function rotateToken() {
    const next = crypto.randomBytes(32).toString('hex');
    const tmp = tokenFile + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, next, { mode: 0o600 });
    fs.renameSync(tmp, tokenFile);
    token = next;
    return { rotated: true, maskedHint: '...' + next.slice(-4), rotatedAt: new Date().toISOString() };
  }

  return {
    startServer, stop, respond, listPending, hookConfig, rotateToken,
    events: () => perchStore.listAgentEvents(100),
    recordBuildEvent: (payload) => handleEvent({ tool: 'build', ...payload })
  };
}

module.exports = { createAgentWatch };
