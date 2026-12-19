// Sound, all synthesised: a puttering engine whose pitch follows the throttle, wind
// that rises with speed, and short musical blips for rings, landings and trouble.
export function createAudio() {
  let ctx = null;
  let engineOsc = null;
  let engineGain = null;
  let windGain = null;
  let windFilter = null;
  let muted = false;

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 55;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc.connect(engineFilter).connect(engineGain).connect(ctx.destination);
    engineOsc.start();
    const noiseLen = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < noiseLen; i += 1) data[i] = Math.random() * 2 - 1;
    const wind = ctx.createBufferSource();
    wind.buffer = buffer;
    wind.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 700;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    wind.connect(windFilter).connect(windGain).connect(ctx.destination);
    wind.start();
    return true;
  }

  function blip(freq, dur, type, gain, slideTo) {
    if (!ensure() || muted) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const now = ctx.currentTime;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  function setFlight(throttle, speed, running) {
    if (!ctx || muted) return;
    const now = ctx.currentTime;
    engineOsc.frequency.setTargetAtTime(48 + throttle * 95 + speed * 0.25, now, 0.08);
    engineGain.gain.setTargetAtTime(running ? 0.028 + throttle * 0.05 : 0, now, 0.12);
    windGain.gain.setTargetAtTime(running ? Math.min(0.09, speed * 0.0016) : 0, now, 0.2);
    windFilter.frequency.setTargetAtTime(500 + speed * 14, now, 0.2);
  }

  function ring(threaded) {
    blip(threaded ? 880 : 660, 0.16, 'sine', 0.12);
    blip(threaded ? 1318 : 990, 0.22, 'sine', 0.09);
    if (threaded) blip(1760, 0.3, 'triangle', 0.07);
  }
  function land() {
    blip(180, 0.18, 'triangle', 0.12, 90);
    blip(523, 0.14, 'sine', 0.06);
  }
  function scrape() {
    blip(140, 0.25, 'square', 0.08, 70);
  }
  function crash() {
    blip(90, 0.7, 'sawtooth', 0.16, 32);
    blip(55, 0.9, 'square', 0.1, 28);
  }
  function drop() {
    blip(700, 0.35, 'sine', 0.06, 240);
  }
  function delivered() {
    blip(659, 0.14, 'sine', 0.1);
    blip(784, 0.14, 'sine', 0.1);
    blip(1046, 0.3, 'sine', 0.1);
  }
  function stall() {
    blip(440, 0.12, 'square', 0.05);
  }
  function complete() {
    blip(523, 0.16, 'triangle', 0.1);
    blip(659, 0.16, 'triangle', 0.1);
    blip(784, 0.16, 'triangle', 0.1);
    blip(1046, 0.4, 'triangle', 0.11);
  }
  function toggleMute() {
    muted = !muted;
    if (muted && ctx) {
      engineGain.gain.value = 0;
      windGain.gain.value = 0;
    }
    return muted;
  }

  return { ensure, setFlight, ring, land, scrape, crash, drop, delivered, stall, complete, toggleMute };
}
