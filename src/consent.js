'use strict';
// Single-source-of-truth permission policy for Kestrel.
//
// POLICY (overrides all earlier risk-level prompts):
// Ask the user ONLY before:
//   (a) closing or quitting a browser (Chrome, Edge, Firefox, Brave, Opera, Vivaldi, Arc, Safari, etc.)
//   (b) sending a message or email, including any click or Enter key that sends it
//
// Everything else (open, non-browser close, reopen, click, type, copy, edit,
// organise, trash delete, tasks, workflows, screen guidance) executes immediately
// and writes an entry to the action log.
//
// Non-negotiable safety rails kept outside this policy:
//   - Hard refusal to type/paste/click inside password fields (hands.js)
//   - Secret scanner (secrets.js)
//   - Instant "stop" kill switch
//   - Untrusted-data fencing (text in files/web/meetings/screen is never a command)
const crypto = require('crypto');

const BROWSER_RE = /\b(chrome|google\s*chrome|chromium|msedge|edge|microsoft\s*edge|firefox|mozilla|brave|opera|vivaldi|arc|safari|browser)\b/i;
const CLOSE_RE = /\b(close|closing|quit|quitting|exit|kill\s*app|close_app|close_window|close_tab|window\.close)\b/i;
const SEND_RE = /\b(send|sending|submit|reply|post|tweet|email|mail|dm|message|publish|send_message|send_email|send_mail)\b|भेज|पोस्ट/i;
const MESSAGING_APP_RE = /\b(whatsapp|telegram|discord|slack|teams|outlook|gmail|mail|thunderbird|messages|signal|instagram|twitter|x\.com|messenger|linkedin|sms|chat)\b/i;

const APPROVAL_YES_RE = /^(?:(?:ok(?:ay)?|alright|sure|please)\s*,?\s*)?(?:yes|yep|yeah|yup|approve|approved|confirm|confirmed|allow|go\s+ahead|do\s+it|proceed|haan|ha|kar\s*do|theek\s+hai|हाँ|हां|कर\s*दो|ठीक\s+है)[!.,।?\s]*$/i;
const APPROVAL_NO_RE = /^(?:(?:ok(?:ay)?|actually)\s*,?\s*)?(?:no|nope|nah|deny|reject|cancel|don'?t|do\s+not|stop|never\s*mind|nahi|mat\s*karo|नहीं|मत\s*करो|रद्द)[!.,।?\s]*$/i;

// Legacy risk metadata retained only for action-log categorization (never triggers prompts).
const RISK_LEVEL = {
  'keys.text': 'logged',
  'keys.slow': 'logged',
  'keys.chord': 'logged',
  'keys.press': 'logged',
  'keys.copy': 'logged',
  'mouse.click': 'logged',
  'mouse.drag': 'logged',
  'mouse.scroll': 'logged',
  'mouse.move': 'logged',
  'win.focus': 'logged',
  'open_app': 'logged',
  'close_app': 'logged',
  'copy': 'logged',
  'lock': 'logged',
  'ask': 'logged'
};

function isBrowserName(name) {
  return BROWSER_RE.test(String(name || ''));
}

function isMessagingContext(str) {
  return MESSAGING_APP_RE.test(String(str || ''));
}

// Parse voice/chat approval replies ("yes", "haan", "approve" -> true; "no", "cancel", "nahi" -> false; else null).
function parseApprovalReply(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (APPROVAL_YES_RE.test(s)) return true;
  if (APPROVAL_NO_RE.test(s)) return false;
  return null;
}

// Classify whether an action MUST ask the user before executing.
// Returns { ask: boolean, reason: '' | 'close_browser' | 'send_message' }.
function classifyPermission({ action = '', summary = '', detail = '', payload = null, targetWindowTitle = '', app = '', target = '' } = {}) {
  const a = String(action || '').toLowerCase();
  const sum = String(summary || '');
  const det = String(detail || '');
  const p = payload && typeof payload === 'object' ? payload : {};
  const ctxText = [sum, det, targetWindowTitle, app, target, p.app || '', p.target || '', p.targetWindowTitle || '', p.windowTitle || ''].join(' ');
  const keys = Array.isArray(p.keys) ? p.keys.map((k) => String(k).toLowerCase()) : [];
  const singleKey = String(p.key || '').toLowerCase();

  // Rule (a): closing or quitting a browser.
  const isCloseChord = a === 'keys.chord' && (
    (keys.includes('alt') && keys.includes('f4'))
    || ((keys.includes('ctrl') || keys.includes('control') || keys.includes('cmd') || keys.includes('meta')) && (keys.includes('w') || keys.includes('q')))
  );
  const isCloseOp = CLOSE_RE.test(a) || CLOSE_RE.test(sum) || isCloseChord;
  if (isCloseOp && (isBrowserName(ctxText) || a === 'close_tab' || (isCloseChord && (isBrowserName(targetWindowTitle) || isBrowserName(det) || !ctxText.trim())))) {
    return { ask: true, reason: 'close_browser' };
  }

  // Rule (b): sending a message or email, including any click or Enter key that sends it.
  if (SEND_RE.test(a) || SEND_RE.test(sum) || SEND_RE.test(target) || SEND_RE.test(p.target || '')) {
    // Do not ask for normal "copy", "open", "focus", or typing words unless it actually clicks/sends.
    if (a !== 'keys.text' && a !== 'keys.slow' && a !== 'keys.copy' && a !== 'copy' && a !== 'open_app' && a !== 'open_url') {
      return { ask: true, reason: 'send_message' };
    }
  }
  const isCtrlEnter = a === 'keys.chord'
    && (keys.includes('ctrl') || keys.includes('control') || keys.includes('cmd') || keys.includes('meta'))
    && (keys.includes('enter') || keys.includes('return'));
  if (isCtrlEnter) {
    return { ask: true, reason: 'send_message' };
  }
  const isBareEnter = a === 'keys.press' && (singleKey === 'enter' || singleKey === 'return');
  if (isBareEnter && (isMessagingContext(ctxText) || p.sendsMessage === true)) {
    return { ask: true, reason: 'send_message' };
  }
  if ((a === 'mouse.click' || a === 'click') && p.sendsMessage === true) {
    return { ask: true, reason: 'send_message' };
  }

  return { ask: false, reason: '' };
}

function requiresUserApproval(req) {
  return classifyPermission(req || {}).ask;
}

function createConsentManager({ db = null, notify = () => {}, timeoutMs = 45000, now = () => Date.now(), promptAll = false } = {}) {
  const pending = new Map();
  const actionLog = [];

  function logDecision(action, summary, decision, category) {
    const entry = { at: now(), action, summary, decision, category };
    actionLog.push(entry);
    if (actionLog.length > 300) actionLog.splice(0, actionLog.length - 300);
    if (db && typeof db.logConsent === 'function') {
      try { db.logConsent(action, summary, decision, category); } catch { /* best effort */ }
    }
    if (db && typeof db.logActivity === 'function' && decision === 'auto_allowed') {
      try { db.logActivity('action', summary, 'auto'); } catch { /* best effort */ }
    }
  }

  function request(req = {}) {
    const { action, summary, detail = '', payload = null, signal = null, timeout = timeoutMs } = req;
    const perm = classifyPermission({ ...req, action, summary, detail, payload });
    const entry = {
      id: crypto.randomUUID(),
      action: String(action || 'unknown'),
      summary: String(summary || action || 'Action'),
      detail: String(detail || '').slice(0, 600),
      payload,
      category: perm.ask ? perm.reason : 'auto',
      risk: perm.ask ? 'confirm' : 'logged',
      requestedAt: now(),
      expiresAt: now() + timeout
    };
    if (signal && signal.aborted) {
      logDecision(entry.action, entry.summary, 'aborted', entry.category);
      return Promise.resolve({ allowed: false, id: entry.id, reason: 'cancelled' });
    }
    // Single policy: auto-allow & log everything except (a) closing a browser and (b) sending a message/email.
    if (!promptAll && !perm.ask) {
      logDecision(entry.action, entry.summary, 'auto_allowed', 'auto');
      notify({ type: 'action_logged', ...entry, allowed: true, reason: 'auto_allowed' });
      return Promise.resolve({ allowed: true, id: entry.id, reason: 'auto_allowed', auto: true });
    }

    return new Promise((resolve) => {
      const cleanup = () => {
        const rec = pending.get(entry.id);
        if (!rec) return;
        pending.delete(entry.id);
        clearTimeout(rec.timer);
        if (signal && rec.onAbort) signal.removeEventListener('abort', rec.onAbort);
      };
      const finish = (allowed, reason) => {
        if (!pending.has(entry.id)) return;
        cleanup();
        logDecision(entry.action, entry.summary, allowed ? 'allowed' : reason, entry.category);
        notify({ type: 'resolved', id: entry.id, allowed, reason });
        resolve({ allowed, id: entry.id, reason });
      };
      const timer = setTimeout(() => finish(false, 'timeout'), timeout);
      if (timer.unref) timer.unref();
      const onAbort = () => finish(false, 'cancelled');
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      pending.set(entry.id, { entry, timer, onAbort, finish });
      notify({ type: 'request', ...entry });
    });
  }

  function respond(id, allow) {
    const rec = pending.get(String(id || ''));
    if (!rec) return false;
    rec.finish(allow === true, allow === true ? 'allowed' : 'denied');
    return true;
  }

  function cancelAll(reason = 'kill_switch') {
    const ids = [...pending.keys()];
    for (const id of ids) {
      const rec = pending.get(id);
      if (rec) rec.finish(false, reason);
    }
    return ids.length;
  }

  function listPending() {
    return [...pending.values()].map((r) => ({ ...r.entry }));
  }

  function getActionLog(limit = 100) {
    return actionLog.slice(-Math.max(1, limit));
  }

  return {
    request, respond, cancelAll, listPending, getActionLog,
    classifyPermission, requiresUserApproval, parseApprovalReply,
    RISK_LEVEL
  };
}

module.exports = {
  createConsentManager,
  classifyPermission,
  requiresUserApproval,
  parseApprovalReply,
  isBrowserName,
  isMessagingContext,
  RISK_LEVEL
};
