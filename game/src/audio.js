// Sound, all synthesised with WebAudio — no samples, nothing to download. A puttering
// piston engine whose note follows the throttle, wind that rises with airspeed and
// gusts, a two-tone stall horn, and short musical figures for rings, landings and
// deliveries. Everything runs through one gentle compressor so stacked effects never
// clip, and the whole graph is built lazily on the first user gesture.
export function createAudio() {
  let ctx = null;
  let master = null;
  let engineOsc = null;
  let engineGain = null;
  let putterGain = null;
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
    master = ctx.createDynamicsCompressor();
    master.threshold.value = -18;
    master.ratio.value = 6;
    master.connect(ctx.destination);
    // Engine: a sawtooth through a lowpass, amplitude-chopped by a slow LFO so it
    // putters like a small piston engine instead of humming like a synth pad.
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 55;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    putterGain = ctx.createGain();
    putterGain.gain.value = 0.75;
    const putter = ctx.createOscillator();
    putter.type = 'square';
    putter.frequency.value = 11;
    const putterDepth = ctx.createGain();
    putterDepth.gain.value = 0.25;
    putter.connect(putterDepth).connect(putterGain.gain);
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc.connect(engineFilter).connect(putterGain).connect(engineGain).connect(master);
    engineOsc.start();
    putter.start();
    // Wind: looped noise through a bandpass whose centre climbs with airspeed.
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
    windFilter.Q.value = 0.6;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    wind.connect(windFilter).connect(windGain).connect(master);
    wind.start();
    return true;
  }

  function blip(freq, dur, type, gain, slideTo, delay) {
    if (!ensure() || muted) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const now = ctx.currentTime + (delay ?? 0);
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  // Continuous flight sound. Gusts breathe through the wind gain so turbulence is
  // audible a moment before it is visible on the horizon.
  function setFlight(throttle, speed, running, gust) {
    if (!ctx || muted) return;
    const now = ctx.currentTime;
    engineOsc.frequency.setTargetAtTime(48 + throttle * 95 + speed * 0.25, now, 0.08);
    engineGain.gain.setTargetAtTime(running ? 0.026 + throttle * 0.05 : 0, now, 0.12);
    const gustLift = 1 + Math.max(0, gust ?? 0) * 0.35;
    windGain.gain.setTargetAtTime(running ? Math.min(0.1, speed * 0.0016) * gustLift : 0, now, 0.2);
    windFilter.frequency.setTargetAtTime(500 + speed * 14, now, 0.2);
  }

  function ring(threaded, streak) {
    blip(threaded ? 880 : 660, 0.16, 'sine', 0.12);
    blip(threaded ? 1318 : 990, 0.22, 'sine', 0.09, null, 0.05);
    if (threaded) blip(1760, 0.3, 'triangle', 0.07, null, 0.1);
    if (threaded && (streak ?? 0) >= 2) blip(2217, 0.34, 'triangle', 0.06, null, 0.16);
  }
  function land() {
    // Tyre chirp, then the little two-note "we're down" figure.
    blip(2100, 0.07, 'sawtooth', 0.035, 1400);
    blip(180, 0.18, 'triangle', 0.12, 90, 0.03);
    blip(523, 0.14, 'sine', 0.06, null, 0.06);
  }
  function butter() {
    land();
    blip(784, 0.16, 'sine', 0.08, null, 0.12);
    blip(1046, 0.26, 'sine', 0.08, null, 0.2);
  }
  function scrape() {
    blip(140, 0.25, 'square', 0.08, 70);
    blip(95, 0.3, 'sawtooth', 0.05, 55, 0.02);
  }
  function crash() {
    blip(90, 0.7, 'sawtooth', 0.16, 32);
    blip(55, 0.9, 'square', 0.1, 28);
    blip(320, 0.18, 'square', 0.07, 60);
  }
  function drop() {
    blip(700, 0.35, 'sine', 0.06, 240);
  }
  function delivered() {
    blip(659, 0.14, 'sine', 0.1);
    blip(784, 0.14, 'sine', 0.1, null, 0.09);
    blip(1046, 0.3, 'sine', 0.1, null, 0.18);
  }
  // The stall horn: a blunt two-tone buzz, pitched to be impossible to ignore and
  // short enough to repeat while the buffet lasts.
  function stall() {
    blip(392, 0.09, 'square', 0.045);
    blip(330, 0.09, 'square', 0.045, null, 0.1);
  }
  // Entering lift: a soft rising figure, the sound of free altitude.
  function thermal() {
    blip(523, 0.22, 'sine', 0.07, 784);
    blip(784, 0.3, 'triangle', 0.06, 1046, 0.09);
  }
  function lowFuel() {
    blip(587, 0.12, 'triangle', 0.09);
    blip(587, 0.12, 'triangle', 0.09, null, 0.16);
  }
  function complete() {
    blip(523, 0.16, 'triangle', 0.1);
    blip(659, 0.16, 'triangle', 0.1, null, 0.11);
    blip(784, 0.16, 'triangle', 0.1, null, 0.22);
    blip(1046, 0.4, 'triangle', 0.11, null, 0.33);
    blip(1318, 0.44, 'sine', 0.07, null, 0.44);
  }
  function toggleMute() {
    muted = !muted;
    if (muted && ctx) {
      engineGain.gain.value = 0;
      windGain.gain.value = 0;
    }
    return muted;
  }

  return {
    ensure, setFlight, ring, land, butter, scrape, crash, drop,
    delivered, stall, thermal, lowFuel, complete, toggleMute,
  };
}
