'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const V = require('../src/voice');

const createdTempDirs = [];
const tmp = (tag) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kestrel-vi-' + tag + '-'));
  createdTempDirs.push(d);
  return d;
};
test.after(() => {
  for (const d of createdTempDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// A tiny fake model: files served from an in-memory map, pinned by their real hashes.
function fakeModel() {
  const files = {
    'config.json': Buffer.from('{"model":"fake"}'),
    'model.bin': Buffer.from('FAKE-WEIGHTS-' + 'x'.repeat(200)),
    'tokenizer.json': Buffer.from('{"tok":1}'),
    'vocabulary.txt': Buffer.from('a\nb\n'),
  };
  const pin = { repo: 'https://example.test/tiny', files: {} };
  for (const [name, buf] of Object.entries(files)) pin.files[name] = { sha256: sha(buf), bytes: buf.length };
  return { files, pin };
}

function fakeFetch(files, { corrupt = null, count = null } = {}) {
  const calls = [];
  const impl = async (url) => {
    const name = url.split('/').pop();
    calls.push(name);
    let buf = files[name];
    if (!buf) return { ok: false, status: 404 };
    if (corrupt && corrupt(name, calls.length)) buf = Buffer.concat([buf, Buffer.from('corrupt')]);
    return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  };
  impl.calls = calls;
  if (count) count.calls = calls;
  return impl;
}

test('real pin: tiny has four files with 64-hex sha256 values and sizes', () => {
  const pin = V.MODEL_PINS.tiny;
  assert.ok(pin && /faster-whisper-tiny$/.test(pin.repo));
  assert.deepEqual(Object.keys(pin.files).sort(), ['config.json', 'model.bin', 'tokenizer.json', 'vocabulary.txt']);
  for (const [name, meta] of Object.entries(pin.files)) {
    assert.match(meta.sha256, /^[0-9a-f]{64}$/, name);
    assert.ok(meta.bytes > 0, name);
  }
  assert.equal(V.pinFingerprint(pin), pin.files['model.bin'].sha256);
});

test('real pin matches the cached tiny model on this computer (when present)', async () => {
  const dir = V.findModelDir('tiny');
  if (!dir) { console.log('[skip] no cached tiny model on this machine'); return; }
  for (const [name, meta] of Object.entries(V.MODEL_PINS.tiny.files)) {
    const f = path.join(dir, name);
    assert.ok(fs.existsSync(f), name + ' exists in cache');
    assert.equal(fs.statSync(f).size, meta.bytes, name + ' size');
    assert.equal(await V.sha256File(f), meta.sha256, name + ' sha256');
  }
});

test('installModel downloads all files, verifies hashes and reports the install folder', async () => {
  const { files, pin } = fakeModel();
  const home = tmp('ok');
  const fetchImpl = fakeFetch(files);
  const r = await V.installModel({ home, model: 'tiny', pins: { tiny: pin }, fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.already, false);
  assert.equal(r.downloaded, 4);
  assert.equal(r.dir, V.installedModelDir(home, 'tiny'));
  for (const [name, buf] of Object.entries(files)) assert.deepEqual(fs.readFileSync(path.join(r.dir, name)), buf);
  assert.ok(fetchImpl.calls.includes('model.bin'));
  // findModelDir finds the installed copy through `home`, before any HF cache.
  assert.equal(V.findModelDir('tiny', '', home), r.dir);
  assert.deepEqual(await V.allFilesPinned(r.dir, pin), true);
  // Second install does nothing and downloads nothing.
  const fetch2 = fakeFetch(files);
  const again = await V.installModel({ home, model: 'tiny', pins: { tiny: pin }, fetchImpl: fetch2 });
  assert.equal(again.already, true);
  assert.equal(fetch2.calls.length, 0);
  // No hash-failure note was written.
  assert.equal(V.hashFailedBefore(home, pin), false);
});

test('a downloaded file that fails its hash is deleted and the error says expected hash', async () => {
  const { files, pin } = fakeModel();
  const home = tmp('bad');
  const fetchImpl = fakeFetch(files, { corrupt: (name) => name === 'model.bin' });
  await assert.rejects(() => V.installModel({ home, model: 'tiny', pins: { tiny: pin }, fetchImpl }), /expected hash/);
  const dir = V.installedModelDir(home, 'tiny');
  assert.ok(!fs.existsSync(path.join(dir, 'model.bin')), 'the bad file is removed');
  assert.ok(!fs.existsSync(path.join(dir, 'model.bin.part')), 'the part file is removed');
  assert.equal(fetchImpl.calls.filter((n) => n === 'model.bin').length, 1, 'a fresh download is not retried');
  assert.ok(!(await V.allFilesPinned(dir, pin)));
});

test('a resumed .part that does not check out is fetched once more from the start', async () => {
  const { files, pin } = fakeModel();
  const home = tmp('resume');
  const dir = V.installedModelDir(home, 'tiny');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'model.bin.part'), 'old broken partial data');
  // First fetch of model.bin returns corrupt bytes (the kept part scenario),
  // the second returns the good file.
  let binFetches = 0;
  const fetchImpl = fakeFetch(files, { corrupt: (name) => name === 'model.bin' && ++binFetches === 1 });
  const r = await V.installModel({ home, model: 'tiny', pins: { tiny: pin }, fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(binFetches, 2);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'model.bin')), files['model.bin']);
});

test('autoInstallModel writes the hash-failure note and does not auto-download that pin again', async () => {
  const { files, pin } = fakeModel();
  const home = tmp('auto');
  const pins = { tiny: pin };
  const logs = [];
  const when = () => 1798230000000;
  const fetchBad = fakeFetch(files, { corrupt: (name) => name === 'model.bin' });
  const r1 = await V.autoInstallModel({ home, model: 'tiny', pins, fetchImpl: fetchBad, log: (m) => logs.push(m), now: when });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /expected hash/);
  const noteFile = V.hashNoteFile(home);
  assert.equal(noteFile, path.join(home, 'speech', 'auto-install-hash-failed.json'));
  const note = JSON.parse(fs.readFileSync(noteFile, 'utf8'));
  assert.equal(note.sha256, pin.files['model.bin'].sha256);
  assert.equal(note.model, 'tiny');
  assert.equal(note.at, new Date(when()).toISOString());
  assert.equal(V.hashFailedBefore(home, pin), true);
  // Automatic install next time: skipped without any download.
  const fetchNext = fakeFetch(files);
  const r2 = await V.autoInstallModel({ home, model: 'tiny', pins, fetchImpl: fetchNext, log: (m) => logs.push(m) });
  assert.equal(r2.ok, false);
  assert.equal(r2.skipped, true);
  assert.equal(r2.reason, 'hash_failed_before');
  assert.equal(fetchNext.calls.length, 0, 'nothing is downloaded by itself for a pin that failed before');
  assert.ok(logs.some((m) => /not downloading by itself/.test(m)));
  // The Settings button (manual install) still tries and succeeds with good files.
  const r3 = await V.installModel({ home, model: 'tiny', pins, fetchImpl: fakeFetch(files) });
  assert.equal(r3.ok, true);
  assert.deepEqual(fs.readFileSync(path.join(r3.dir, 'model.bin')), files['model.bin']);
  // A different pin (new version) is not blocked by the old note.
  const changed = { repo: pin.repo, files: { ...pin.files, 'model.bin': { sha256: sha(Buffer.from('new-weights')), bytes: 11 } } };
  assert.equal(V.hashFailedBefore(home, changed), false);
});

test('autoInstallModel never throws on network failure and returns at once when already installed', async () => {
  const { files, pin } = fakeModel();
  const home = tmp('net');
  const netFail = async () => { throw new Error('network down'); };
  const r = await V.autoInstallModel({ home, model: 'tiny', pins: { tiny: pin }, fetchImpl: netFail });
  assert.equal(r.ok, false);
  assert.equal(r.skipped, undefined);
  assert.equal(V.hashFailedBefore(home, pin), false, 'a dropped connection does not write the hash note');
  // Install properly, then autoInstallModel reports already installed with no fetch.
  await V.installModel({ home, model: 'tiny', pins: { tiny: pin }, fetchImpl: fakeFetch(files) });
  const f = fakeFetch(files);
  const a = await V.autoInstallModel({ home, model: 'tiny', pins: { tiny: pin }, fetchImpl: f });
  assert.equal(a.ok, true);
  assert.equal(a.already, true);
  assert.equal(f.calls.length, 0);
});

test('a model without a pin is not downloaded; detectVoice explains the state', async () => {
  const home = tmp('nopin');
  await assert.rejects(() => V.installModel({ home, model: 'large-v3', pins: { tiny: V.MODEL_PINS.tiny } }), /No pinned download/);
  // An unpinned model that is not cached: detectVoice explains that it is not downloaded.
  const info = await V.detectVoice({ model: 'large-v3', home });
  assert.equal(info.available, false);
  assert.equal(info.pinned, false);
  assert.equal(info.autoInstallPossible, false);
  assert.match(info.note, /no pinned download/);
  assert.equal(info.installDir, V.installedModelDir(home, 'large-v3'));
  assert.equal(info.hashNote, path.join(home, 'speech', 'auto-install-hash-failed.json'));
  // The pinned tiny model: install path and hash note path are reported.
  const t = await V.detectVoice({ model: 'tiny', home });
  assert.equal(t.pinned, true);
  assert.equal(t.installDir, V.installedModelDir(home, 'tiny'));
  assert.equal(t.hashNote, V.hashNoteFile(home));
});

test('Phase 2: rejects traversal and .en names, deduplicates concurrent installs, streams safely, clears hash note, and validates WAV headers', async () => {
  const { files, pin } = fakeModel();
  const home = tmp('phase2');
  const pins = { tiny: pin };

  // Reject path traversal and English-only models
  assert.throws(() => V.installedModelDir(home, '../escape'), /Invalid speech model name/);
  await assert.rejects(() => V.installModel({ home, model: '../escape', pins }), /Invalid speech model name/);
  await assert.rejects(() => V.installModel({ home, model: 'tiny.en', pins }), /English-only/);
  const aoBad = await V.autoInstallModel({ home, model: 'base.en', pins });
  assert.equal(aoBad.ok, false);
  assert.equal(aoBad.reason, 'invalid_model');

  // Seed a stale hash-failure note, then run two concurrent installs using streaming body
  fs.mkdirSync(path.dirname(V.hashNoteFile(home)), { recursive: true });
  fs.writeFileSync(V.hashNoteFile(home), JSON.stringify({ sha256: pin.files['model.bin'].sha256, model: 'tiny' }));
  let streamCalls = 0;
  const streamFetch = async (url) => {
    streamCalls++;
    const name = url.split('/').pop();
    const data = files[name];
    await new Promise((r) => setTimeout(r, 15));
    let sent = false;
    return {
      ok: true,
      url,
      headers: { get: (k) => (k.toLowerCase() === 'content-length' ? String(data.length) : null) },
      body: {
        getReader: () => ({
          read: async () => (sent ? { done: true } : ((sent = true), { done: false, value: data })),
          cancel: async () => {}
        })
      }
    };
  };
  const [c1, c2] = await Promise.all([
    V.installModel({ home, model: 'tiny', pins, fetchImpl: streamFetch }),
    V.installModel({ home, model: 'tiny', pins, fetchImpl: streamFetch })
  ]);
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);
  assert.equal(streamCalls, Object.keys(files).length, 'concurrent installs share one download');
  assert.equal(fs.existsSync(V.hashNoteFile(home)), false, 'successful retry clears stale hash-failure note');

  // Existing verified file is preserved when a different file fails download
  const origCfg = fs.readFileSync(path.join(c1.dir, 'config.json'));
  const binPath = path.join(c1.dir, 'model.bin');
  fs.writeFileSync(binPath, Buffer.from('corrupt'));
  await assert.rejects(() => V.installModel({
    home, model: 'tiny', pins,
    fetchImpl: async () => ({ ok: false, status: 503 })
  }), /503/);
  assert.deepEqual(fs.readFileSync(path.join(c1.dir, 'config.json')), origCfg, 'good file stays intact on failed retry');

  // Oversized response rejected before writing huge file
  const hugeHome = tmp('huge');
  await assert.rejects(() => V.installModel({
    home: hugeHome, model: 'tiny', pins,
    fetchImpl: async (url) => ({
      ok: true, url,
      headers: { get: () => String(50 * 1024 * 1024) },
      arrayBuffer: async () => new ArrayBuffer(10)
    })
  }), /maximum size/);

  // readWavInfo handles zero sampleRate and huge bogus chunk sizes cleanly
  const badWav = path.join(home, 'zero-rate.wav');
  const wb = Buffer.alloc(44);
  wb.write('RIFF', 0); wb.writeUInt32LE(36, 4); wb.write('WAVE', 8);
  wb.write('fmt ', 12); wb.writeUInt32LE(16, 16); wb.writeUInt16LE(1, 20); wb.writeUInt16LE(1, 22);
  wb.writeUInt32LE(0, 24); wb.writeUInt16LE(16, 34);
  wb.write('data', 36); wb.writeUInt32LE(0, 40);
  fs.writeFileSync(badWav, wb);
  assert.equal(V.readWavInfo(badWav), null);

  const hugeChunkWav = path.join(home, 'huge-chunk.wav');
  const hb = Buffer.alloc(44);
  hb.write('RIFF', 0); hb.writeUInt32LE(36, 4); hb.write('WAVE', 8);
  hb.write('JUNK', 12); hb.writeUInt32LE(0xffffffff, 16);
  fs.writeFileSync(hugeChunkWav, hb);
  assert.equal(V.readWavInfo(hugeChunkWav), null);
});
