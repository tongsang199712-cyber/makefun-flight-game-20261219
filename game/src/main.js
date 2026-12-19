// Boot and the one loop. The world advances in fixed 1/60 s steps; the renderer
// paints the island and the HUD paints the instruments. Screens: title (with a live
// autopilot flyover behind it), play, paused, crashed and mission complete. The
// loop pauses itself when the tab hides, and the best score is kept per mission as
// well as overall.
//
// ?seed=N fixes the island and the courses. ?shot=flight|runway|rings|title stages a
// deterministic scene for screenshots and sets window.__shotReady when painted.
import { BEST_KEY, BEST_MISSION_KEY, MISSIONS, STEP } from './config.js';
import { createRandom } from './random.js';
import {
  createWorld, EVENT_BUTTER, EVENT_COMPLETE, EVENT_CRASH, EVENT_DROP, EVENT_LAND,
  EVENT_LOW_FUEL, EVENT_PARCEL_SCORE, EVENT_REFUELLED, EVENT_RING, EVENT_SCRAPE,
  EVENT_STALL, EVENT_STALL_WARN, EVENT_TAKEOFF, EVENT_THERMAL, EVENT_THREAD,
} from './world.js';
import { ACTION_CAMERA, ACTION_CONFIRM, ACTION_MISSION, ACTION_PAUSE, ACTION_RESTART, createInput } from './input.js';
import { CAMERA_CHASE, CAMERA_COCKPIT, createRenderer, SCREEN_COMPLETE, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE } from './render.js';
import { createHud } from './hud.js';
import { createAudio } from './audio.js';
import { autopilotInput, objectiveAim, stageShot } from './shots.js';

const MAX_FRAME = 0.25; // a stalled tab must not fast-forward the sortie
const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : 20261219;

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const random = createRandom(seed);
const world = createWorld(random);
const renderer = createRenderer(canvas, seed);
const hud = createHud(canvas);
const audio = createAudio();

function readBest() {
  try {
    return Number.parseInt(window.localStorage.getItem(BEST_KEY) ?? '0', 10) || 0;
  } catch {
    return 0;
  }
}
function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage can be off; the best score then lasts this visit only.
  }
}
function readMissionBest() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(BEST_MISSION_KEY) ?? '[]');
    return MISSIONS.map((_, i) => Number.parseInt(parsed[i] ?? '0', 10) || 0);
  } catch {
    return MISSIONS.map(() => 0);
  }
}
function saveMissionBest(list) {
  try {
    window.localStorage.setItem(BEST_MISSION_KEY, JSON.stringify(list));
  } catch {
    // Same fallback as the overall best: this visit only.
  }
}
function announce(text) {
  if (status) status.textContent = text;
}

function playEventSounds(events) {
  if (events & EVENT_THREAD) audio.ring(true, world.state.threadStreak);
  else if (events & EVENT_RING) audio.ring(false, 0);
  if (events & EVENT_BUTTER) audio.butter();
  else if (events & EVENT_LAND) audio.land();
  if (events & EVENT_TAKEOFF) audio.land();
  if (events & EVENT_SCRAPE) audio.scrape();
  if (events & EVENT_CRASH) audio.crash();
  if (events & EVENT_DROP) audio.drop();
  if (events & EVENT_PARCEL_SCORE) audio.delivered();
  if (events & EVENT_REFUELLED) audio.delivered();
  if (events & EVENT_THERMAL) audio.thermal();
  if (events & EVENT_LOW_FUEL) audio.lowFuel();
  if (events & EVENT_COMPLETE) audio.complete();
}

function runShot(name) {
  const scene = stageShot(name, world);
  const objective = world.nextObjective();
  let painted = 0;
  function paint() {
    const view = renderer.draw(world.state, { camera: scene.camera, controls: { roll: 0.2, pitch: 0.1 }, events: 0 });
    hud.draw(world.state, {
      screen: scene.screen, camera: scene.camera, best: 0,
      missionIndex: scene.missionIndex, missionBest: [0, 0, 0], objective, usingTouch: false,
    }, view, renderer.heightAt);
    painted += 1;
    // Paint enough frames for the smoothed chase camera to settle onto the
    // staged heading: three paints leave it halfway turned, and the ring
    // the scene was composed around projects off-frame. State time is
    // frozen during staging, so every warm-up frame is identical but for
    // the camera easing into place.
    if (painted < 90) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  let screen = SCREEN_TITLE;
  let camera = CAMERA_CHASE;
  let missionIndex = 0;
  let best = readBest();
  const missionBest = readMissionBest();
  let accumulator = 0;
  let last = performance.now();
  let stallBeepAt = 0;
  let completeAt = -1;
  world.reset(0);

  window.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() === 'm') {
      const muted = audio.toggleMute();
      announce(muted ? 'Sound off' : 'Sound on');
    }
  });

  // A hidden tab should not keep flying: pause the sortie and silence the engine.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused');
    }
  });

  function recordScore() {
    const score = world.state.score;
    if (score > best) {
      best = score;
      saveBest(best);
    }
    if (score > missionBest[missionIndex]) {
      missionBest[missionIndex] = score;
      saveMissionBest(missionBest);
    }
  }

  function startSortie() {
    audio.ensure();
    world.reset(missionIndex);
    screen = SCREEN_PLAY;
    completeAt = -1;
    announce('Takeoff: full throttle, rotate past 50 knots');
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(MAX_FRAME, (now - last) / 1000);
    last = now;
    const controls = input.read();
    if (controls.actions & ACTION_CAMERA) {
      camera = camera === CAMERA_CHASE ? CAMERA_COCKPIT : CAMERA_CHASE;
      announce(camera === CAMERA_COCKPIT ? 'Cockpit view' : 'Chase view');
    }
    if (controls.actions & ACTION_MISSION) missionIndex = controls.missionPick;
    if (screen === SCREEN_TITLE) {
      if (controls.actions & ACTION_CONFIRM) startSortie();
    } else if (screen === SCREEN_PLAY) {
      if (controls.actions & ACTION_PAUSE) screen = SCREEN_PAUSED;
      if (controls.actions & ACTION_RESTART) startSortie();
    } else if (screen === SCREEN_PAUSED) {
      if (controls.actions & ACTION_PAUSE) screen = SCREEN_PLAY;
      if (controls.actions & ACTION_RESTART) startSortie();
    } else if (screen === SCREEN_OVER) {
      if (controls.actions & ACTION_RESTART || controls.actions & ACTION_CONFIRM) startSortie();
    } else if (screen === SCREEN_COMPLETE) {
      if (controls.actions & ACTION_CONFIRM) {
        missionIndex = (missionIndex + 1) % MISSIONS.length;
        startSortie();
      }
      if (controls.actions & ACTION_RESTART) startSortie();
    }

    let events = 0;
    if (screen !== SCREEN_PAUSED) {
      accumulator += dt;
      while (accumulator >= STEP) {
        accumulator -= STEP;
        if (screen === SCREEN_TITLE || screen === SCREEN_COMPLETE) {
          const state = world.state;
          const objective = world.nextObjective();
          const { aim, aimAlt } = objectiveAim(state, objective);
          events |= world.step(STEP, autopilotInput(state, aim, aimAlt + 26, 44));
        } else if (screen === SCREEN_PLAY || screen === SCREEN_OVER) {
          events |= world.step(STEP, controls);
        }
      }
    }
    playEventSounds(events);
    if ((events & (EVENT_STALL | EVENT_STALL_WARN)) && now - stallBeepAt > 900) {
      stallBeepAt = now;
      audio.stall();
    }
    const state = world.state;
    if (screen === SCREEN_PLAY && state.crashed) {
      screen = SCREEN_OVER;
      recordScore();
      announce(`Crashed: ${state.crashCause}. Score ${state.score}`);
    }
    if (screen === SCREEN_PLAY && state.complete) {
      if (completeAt < 0) completeAt = state.time;
      if (state.time - completeAt > 1.4) {
        screen = SCREEN_COMPLETE;
        recordScore();
        announce(`Mission complete. Score ${state.score}`);
      }
    }
    audio.setFlight(state.throttle, state.speed, screen === SCREEN_PLAY || screen === SCREEN_TITLE, state.gust);
    const view = renderer.draw(state, { camera, controls, events });
    hud.draw(state, {
      screen, camera, best, missionIndex, missionBest,
      objective: world.nextObjective(), usingTouch: controls.usingTouch,
    }, view, renderer.heightAt);
  }
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
