'use strict';
// sendMessage in a mail app (Gmail): the send shortcut is Ctrl+Enter (Cmd+Enter on
// macOS), and a mail is only reported as sent once the compose window is really
// gone. Approval comes through the same spoken replies as the app ("haan" = yes,
// "nahi" = no).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createActionExecutor } = require('../src/action-executor');
const { createConsentManager, parseApprovalReply } = require('../src/consent');

function mailHarness({ reply, platform = 'win32', onSend }) {
  const ops = [];
  let foreground = null;
  let windows = [];

  const platformAdapter = {
    getWindows: async () => ({ ok: true, foreground, windows: windows.slice() }),
    focusWindow: async () => true,
    capabilities: () => ({})
  };
  let hash = 'h1';
  const hands = {
    execute: async (op) => {
      ops.push(op);
      if (onSend) onSend({ op, state: { setForeground: (w) => { foreground = w; }, setWindows: (list) => { windows = list; } } });
      if (op.op === 'keys.press') hash = 'h2';
      return { ok: true };
    }
  };
  const consent = createConsentManager({
    notify: (e) => {
      if (e.type !== 'request') return;
      const decision = parseApprovalReply(reply);
      setImmediate(() => consent.respond(e.id, decision === true));
    },
    timeoutMs: 2000
  });
  const executor = createActionExecutor({
    platformAdapter, hands, consent, platform,
    sleep: async () => {},
    captureHash: async () => hash,
    composeGoneTimeoutMs: 40
  });
  return {
    executor, ops,
    setWindows: (list, fg) => { windows = list; foreground = fg || list[0] || null; }
  };
}

function gmailWindows() {
  return {
    inbox: { hwnd: 100, title: 'Inbox (3) - me@gmail.com - Gmail', process: 'chrome' },
    compose: { hwnd: 201, title: 'New Message - Gmail', process: 'chrome' }
  };
}

test('Gmail + haan: presses Ctrl+Enter and reports sent only after the compose window closes', async () => {
  const { inbox, compose } = gmailWindows();
  let closed = false;
  const h = mailHarness({
    reply: 'haan',
    onSend: ({ op, state }) => {
      if (op.op === 'keys.chord' && op.keys.includes('enter')) {
        closed = true;
        state.setWindows([inbox]);
        state.setForeground(inbox);
      }
    }
  });
  h.setWindows([inbox, compose], compose);
  const r = await h.executor.sendMessage({ recipient: 'harry@example.com', message: 'Lunch at 1?' });
  assert.equal(closed, true, 'the send chord was pressed');
  assert.equal(r.ok, true);
  assert.equal(r.verified, true);
  assert.match(r.message, /compose window closed/);
  assert.deepEqual(h.ops.map((o) => o.op), ['keys.text', 'keys.chord']);
  assert.deepEqual(h.ops[1].keys, ['ctrl', 'enter']);
  assert.ok(!h.ops.some((o) => o.op === 'keys.press' && o.key === 'enter'), 'a mail is never sent with a bare Enter');
});

test('Gmail + haan: a compose window that stays open (even retitled) is never reported as sent', async () => {
  const { inbox, compose } = gmailWindows();
  const h = mailHarness({
    reply: 'haan',
    onSend: ({ op, state }) => {
      if (op.op === 'keys.chord' && op.keys.includes('enter')) {
        // Gmail renames the compose window to the subject; the window is still open.
        const retitled = { ...compose, title: 'Re: lunch - Gmail' };
        state.setWindows([inbox, retitled]);
        state.setForeground(retitled);
      }
    }
  });
  h.setWindows([inbox, compose], compose);
  const r = await h.executor.sendMessage({ recipient: 'harry@example.com', message: 'Lunch at 1?' });
  assert.equal(r.ok, false);
  assert.equal(r.verified, false);
  assert.match(r.error, /compose window is still open/);
  assert.equal(r.draft, 'Lunch at 1?');
  assert.equal(h.ops.filter((o) => o.op === 'keys.chord').length, 1);
});

test('Gmail + nahi: nothing is typed or sent and the draft is kept', async () => {
  const { inbox, compose } = gmailWindows();
  const h = mailHarness({ reply: 'nahi' });
  h.setWindows([inbox, compose], compose);
  const r = await h.executor.sendMessage({ recipient: 'harry@example.com', message: 'Lunch at 1?' });
  assert.equal(r.ok, false);
  assert.equal(r.cancelled, true);
  assert.equal(r.verified, false);
  assert.equal(r.draft, 'Lunch at 1?');
  assert.equal(h.ops.length, 0, 'no keystroke is sent when the reply is nahi');
});

test('Gmail on macOS uses Cmd+Enter, not a bare Enter', async () => {
  const { inbox, compose } = gmailWindows();
  const h = mailHarness({
    reply: 'haan',
    platform: 'darwin',
    onSend: ({ op, state }) => {
      if (op.op === 'keys.chord' && op.keys.includes('enter')) {
        state.setWindows([inbox]);
        state.setForeground(inbox);
      }
    }
  });
  h.setWindows([inbox, compose], compose);
  const r = await h.executor.sendMessage({ recipient: 'harry@example.com', message: 'Lunch at 1?' });
  assert.equal(r.ok, true);
  assert.deepEqual(h.ops.find((o) => o.op === 'keys.chord').keys, ['cmd', 'enter']);
});

test('chat apps keep sending with Enter and verify through the screen change', async () => {
  const chat = { hwnd: 300, title: 'WhatsApp', process: 'WhatsApp' };
  const h = mailHarness({ reply: 'haan' });
  h.setWindows([chat], chat);
  const r = await h.executor.sendMessage({ recipient: 'Harry', message: 'On my way' });
  assert.equal(r.ok, true);
  assert.equal(r.verified, true);
  assert.deepEqual(h.ops.map((o) => o.op), ['keys.text', 'keys.press']);
  assert.equal(h.ops[1].key, 'enter');
});

test('approval is not transferable to another conversation in the same window',async () => {
  const chat = {hwnd:71,title:'Harry - Slack',process:'slack'};
  const h = mailHarness({reply:'yes',onSend:({op,state})=>{
    if (op.op==='keys.text') state.setForeground({...chat,title:'Someone Else - Slack'});
  }});
  h.setWindows([chat],chat);
  const r = await h.executor.sendMessage({recipient:'Harry',message:'Hello'});
  assert.equal(r.ok,false);
  assert.deepEqual(h.ops.map(op=>op.op),['keys.text']);
});
test('parse direct email addresses and Hindi recipients without losing the draft',()=>{
  const {parseSendCommand} = require('../src/commands');
  assert.equal(parseSendCommand('send an email to harry@example.com: hello')?.recipient,'harry@example.com');
  assert.equal(parseSendCommand('प्रिया को संदेश भेजो: नमस्ते')?.message,'नमस्ते');
});
