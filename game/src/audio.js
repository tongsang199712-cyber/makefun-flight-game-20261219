// Synthesised sound: engine hum tied to throttle, wind by airspeed, chimes for
// rings, a stall horn, and a small jingle for a job done. WebAudio only — the
// game ships no audio files.

export function createAudio() {
  const audio = { ctx: null, muted: false, engine: null, wind: null, master: null };
  return audio;
}

export function ensureAudio(audio) {
  if (audio.ctx) { if (audio.ctx.state === 'suspended') audio.ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  const ctx = new AC();
  audio.ctx = ctx;
  audio.master = ctx.createGain();
  audio.master.gain.value = 0.5;
  audio.master.connect(ctx.destination);

  // Engine: two detuned saws through a lowpass, pitch follows RPM.
  const engGain = ctx.createGain(); engGain.gain.value = 0.0;
  const engFilter = ctx.createBiquadFilter(); engFilter.type = 'lowpass'; engFilter.frequency.value = 420;
  const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 62;
  const o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 31;
  o1.connect(engFilter); o2.connect(engFilter);
  engFilter.connect(engGain); engGain.connect(audio.master);
  o1.start(); o2.start();
  audio.engine = { o1, o2, gain: engGain, filter: engFilter };

  // Wind: looping filtered noise, gain follows airspeed.
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
  const windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 700; windFilter.Q.value = 0.6;
  const windGain = ctx.createGain(); windGain.gain.value = 0;
  noise.connect(windFilter); windFilter.connect(windGain); windGain.connect(audio.master);
  noise.start();
  audio.wind = { gain: windGain, filter: windFilter };
}

export function updateAudio(audio, world) {
  if (!audio.ctx || !world.plane) return;
  const p = world.plane;
  const flying = world.phase === 'flying';
  const rpm = 520 + p.throttle * 1500;
  const t = audio.ctx.currentTime;
  audio.engine.o1.frequency.setTargetAtTime(rpm / 30, t, 0.08);
  audio.engine.o2.frequency.setTargetAtTime(rpm / 60, t, 0.08);
  audio.engine.filter.frequency.setTargetAtTime(300 + p.throttle * 700, t, 0.1);
  audio.engine.gain.gain.setTargetAtTime(flying && !audio.muted ? 0.05 + p.throttle * 0.06 : 0, t, 0.1);
  audio.wind.gain.gain.setTargetAtTime(flying && !audio.muted ? Math.min(0.14, p.speed / 500) : 0, t, 0.15);
  audio.wind.filter.frequency.setTargetAtTime(400 + p.speed * 9, t, 0.2);
}

function tone(audio, freq, dur, type = 'sine', gain = 0.16, delay = 0, slide = 0) {
  if (!audio.ctx || audio.muted) return;
  const ctx = audio.ctx;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g); g.connect(audio.master);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}

export function playEvent(audio, event) {
  if (!audio.ctx || !event) return;
  switch (event) {
    case 'ring': tone(audio, 880, 0.22, 'sine', 0.16); tone(audio, 1318, 0.3, 'sine', 0.12, 0.07); break;
    case 'threaded':
      tone(audio, 880, 0.16, 'sine', 0.16); tone(audio, 1174, 0.16, 'sine', 0.16, 0.07);
      tone(audio, 1568, 0.3, 'sine', 0.16, 0.14); break;
    case 'nearmiss': tone(audio, 392, 0.2, 'triangle', 0.1); break;
    case 'drop': tone(audio, 700, 0.4, 'sine', 0.07, 0, -420); break;
    case 'parcelHit': tone(audio, 659, 0.18, 'sine', 0.16); tone(audio, 988, 0.28, 'sine', 0.14, 0.08); break;
    case 'parcelMiss': tone(audio, 220, 0.25, 'triangle', 0.1); break;
    case 'landed': tone(audio, 330, 0.12, 'triangle', 0.12); tone(audio, 523, 0.2, 'sine', 0.1, 0.06); break;
    case 'crash': tone(audio, 120, 0.5, 'sawtooth', 0.2, 0, -70); tone(audio, 60, 0.6, 'square', 0.14, 0.02, -30); break;
    case 'complete':
      [523, 659, 784, 1046].forEach((f, i) => tone(audio, f, 0.34, 'sine', 0.15, i * 0.11));
      break;
    case 'stall': tone(audio, 1046, 0.14, 'square', 0.05); break;
    case 'click': tone(audio, 660, 0.06, 'sine', 0.08); break;
  }
}
