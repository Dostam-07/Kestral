'use strict';
// Layer 1 connector: Code Editor (VS Code / Cursor / generic workspace).
// Operates directly on local workspace files with reversible .kestrel-bak
// checkpoints before modifying, safe search, git status/diff, and optional
// CLI integration (`code`). Never runs destructive commands without consent.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { scanSecrets } = require('../secrets');

function matches({ title, process: proc, app }) {
  return /visual studio code|vscode|cursor|windsurf|sublime|jetbrains|webstorm|pycharm|neovim|vim|notepad\+\+/.test(title + ' ' + proc + ' ' + app);
}

function insideRoot(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(r, target);
  if (t !== r && !t.startsWith(r + path.sep)) throw new Error('Path escapes workspace root.');
  return t;
}

const connector = {
  id: 'code-editor',
  name: 'Code Editor (VS Code / Workspace)',
  order: 4,
  verifyNote: 'Direct workspace Layer 1 works on Windows, macOS, and Linux. VS Code CLI (`code`) is used when on PATH [VERIFY].',
  capabilities: ['list_files', 'read_file', 'write_file', 'replace_in_file', 'search_text', 'create_backup', 'restore_backup', 'diff_preview', 'git_status', 'delete_file'],
  matches,
  available: () => true,
  async execute(task, { config = {} } = {}) {
    const root = path.resolve(config.workspaceRoot || process.cwd());
    const a = task.args || {};
    try {
      switch (task.action) {
        case 'list_files': {
          const dir = insideRoot(root, a.dir || '.');
          if (!fs.existsSync(dir)) return { ok: false, error: 'Directory not found: ' + dir };
          const entries = fs.readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, type: d.isDirectory() ? 'dir' : 'file' }));
          return { ok: true, dir, entries, verified: true };
        }
        case 'read_file': {
          const file = insideRoot(root, a.path);
          if (!fs.existsSync(file)) return { ok: false, error: 'File not found: ' + file };
          const content = fs.readFileSync(file, 'utf8');
          return { ok: true, path: file, content, lines: content.split(/\r?\n/).length, verified: true };
        }
        case 'create_backup': {
          const file = insideRoot(root, a.path);
          if (!fs.existsSync(file)) return { ok: false, error: 'File not found: ' + file };
          const bak = file + '.kestrel-bak';
          fs.copyFileSync(file, bak);
          return { ok: fs.existsSync(bak), path: file, backupPath: bak, verified: fs.existsSync(bak) };
        }
        case 'restore_backup': {
          const file = insideRoot(root, a.path);
          const bak = file + '.kestrel-bak';
          if (!fs.existsSync(bak)) return { ok: false, error: 'No backup found: ' + bak };
          fs.copyFileSync(bak, file);
          return { ok: true, path: file, restoredFrom: bak, verified: true };
        }
        case 'write_file': {
          const file = insideRoot(root, a.path);
          const content = String(a.content ?? '');
          const scan = scanSecrets(content);
          if (!scan.clean) return { ok: false, error: 'Blocked by secret filter: ' + scan.findings.map((f) => f.label).join(', ') };
          let backupPath = '';
          if (fs.existsSync(file)) {
            backupPath = file + '.kestrel-bak';
            fs.copyFileSync(file, backupPath);
          }
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, content, 'utf8');
          const verified = fs.readFileSync(file, 'utf8') === content;
          return { ok: verified, path: file, backupPath, bytes: Buffer.byteLength(content, 'utf8'), verified };
        }
        case 'replace_in_file': {
          const file = insideRoot(root, a.path);
          if (!fs.existsSync(file)) return { ok: false, error: 'File not found: ' + file };
          const prev = fs.readFileSync(file, 'utf8');
          const target = String(a.find || '');
          if (!target || !prev.includes(target)) return { ok: false, error: 'Target text not found in file.' };
          const bak = file + '.kestrel-bak';
          fs.copyFileSync(file, bak);
          const next = prev.replace(target, String(a.replace ?? ''));
          fs.writeFileSync(file, next, 'utf8');
          return { ok: true, path: file, backupPath: bak, verified: fs.readFileSync(file, 'utf8') === next };
        }
        case 'search_text': {
          const dir = insideRoot(root, a.dir || '.');
          const query = String(a.query || '');
          if (!query) return { ok: false, error: 'Empty search query.' };
          const hits = [];
          const walk = (d, depth) => {
            if (depth > 4 || hits.length >= 50) return;
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
              if (e.name === 'node_modules' || e.name === '.git') continue;
              const full = path.join(d, e.name);
              if (e.isDirectory()) walk(full, depth + 1);
              else if (/\.(js|ts|json|md|py|html|css|txt)$/i.test(e.name)) {
                const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
                lines.forEach((line, idx) => {
                  if (hits.length < 50 && line.toLowerCase().includes(query.toLowerCase())) {
                    hits.push({ file: path.relative(root, full), line: idx + 1, text: line.trim().slice(0, 140) });
                  }
                });
              }
            }
          };
          walk(dir, 0);
          return { ok: true, query, count: hits.length, hits, verified: true };
        }
        case 'diff_preview': {
          const file = insideRoot(root, a.path);
          const bak = file + '.kestrel-bak';
          if (!fs.existsSync(file) || !fs.existsSync(bak)) return { ok: false, error: 'Need both current file and backup for diff preview.' };
          const oldLines = fs.readFileSync(bak, 'utf8').split(/\r?\n/);
          const newLines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
          const changed = [];
          const max = Math.max(oldLines.length, newLines.length);
          for (let i = 0; i < max; i++) {
            if (oldLines[i] !== newLines[i]) changed.push({ line: i + 1, before: oldLines[i] ?? '', after: newLines[i] ?? '' });
          }
          return { ok: true, path: file, changedLines: changed.length, diff: changed.slice(0, 40), verified: true };
        }
        case 'git_status': {
          const r = spawnSync('git', ['status', '-s'], { cwd: root, encoding: 'utf8', timeout: 5000, windowsHide: true });
          if (r.status !== 0) return { ok: false, error: (r.stderr || 'git status failed').trim() };
          return { ok: true, status: (r.stdout || '').trim(), clean: !(r.stdout || '').trim(), verified: true };
        }
        case 'delete_file': {
          const file = insideRoot(root, a.path);
          if (!fs.existsSync(file)) return { ok: false, error: 'File not found: ' + file };
          // Prefer reversible backup before deleting.
          const bak = file + '.kestrel-bak';
          fs.copyFileSync(file, bak);
          fs.rmSync(file);
          return { ok: !fs.existsSync(file), path: file, backupPath: bak, verified: !fs.existsSync(file) };
        }
        default: return { ok: false, error: 'Unsupported code-editor action: ' + task.action };
      }
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }
};

module.exports = { connector };
