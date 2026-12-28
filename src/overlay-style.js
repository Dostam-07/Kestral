'use strict';

const DEFAULT_OVERLAY_STYLE = Object.freeze({ backgroundColor: '#1e1b30', textColor: '#f4f2ff' });

const NAMED_COLORS = {
  blue: '#2563eb', navy: '#1e3a8a', sky: '#38bdf8', cyan: '#06b6d4', teal: '#0d9488',
  green: '#16a34a', lime: '#65a30d', yellow: '#eab308', amber: '#f59e0b', orange: '#ea580c',
  red: '#dc2626', coral: '#d84f48', pink: '#db2777', purple: '#7c3aed', violet: '#6d28d9',
  white: '#ffffff', black: '#000000', grey: '#6b7280', gray: '#6b7280', dark: '#1e1b30', light: '#f4f2ff',
  neela: '#2563eb', hara: '#16a34a', lal: '#dc2626', peela: '#eab308', safed: '#ffffff', kala: '#000000'
};

function normalizeColor(value) {
  let s = String(value || '').trim().toLowerCase().replace(/[.!?।]+$/, '');
  if (!s) return '';
  const named = NAMED_COLORS[s];
  if (named) return named;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  return '';
}

function normalizeOverlayStyle(value) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    backgroundColor: normalizeColor(v.backgroundColor) || DEFAULT_OVERLAY_STYLE.backgroundColor,
    textColor: normalizeColor(v.textColor) || DEFAULT_OVERLAY_STYLE.textColor
  };
}

function targetKey(word) {
  const w = String(word || '').toLowerCase();
  if (/^(?:text|words?|font|label|note text|पाठ|शब्द)$/.test(w)) return 'textColor';
  if (/^(?:background|bg|overlay|bubble|note|backdrop|पृष्ठभूमि|बैकग्राउंड)$/.test(w)) return 'backgroundColor';
  return '';
}

// Parse an explicit request to change the on-screen words or background.
function parseCommand(raw) {
  let input = String(raw || '').trim().replace(/^(?:(?:please|hey kestrel|kestrel|zara|कृपया)[,\s]+)+/i, '');
  if (!input) return null;
  if (/^(?:(?:reset|restore|clear) (?:the )?(?:(?:overlay|bubble|note) )?(?:colou?rs?|style|appearance)|(?:overlay|bubble) (?:colou?rs?|style) reset|रंग रीसेट करो)[.!?।]*$/i.test(input)) {
    return { reset: true, patch: { ...DEFAULT_OVERLAY_STYLE } };
  }
  let target = '';
  let colorText = '';
  let m = /^(?:change|set)\s+(?:the\s+)?colou?r\s+of\s+(?:the\s+)?(text|words?|font|background|bg|overlay|bubble|note|backdrop)\s+(?:to|into)\s+(.+)$/i.exec(input);
  if (m) { target = targetKey(m[1]); colorText = m[2]; }
  if (!target) {
    m = /^(?:change|set|make|turn|paint)\s+(?:the\s+)?(?:(overlay|bubble|note|text|words|font|background|bg|backdrop|पृष्ठभूमि|पाठ)\s+)?(?:colou?r\s+)?(?:to\s+|into\s+)?(.+)$/i.exec(input);
    if (m) {
      const possibleTarget = targetKey(m[1]);
      const maybeWhole = targetKey(String(m[2] || '').trim());
      if (possibleTarget) { target = possibleTarget; colorText = m[2]; }
      else if (maybeWhole && !normalizeColor(m[2])) { target = maybeWhole; colorText = ''; }
      else { target = 'backgroundColor'; colorText = m[2]; }
    }
  }
  if (!target) {
    m = /^(background|bg|text|overlay|bubble|note|backdrop|पृष्ठभूमि|पाठ)\s+(?:ka\s+)?(?:rang|colou?r)\s+(.+?)\s+(?:karo|kar do|set karo|badlo|बदलो)$/i.exec(input);
    if (m) { target = targetKey(m[1]); colorText = m[2]; }
  }
  if (!target) return null;
  const color = normalizeColor(colorText);
  if (!color) return null;
  return { reset: false, target, color, patch: { [target]: color } };
}

module.exports = { DEFAULT_OVERLAY_STYLE, NAMED_COLORS, normalizeColor, normalizeOverlayStyle, parseCommand };
