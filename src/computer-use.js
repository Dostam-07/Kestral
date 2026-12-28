'use strict';
// Safe, observable computer-use loop built on top of `hands.js` (OS interfaces,
// secret filter, password-field refusal, per-action consent, idle guard, and
// kill switch).
//
// Guarantees:
// - Executes mouse/keyboard actions strictly through OS interfaces (`hands`).
// - Emits and records an observable trace for every step.
// - Verifies every action's real result (window/focus/clipboard/screen hash).
// - Requires per-step confirmation via `hands` consent handler (no blanket skip).
// - Supports immediate cancellation via cancel(), AbortSignal, kill switch, or
//   user mouse movement.

const { summarizeOp, validateOp } = require('./hands');
const { createMouseTakeoverGuard } = require('./app-control');

const MAX_TRACE_EVENTS = 200;

function createComputerUseLoop({
  hands,
  platformAdapter = null,
  captureHash = null,
  getCursorPos = null,
  readClipboard = null,
  getIdleMs = null,
  quietMs = 700,
  onEvent = () => {},
  maxSteps = 20,
  now = () => Date.now()
} = {}) {
  let running = false;
  let activeCtrl = null;
  let cancelledReason = '';
  let trace = [];
  let paused = false;
  let pauseReason = '';
  let lastOwnInputAt = 0;
  const resumeWaiters = new Set();
  const idleFn = typeof getIdleMs === 'function' ? getIdleMs : (platformAdapter && typeof platformAdapter.getIdleMs === 'function' ? () => platformAdapter.getIdleMs() : null);

  function pause(reason = 'user') {
    if (!running || paused) return { paused: paused, reason: pauseReason };
    paused = true;
    pauseReason = String(reason || 'user');
    emit('paused', { reason: pauseReason });
    return { paused: true, reason: pauseReason };
  }

  function resume() {
    if (!paused) return { paused: false };
    paused = false;
    const reason = pauseReason;
    pauseReason = '';
    emit('resumed', { reason });
    for (const finish of Array.from(resumeWaiters)) finish();
    return { paused: false };
  }

  function waitIfPaused(localSignal) {
    if (!paused) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer) clearInterval(timer);
        resumeWaiters.delete(finish);
        try { localSignal.removeEventListener('abort', finish); } catch { /* ignore */ }
        resolve();
      };
      resumeWaiters.add(finish);
      localSignal.addEventListener('abort', finish, { once: true });
      if (idleFn) {
        let checking = false;
        timer = setInterval(async () => {
          if (done || !paused) return finish();
          if (checking) return;
          checking = true;
          try {
            const idle = await idleFn();
            if (!done && paused && idle !== null && idle !== undefined && Number(idle) >= quietMs) resume();
          } catch { /* ignore transient idle error */ }
          finally { checking = false; }
        }, 150);
        // Keep this poll timer referenced: a paused loop is still awaiting the user
        // to go idle, so the pause must not let the event loop drain and strand the promise.
      }
    });
  }

  function emit(type, data = {}) {
    const ev = { type, at: now(), ...data };
    trace.push(ev);
    if (trace.length > MAX_TRACE_EVENTS) trace.splice(0, trace.length - MAX_TRACE_EVENTS);
    try { onEvent(ev); } catch { /* listener errors must not break safety loop */ }
    return ev;
  }

  async function snapshotState(needsHash = false, needsClip = false) {
    let fg = null;
    if (platformAdapter && typeof platformAdapter.getWindows === 'function') {
      try {
        const w = await platformAdapter.getWindows({ timeoutMs: 4000 });
        if (w && w.ok && w.foreground) fg = w.foreground;
      } catch { /* unavailable */ }
    }
    let hash = '';
    if (needsHash && typeof captureHash === 'function') {
      try { hash = String((await captureHash()) || ''); } catch { hash = ''; }
    }
    let clipboard = '';
    if (needsClip && typeof readClipboard === 'function') {
      try { clipboard = String((await readClipboard()) || ''); } catch { clipboard = ''; }
    }
    return {
      title: fg ? String(fg.title || '') : '',
      process: fg ? String(fg.process || '') : '',
      hwnd: fg ? Number(fg.hwnd) || 0 : 0,
      hash,
      clipboard
    };
  }

  function verifyOutcome(step, before, after) {
    const exp = step.verify || {};
    const checks = [];
    let failed = false;

    if (exp.titleContains) {
      const ok = after.title.toLowerCase().includes(String(exp.titleContains).toLowerCase());
      checks.push({ kind: 'titleContains', expected: exp.titleContains, actual: after.title, ok });
      if (!ok) failed = true;
    }
    if (exp.process) {
      const ok = after.process.toLowerCase() === String(exp.process).toLowerCase();
      checks.push({ kind: 'process', expected: exp.process, actual: after.process, ok });
      if (!ok) failed = true;
    }
    if (exp.clipboardContains) {
      const ok = after.clipboard.includes(String(exp.clipboardContains));
      checks.push({ kind: 'clipboardContains', expected: exp.clipboardContains, ok });
      if (!ok) failed = true;
    }
    if (exp.screenChange) {
      const hasHashes = !!(before.hash && after.hash);
      const ok = hasHashes && before.hash !== after.hash;
      checks.push({ kind: 'screenChange', hasHashes, changed: ok, ok });
      if (!ok) failed = true;
    }

    const windowChanged = before.hwnd !== after.hwnd || before.title !== after.title;
    const hashChanged = !!(before.hash && after.hash && before.hash !== after.hash);
    const clipChanged = before.clipboard !== after.clipboard;
    const anyObservedChange = windowChanged || hashChanged || clipChanged;

    if (checks.length > 0) {
      return { verified: !failed, explicit: true, anyObservedChange, checks };
    }
    return { verified: anyObservedChange, explicit: false, anyObservedChange, checks: [] };
  }

  function cancel(reason = 'user_cancel') {
    cancelledReason = String(reason || 'user_cancel');
    paused = false;
    pauseReason = '';
    for (const finish of Array.from(resumeWaiters)) finish();
    if (activeCtrl) {
      try { activeCtrl.abort(); } catch { /* already aborted */ }
    }
    if (hands && typeof hands.kill === 'function') {
      hands.kill(cancelledReason);
    }
    emit('cancelled', { reason: cancelledReason });
    return { ok: true, cancelled: true, reason: cancelledReason };
  }

  async function run({ goal = '', steps = [], signal = null, stopOnUnverified = true } = {}) {
    if (running) return { ok: false, error: 'A computer-use loop is already running.', trace: trace.slice() };
    if (!hands || typeof hands.execute !== 'function') {
      return { ok: false, error: 'OS automation adapter (hands) is unavailable.', trace: [] };
    }
    if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps) {
      return { ok: false, error: `Provide 1 to ${maxSteps} steps.`, trace: [] };
    }

    // Validate every step up front before touching the desktop.
    const validated = [];
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      const v = validateOp(st && st.op ? st.op : st);
      if (!v.ok) {
        return { ok: false, error: `Invalid step ${i + 1}: ${v.error}`, trace: [] };
      }
      validated.push({
        index: i + 1,
        op: v.op,
        label: String((st && st.label) || summarizeOp(v.op)).slice(0, 120),
        targetElement: st && st.targetElement ? st.targetElement : null,
        targetWindowTitle: st && st.targetWindowTitle ? String(st.targetWindowTitle) : '',
        verify: st && st.verify && typeof st.verify === 'object' ? st.verify : {}
      });
    }

    running = true;
    cancelledReason = '';
    trace = [];
    const localCtrl = new AbortController();
    activeCtrl = localCtrl;
    // A correction or spoken stop cancels this task without latching the panic switch.
    const onExternalAbort = () => cancel(
      signal.reason === 'redirect' || signal.reason === 'stop_command' ? 'stop_command' : 'external_abort'
    );
    if (signal) {
      if (signal.aborted) { running = false; activeCtrl = null; return { ok: false, cancelled: true, error: 'Already cancelled.', trace: [] }; }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const takeover = createMouseTakeoverGuard({
      getCursorPos,
      onTakeover: (info) => pause('user_mouse_moved:' + info.distancePx + 'px')
    });
    takeover.start();

    emit('plan', { goal: String(goal || '').slice(0, 200), total: validated.length, steps: validated.map((s) => ({ index: s.index, op: s.op.op, label: s.label })) });

    const results = [];
    let verifiedCount = 0;
    try {
      for (const step of validated) {
        await waitIfPaused(localCtrl.signal);
        if (!localCtrl.signal.aborted && !hands.isKilled() && idleFn && now() - lastOwnInputAt > 1000) {
          try {
            const idle = await idleFn();
            if (idle !== null && idle !== undefined && Number(idle) < 300) {
              pause('user_typing_or_mouse');
              await waitIfPaused(localCtrl.signal);
            }
          } catch { /* ignore transient idle error */ }
        }
        if (localCtrl.signal.aborted || hands.isKilled()) {
          const reason = cancelledReason || 'kill_switch';
          emit('aborted', { index: step.index, reason });
          return { ok: false, cancelled: true, reason, error: 'Cancelled before step ' + step.index + ' (' + reason + ').', results, verifiedCount, totalSteps: validated.length, trace: trace.slice() };
        }

        const needsHash = !!step.verify.screenChange || typeof captureHash === 'function';
        const needsClip = !!step.verify.clipboardContains || step.op.op === 'keys.copy';
        const before = await snapshotState(needsHash, needsClip);
        emit('before_step', { index: step.index, total: validated.length, label: step.label, op: step.op.op, beforeWindow: before.title });

        // Mark pointer movement as synthetic right before pointer ops so our takeover guard ignores it.
        if (step.op.op.startsWith('mouse.')) takeover.markSyntheticMove();

        const execRes = await hands.execute(step.op, {
          targetElement: step.targetElement,
          targetWindowTitle: step.targetWindowTitle,
          signal: localCtrl.signal
        });
        lastOwnInputAt = now();

        if (localCtrl.signal.aborted || hands.isKilled()) {
          const reason = cancelledReason || 'kill_switch';
          results.push({ index: step.index, label: step.label, ok: false, cancelled: true, verified: false, error: reason });
          emit('aborted', { index: step.index, reason });
          return { ok: false, cancelled: true, reason, error: 'Cancelled during step ' + step.index + ' (' + reason + ').', results, verifiedCount, totalSteps: validated.length, trace: trace.slice() };
        }

        if (!execRes || !execRes.ok) {
          const err = (execRes && execRes.error) || 'action refused or failed';
          results.push({ index: step.index, label: step.label, ok: false, refused: !!(execRes && execRes.refused), verified: false, error: err });
          emit('step_failed', { index: step.index, label: step.label, error: err, refused: !!(execRes && execRes.refused) });
          return { ok: false, cancelled: !!(execRes && execRes.reason === 'denied'), error: `Step ${step.index} (${step.label}) stopped: ${err}`, results, verifiedCount, totalSteps: validated.length, trace: trace.slice() };
        }

        const after = await snapshotState(needsHash, needsClip);
        const verification = verifyOutcome(step, before, after);
        if (verification.verified) verifiedCount++;

        results.push({
          index: step.index,
          label: step.label,
          ok: true,
          verified: verification.verified,
          verification,
          beforeWindow: before.title,
          afterWindow: after.title
        });
        emit('step_verified', { index: step.index, label: step.label, verified: verification.verified, checks: verification.checks, anyObservedChange: verification.anyObservedChange });

        if (!verification.verified && (verification.explicit || stopOnUnverified)) {
          const err = `Step ${step.index} (${step.label}) executed but could not be verified on screen.`;
          emit('verification_failed', { index: step.index, label: step.label, checks: verification.checks });
          return { ok: false, unverified: true, error: err, results, verifiedCount, totalSteps: validated.length, trace: trace.slice() };
        }
      }

      emit('summary', { ok: true, verifiedCount, totalSteps: validated.length });
      return { ok: true, goal, results, verifiedCount, totalSteps: validated.length, trace: trace.slice() };
    } finally {
      takeover.stop();
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      activeCtrl = null;
      running = false;
    }
  }

  return {
    run,
    cancel,
    pause,
    resume,
    isPaused: () => paused,
    getTrace: () => trace.slice(),
    isRunning: () => running
  };
}

module.exports = { createComputerUseLoop };
