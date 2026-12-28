'use strict';

// Two Escape presses inside one second stop the current task without latching
// the emergency lock. Typing in an input is not a stop gesture.
function createDoubleEscape({ windowMs = 1000, onDouble = () => {}, now = () => Date.now() } = {}) {
  let last = 0;
  function press(meta = {}) {
    if (meta.repeat || meta.ctrlKey || meta.altKey || meta.metaKey || meta.shiftKey) return false;
    const t = now();
    if (last && t - last <= windowMs) {
      last = 0;
      try { onDouble(); } catch { /* ignore handler errors */ }
      return true;
    }
    last = t;
    return false;
  }
  function reset() { last = 0; }
  return { press, reset };
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable === true;
}

module.exports = { createDoubleEscape, isTypingTarget };
