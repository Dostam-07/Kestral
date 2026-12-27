'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { captureSegments } = require('../renderer/segments');

test('recording continues while transcription is busy and stop drains the last segment', async () => {
  let started = 0, rec, release;
  const busy = new Promise(resolve => { release = resolve; });
  class Recorder {
    start() { started++; rec = this; this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob([String(started)]) });
      this.onstop();
    }
  }
  const delivered = [];
  const stop = captureSegments({ active: true }, 12000, async blob => {
    await busy;
    delivered.push(await blob.text());
  }, assert.fail, Recorder);
  rec.stop();
  assert.equal(started, 2);
  const pending = stop();
  assert.deepEqual(delivered, []);
  release();
  await pending;
  assert.deepEqual(delivered, ['1','2']);
});
