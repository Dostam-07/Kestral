'use strict';
// Each segment is independently decodable. Start the next recording before
// waiting on transcription, and flush pending deliveries in capture order.
function captureSegments(stream, duration, deliver, report, Recorder = MediaRecorder) {
  let active, timer, running = true, tail = Promise.resolve();
  function start() {
    const capturedAt=Date.now();
    const rec = new Recorder(stream);
    const chunks = [];
    let resolveStop;
    const stopped = new Promise(resolve => { resolveStop = resolve; });
    active = { rec, stopped };
    rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    rec.onstop = () => {
      clearTimeout(timer);
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      const durationMs=Math.max(1,Date.now()-capturedAt);
      if (blob.size) tail = tail.then(() => deliver(blob,{capturedAt,durationMs})).catch(report);
      else if (durationMs>250) report(new Error('Missing audio segment'));
      resolveStop();
      if (running && stream.active) start();
    };
    rec.onerror = e => report(e.error || new Error('Recording failed'));
    rec.start();
    timer = setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, duration);
  }
  start();
  return async () => {
    running = false;
    clearTimeout(timer);
    if (active.rec.state !== 'inactive') active.rec.stop();
    await active.stopped;
    await tail;
  };
}
if (typeof module !== 'undefined') module.exports = { captureSegments };
