'use strict';
// Sensitive-screen guard: detects password managers, banking/wallet sessions,
// key vaults, and sign-in/private screens so screenshots are never sent to a
// cloud provider without explicit user consent.

const { scanSecrets } = require('./secrets');
const SENSITIVE_PROCESS_RE = /\b(1password|bitwarden|keepass|keepassxc|lastpass|dashlane|enpass|nordpass|proton\s*pass|keychain|seahorse|authy|yubico|keeper)\b/i;
const SENSITIVE_TITLE_RE = /\b(1password|bitwarden|keepass|lastpass|dashlane|enpass|password\s*manager|recovery\s*phrase|seed\s*phrase|private\s*key|two[- ]factor|2fa\s*code|online\s*banking|chase\.com|bankofamerica|wellsfargo|citibank|paypal|stripe\s+dashboard|incognito|inprivate)\b/i;
const PASSWORD_CONTROL_RE = /(?:^|[^a-z0-9])(password|passwd|passcode|passphrase|pin[-_ ]?code|cvv|cvc|security[-_ ]?code|one[-_ ]?time[-_ ]?code|otp|recovery[-_ ]?key|seed[-_ ]?phrase|api[-_ ]?secret)(?:$|[^a-z0-9])/i;

function checkSensitiveScreen({ foreground = null, windows = [], controls = [], ocrText = '' } = {}) {
  const reasons = [];
  const checkWin = (w, label) => {
    if (!w) return;
    if (SENSITIVE_PROCESS_RE.test(String(w.process || ''))) {
      reasons.push(label + ' process looks like a password manager (' + w.process + ')');
    }
    if (SENSITIVE_TITLE_RE.test(String(w.title || ''))) {
      reasons.push(label + ' title looks sensitive (' + String(w.title || '').slice(0, 60) + ')');
    }
  };
  checkWin(foreground, 'Foreground window');
  for (const w of (windows || [])) {
    if (foreground?.hwnd && w.hwnd === foreground.hwnd) continue;
    if (SENSITIVE_TITLE_RE.test(String(w.title || ''))) reasons.push('Another visible window is private');
    if (SENSITIVE_PROCESS_RE.test(String(w.process || ''))) {
      reasons.push('Visible window is a password manager (' + w.process + ')');
      break;
    }
  }
  const visibleText = [ocrText,foreground?.title,...windows.map(w=>w.title),...controls.map(c=>c.name)].join('\n');
  if (!scanSecrets(visibleText).clean) reasons.push('Possible credential visible');
  const hasPasswordField = (controls || []).some((c) => c && (c.isPassword || c.name === '[password field]' || PASSWORD_CONTROL_RE.test(String(c.name || '') + ' ' + String(c.automationId || ''))));
  if (hasPasswordField) reasons.push('Window exposes a password or secret input field');
  if (ocrText && /(seed phrase|recovery code|-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,})/i.test(ocrText)) {
    reasons.push('Screen text appears to contain a secret or recovery phrase');
  }
  return { sensitive: reasons.length > 0, reasons: [...new Set(reasons)] };
}

function isPasswordElement(el) {
  if (!el || typeof el !== 'object') return false;
  if (el.isPassword === true) return true;
  if (el.name === '[password field]') return true;
  const role = String(el.type || el.role || '').toLowerCase();
  if (/secure/.test(role)) return true;
  const hint = (String(el.name || '') + ' ' + String(el.automationId || '') + ' ' + String(el.windowTitle || '')).trim();
  return PASSWORD_CONTROL_RE.test(hint);
}

function fieldIdentity(field) {
  if (!field?.ok || isPasswordElement(field)) return '';
  return JSON.stringify([field.runtimeId,field.type,field.automationId,field.name]);
}
module.exports = { fieldIdentity, checkSensitiveScreen, isPasswordElement, SENSITIVE_PROCESS_RE, SENSITIVE_TITLE_RE, PASSWORD_CONTROL_RE };
