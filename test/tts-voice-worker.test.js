'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createTTS, sanitizeSpeechText, clampRate } = require('../src/tts');
const { createVoiceWorker } = require('../src/voice');

function makeFakeProc({ autoCloseMs = 30, exitCode = 0, stdoutData = '' } = {}) {
  const child = new EventEmitter();
  child.stdinData = '';
  child.killed = false;
  child.stdin = {
    destroyed: false,
    end: (d) => { child.stdinData += String(d || ''); },
    write: (d) => { child.stdinData += String(d || ''); }
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {
    child.killed = true;
    child.emit('close', null);
  };
  if (autoCloseMs !== null) {
    setTimeout(() => {
      if (child.killed) return;
      if (stdoutData) child.stdout.emit('data', stdoutData);
      child.emit('close', exitCode);
    }, autoCloseMs);
  }
  return child;
}

test('TTS strips markdown and clamps rate safely', () => {
  assert.equal(sanitizeSpeechText('See [docs](https://example.com) and ```js\ncode\n``` now.'), 'See docs and code block omitted now.');
  assert.equal(clampRate(10), 2.0);
  assert.equal(clampRate(0.1), 0.5);
});

test('TTS dispatches via stdin across win32, darwin, and linux and supports interrupt/stop', async () => {
  const seen = [];
  const winTts = createTTS({
    platform: 'win32',
    spawnImpl: (exe, args, opts) => {
      const p = makeFakeProc({ autoCloseMs: 20 });
      seen.push({ exe, args, opts, proc: p });
      return p;
    }
  });
  const r1 = await winTts.speak('hello; Remove-Item -Force C:\\');
  assert.equal(r1.ok, true);
  assert.equal(seen[0].proc.stdinData, 'hello; Remove-Item -Force C:\\');
  assert.ok(!seen[0].args.join(' ').includes('Remove-Item'), 'text must never be passed in CLI args');

  const macTts = createTTS({
    platform: 'darwin',
    findBinImpl: () => '/usr/bin/say',
    spawnImpl: (exe, args) => {
      const p = makeFakeProc({ autoCloseMs: null });
      seen.push({ exe, args, proc: p });
      return p;
    }
  });
  const speakingPromise = macTts.speak('Long paragraph being read aloud');
  assert.equal(macTts.isSpeaking(), true);
  assert.equal(macTts.stop(), true);
  const res = await speakingPromise;
  assert.equal(res.interrupted, true);
  assert.equal(macTts.isSpeaking(), false);

  const linNone = createTTS({ platform: 'linux', findBinImpl: () => null });
  const rLin = await linNone.speak('hi');
  assert.equal(rLin.ok, false);
  assert.equal(rLin.fallback, 'web-speech');
});

test('idle shutdown waits for the last active transcription to finish', async () => {
  const proc = makeFakeProc({autoCloseMs:null});
  const worker = createVoiceWorker({idleShutdownMs:25, spawnImpl:()=>{
    setImmediate(()=>proc.stdout.emit('data', '{"ready":true}\n'));
    return proc;
  }});
  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const run = () => worker.transcribe('sample.wav','en',{info:{python:'python'},model:'base',threads:2});
  const reply = id => proc.stdout.emit('data',JSON.stringify({id,ok:true,text:'ready'})+'\n');
  try {
    proc.stdin.write = () => true;
    const first = run();
    await new Promise(resolve=>setImmediate(resolve));
    const last = run();
    await wait(55);
    assert.ok(worker.isRunning(),'an active transcription is not idle');
    reply(1);
    assert.equal((await first).code,0);
    await wait(55);
    assert.ok(worker.isRunning(),'one request is still pending');
    reply(2);
    assert.equal((await last).code,0);
    assert.ok(worker.isRunning());
    await wait(55);
    assert.equal(worker.isRunning(),false);
  } finally { worker.stop(); }
});

test('resident voice worker handles JSON-line protocol and stops cleanly', async () => {
  const worker = createVoiceWorker({
    idleShutdownMs: 60000,
    spawnImpl: () => {
      const p = makeFakeProc({ autoCloseMs: null });
      setImmediate(() => p.stdout.emit('data', JSON.stringify({ ready: true, model: 'tiny', loadMs: 10 }) + '\n'));
      p.stdin.write = (line) => {
        const req = JSON.parse(line.trim());
        setImmediate(() => p.stdout.emit('data', JSON.stringify({ id: req.id, ok: true, text: 'hello world', transcribeMs: 15 }) + '\n'));
      };
      return p;
    }
  });
  const res = await worker.transcribe('test.wav', 'en', { info: { python: 'python' }, model: 'tiny', threads: 2 });
  assert.equal(res.code, 0);
  assert.equal(res.parsed.text, 'hello world');
  assert.equal(worker.isRunning(), true);
  worker.stop();
  assert.equal(worker.isRunning(), false);
});
