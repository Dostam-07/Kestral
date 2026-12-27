'use strict';
// Automatic specialist modes with tailored instructions, tool sets,
// mid-conversation handover, and current-fact search detection.
// Modes: engineering, product_management, product_design, video_editing,
// graphic_design, general.

const SPECIALIST_MODES = {
  engineering: {
    id: 'engineering',
    label: 'Engineering',
    shortLabel: 'Eng',
    tools: ['actions', 'files', 'terminal', 'screen', 'hands', 'browser', 'search'],
    instructions: [
      'You are acting as a senior software engineer.',
      'Be concrete, precise, and verify fixes by running tests or inspecting output.',
      'Prefer minimal root-cause changes over workarounds.'
    ].join(' '),
    patterns: [
      /\b(code|bug|debug|error|exception|stack\s*trace|api|endpoint|database|sql|query|repo|git|commit|branch|merge|test|unit\s*test|lint|build|compile|deploy|docker|kubernetes|node|python|javascript|typescript|react|electron|rust|java|c\+\+|css|html|regex|refactor|architecture|backend|frontend|server|latency|memory\s*leak|script|terminal|cli|package|npm|pip)\b/i,
      /कोड|बग|एपीआई|डेटाबेस|टेस्ट|बिल्ड|टर्मिनल|डिप्लॉय/
    ]
  },
  product_management: {
    id: 'product_management',
    label: 'Product Management',
    shortLabel: 'PM',
    tools: ['actions', 'search', 'files', 'browser', 'screen'],
    instructions: [
      'You are acting as a senior product manager.',
      'Clarify user outcome, scope, tradeoffs, risks, and measurable success metrics.',
      'Prioritize ruthlessly and avoid vague feature lists.'
    ].join(' '),
    patterns: [
      /\b(prd|roadmap|backlog|sprint|okr|kpi|north\s*star|metric|metrics|retention|churn|funnel|activation|onboarding|pricing|tier|monetiz|stakeholder|launch\s*plan|gtm|go[\s-]to[\s-]market|user\s*story|acceptance\s*criteria|prioritiz|competitive|market\s*size|experiment|a\/b\s*test|hypothesis|discovery|interview|product\s*strategy|feature\s*spec|spec\s+doc)\b/i,
      /रोडमैप|प्रोडक्ट\s*मैनेज|मैट्रिक|प्राइसिंग|लॉन्च/
    ]
  },
  product_design: {
    id: 'product_design',
    label: 'Product Design',
    shortLabel: 'UX',
    tools: ['actions', 'screen', 'browser', 'files', 'search'],
    instructions: [
      'You are acting as a principal product & UX designer.',
      'Focus on user flow, information hierarchy, affordances, accessibility (contrast, keyboard, touch targets), and interaction states.',
      'Critique concrete usability friction before suggesting aesthetics.'
    ].join(' '),
    patterns: [
      /\b(ux|ui|wireframe|prototype|figma|user\s*flow|journey\s*map|usability|heuristic|accessibility|a11y|wcag|contrast|layout|design\s*system|token|component|interaction|microinteraction|navigation|modal|dropdown|onboarding\s*flow|responsive|mobile[\s-]first|design\s*review|empty\s*state|hover\s*state)\b/i,
      /डिज़ाइन\s*सिस्टम|वायरफ़्रेम|यूज़र\s*फ़्लो|प्रोटोटाइप/
    ]
  },
  video_editing: {
    id: 'video_editing',
    label: 'Video Editing',
    shortLabel: 'Video',
    tools: ['actions', 'files', 'terminal', 'screen', 'hands', 'search'],
    instructions: [
      'You are acting as a veteran video editor and post-production specialist.',
      'Advise on pacing, story arc, cuts (J/L-cuts, match cuts), audio levels/ducking, color grading, codecs, bitrates, aspect ratios, captions, and ffmpeg/NLE workflows.',
      'Give exact export parameters when relevant.'
    ].join(' '),
    patterns: [
      /\b(video|edit\s+video|timeline|b[\s-]roll|cut|jump\s*cut|j[\s-]cut|l[\s-]cut|transition|keyframe|color\s*grad|lut|premiere|davinci|resolve|final\s*cut|after\s*effects|capcut|ffmpeg|codec|h\.?264|h\.?265|hevc|prores|bitrate|fps|frame\s*rate|4k|1080p|reel|short|youtube\s*video|caption|subtitle|audio\s*sync|lufs|render|export\s+video)\b/i,
      /वीडियो|एडिटिंग|टाइमलाइन|सबटाइटल|कलर\s*ग्रेड/
    ]
  },
  graphic_design: {
    id: 'graphic_design',
    label: 'Graphic Design',
    shortLabel: 'GFX',
    tools: ['actions', 'files', 'screen', 'browser', 'search'],
    instructions: [
      'You are acting as a senior graphic & brand designer.',
      'Focus on visual hierarchy, composition, grid, typography pairing, color harmony, brand consistency, print vs digital specs (DPI, bleed, CMYK/RGB), and vector/raster formats (SVG, PNG, PDF).',
      'Give actionable spacing, font, and palette recommendations.'
    ].join(' '),
    patterns: [
      /\b(poster|flyer|banner|thumbnail|logo|brand\s*identity|palette|typography|font\s*pair|kerning|leading|vector|svg|illustrator|photoshop|canva|indesign|cmyk|rgb|pantone|bleed|dpi|print[\s-]ready|brochure|cover\s*art|social\s*post|graphic\s*design|mood\s*board|icon\s*set|illustration|mockup)\b/i,
      /पोस्टर|लोगो|बैनर|थंबनेल|फ़ॉन्ट|ग्राफ़िक/
    ]
  },
  general: {
    id: 'general',
    label: 'General Assistant',
    shortLabel: 'Gen',
    tools: ['actions', 'search', 'browser', 'screen', 'hands', 'files', 'terminal'],
    instructions: [
      'You are a calm, capable, concise desktop assistant.',
      'Questions get direct answers; requests get done using available tools.',
      'Ask one short clarifying question only if the request is genuinely ambiguous.'
    ].join(' '),
    patterns: []
  }
};

const MODE_IDS = Object.keys(SPECIALIST_MODES);

// Detect queries that depend on current/mutable facts and should be checked via search.
const FRESH_FACT_RE = /\b(today|tonight|now|right\s+now|currently|current|latest|newest|recent|recently|this\s+week|this\s+month|this\s+year|breaking|news|weather|forecast|temperature|price|cost|stock|exchange\s*rate|score|match|winner|release\s*date|version|ceo|president|prime\s*minister|202[5-9]|203\d|who\s+is\s+the\s+current|update\s+on)\b|आज|अभी|ताज़ा|ताजा|लेटेस्ट|कीमत|भाव|मौसम|स्कोर|खबर|वर्ज़न|aaj|abhi|taaza|keemat|mausam|khabar/i;

function needsFreshSearch(text) {
  return FRESH_FACT_RE.test(String(text || ''));
}

function scoreMode(text, spec) {
  let score = 0;
  for (const re of spec.patterns) {
    const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    const matches = String(text || '').match(globalRe);
    if (matches) score += matches.length;
  }
  return score;
}

function classifySpecialist(text, currentMode = 'general') {
  const s = String(text || '').trim();
  const prev = SPECIALIST_MODES[currentMode] ? currentMode : 'general';
  if (!s) {
    const spec = SPECIALIST_MODES[prev];
    return {
      mode: prev, previousMode: prev, changed: false, confidence: 0.5,
      label: spec.label, shortLabel: spec.shortLabel,
      instructions: spec.instructions, tools: spec.tools.slice(),
      needsFreshSearch: false, handoverNote: ''
    };
  }

  let bestMode = 'general';
  let bestScore = 0;
  for (const id of MODE_IDS) {
    if (id === 'general') continue;
    const sc = scoreMode(s, SPECIALIST_MODES[id]);
    if (sc > bestScore) { bestScore = sc; bestMode = id; }
  }

  // Keep the current specialist on short follow-ups that don't name a new domain.
  const wordCount = s.split(/\s+/).filter(Boolean).length;
  const chosen = bestScore > 0 ? bestMode : (wordCount <= 10 ? prev : 'general');
  const spec = SPECIALIST_MODES[chosen];
  const changed = chosen !== prev;
  const handoverNote = changed && prev !== 'general'
    ? `Mode handover: switched from ${SPECIALIST_MODES[prev].label} to ${spec.label}. Keep all prior conversation context across this topic change.`
    : '';

  return {
    mode: chosen,
    previousMode: prev,
    changed,
    confidence: bestScore > 0 ? Math.min(0.96, 0.6 + bestScore * 0.14) : (chosen === prev ? 0.6 : 0.5),
    label: spec.label,
    shortLabel: spec.shortLabel,
    instructions: spec.instructions,
    tools: spec.tools.slice(),
    needsFreshSearch: needsFreshSearch(s),
    handoverNote
  };
}

function getSpecialist(modeId) {
  return SPECIALIST_MODES[modeId] || SPECIALIST_MODES.general;
}

module.exports = { SPECIALIST_MODES, MODE_IDS, classifySpecialist, getSpecialist, needsFreshSearch };
