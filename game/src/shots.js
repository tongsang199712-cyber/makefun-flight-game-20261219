// Screenshot staging behind ?shot=flight|runway|rings|title. Each scene flies the real
// simulation with a simple autopilot (steer to the objective, hold an altitude and a
// speed), so every frame is a moment the game itself produced, repeatable per seed.
import { PLANE, STEP } from './config.js';
import { RUNWAY, heightAt } from './terrain.js';
import { EVENT_RING, EVENT_THREAD } from './world.js';
import { CAMERA_CHASE, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

function wrapAngle(a) {
  return ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function autopilotInput(state, target, targetAlt, targetSpeed) {
  const bearing = Math.atan2(target.x - state.x, -(target.z - state.z));
  const headingError = wrapAngle(bearing - state.heading);
  const roll = clamp(headingError * 2.1, -1, 1);
  const altError = targetAlt - state.y;
  const speedError = targetSpeed - state.speed;
  const desiredVy = clamp(altError * 0.3, -5, 7);
  let pitch = clamp((desiredVy - state.vy) * 0.07 - speedError * 0.015, -0.6, 0.7);
  if (state.grounded) {
    pitch = state.speed > PLANE.stallSpeed + 4 ? 0.8 : 0;
    return { pitch, roll: clamp(headingError, -0.4, 0.4), throttleSet: 1, throttleDelta: 0, drop: false };
  }
  if (state.speed < PLANE.stallSpeed + 5) pitch = Math.min(pitch, -0.3);
  const throttleSet = clamp(0.5 + speedError * 0.06 + Math.max(0, state.pitch) * 0.5, 0.02, 1);
  return { pitch, roll, throttleSet, throttleDelta: 0, drop: false };
}

function flyTo(world, target, targetAlt, targetSpeed, maxSeconds, stopWhen) {
  const steps = Math.floor(maxSeconds / STEP);
  for (let i = 0; i < steps; i += 1) {
    const state = world.state;
    const events = world.step(STEP, autopilotInput(state, target, targetAlt, targetSpeed));
    if (stopWhen && stopWhen(state, events)) return events;
    if (state.crashed) return events;
  }
  return 0;
}

// Fly the mission objective wherever it currently is: the target moves on to the
// next ring as each one is threaded, exactly as a player would chase it.
function flyObjective(world, targetSpeed, maxSeconds, stopWhen) {
  const steps = Math.floor(maxSeconds / STEP);
  for (let i = 0; i < steps; i += 1) {
    const state = world.state;
    const objective = world.nextObjective();
    const events = world.step(STEP, autopilotInput(state, objective, objective.y, targetSpeed));
    if (stopWhen && stopWhen(state, events)) return events;
    if (state.crashed) return events;
  }
  return 0;
}

function stageFlight(world) {
  world.reset(0);
  const state = world.state;
  flyObjective(world, 46, 120, (s) => s.nextRing >= 1);
  const ring = state.rings[state.nextRing];
  if (ring) {
    // Aim a touch beside the ring so the aeroplane is banked into the turn with the
    // ring framed large ahead of the nose.
    const aim = { x: ring.x + Math.cos(ring.heading) * 42, z: ring.z + Math.sin(ring.heading) * 42 };
    flyTo(world, aim, ring.y + 6, 44, 30, (s) => Math.hypot(ring.x - s.x, ring.z - s.z) < 195);
  }
  return { screen: SCREEN_PLAY, camera: CAMERA_CHASE, missionIndex: 0 };
}

function stageRings(world) {
  world.reset(0);
  const state = world.state;
  let ringEvents = 0;
  flyObjective(world, 46, 120, (s, events) => {
    if (events & (EVENT_RING | EVENT_THREAD)) ringEvents += 1;
    return ringEvents >= 2;
  });
  // A breath after the second ring so its score popup and burst are in frame,
  // with the next ring already ahead.
  flyObjective(world, 44, 2.2, (s) => s.time - s.lastEventAt > 0.5);
  return { screen: SCREEN_PLAY, camera: CAMERA_CHASE, missionIndex: 0 };
}

function stageRunway(world) {
  world.reset(2);
  const state = world.state;
  state.grounded = false;
  state.x = RUNWAY.x + 14;
  state.z = RUNWAY.z + 560;
  state.y = Math.max(heightAt(state.x, state.z, state.seed), RUNWAY.elevation) + 52;
  state.heading = 0.03;
  state.speed = 29;
  state.throttle = 0.3;
  state.pitch = -0.05;
  state.airborneTime = 40;
  state.score = 420;
  state.nextRing = state.rings.length;
  state.rings.forEach((ring) => { ring.done = true; });
  const threshold = { x: RUNWAY.x, z: RUNWAY.z + 150 };
  flyTo(world, threshold, RUNWAY.elevation + 18, 28, 26, (s) => s.z - RUNWAY.z < 360 || s.grounded);
  return { screen: SCREEN_PLAY, camera: CAMERA_CHASE, missionIndex: 2 };
}

function stageTitle(world) {
  world.reset(0);
  const state = world.state;
  flyObjective(world, 44, 26, (s) => s.airborneTime > 11);
  return { screen: SCREEN_TITLE, camera: CAMERA_CHASE, missionIndex: 0 };
}

export function stageShot(name, world) {
  if (name === 'runway') return stageRunway(world);
  if (name === 'rings') return stageRings(world);
  if (name === 'title') return stageTitle(world);
  return stageFlight(world);
}
