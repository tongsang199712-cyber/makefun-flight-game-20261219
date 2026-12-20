// Boot and screen flow: title, three missions, pause, landings, crashes and the
// deterministic screenshot scenes (?shot=1..4) the entry's images are taken from.
// Fixed-step physics at 60 Hz; rendering interpolates by frame rate.

import { STEP, MISSIONS } from './config.js';
import { createWorld, startMission, stepWorld, dropParcel, takeOff, bestScoreKey } from './world.js';
import { renderWorld } from './render.js';
import { drawHud } from './hud.js';
import { createInput, pollInput } from './input.js';
import { createAudio, ensureAudio, updateAudio, playEvent } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const status = document.getElementById('status');

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 1) || 1;
const shot = params.get('shot');

const world = createWorld(seed);
world.cockpit = false;
const input = createInput(canvas);
const audio = createAudio();
const ui = { selected: 0, bests: [0, 1, 2].map((i) => Number(localStorage.getItem(bestScoreKey(i)) || 0)), touchMode: false };
let stallBeepAt = 0;

function announce(text) { if (status) status.textContent = text; }

function saveBest() {
  const i = world.missionIndex;
  if (world.score > ui.bests[i]) {
    ui.bests[i] = world.score;
    try { localStorage.setItem(bestScoreKey(i), String(world.score)); } catch { /* private mode */ }
  }
}

function begin(index) {
  ensureAudio(audio);
  playEvent(audio, 'click');
  startMission(world, index);
  announce(`${MISSIONS[index].name}. ${MISSIONS[index].brief}`);
}

function handlePresses(pressed) {
  ui.touchMode = input.touchMode;
  if (world.phase === 'title') {
    if (pressed.has('Digit1')) ui.selected = 0;
    if (pressed.has('Digit2')) ui.selected = 1;
    if (pressed.has('Digit3')) ui.selected = 2;
    if (pressed.has('ArrowRight')) ui.selected = (ui.selected + 1) % 3;
    if (pressed.has('ArrowLeft')) ui.selected = (ui.selected + 2) % 3;
    if (pressed.has('Enter') || pressed.has('Space') || pressed.has('MouseDown') || pressed.has('TouchTap') || pressed.has('GamepadStart')) begin(ui.selected);
    return;
  }
  if (pressed.has('KeyM')) audio.muted = !audio.muted;
  if (pressed.has('KeyC')) world.cockpit = !world.cockpit;
  if (pressed.has('KeyP') || pressed.has('GamepadStart')) {
    if (world.phase === 'flying') world.phase = 'paused';
    else if (world.phase === 'paused') world.phase = 'flying';
  }
  if (pressed.has('KeyT')) { saveBest(); world.phase = 'title'; world.plane = null; return; }
  if (pressed.has('KeyR')) { saveBest(); begin(world.missionIndex); return; }
  if (world.phase === 'flying' && (pressed.has('Space') || pressed.has('GamepadB'))) {
    if (MISSIONS[world.missionIndex].id === 'parcels') dropParcel(world);
  }
  if ((world.phase === 'crashed' || world.phase === 'complete') && (pressed.has('Enter') || pressed.has('Space') || pressed.has('TouchTap'))) {
    saveBest(); begin(world.missionIndex);
  }
  if (world.phase === 'landed' && (pressed.has('Enter') || pressed.has('Space') || pressed.has('TouchTap'))) takeOff(world);
}

// Deterministic screenshot staging: place the aeroplane in a composed scene and
// fly it with a steady autopilot input so every render is the same frame.
function stageShot(n) {
  if (n === 4) { world.phase = 'title'; return; }
  if (n === 1) {
    startMission(world, 0);
    const p = world.plane;
    const ring = world.course.rings[1];
    p.x = ring.x - Math.sin(ring.heading) * 190;
    p.z = ring.z - Math.cos(ring.heading) * 190;
    p.y = ring.y + 4;
    p.heading = ring.heading + 0.06;
    p.roll = 0.42; p.pitch = 0.05; p.speed = 58; p.throttle = 0.78;
    world.objectiveIndex = 1;
    world.course.rings[0].passed = true;
    world.score = 175; world.streak = 2; world.time = 67;
    world.popups.push({ text: 'THREADED x2 +200', col: '#ffd94d', t: 1.2, max: 1.5 });
    world.goBanner = 0;
  } else if (n === 2) {
    startMission(world, 2);
    const p = world.plane;
    world.objectiveIndex = 6; world.landingMode = true;
    world.course.gates.forEach((g) => { g.passed = true; });
    world.score = 420; world.time = 188;
    p.x = -262; p.z = -905; p.y = 40; p.heading = 0.01;
    p.roll = 0.02; p.pitch = -0.06; p.speed = 33; p.throttle = 0.3;
    world.goBanner = 0;
  } else if (n === 3) {
    startMission(world, 1);
    const p = world.plane;
    const f = world.course.fields[0];
    p.x = f.x - 320; p.z = f.z - 240; p.y = 128;
    p.heading = Math.atan2(f.x - p.x, f.z - p.z) + 0.1;
    p.roll = -0.3; p.pitch = 0.02; p.speed = 46; p.throttle = 0.66;
    world.score = 300; world.parcelsHit = 1; world.parcelsLeft = 4; world.time = 74;
    // A parcel just released, falling under its chute ahead of the aeroplane.
    world.parcels.push({ x: p.x + 36, y: 121, z: p.z + 21, vx: 4, vy: -6, vz: 5, landed: false, score: 0 });
    world.popups.push({ text: 'BULLSEYE +300', col: '#6fe89a', t: 1.2, max: 1.5 });
    world.goBanner = 0;
  }
  // Warm up so camera, particles and popups settle into the composed frame.
  const steady = { pitch: 0, roll: 0, throttleDelta: 0, throttleSet: null };
  for (let i = 0; i < 26; i++) stepWorld(world, steady, STEP);
  // Re-assert the composed attitude after warm-up drift, and clear the
  // mission-start callout so the staged frame reads clean.
  const p = world.plane;
  world.callout = null;
  if (n === 1) { p.roll = 0.42; p.pitch = 0.05; p.speed = 52; p.vy = 2.6; }
  if (n === 2) { p.roll = 0.02; p.pitch = -0.06; p.speed = 33; p.vy = -2.0; }
  if (n === 3) { p.roll = -0.3; p.pitch = 0.02; p.speed = 46; p.vy = 0.9; }
}

if (shot) {
  stageShot(Number(shot) || 1);
  const cam = renderWorld(ctx, world, 12.5);
  drawHud(ctx, world, cam, ui);
  document.title = 'Skyline Courier — shot ready';
} else {
  let last = performance.now();
  let acc = 0;
  let time = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    time += dt;
    const pressed = pollInput(input);
    handlePresses(pressed);
    acc += dt;
    while (acc >= STEP) {
      stepWorld(world, input, STEP);
      acc -= STEP;
      if (world.lastEvent) playEvent(audio, world.lastEvent);
    }
    if (world.stall && now - stallBeepAt > 700) { stallBeepAt = now; playEvent(audio, 'stall'); }
    if (world.phase === 'complete' || world.phase === 'crashed') saveBest();
    updateAudio(audio, world);
    const cam = renderWorld(ctx, world, time);
    drawHud(ctx, world, cam, ui);
  }
  requestAnimationFrame(frame);
  canvas.focus();
}
