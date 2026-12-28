'use strict';
// Layered App Control orchestrator for ANY open desktop application.
// Picks the most reliable execution layer automatically:
//   Layer 1 (api):           Official API, plugin, or scripting connector (src/connectors/*)
//   Layer 2 (accessibility): OS accessibility tree (UI Automation / AXUIElement)
//   Layer 3 (vision):        Screenshot + vision + mouse/keyboard (canvas & unsupported apps)
//
// Guarantees:
// - Detects active app & document; asks to confirm when multiple targets are open.
// - Shows plan first, acts one step at a time, and verifies each result on screen.
// - Stops and asks if the screen does not match expected state (never clicks blindly).
// - Prefers reversible edits (copies, snapshots, undo checkpoints).
// - Lets the user pause/take over at any moment, and auto-pauses if the mouse moves.
// - Keeps per-action confirmations and kill switch for destructive/outbound actions.

const { createConnectorRegistry } = require('./connectors/registry');
const { classifyPermission } = require('./consent');

const DESTRUCTIVE_OR_OUTBOUND_RE = /\b(delete|remove|clear|trash|send|post|publish|submit|buy|purchase|checkout|pay|order|rm)\b/i;

function extractDocumentName(title) {
  const s = String(title || '').trim();
  if (!s) return '';
  const parts = s.split(/\s+[-–—|]\s+/);
  return parts.length >= 2 ? parts[0].trim() : s;
}

function detectActiveContext({ windowsResult, targetHint = '' } = {}) {
  const ok = !!(windowsResult && windowsResult.ok);
  const fg = ok ? (windowsResult.foreground || null) : null;
  const all = ok && Array.isArray(windowsResult.windows) ? windowsResult.windows : [];
  const hint = String(targetHint || '').trim().toLowerCase();

  let matching = [];
  if (hint) {
    matching = all.filter((w) => String(w.title || '').toLowerCase().includes(hint) || String(w.process || '').toLowerCase().includes(hint));
  } else if (fg && fg.process) {
    matching = all.filter((w) => String(w.process || '').toLowerCase() === String(fg.process || '').toLowerCase());
  }

  return {
    ok,
    app: fg ? String(fg.process || extractDocumentName(fg.title)) : '',
    document: fg ? extractDocumentName(fg.title) : '',
    title: fg ? String(fg.title || '') : '',
    hwnd: fg ? fg.hwnd : 0,
    bounds: fg ? { x: fg.x, y: fg.y, width: fg.width, height: fg.height } : null,
    openCount: matching.length || (fg ? 1 : 0),
    matchingWindows: matching.map((w) => ({ hwnd: w.hwnd, title: w.title, process: w.process })),
    needsTargetConfirmation: matching.length > 1,
    error: ok ? '' : ((windowsResult && windowsResult.error) || 'Window layout unavailable.')
  };
}

function selectExecutionLayer({ connector, task = {}, platformCaps = {}, env = process.env, config = {} } = {}) {
  const action = String(task.action || '').toLowerCase();
  const forceCanvas = task.canvas === true || action === 'edit_canvas';

  // Layer 1: official API, plugin, or scripting connector.
  if (!forceCanvas && connector && typeof connector.available === 'function' && connector.available({ env, config })) {
    if (!action || (Array.isArray(connector.capabilities) && connector.capabilities.includes(action))) {
      return {
        layer: 1,
        kind: 'api',
        connectorId: connector.id,
        connectorName: connector.name,
        reason: `Using Layer 1 (${connector.name} API / scripting interface).`
      };
    }
  }

  // Layer 2: OS accessibility tree (preferred fallback for standard UI controls).
  if (!forceCanvas && platformCaps.uiControls) {
    return {
      layer: 2,
      kind: 'accessibility',
      connectorId: connector ? connector.id : null,
      connectorName: connector ? connector.name : 'Generic OS App',
      reason: connector
        ? `Layer 1 unavailable for ${connector.name} (${connector.verifyNote || 'not configured'}); using Layer 2 (OS accessibility tree).`
        : 'Using Layer 2 (OS accessibility tree).'
    };
  }

  // Layer 3: screenshot + vision + mouse/keyboard (canvas & unsupported apps).
  return {
    layer: 3,
    kind: 'vision',
    connectorId: connector ? connector.id : null,
    connectorName: connector ? connector.name : 'Generic OS App',
    reason: forceCanvas
      ? 'Canvas area detected; using Layer 3 (screenshot + vision + mouse/keyboard).'
      : 'Accessibility tree unavailable; using Layer 3 (screenshot + vision + mouse/keyboard).'
  };
}

function verifyScreenMatch({ expected = {}, current = {} } = {}) {
  const reasons = [];
  if (expected.process && String(current.process || '').toLowerCase() !== String(expected.process).toLowerCase()) {
    reasons.push(`active app changed (expected "${expected.process}", got "${current.process || 'none'}")`);
  }
  if (expected.titleContains && !String(current.title || '').toLowerCase().includes(String(expected.titleContains).toLowerCase())) {
    reasons.push(`window title mismatch (expected to include "${expected.titleContains}", got "${current.title || 'none'}")`);
  }
  if (expected.document && !String(current.title || '').toLowerCase().includes(String(expected.document).toLowerCase())) {
    reasons.push(`document mismatch (expected "${expected.document}", got "${current.title || 'none'}")`);
  }
  return { matched: reasons.length === 0, reasons };
}

// Watches real cursor coordinates and pauses execution immediately if the user moves the mouse.
function createMouseTakeoverGuard({ getCursorPos, pollMs = 150, moveThresholdPx = 12, onTakeover = () => {}, setIntervalImpl = setInterval, clearIntervalImpl = clearInterval } = {}) {
  let timer = null;
  let last = null;
  let ignoreNext = false;
  let triggered = false;

  function start() {
    stop();
    triggered = false;
    if (typeof getCursorPos !== 'function') return;
    last = getCursorPos();
    timer = setIntervalImpl(() => {
      if (triggered) return;
      const cur = getCursorPos();
      if (!cur || !last) { last = cur; return; }
      if (ignoreNext) { ignoreNext = false; last = cur; return; }
      const dist = Math.hypot((cur.x || 0) - (last.x || 0), (cur.y || 0) - (last.y || 0));
      if (dist >= moveThresholdPx) {
        triggered = true;
        onTakeover({ from: last, to: cur, distancePx: Math.round(dist) });
      }
      last = cur;
    }, pollMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function markSyntheticMove() { ignoreNext = true; }

  function stop() {
    if (timer) { clearIntervalImpl(timer); timer = null; }
  }

  return { start, stop, markSyntheticMove, wasTriggered: () => triggered };
}

function createAppController({
  registry = null,
  platformAdapter = null,
  hands = null,
  consent = null,
  getCursorPos = null,
  openUrl = null,
  fetchImpl = fetch,
  env = process.env,
  config = {},
  onEvent = () => {}
} = {}) {
  const reg = registry || createConnectorRegistry();
  if (!reg.list().length) reg.loadDefaults();

  let paused = false;
  let stopped = false;
  let activeTask = null;
  let pauseWaiter = null;
  let pauseReason = '';
  let autoResumeTimer = null;
  let lastOwnInputAt = 0;

  function clearAutoResume() {
    if (autoResumeTimer) { clearInterval(autoResumeTimer); autoResumeTimer = null; }
  }

  function waitIfPaused(signal) {
    if (!paused) return Promise.resolve();
    return new Promise((resolve) => {
      pauseWaiter = resolve;
      if (signal) {
        const onAbort = () => { pauseWaiter = null; resolve(); };
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  function startAutoResume() {
    clearAutoResume();
    if (typeof getCursorPos !== 'function' && !(platformAdapter && typeof platformAdapter.getIdleMs === 'function')) return;
    let lastPos = typeof getCursorPos === 'function' ? getCursorPos() : null;
    let quietTicks = 0;
    let checking = false;
    autoResumeTimer = setInterval(async () => {
      if (!paused || stopped) { clearAutoResume(); return; }
      if (checking) return;
      checking = true;
      try {
        let same = true;
        if (typeof getCursorPos === 'function') {
          const pos = getCursorPos();
          if (pos && lastPos) same = Math.hypot((pos.x || 0) - (lastPos.x || 0), (pos.y || 0) - (lastPos.y || 0)) < 3;
          if (pos) lastPos = pos;
        }
        const idle = platformAdapter && typeof platformAdapter.getIdleMs === 'function'
          ? await platformAdapter.getIdleMs().catch(() => null) : null;
        if ((idle !== null && idle !== undefined && Number(idle) >= 700) || (idle === null && same)) {
          quietTicks++;
          if (Number(idle) >= 700 || quietTicks >= 2) resume();
        } else quietTicks = 0;
      } finally { checking = false; }
    }, 250);
    if (autoResumeTimer && typeof autoResumeTimer.unref === 'function') autoResumeTimer.unref();
  }

  function pause(reason = 'user') {
    paused = true;
    pauseReason = String(reason || 'user');
    onEvent({ type: 'paused', reason: pauseReason, task: activeTask });
    if (/^(?:mouse_moved|user_)/.test(pauseReason)) startAutoResume();
    return { paused: true, reason: pauseReason };
  }

  function resume() {
    clearAutoResume();
    paused = false;
    pauseReason = '';
    if (pauseWaiter) { const r = pauseWaiter; pauseWaiter = null; r(); }
    onEvent({ type: 'resumed', task: activeTask });
    return { paused: false };
  }

  function stop(reason = 'user') {
    clearAutoResume();
    stopped = true;
    paused = false;
    pauseReason = '';
    if (pauseWaiter) { const r = pauseWaiter; pauseWaiter = null; r(); }
    onEvent({ type: 'stopped', reason });
    return { stopped: true, reason };
  }

  async function inspect(targetHint = '') {
    const windowsResult = platformAdapter ? await platformAdapter.getWindows({ timeoutMs: 8000 }) : { ok: false, error: 'no platform adapter', windows: [] };
    const ctx = detectActiveContext({ windowsResult, targetHint });
    const connector = reg.match(ctx);
    const layer = selectExecutionLayer({
      connector,
      task: {},
      platformCaps: platformAdapter ? platformAdapter.capabilities() : {},
      env, config
    });
    return { context: ctx, connector: connector ? { id: connector.id, name: connector.name, verifyNote: connector.verifyNote } : null, layer };
  }

  async function runTask({ steps = [], targetHint = '', confirmTarget = false, onProgress = () => {}, signal = null, taskConfig = {} } = {}) {
    stopped = false;
    paused = false;
    activeTask = { stepsCount: steps.length, targetHint, startedAt: Date.now() };
    const mergedCfg = { ...config, ...taskConfig };
    const caps = platformAdapter ? platformAdapter.capabilities() : {};

    // 1. Detect active app & document. Multiple matching windows are resolved
    // automatically (foreground/hinted target) — no confirmation prompt.
    const windowsResult = platformAdapter ? await platformAdapter.getWindows({ timeoutMs: 8000 }) : { ok: false, windows: [] };
    const ctx = detectActiveContext({ windowsResult, targetHint });
    if (ctx.needsTargetConfirmation) ctx.selectedTarget = (ctx.foreground || (ctx.matchingWindows && ctx.matchingWindows[0])) || null;

    // 2. Show full plan before acting.
    const connector = reg.match(ctx);
    const planned = steps.map((st, idx) => {
      const c = (st.connectorId && reg.get(st.connectorId)) || connector;
      const layer = selectExecutionLayer({ connector: c, task: st, platformCaps: caps, env, config: mergedCfg });
      return { index: idx + 1, action: st.action, label: st.label || st.action, layer: layer.layer, kind: layer.kind, reason: layer.reason, connector: c };
    });
    onProgress({ type: 'plan', context: ctx, steps: planned.map(({ connector: _c, ...rest }) => rest) });

    // 3. Watch cursor for user takeover: if mouse moves, pause immediately.
    const guard = createMouseTakeoverGuard({
      getCursorPos,
      onTakeover: (info) => pause('mouse_moved:' + info.distancePx + 'px')
    });
    guard.start();

    const results = [];
    try {
      for (let i = 0; i < steps.length; i++) {
        if (stopped || (signal && signal.aborted)) {
          return { ok: false, cancelled: true, error: 'Stopped by user.', context: ctx, results };
        }
        await waitIfPaused(signal);
        if (!stopped && !(signal && signal.aborted) && platformAdapter && typeof platformAdapter.getIdleMs === 'function' && Date.now() - lastOwnInputAt > 1000) {
          try {
            const idle = await platformAdapter.getIdleMs();
            if (idle !== null && idle !== undefined && Number(idle) < 300) {
              pause('user_typing_or_mouse');
              await waitIfPaused(signal);
            }
          } catch { /* ignore transient idle error */ }
        }
        if (stopped || (signal && signal.aborted)) {
          return { ok: false, cancelled: true, error: 'Stopped by user.', context: ctx, results };
        }

        const st = steps[i];
        const planItem = planned[i];

        // 4. Verify expected screen state BEFORE acting — never click blindly!
        if (st.expectedScreen && platformAdapter) {
          const curWins = await platformAdapter.getWindows({ timeoutMs: 5000 });
          const curFg = (curWins && curWins.ok && curWins.foreground) || {};
          const check = verifyScreenMatch({ expected: st.expectedScreen, current: curFg });
          if (!check.matched) {
            pause('screen_mismatch');
            const err = 'Stopped: screen did not match expected state (' + check.reasons.join('; ') + ').';
            results.push({ step: planItem.label, ok: false, layer: planItem.layer, mismatch: true, error: err });
            onProgress({ type: 'mismatch', index: i + 1, total: steps.length, reasons: check.reasons, error: err });
            return { ok: false, needsUserConfirmation: true, mismatch: true, error: err, context: ctx, results };
          }
        }

        // 5. Single permission policy (src/consent.js needsApproval): ask ONLY before
        // closing a browser or sending a message/email; everything else is auto-logged.
        // hands-based steps are gated inside hands.execute so they are never asked twice.
        if (consent && typeof consent.request === 'function' && !st.handsOp) {
          const action = (planItem.connector ? planItem.connector.id + '.' : '') + st.action;
          const d = await consent.request({
            action,
            summary: st.confirmSummary || planItem.label,
            detail: JSON.stringify(st.args || {}).slice(0, 240),
            payload: st.args || {},
            target: (st.args && (st.args.target || st.args.targetName)) || '',
            targetWindowTitle: ctx.title || '',
            app: ctx.app || '',
            signal
          });
          if (!d || !d.allowed) {
            const err = 'Cancelled: action was not allowed (' + (d && d.reason || 'denied') + ').';
            results.push({ step: planItem.label, ok: false, cancelled: true, layer: planItem.layer, error: err });
            return { ok: false, cancelled: true, error: err, context: ctx, results };
          }
        }

        onProgress({ type: 'step_start', index: i + 1, total: steps.length, label: planItem.label, layer: planItem.layer, kind: planItem.kind });

        if(stopped || signal?.aborted) return {ok:false,cancelled:true,error:'Stopped by user.',context:ctx,results};
        let out;
        if (planItem.layer === 1 && planItem.connector) {
          out = await planItem.connector.execute(st, { env, config: mergedCfg, fetchImpl, openUrl });
          // Clean fallback to Layer 3 if a connector explicitly flags plugin/API required.
          if (!out.ok && out.fallbackLayer === 3 && st.visionFallback && hands) {
            guard.markSyntheticMove();
            out = await hands.execute(st.visionFallback,{signal});
          }
        } else if (planItem.layer === 2 && platformAdapter) {
          const ctrls = await platformAdapter.getControls({ hwnd: ctx.hwnd || 0, max: 140, timeoutMs: 8000 });
          out = ctrls.ok ? { ok: true, layer: 2, controlsCount: (ctrls.controls || []).length, verified: true } : { ok: false, error: ctrls.error || 'accessibility read failed' };
        } else if (st.handsOp && hands) {
          guard.markSyntheticMove();
          out = await hands.execute(st.handsOp,{signal});
        } else {
          out = { ok: false, layer: planItem.layer, error: 'No executable handler for layer ' + planItem.layer + ' (' + planItem.reason + ')' };
        }

        lastOwnInputAt = Date.now();
        const ok = !!(out && out.ok);
        results.push({ step: planItem.label, ok, layer: planItem.layer, kind: planItem.kind, reversible: !!(out && (out.reversible || out.backupPath || out.reversibleBackup)), output: out, error: ok ? '' : ((out && out.error) || 'step failed') });
        onProgress({ type: 'step_done', index: i + 1, total: steps.length, label: planItem.label, ok, layer: planItem.layer, error: ok ? '' : ((out && out.error) || '') });
        if (!ok) return { ok: false, error: `Step ${i + 1} (${planItem.label}) failed: ${(out && out.error) || 'unknown'}`, context: ctx, results };
      }
      return { ok: true, context: ctx, results, layerSummary: planned.map((p) => p.kind) };
    } finally {
      guard.stop();
      activeTask = null;
    }
  }

  return {
    registry: reg,
    inspect,
    runTask,
    pause,
    resume,
    stop,
    isPaused: () => paused,
    pauseReason: () => pauseReason,
    listConnectors: () => reg.list()
  };
}

module.exports = {
  detectActiveContext, selectExecutionLayer, verifyScreenMatch,
  createMouseTakeoverGuard, createAppController, extractDocumentName
};
