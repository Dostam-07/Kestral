'use strict';
// Secret and credential filter. Scans outgoing text (automation typing,
// clipboard copy, cloud prompts, feedback notes, exports) to prevent
// accidental leakage of API keys, tokens, private keys, passwords, or cards.

const PATTERNS = [
  { kind: 'openai_key', label: 'OpenAI-style API key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'anthropic_key', label: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g },
  { kind: 'google_api_key', label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { kind: 'nvidia_key', label: 'NVIDIA API key', re: /\bnvapi-[0-9A-Za-z_-]{20,}\b/g },
  { kind: 'openrouter_key', label: 'OpenRouter API key', re: /\bsk-or-[0-9A-Za-z_-]{20,}\b/g },
  { kind: 'github_token', label: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{25,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { kind: 'aws_access_key', label: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'slack_token', label: 'Slack token', re: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
  { kind: 'jwt', label: 'JWT token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { kind: 'private_key', label: 'PEM private key', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g },
  { kind: 'bearer_header', label: 'Bearer token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}/gi },
  { kind: 'url_credentials', label: 'URL with embedded credentials', re: /\b(?:https?|postgres|postgresql|mysql|mongodb|redis):\/\/[^/\s:@]+:[^/\s@]+@[^\s]+/gi },
  { kind: 'kv_secret', label: 'Password or secret assignment', re: /\b(?:password|passwd|pwd|api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\s*[:=]\s*["']?([^\s"';,]{4,})["']?/gi }
];

function luhnCheck(digits) {
  const s = String(digits || '').replace(/\D/g, '');
  if (s.length < 13 || s.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let n = Number(s[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function previewMatch(m) {
  const s = String(m || '');
  if (s.length <= 10) return '****';
  return s.slice(0, 4) + '...' + s.slice(-3);
}

function scanSecrets(text) {
  const s = String(text || '');
  if (!s) return { clean: true, findings: [] };
  const findings = [];
  for (const p of PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags);
    let m;
    while ((m = re.exec(s)) !== null) {
      findings.push({ kind: p.kind, label: p.label, index: m.index, length: m[0].length, preview: previewMatch(m[0]) });
      if (findings.length >= 25) break;
    }
    if (findings.length >= 25) break;
  }
  // Credit card candidate check (Luhn verified to avoid false positives on IDs/timestamps).
  const ccRe = /\b(?:\d[ -]?){13,19}\b/g;
  let cm;
  while ((cm = ccRe.exec(s)) !== null && findings.length < 25) {
    const digits = cm[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnCheck(digits)) {
      findings.push({ kind: 'credit_card', label: 'Payment card number', index: cm.index, length: cm[0].length, preview: '****-' + digits.slice(-4) });
    }
  }
  return { clean: findings.length === 0, findings };
}

function redactSecrets(text) {
  let out = String(text || '');
  for (const p of PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags);
    out = out.replace(re, '[REDACTED:' + p.kind + ']');
  }
  out = out.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 && luhnCheck(digits) ? '[REDACTED:credit_card]' : m;
  });
  return out;
}

module.exports = { scanSecrets, redactSecrets, luhnCheck, PATTERNS };
