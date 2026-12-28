'use strict';
// Model tool loop. The model may call tools; every call runs through the same
// executor, permission policy and verification as a typed command, and the
// result goes back to the model until it answers. Providers without native tool
// support get a structured-output fallback (a JSON decision prompt).

function parseJsonDecision(text) {
  const s = String(text || '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return null; }
}

function jsonFallbackInstructions(tools) {
  const lines = tools.map((t) => '- ' + t.name + ': ' + (t.description || '') + ' Arguments JSON schema: ' + JSON.stringify(t.parameters || { type: 'object', properties: {} })).join('\n');
  return [
    'You can use tools. Reply with ONLY one JSON object and nothing else.',
    'To call a tool: {"tool":"<name>","arguments":{...}}',
    'When you are done (or no tool is needed): {"answer":"<short final reply>"}',
    'Tools:',
    lines
  ].join('\n');
}

function renderHistoryForJson(messages) {
  return messages.map((m) => {
    if (m.role === 'user') return 'User: ' + m.text;
    if (m.role === 'assistant') return 'Assistant: ' + (m.text || '');
    if (m.role === 'assistant_tool') return 'Assistant called: ' + m.calls.map((c) => c.name + '(' + JSON.stringify(c.args || {}) + ')').join(', ');
    if (m.role === 'tool') return 'Tool result (' + m.name + '): ' + m.text;
    return '';
  }).filter(Boolean).join('\n');
}

async function runToolLoop(options) {
  const {steering,signal}=options;
  const changes=[];
  let pending;
  if(steering) steering.adjust = direction => {
    if(signal?.aborted || !direction.trim() || direction.length>2000) throw Error('Use a shorter instruction for an active task.');
    changes.push(direction);
    steering.revised=true;
    // Cancel only a pending inference. An action already dispatched finishes
    // once. Its result remains in the tool history for the revised decision.
    pending?.abort();
    return 'Updated the instructions for the remaining work.';
  };
  try {
    return await runSteps(options,changes,async fn=>{
      pending=new AbortController();
      try {
        const combined=signal?AbortSignal.any([signal,pending.signal]):pending.signal;
        return await fn(combined);
      } catch(error) {
        if (!changes.length && !signal?.aborted) throw error;
      } finally { pending=undefined; }
    });
  } finally { if(steering) delete steering.adjust; }
}

async function runSteps({ text, system = '', history = [], tools = [], toolCall, completeJson = null, execute, maxSteps = 6, onStep = () => {}, signal = null },changes,infer) {
  const messages = [...history, { role: 'user', text }];
  const steps = [];
  const stopped = () => ({ok:false, steps, error:'Stopped.', cancelled:true});
  let native = true;
  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) return stopped();
    for(const change of changes.splice(0)) {
      messages.push({role:'user',text:'Update the remaining task. Keep completed work and do not repeat it. '+change});
    }
    let res = null;
    if (native) {
      try {
        res = await infer(nextSignal=>toolCall({ system, history: messages, tools, signal:nextSignal }));
      } catch (e) {
        // A provider or model that refuses tool definitions falls back to JSON.
        if (e && (e.status === 400 || e.status === 422 || e.status === 404) && completeJson) native = false;
        else throw e;
      }
    }
    if (signal?.aborted) return stopped();
    if (changes.length) { step--; continue; }
    if (!native) {
      if (!completeJson) throw new Error('This model does not accept tool definitions and no fallback is available.');
      const raw = await infer(nextSignal=>completeJson({ system: system + '\n\n' + jsonFallbackInstructions(tools), prompt: renderHistoryForJson(messages), signal:nextSignal }));
      if (changes.length) { step--; continue; }
      const decision = parseJsonDecision(raw);
      if (decision && decision.tool) res = { text: '', calls: [{ id: 'json_' + step, name: String(decision.tool), args: decision.arguments || decision.args || {} }] };
      else res = { text: String((decision && (decision.answer || decision.reply)) || raw || ''), calls: [] };
    }
    if (signal?.aborted) return stopped();
    if (!res) throw new Error('The model did not answer.');
    if (Array.isArray(res.calls) && res.calls.length) {
      const accepted=[];
      messages.push({ role: 'assistant_tool', calls: accepted, text: res.text || '' });
      for (const call of res.calls) {
        if (signal?.aborted) return stopped();
        if (steps.length >= maxSteps || steps.some(s=>!s.ok)) {
          return {ok:false,steps,error:steps.find(s=>!s.ok)?.message || 'Step limit reached.'};
        }
        // Only an independent user turn can authorize work after observing external text.
        if (steps.some(s => ['look_at_screen','get_clipboard'].includes(s.name))) {
          return {ok:false,blocked:true,steps,error:'I read the text. Please name the next action yourself.'};
        }
        if (call.name === 'get_clipboard' && !/\bclip\s*board\b|क्लिपबोर्ड/i.test(text)) {
          return {ok:false,blocked:true,steps,error:'Please ask explicitly to read the clipboard.'};
        }
        // Leave no unmatched tool IDs in provider history when we discard a batch.
        if (changes.length) break;
        accepted.push(call);
        let out;
        try { out = await execute(call.name, call.args || {}, { signal }); }
        catch (e) { out = { ok: false, message: String((e && e.message) || e) }; }
        const record = { name: call.name, args: call.args || {}, ok: !!(out && out.ok), message: String((out && (out.message || out.error)) || '') };
        steps.push(record);
        if (signal?.aborted) return stopped();
        onStep(record);
        if (out?.needsChoice || out?.cancelled || out?.refused) {
          return {ok:false,steps,error:record.message,needsChoice:!!out.needsChoice};
        }
        messages.push({ role: 'tool', id: call.id, name: call.name, text: JSON.stringify(out || { ok: false }) });
      }
      continue;
    }
    return { ok: true, text: String(res.text || '').trim(), steps };
  }
  return { ok: false, text: '', steps, error: 'The task needed more than ' + maxSteps + ' tool steps.' };
}

module.exports = { runToolLoop, parseJsonDecision, jsonFallbackInstructions };
