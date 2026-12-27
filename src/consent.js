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
// Accessible button / control labels that send a message or email, in English and Hindi.
const SEND_LABEL_RE = /\b(send(?:\s+(?:message|email|mail|now))?|submit|reply|post|publish|tweet|send\s+message|send\s+email|send\s+mail|confirm\s+and\s+send)\b|भेजो|भेजें|भेज\s*दो|भेजना|सेंड|जमा\s*करें|जमा\s*करो|सबमिट|पोस्ट(?:\s*करें|\s*करो)?|उत्तर\s*दें|जवाब\s*दें|प्रकाशित|ट्वीट|मेल\s*भेज|संदेश\s*भेज/i;
const SEND_ACTION_RE = /(?:^|[._\s-])(send|send_message|send_email|send_mail|sendmessage|sendemail|mail[._]send|email[._]send|post|publish|tweet|reply|submit)(?:$|[._\s-])/i;
const MESSAGING_APP_RE = /\b(whatsapp|telegram|discord|slack|teams|outlook|gmail|mail|thunderbird|messages|signal|instagram|twitter|x\.com|messenger|linkedin|sms|chat)\b/i;
const GENERIC_TARGET_RE = /^(?:(?:the|a|an)\s+)?(?:button|icon|it|this|that|there|here|control|field|box|link|item|option|image|symbol)$/i;

const APPROVAL_YES_RE = /^(?:(?:ok(?:ay)?|alright|sure|please)\s*,?\s*)?(?:yes|yep|yeah|yup|approve|approved|confirm|confirmed|allow|go\s+ahead|do\s+it|proceed|haan(?:\s+ji)?|ha(?:\s+ji)?|kar\s*do|theek\s+hai|हाँ|हां|कर\s*दो|ठीक\s+है)[!.,।?\s]*$/i;
const APPROVAL_NO_RE = /^(?:(?:ok(?:ay)?|actually)\s*,?\s*)?(?:no|nope|nah|deny|reject|cancel|don'?t|do\s+not|stop|never\s*mind|nahi|mat\s*karo|नहीं|मत\s*करो|रद्द)[!.,।?\s]*$/i;

function isBrowserName(name) {
  const s = String(name || '');
  if (!s) return false;
  // Fixed list for well-known names, plus every browser registered with the OS
  // (Comet, Arc, Zen, custom Chromium builds …) discovered in ./browsers.js.
  return BROWSER_RE.test(s) || require('./browsers').isRegisteredBrowser(s);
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

function collectContext(req = {}) {
  const p = req.payload && typeof req.payload === 'object' ? req.payload : {};
  const action = String(req.action || p.op || '').toLowerCase();
  const summary = String(req.summary || '');
  const detail = String(req.detail || '');
  const control = req.control || req.element || (p.control && typeof p.control === 'object' ? p.control : null) || null;
  const targetLabel = [
    req.target, req.targetName, req.accessibleName, req.label, req.controlName,
    control && (control.name || control.label), p.target, p.targetName, p.accessibleName, p.label, p.controlName
  ].filter((x) => x !== undefined && x !== null && String(x).trim()).map((x) => String(x).trim()).filter((x,i,labels) => labels.indexOf(x) === i).join(' ');
  const appText = [
    req.focusedApp, req.app, p.app, req.process, p.process,
    req.targetWindowTitle, p.targetWindowTitle, req.windowTitle, p.windowTitle,
    req.focusedWindow && (req.focusedWindow.process || req.focusedWindow.title || ''),
    p.focusedWindow && (p.focusedWindow.process || p.focusedWindow.title || '')
  ].filter(Boolean).join(' ');
  const keys = (Array.isArray(req.keys) ? req.keys : (Array.isArray(p.keys) ? p.keys : [])).map((k) => String(k).toLowerCase());
  const singleKey = String(req.key || p.key || '').toLowerCase();
  return { action, summary, detail, payload: p, targetLabel, appText, appAndSummary: [appText, summary, detail].join(' '), keys, singleKey };
}

// One decision function: does this action need user approval?
// Returns { ask: boolean, reason: '' | 'close_browser' | 'send_message' }.
function classifyApproval(actionOrReq, context = {}) {
  const req = (actionOrReq && typeof actionOrReq === 'object')
    ? { ...(context || {}), ...actionOrReq }
    : { ...(context || {}), action: actionOrReq };
  const c = collectContext(req);
  const a = c.action;

  // Single tab close never asks (even in a browser).
  const isTabClose = a === 'close_tab' || /(?:^|[._\s])close[._\s]?tab(?:$|[._\s])/i.test(a)
    || (a === 'keys.chord' && !c.keys.includes('shift')
      && (c.keys.includes('ctrl') || c.keys.includes('control') || c.keys.includes('cmd') || c.keys.includes('meta'))
      && c.keys.includes('w'));
  if (isTabClose) return { ask: false, reason: '' };

  // Rule (a): closing or quitting a browser app or browser window.
  const isWindowCloseChord = a === 'keys.chord' && (
    (c.keys.includes('alt') && c.keys.includes('f4'))
    || ((c.keys.includes('ctrl') || c.keys.includes('control') || c.keys.includes('cmd') || c.keys.includes('meta'))
      && (c.keys.includes('q') || (c.keys.includes('shift') && c.keys.includes('w'))))
  );
  const isCloseOp = /(?:^|[._\s])(close(?:_?(?:app|window|active))?|quit(?:_app)?|exit)(?:$|[._\s])/i.test(a)
    || (['click', 'mouse.click'].includes(a) && /^(?:close(?: window)?|quit|exit)$/i.test(c.targetLabel));
  if (isCloseOp || isWindowCloseChord) {
    const browserKnown = isBrowserName(c.appAndSummary) || isBrowserName(c.targetLabel);
    if (browserKnown) return { ask: true, reason: 'close_browser' };
    // A window-close shortcut with no window information might be a browser window.
    if (isWindowCloseChord && !c.appText.trim()) return { ask: true, reason: 'close_browser' };
  }

  // Rule (b): sending a message or email.
  // Explicit send/message actions (but not typing text tools).
  const nonSendAction = ['keys.text', 'keys.slow', 'keys.copy', 'keys.press', 'copy', 'open_app', 'open_url', 'open_file', 'type_text', 'type', 'ask', 'send_text'].includes(a);
  if (!nonSendAction && SEND_ACTION_RE.test(a)) return { ask: true, reason: 'send_message' };

  const isClick = a === 'mouse.click' || a === 'click' || /(?:^|[._])click(?:$|[._])/.test(a);
  const ifMaySend = req.sendsMessage === true || c.payload.sendsMessage === true || req.maySend === true || c.payload.maySend === true;
  if (ifMaySend) return { ask: true, reason: 'send_message' };

  if (isClick) {
    let clickLabel = c.targetLabel.trim();
    if (!clickLabel && /\b(click|press|tap)\b/i.test(c.summary)) {
      clickLabel = c.summary.replace(/^.*?\b(?:click|press|tap)\b\s*(?:on\s+)?/i, '').replace(/^["'“”]+|[\s"'“”,.]+$/g, '').trim();
    }
    if (/^(?:submit|जमा करें|सबमिट)(?:\s+submit)*$/i.test(clickLabel) && !isMessagingContext(c.appText)) return { ask: false, reason: '' };
    if (clickLabel && SEND_LABEL_RE.test(clickLabel)) return { ask: true, reason: 'send_message' };
    // A click with no useful accessible name in a messaging/mail app might send: ask.
    if ((!clickLabel || GENERIC_TARGET_RE.test(clickLabel.trim())) && isMessagingContext(c.appText)) {
      return { ask: true, reason: 'send_message' };
    }
  }

  const embeddedEnter = ['keys.text','keys.slow'].includes(a) && /[\r\n]/.test(c.payload.text || req.text || '');
  const isEnterKey = embeddedEnter || c.singleKey === 'enter' || c.singleKey === 'return'
    || (c.keys.length === 1 && (c.keys[0] === 'enter' || c.keys[0] === 'return'));
  if (isEnterKey && isMessagingContext(c.appText)) return { ask: true, reason: 'send_message' };

  const isCtrlEnter = (a === 'keys.chord' || c.keys.length > 1)
    && (c.keys.includes('ctrl') || c.keys.includes('control') || c.keys.includes('cmd') || c.keys.includes('meta'))
    && (c.keys.includes('enter') || c.keys.includes('return'));
  if (isCtrlEnter && (!c.appText.trim() || isMessagingContext(c.appText))) return { ask: true, reason: 'send_message' };

  return { ask: false, reason: '' };
}

// Public single decision function: needsApproval(action, context) -> boolean.
function needsApproval(action, context = {}) {
  return classifyApproval(action, context).ask;
}

function classifyPermission(req = {}) {
  return classifyApproval(req);
}

function requiresUserApproval(req) {
  return needsApproval(req);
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
    if (!promptAll && !needsApproval({ ...req, action, summary, detail, payload })) {
      logDecision(entry.action, entry.summary, 'auto_allowed', 'auto');
      notify({ type: 'action_logged', ...entry, allowed: true, reason: 'auto_allowed' });
      return Promise.resolve({ allowed: true, id: entry.id, reason: 'auto_allowed', auto: true });
    }

    // Never allow the displayed card and the spoken answer to refer to different actions.
    if (pending.size) return Promise.resolve({ allowed: false, reason: 'approval_pending' });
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
    classifyPermission, requiresUserApproval, needsApproval, parseApprovalReply
  };
}

module.exports = {
  createConsentManager,
  classifyPermission,
  classifyApproval,
  needsApproval,
  requiresUserApproval,
  parseApprovalReply
};
