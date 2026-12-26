'use strict';
// Rule-based task classifier. It maps a user request to a task kind and the
// capabilities a model needs. No model call is made; patterns are explicit and
// unit-tested so routing decisions stay reproducible.

const KINDS = ['vision', 'ui', 'coding', 'debugging', 'reasoning', 'research', 'document', 'structured', 'tool', 'workflow', 'long_context', 'general'];

const RULES = [
  { kind: 'vision', re: /\b(screenshot|screen|what(?:'s| is) on (?:my|the) (?:screen|display)|look at (?:this|my screen)|image|photo|picture|ocr|this picture)\b/i, needs: ['vision'] },
  { kind: 'ui', re: /\b(button|menu|dialog|window|interface|layout|ux|ui\b|accessib|design (?:review|audit))\b/i, needs: ['vision'] },
  { kind: 'debugging', re: /\b(bug|error|exception|stack ?trace|why (?:does|is) .* (?:fail|crash|throw)|debug|not working|broken|regression|traceback)\b/i, needs: ['reasoning', 'coding'] },
  { kind: 'coding', re: /\b(code|function|script|implement|refactor|program|class|api|regex|sql|compile|typescript|javascript|python|rust|go\b)\b/i, needs: ['coding'] },
  { kind: 'reasoning', re: /\b(prove|proof|theorem|logic|analy[sz]e|reason|math|calculate|derive|plan carefully|step by step|compare trade|decide between)\b/i, needs: ['reasoning'] },
  { kind: 'research', re: /\b(research|sources?|cite|literature|compare .* reviews|look up|find out about|latest news|survey)\b/i, needs: ['reasoning'] },
  { kind: 'document', re: /\b(contract|invoice|pdf|document|report|resume|essay|article|summari[sz]e (?:this|the) (?:file|doc|document)|read this)\b/i, needs: [] },
  { kind: 'structured', re: /\b(json|schema|csv|table|structured output|extract fields|as a list of objects|yaml)\b/i, needs: ['coding'] },
  { kind: 'tool', re: /\b(run (?:command|script)|execute|terminal|shell|click|type|open (?:the )?app|install|download)\b/i, needs: [] },
  { kind: 'workflow', re: /\b(automate|workflow|every (?:day|morning|week)|step by step task|long running|multi[- ]step|for each)\b/i, needs: [] }
];

function classifyTask(text) {
  const s = String(text || '').trim();
  const needs = new Set();
  const kinds = [];
  for (const r of RULES) {
    if (r.re.test(s)) { kinds.push(r.kind); r.needs.forEach((n) => needs.add(n)); }
  }
  if (!kinds.length) kinds.push('general');
  // Primary kind = highest-priority match in KINDS order.
  const kind = KINDS.find((k) => kinds.includes(k)) || 'general';
  const words = s.length / 4;
  const longContext = words > 6000 || /\b(entire (?:document|book|codebase)|whole (?:file|repo)|all of my notes|long transcript)\b/i.test(s);
  if (longContext || kinds.includes('workflow') || kinds.includes('research')) needs.add('long_context');
  return { kind, kinds, needs: [...needs], longContext };
}

module.exports = { classifyTask, KINDS };
