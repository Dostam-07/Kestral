'use strict';
// Safe cross-platform mouse/keyboard automation ("hands").
// Mandatory safety rails enforced on EVERY operation:
//   1. Kill switch (aborts immediately and terminates any active child process).
//   2. Secret filter (refuses typing/copying credentials, keys, tokens, cards).
//   3. Password-field refusal (refuses typing/pasting/clicking into password inputs).
//   4. Per-action interactive consent (no blanket bypass checkbox).
//   5. Focus & idle check for slow typing.
const path = require('path');
const { spawn } = require('child_process');
const { createPlatformAdapter } = require('./platform');
const { needsApproval } = require('./consent');
const { scanSecrets } = require('./secrets');
const { fieldIdentity, isPasswordElement } = require('./sensitive');

const ALLOWED_OPS = new Set([
  'keys.chord', 'keys.text', 'keys.slow', 'keys.press', 'keys.copy',
  'mouse.click', 'mouse.move', 'mouse.scroll', 'mouse.drag', 'win.focus'
]);

const TEXT_OPS = new Set(['keys.text', 'keys.slow', 'keys.copy']);
const PASSWORD_SENSITIVE_OPS = new Set(['keys.text', 'keys.slow', 'keys.copy', 'keys.press', 'keys.chord', 'mouse.click']);

function validateOp(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Automation operation must be an object.' };
  const op = String(raw.op || '');
  if (!ALLOWED_OPS.has(op)) return { ok: false, error: 'Disallowed automation operation: ' + op };
  if (op === 'keys.text' || op === 'keys.slow' || op === 'keys.copy') {
    if (typeof raw.text !== 'string' || !raw.text.length) return { ok: false, error: op + ' requires non-empty text.' };
    if (raw.text.length > 4000) return { ok: false, error: op + ' text exceeds 4000 characters.' };
  }
  if (op === 'keys.press' && (typeof raw.key !== 'string' || !/^[a-z0-9]{1,12}$/i.test(raw.key))) {
    return { ok: false, error: 'Invalid key name.' };
  }
  if (op === 'keys.chord') {
    if (!Array.isArray(raw.keys) || !raw.keys.length || raw.keys.length > 4) return { ok: false, error: 'keys.chord requires 1-4 keys.' };
    if (!raw.keys.every((k) => typeof k === 'string' && /^[a-z0-9]{1,12}$/i.test(k))) return { ok: false, error: 'Invalid chord key.' };
  }
  if (op === 'mouse.move' || op === 'mouse.click') {
    if (!Number.isFinite(Number(raw.x)) || !Number.isFinite(Number(raw.y))) return { ok: false, error: op + ' requires numeric x, y.' };
  }
  if (op === 'mouse.drag') {
    for (const f of ['fromX', 'fromY', 'toX', 'toY']) {
      if (!Number.isFinite(Number(raw[f]))) return { ok: false, error: 'mouse.drag requires numeric ' + f };
    }
  }
  if (op === 'mouse.scroll' && !Number.isFinite(Number(raw.deltaY))) {
    return { ok: false, error: 'mouse.scroll requires numeric deltaY.' };
  }
  if (op === 'win.focus' && !Number.isFinite(Number(raw.hwnd))) {
    return { ok: false, error: 'win.focus requires numeric hwnd.' };
  }
  return { ok: true, op: { ...raw, op } };
}

function summarizeOp(op) {
  switch (op.op) {
    case 'keys.text': return 'Type text (' + op.text.length + ' chars)';
    case 'keys.slow': return 'Slow-type text (' + op.text.length + ' chars)';
    case 'keys.copy': return 'Copy to clipboard (' + op.text.length + ' chars)';
    case 'keys.press': return 'Press key: ' + op.key;
    case 'keys.chord': return 'Press shortcut: ' + op.keys.join('+');
    case 'mouse.move': return 'Move pointer to (' + Math.round(op.x) + ', ' + Math.round(op.y) + ')';
    case 'mouse.click': return (op.double ? 'Double-click ' : 'Click ') + (op.target ? ('"' + String(op.target).slice(0, 80) + '"') : ((op.button || 'left') + ' at (' + Math.round(op.x) + ', ' + Math.round(op.y) + ')'));
    case 'mouse.scroll': return 'Scroll ' + (op.deltaY > 0 ? 'up' : 'down') + ' (' + op.deltaY + ')';
    case 'mouse.drag': return 'Drag from (' + Math.round(op.fromX) + ',' + Math.round(op.fromY) + ') to (' + Math.round(op.toX) + ',' + Math.round(op.toY) + ')';
    case 'win.focus': return 'Focus window handle ' + op.hwnd;
    default: return op.op;
  }
}

function isPasteChord(op) {
  if (op.op !== 'keys.chord' || !Array.isArray(op.keys)) return false;
  const lower = op.keys.map((k) => k.toLowerCase());
  return lower.includes('v') && (lower.includes('ctrl') || lower.includes('control') || lower.includes('cmd') || lower.includes('meta'));
}

function createHands({
  platform = process.platform,
  adapter = createPlatformAdapter({ platform }),
  consent = null,
  clipboardWrite = null,
  spawnImpl = spawn,
  scriptsDir = __dirname,
  env = process.env,
  independentCursor = () => false,
  showCursor = null,
  actionSpeed = () => 'balanced',
  idleGuardMs = 500,
  strictPasswordCheck = false,
  onLockChange = () => {},
  onLog = () => {}
} = {}) {
  let killed = false;
  const activeChildren = new Set();
  let killCount = 0;

  function kill(reason = 'kill_switch') {
    const wasKilled = killed;
    if (reason !== 'stop_command') killed = true;
    killCount++;
    for (const child of activeChildren) {
      try { child.kill(); } catch { /* gone */ }
    }
    activeChildren.clear();
    if (consent && typeof consent.cancelAll === 'function') {
      consent.cancelAll(reason);
    }
    if (killed !== wasKilled) onLockChange(killed);
    onLog({ event: 'kill', reason, at: Date.now() });
    return { ok: true, killed, reason };
  }

  function resetKillSwitch() {
    killed = false;
    onLockChange(false);
    return { ok: true, killed: false };
  }

  function runChild(exe, args, { input = null, timeoutMs = 15000 } = {}) {
    return new Promise((resolve) => {
      if (killed) return resolve({ ok: false, refused: true, reason: 'kill_switch', error: 'Stopped by kill switch.' });
      let child;
      try {
        child = spawnImpl(exe, args, { windowsHide: true, stdio: [input !== null ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
      } catch (e) {
        return resolve({ ok: false, error: 'Automation failed to start: ' + e.message });
      }
      const startedAtGeneration = killCount;
      activeChildren.add(child);
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* gone */ } }, timeoutMs);
      if (timer.unref) timer.unref();
      if (child.stdout) child.stdout.on('data', (d) => { stdout += d; });
      if (child.stderr) child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', (e) => {
        clearTimeout(timer);
        activeChildren.delete(child);
        resolve({ ok: false, error: e.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        activeChildren.delete(child);
        if (killed || startedAtGeneration !== killCount) return resolve({ ok: false, refused: true, reason: 'kill_switch', error: 'Interrupted by kill switch.' });
        if (timedOut) return resolve({ ok: false, error: 'Automation timed out.' });
        const line = String(stdout).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
        if (line) {
          try { return resolve(JSON.parse(line)); } catch { /* fall through */ }
        }
        if (code === 0) return resolve({ ok: true });
        resolve({ ok: false, error: (stderr || ('exit ' + code)).trim().slice(0, 240) });
      });
      if (input !== null && child.stdin) {
        try { child.stdin.end(input, 'utf8'); } catch { /* closed */ }
      }
    });
  }

  async function runPlatformOp(op) {
    if (op.op === 'keys.copy' && clipboardWrite) {
      await clipboardWrite(op.text);
      return { ok: true, op: op.op };
    }
    if (platform === 'win32') {
      const exe = env.KESTREL_POWERSHELL || 'powershell.exe';
      const script = path.join(scriptsDir, 'hands_win.ps1').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
      return runChild(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
        input: JSON.stringify(op),
        timeoutMs: op.op === 'keys.slow' ? 45000 : 12000
      });
    }
    if (platform === 'darwin') {
      let jxa;
      if (op.op === 'keys.text' || op.op === 'keys.slow') {
        jxa = 'Application("System Events").keystroke(' + JSON.stringify(op.text) + '); JSON.stringify({ok:true,op:' + JSON.stringify(op.op) + '});';
      } else if (op.op === 'keys.press') {
        const keyMap = { enter: 36, return: 36, tab: 48, esc: 53, escape: 53, space: 49, backspace: 51, left: 123, right: 124, down: 125, up: 126 };
        const kc = keyMap[op.key.toLowerCase()];
        jxa = kc !== undefined
          ? 'Application("System Events").keyCode(' + kc + '); JSON.stringify({ok:true,op:"keys.press"});'
          : 'Application("System Events").keystroke(' + JSON.stringify(op.key) + '); JSON.stringify({ok:true,op:"keys.press"});';
      } else if (op.op === 'keys.chord') {
        const mods = [];
        let main = '';
        for (const k of op.keys) {
          const lk = k.toLowerCase();
          if (lk === 'cmd' || lk === 'meta') mods.push('command down');
          else if (lk === 'ctrl' || lk === 'control') mods.push('control down');
          else if (lk === 'alt' || lk === 'option') mods.push('option down');
          else if (lk === 'shift') mods.push('shift down');
          else main = lk;
        }
        // Named keys (enter, tab, esc ...) have no keystroke character: press them
        // by virtual key code, with the modifiers held, or "enter" would be typed.
        const chordKeyCodes = { enter: 36, return: 36, tab: 48, esc: 53, escape: 53, space: 49, backspace: 51, delete: 117, left: 123, right: 124, down: 125, up: 126 };
        const kc = chordKeyCodes[String(main).toLowerCase()];
        jxa = kc !== undefined
          ? 'Application("System Events").keyCode(' + kc + ', {using:' + JSON.stringify(mods) + '}); JSON.stringify({ok:true,op:"keys.chord"});'
          : 'Application("System Events").keystroke(' + JSON.stringify(main) + ', {using:' + JSON.stringify(mods) + '}); JSON.stringify({ok:true,op:"keys.chord"});';
      } else {
        return { ok: false, refused: true, error: 'Pointer/window op requires a macOS Accessibility helper: ' + op.op };
      }
      const r = await runChild('osascript', ['-l', 'JavaScript', '-e', jxa], { timeoutMs: 12000 });
      if (!r.ok && /not allowed|assistive|accessibility/i.test(r.error || '')) {
        return { ok: false, refused: true, reason: 'permission_denied', error: 'macOS Accessibility permission denied. Grant it in System Settings > Privacy & Security > Accessibility.' };
      }
      return r;
    }
    // Linux X11
    if (adapter.isWayland) {
      return { ok: false, refused: true, reason: 'wayland_unsupported', error: 'Mouse/keyboard automation is blocked on Wayland without a compositor portal.' };
    }
    if (!adapter.findBin('xdotool')) {
      return { ok: false, refused: true, reason: 'tool_missing', error: 'Install xdotool to enable automation on Linux (X11).' };
    }
    let args;
    switch (op.op) {
      case 'mouse.move': args = ['mousemove', String(Math.round(op.x)), String(Math.round(op.y))]; break;
      case 'mouse.click': {
        const btn = op.button === 'right' ? '3' : op.button === 'middle' ? '2' : '1';
        args = ['mousemove', String(Math.round(op.x)), String(Math.round(op.y)), 'click', ...(op.double ? ['--repeat', '2'] : []), btn];
        break;
      }
      case 'mouse.scroll': args = ['click', op.deltaY > 0 ? '4' : '5']; break;
      case 'keys.text': args = ['type', '--clearmodifiers', '--', op.text]; break;
      case 'keys.slow': args = ['type', '--delay', String(Math.max(5, Math.min(120, Number(op.delayMs) || 18))), '--clearmodifiers', '--', op.text]; break;
      case 'keys.press': args = ['key', op.key]; break;
      case 'keys.chord': args = ['key', op.keys.join('+')]; break;
      case 'win.focus': args = ['windowactivate', String(op.hwnd)]; break;
      default: return { ok: false, refused: true, error: 'Unsupported Linux op: ' + op.op };
    }
    return runChild('xdotool', args, { timeoutMs: 12000 });
  }

  async function execute(rawOp, { targetElement = null, target = '', targetWindowTitle = '', targetHwnd = 0, targetField = '', signal = null, checkIdle = true, preApproved = false } = {}) {
    if (killed || (signal && signal.aborted)) {
      return { ok: false, refused: true, reason: 'kill_switch', error: 'Action refused: kill switch is active.' };
    }
    const generation = killCount;
    const v = validateOp(rawOp);
    if (!v.ok) return { ok: false, refused: true, reason: 'invalid_op', error: v.error };
    const op = v.op;
    // These fields are derived from the live accessibility tree only.
    delete op.invokeId;
    delete op.invokeType;
    const strict = platform === 'win32' && independentCursor();
    op.independent = strict;
    const unsupported = () => ({ok:false,refused:true,reason:'independent_cursor',
      error:'Independent cursor cannot do that here. Your pointer stayed in place.'});
    if (strict && ['mouse.scroll','mouse.drag'].includes(op.op)) return unsupported();

    // Pace input before validation of live focus. Never delay an approved send.
    if (!preApproved && /^(?:mouse\.click|keys\.(?:press|chord|text|slow))$/.test(op.op)) {
      const speed=actionSpeed();
      const delay=speed==='deliberate'?450:speed==='fast'?0:100;
      if (op.op==='keys.slow' && !op.delayMs) op.delayMs=speed==='deliberate'?45:speed==='fast'?6:18;
      if(delay) await require('node:timers/promises').setTimeout(delay);
      if (generation!==killCount || killed || signal?.aborted) return {ok:false,refused:true,reason:'kill_switch',error:'Stopped.'};
    }

    // 1) Secret filter on all text-bearing operations.
    if (TEXT_OPS.has(op.op)) {
      const scan = scanSecrets(op.text);
      if (!scan.clean) {
        const labels = scan.findings.map((f) => f.label).join(', ');
        onLog({ event: 'refused', reason: 'secret_detected', op: op.op, labels });
        return { ok: false, refused: true, reason: 'secret_detected', findings: scan.findings, error: 'Blocked by secret filter: detected ' + labels + '.' };
      }
    }

    // 2) Password-field refusal (target hint AND live focused element probe).
    let unverifiableFocus = false;
    if (PASSWORD_SENSITIVE_OPS.has(op.op) && (op.op !== 'keys.chord' || isPasteChord(op))) {
      if (targetElement && isPasswordElement(targetElement)) {
        onLog({ event: 'refused', reason: 'password_field', op: op.op });
        return { ok: false, refused: true, reason: 'password_field', error: 'Refused: will not type, paste, or click inside a password field.' };
      }
      if (op.op === 'keys.text' || op.op === 'keys.slow' || isPasteChord(op)) {
        const focused = await adapter.getFocusedControl();
        if (targetField && (!focused?.ok || focused.runtimeId !== targetField)) {
          return {ok:false,refused:true,reason:'focus_lost',error:'The dictation field changed. Nothing typed.'};
        }
        if (targetField) op.expectedField = targetField;
        if (focused && focused.ok && isPasswordElement(focused)) {
          onLog({ event: 'refused', reason: 'password_field', op: op.op });
          return { ok: false, refused: true, reason: 'password_field', error: 'Refused: the focused field appears to be a password input.' };
        }
        if (!focused || !focused.ok) {
          if (strictPasswordCheck) {
            onLog({ event: 'refused', reason: 'focus_unverifiable', op: op.op });
            return { ok: false, refused: true, reason: 'focus_unverifiable', error: 'Refused: could not verify that the focused field is not a password input.' };
          }
          unverifiableFocus = true;
        }
      }
    }

    if (generation !== killCount) return {ok:false,refused:true,reason:'kill_switch',error:'Stopped.'};
    // 3) Single permission gate (src/consent.js needsApproval): asks ONLY before
    // closing a browser or sending a message/email; everything else is auto-allowed
    // and logged. preApproved is used only by action-executor.sendMessage after
    // consent.request already returned allowed for the exact send action.
    if (!consent || typeof consent.request !== 'function') {
      return { ok: false, refused: true, reason: 'consent_unavailable', error: 'Refused: per-action consent handler is not configured.' };
    }
    if (!preApproved) {
      // A planner-supplied label or a caller's missing title is not proof of focus.
      const keys = [op.key, ...(op.keys || [])].map(k => String(k).toLowerCase());
      const embeddedEnter = ['keys.text','keys.slow'].includes(op.op) && /[\r\n]/.test(op.text);
      const sensitiveKey = embeddedEnter || keys.some(k => ['enter', 'return', 'f4', 'q', 'w'].includes(k));
      const click = op.op === 'mouse.click';
      const foreground = async () => (await adapter.getWindows({ timeoutMs: 15000 }))?.foreground;
      const boundInput = click || targetHwnd || (targetWindowTitle && op.op === 'keys.text');
      const front = (boundInput || sensitiveKey) && adapter.getWindows ? await foreground() : null;
      if (embeddedEnter && !front) {
        return {ok:false,refused:true,error:'I need a focused window before typing a line break.'};
      }
      if (embeddedEnter && /[\r\n\t]/.test(op.text.replace(/\r?\n$/, '')) &&
          needsApproval(op.op,{payload:op,focusedApp:front.process,targetWindowTitle:front.title})) {
        return {ok:false,refused:true,error:'Please dictate one line at a time here. Line breaks may send separate messages.'};
      }
      if (platform === 'win32' && (sensitiveKey || targetHwnd) && front?.hwnd) op.expectedHwnd = Number(front.hwnd);
      if (boundInput && ((targetHwnd && Number(front?.hwnd) !== Number(targetHwnd))
          || (targetWindowTitle && front?.title !== targetWindowTitle))) {
        return { ok: false, refused: true, reason: 'focus_lost', error: 'The target window changed. Please try again.' };
      }
      targetWindowTitle = front?.title || targetWindowTitle;
      if (click && adapter.getControls) {
        const { controls = [] } = await adapter.getControls({ hwnd:front?.hwnd || 0, max: 400 });
        const under = controls.filter(c => c.x <= op.x && c.y <= op.y && c.x+c.width > op.x && c.y+c.height > op.y)
          .sort((a,b) => a.width*a.height - b.width*b.height);
        // Nested captions can cover a button's centre. The native hit test
        // also walks up the live tree to this exact runtime identity.
        const live = targetElement?.runtimeId ? under.find(c=>c.runtimeId===targetElement.runtimeId) : under[0];
        if (live?.name && targetElement?.name && live.name !== targetElement.name) {
          return {ok:false,refused:true,reason:'target_changed',error:'The visible control changed. No click sent.'};
        }
        if (platform==='win32' && targetHwnd && targetElement?.runtimeId) {
          if (!live || live.type!==targetElement.type || live.enabled===false ||
              ['x','y','width','height'].some(key=>live[key]!==targetElement[key])) {
            return {ok:false,refused:true,reason:'target_changed',error:'The button changed. No click sent.'};
          }
        }
        if (platform==='win32' && front?.hwnd && live?.runtimeId && live.enabled!==false &&
            !op.double && (!op.button || op.button==='left') && live.name &&
            /^(Button|Hyperlink|MenuItem|CheckBox|RadioButton|TabItem|ListItem|Edit|ComboBox|TreeItem)$/.test(live.type)) {
          op.invokeId=live.runtimeId;
          op.invokeType=live.type;
        }
        targetElement = live?.name ? live : targetElement || live;
        if (targetElement && isPasswordElement(targetElement)) return { ok: false, refused: true, reason: 'password_field', error: 'Cannot click a password field.' };
      }
      if (platform === 'win32' && click && front?.hwnd) {
        op.expectedHwnd = Number(front.hwnd);
        op.expectedLabel = targetElement?.name || '';
      }
      if (strict && click && !op.invokeId) return unsupported();
      const detailParts = [];
      if (targetWindowTitle) detailParts.push('Target window: ' + targetWindowTitle);
      if (unverifiableFocus) detailParts.push('WARNING: could not verify focused input is not a password field.');
      const targetName = String(op.target || op.targetName || op.accessibleName || target || (targetElement && (targetElement.name || targetElement.label)) || '');
      const checkField = !click && sensitiveKey && adapter.getFocusedControl &&
        needsApproval(op.op,{payload:op,focusedApp:front?.process,targetWindowTitle});
      const beforeField = checkField ? await adapter.getFocusedControl() : null;
      if (generation !== killCount || signal?.aborted) return {ok:false,refused:true,error:'Stopped.'};
      const approval = await consent.request({
        action: op.op,
        summary: (embeddedEnter ? 'Type with Enter (may send a message). ' : '') + summarizeOp(click ? { ...op, target: targetElement?.name || targetName } : op),
        detail: detailParts.join(' '),
        target: targetName,
        targetName,
        targetWindowTitle,
        focusedApp: front?.process || targetWindowTitle,
        control: targetElement,
        payload: op,
        signal
      });
      if (front && approval.allowed && !approval.auto) {
        if (checkField) {
          const field = await adapter.getFocusedControl();
          if (!fieldIdentity(beforeField) || fieldIdentity(field) !== fieldIdentity(beforeField) ||
              field.value !== beforeField.value) {
            return {ok:false,refused:true,reason:'focus_lost',error:'The focused field or draft changed. Nothing sent.'};
          }
          op.expectedField = beforeField.runtimeId;
        }
        const after = await foreground();
        if (!after || after.hwnd !== front.hwnd || after.title !== front.title) {
          return { ok: false, refused: true, reason: 'focus_lost', error: 'The window changed during approval. Nothing sent.' };
        }
      }
      if (!approval.allowed) {
        return { ok: false, refused: true, reason: approval.reason || 'denied', error: 'Action not approved (' + (approval.reason || 'denied') + ').' };
      }
    } else {
      if (platform === 'win32' && targetHwnd) op.expectedHwnd = Number(targetHwnd);
      onLog({ event: 'executed', op: op.op, preApproved: true });
    }

    if (killed || (signal && signal.aborted)) {
      return { ok: false, refused: true, reason: 'kill_switch', error: 'Interrupted by kill switch before execution.' };
    }

    // 4) Focus & idle check for keys.slow.
    if (op.op === 'keys.slow' && checkIdle) {
      if (targetWindowTitle) {
        const wins = await adapter.getWindows({ timeoutMs: 4000 });
        if (wins && wins.ok && wins.foreground && !String(wins.foreground.title || '').toLowerCase().includes(targetWindowTitle.toLowerCase())) {
          return { ok: false, refused: true, reason: 'focus_lost', error: 'Refused: target window "' + targetWindowTitle + '" is no longer in front.' };
        }
      }
      const idleMs = await adapter.getIdleMs();
      if (idleMs !== null && idleMs < idleGuardMs) {
        return { ok: false, refused: true, reason: 'user_active', error: 'Paused: user appears to be actively using mouse or keyboard.' };
      }
    }

    // 5) Execute through platform adapter.
    if (generation !== killCount || killed || signal?.aborted) return {ok:false,refused:true,reason:'kill_switch',error:'Stopped.'};
    if (strict && op.op==='mouse.click' && !op.invokeId) return unsupported();
    if (strict && op.op==='mouse.move') {
      if (!showCursor) return unsupported();
      showCursor(op);
      return {ok:true,op:op.op,method:'virtual'};
    }
    const clear = op.invokeId && showCursor ? showCursor(op) : null;
    let res;
    try { res = await runPlatformOp(op); }
    finally { clear?.(); }
    onLog({ event: res.ok ? 'executed' : 'failed', op: op.op, ok: !!res.ok, error: res.error || '' });
    return res;
  }

  return {
    execute, kill, resetKillSwitch,
    isKilled: () => killed,
    killCount: () => killCount,
    ALLOWED_OPS
  };
}

module.exports = { createHands, validateOp, summarizeOp, isPasteChord, ALLOWED_OPS };
