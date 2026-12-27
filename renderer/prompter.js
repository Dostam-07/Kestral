'use strict';
// Use audio energy only. No transcription, network, or audio retention.
function makeLevelGate() {
  let lastSound = -Infinity;
  return function detect(samples, now) {
    let power = 0;
    for (const x of samples) power += x*x;
    if (power > samples.length * 0.012 ** 2) lastSound = now;
    return now - lastSound < 550;
  };
}

function advancePrompt(pos, speed, elapsedMs, moving) {
  return moving ? pos + speed * Math.max(0,Math.min(100,elapsedMs))/1000 : pos;
}

async function openLevelMeter() {
  const stream = await navigator.mediaDevices.getUserMedia({audio:true});
  let context;
  const stop = () => {
    stream.getTracks().forEach(t=>t.stop());
    if (context && context.state !== 'closed') context.close().catch(()=>{});
  };
  try {
    context = new AudioContext();
    const meter = context.createAnalyser();
    meter.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(meter);
    const samples = new Float32Array(meter.fftSize);
    const detect = makeLevelGate();
    await context.resume();
    return {stop, active(now) {
      meter.getFloatTimeDomainData(samples);
      return detect(samples, now);
    }};
  } catch (e) {
    stop();
    throw e;
  }
}
if (typeof module !== 'undefined') module.exports = { makeLevelGate, advancePrompt };
