'use strict';
// Encryption at rest for Perch data (clipboard contents, calendar feed URLs,
// meeting transcripts, scripts). Prefers Electron safeStorage (DPAPI/Keychain/
// libsecret); falls back to a local AES-256-GCM key stored 0600 in userData.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function createPerchCrypto({ userData, safeStorage }) {
  fs.mkdirSync(userData, { recursive: true });
  const keyFile = path.join(userData, 'perch.key');
  let fallbackKey = null;

  function getFallbackKey() {
    if (fallbackKey) return fallbackKey;
    try {
      const raw = fs.readFileSync(keyFile);
      if (raw.length === 32) { fallbackKey = raw; return fallbackKey; }
    } catch { /* create below */ }
    fallbackKey = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, fallbackKey, { mode: 0o600 });
    return fallbackKey;
  }

  const osAvailable = () => {
    try {
      return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
    } catch { return false; }
  };

  function mode() {
    return osAvailable() ? 'os' : 'local-aes';
  }

  function encrypt(plain) {
    const text = String(plain === undefined || plain === null ? '' : plain);
    if (osAvailable()) {
      try {
        const buf = safeStorage.encryptString(text);
        return 'os:v1:' + Buffer.from(buf).toString('base64');
      } catch { /* fall through to local AES */ }
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getFallbackKey(), iv);
    const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return 'aes:v1:' + iv.toString('base64') + ':' + tag.toString('base64') + ':' + ct.toString('base64');
  }

  function decrypt(payload) {
    const s = String(payload || '');
    if (!s) return '';
    if (s.startsWith('os:v1:')) {
      if (!osAvailable()) return '';
      try {
        return safeStorage.decryptString(Buffer.from(s.slice(6), 'base64'));
      } catch { return ''; }
    }
    if (s.startsWith('aes:v1:')) {
      try {
        const parts = s.slice(7).split(':');
        const iv = Buffer.from(parts[0], 'base64');
        const tag = Buffer.from(parts[1], 'base64');
        const ct = Buffer.from(parts[2], 'base64');
        const decipher = crypto.createDecipheriv('aes-256-gcm', getFallbackKey(), iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      } catch { return ''; }
    }
    // Plaintext legacy value (never written by this module) is treated as empty.
    return '';
  }

  return { encrypt, decrypt, mode, keyFile };
}

module.exports = { createPerchCrypto };
