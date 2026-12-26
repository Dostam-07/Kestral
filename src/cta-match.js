'use strict';
// Cross-lingual CTA matcher: matches English, Hindi (Devanagari), and Hinglish
// (Roman) user requests against on-screen button/control labels (typically in
// English) by semantic concept, while ALWAYS preserving the exact original
// on-screen label in the reply (e.g. "Submit पर क्लिक करें").
const { detectLanguage, t } = require('./i18n');

const CTA_CONCEPTS = [
  { id: 'submit', en: ['submit', 'send form', 'post'], hi: ['जमा', 'जमा करें', 'सब्मिट', 'भेजें', 'भेजो'], hinglish: ['submit', 'jama', 'jama karo', 'bhejo', 'bhej do'] },
  { id: 'save', en: ['save', 'save settings', 'save changes', 'apply'], hi: ['सहेजें', 'सहेजो', 'सेव', 'सेव करें', 'बचाएं', 'लागू करें'], hinglish: ['save', 'save karo', 'save kar do', 'lagu karo', 'apply karo'] },
  { id: 'cancel', en: ['cancel', 'abort', 'dismiss', 'never mind'], hi: ['रद्द', 'रद्द करें', 'कैंसल', 'छोड़ें'], hinglish: ['cancel', 'cancel karo', 'radd karo', 'rehne do'] },
  { id: 'close', en: ['close', 'exit', 'quit'], hi: ['बंद', 'बंद करें', 'क्लोज़', 'क्लोज', 'बाहर निकलें'], hinglish: ['close', 'band', 'band karo', 'bahar niklo'] },
  { id: 'next', en: ['next', 'continue', 'proceed', 'forward'], hi: ['अगला', 'आगे', 'आगे बढ़ें', 'जारी रखें', 'नेक्स्ट', 'कंटिन्यू'], hinglish: ['next', 'aage', 'aage badho', 'jaari rakho', 'continue', 'continue karo'] },
  { id: 'back', en: ['back', 'previous', 'return'], hi: ['पीछे', 'वापस', 'पिछला', 'बैक'], hinglish: ['back', 'peeche', 'wapas', 'pichla'] },
  { id: 'login', en: ['sign in', 'log in', 'login', 'signin'], hi: ['लॉग इन', 'लॉगिन', 'साइन इन', 'प्रवेश करें'], hinglish: ['login', 'log in', 'sign in', 'signin'] },
  { id: 'signup', en: ['sign up', 'register', 'create account'], hi: ['साइन अप', 'रजिस्टर', 'खाता बनाएं', 'नया खाता'], hinglish: ['signup', 'sign up', 'register', 'naya account'] },
  { id: 'delete', en: ['delete', 'remove', 'trash', 'erase'], hi: ['हटाएं', 'हटाओ', 'डिलीट', 'मिटाएं'], hinglish: ['delete', 'delete karo', 'hatao', 'hata do', 'mitao'] },
  { id: 'search', en: ['search', 'find', 'look up'], hi: ['खोजें', 'खोजो', 'सर्च', 'ढूंढें'], hinglish: ['search', 'search karo', 'dhundo', 'khojo'] },
  { id: 'download', en: ['download', 'get file'], hi: ['डाउनलोड', 'डाउनलोड करें'], hinglish: ['download', 'download karo'] },
  { id: 'settings', en: ['settings', 'preferences', 'options'], hi: ['सेटिंग्स', 'सेटिंग', 'विकल्प'], hinglish: ['settings', 'setting', 'vikalp'] },
  { id: 'confirm', en: ['confirm', 'ok', 'okay', 'yes', 'allow', 'agree', 'accept'], hi: ['पुष्टि', 'पुष्टि करें', 'कन्फर्म', 'ठीक है', 'हाँ', 'स्वीकार करें', 'अनुमति दें'], hinglish: ['confirm', 'pakka', 'theek hai', 'haan', 'allow', 'ok', 'okay'] },
  { id: 'edit', en: ['edit', 'modify', 'change'], hi: ['संपादित करें', 'बदलें', 'एडिट'], hinglish: ['edit', 'edit karo', 'badlo'] },
  { id: 'add', en: ['add', 'new', 'create'], hi: ['जोड़ें', 'नया', 'बनाएं', 'ऐड'], hinglish: ['add', 'add karo', 'naya', 'banao'] },
  { id: 'refresh', en: ['refresh', 'reload', 'retry'], hi: ['रीफ्रेश', 'फिर से लोड', 'दोबारा कोशिश'], hinglish: ['refresh', 'reload', 'dobara load', 'retry'] }
];

function conceptIdsForText(text) {
  const s = String(text || '').toLowerCase();
  const hits = new Set();
  for (const c of CTA_CONCEPTS) {
    const terms = [...c.en, ...c.hi, ...c.hinglish];
    for (const term of terms) {
      const tLow = term.toLowerCase();
      if (/[\u0900-\u097F]/.test(tLow)) {
        if (s.includes(tLow)) { hits.add(c.id); break; }
      } else {
        const re = new RegExp('(?:^|[^a-z0-9])' + tLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])', 'i');
        if (re.test(s)) { hits.add(c.id); break; }
      }
    }
  }
  return hits;
}

// Match a user query in any of the 3 languages against UI controls.
// Returns best match with exact original control label, or null.
function matchCtaControl(query, controls = []) {
  const q = String(query || '').trim();
  if (!q || !Array.isArray(controls) || !controls.length) return null;
  const qLow = q.toLowerCase();
  const qConcepts = conceptIdsForText(q);
  let best = null;

  for (const c of controls) {
    if (!c || c.isPassword || !c.name || c.name === '[password field]') continue;
    const exactLabel = String(c.name).trim();
    if (!exactLabel) continue;
    const lLow = exactLabel.toLowerCase();
    let score = 0;
    let reason = '';

    // 1. Direct exact / substring match against the literal button label.
    if (qLow === lLow) { score = 100; reason = 'exact'; }
    else if (lLow.length >= 3 && qLow.includes(lLow)) { score = 85; reason = 'literal'; }
    else if (qLow.length >= 3 && lLow.includes(qLow)) { score = 75; reason = 'partial'; }

    // 2. Cross-lingual semantic concept match (e.g. Hindi "जमा करें" -> English "Submit").
    if (score < 80 && qConcepts.size > 0) {
      const lConcepts = conceptIdsForText(exactLabel + ' ' + String(c.automationId || ''));
      for (const cid of qConcepts) {
        if (lConcepts.has(cid)) {
          score = Math.max(score, 80);
          reason = 'concept:' + cid;
        }
      }
    }

    // Prefer clickable buttons/links on ties.
    if (score > 0 && /^(button|hyperlink|menuitem|tabitem)$/i.test(String(c.type || ''))) score += 5;

    if (score > 0 && (!best || score > best.score)) {
      best = { control: c, exactLabel, score, reason };
    }
  }
  return best;
}

// Formats a reply preserving the exact on-screen button label in the user's language.
function formatCtaReply(exactLabel, userQuery, fixedLang = 'auto') {
  const lang = fixedLang === 'auto' ? detectLanguage(userQuery).lang : fixedLang;
  if (lang === 'hi') return `${exactLabel} पर click करें।`;
  if (lang === 'hinglish') return `${exactLabel} par click karein.`;
  return t('cta.guide_reply', 'en', { label: exactLabel });
}

module.exports = { CTA_CONCEPTS, conceptIdsForText, matchCtaControl, formatCtaReply };
