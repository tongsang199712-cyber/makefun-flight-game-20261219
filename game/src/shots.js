// Screenshot staging behind ?shot=flight|runway|rings|title. Each scene flies the
// real simulation with a simple autopilot (steer to the objective, hold an altitude
// and a speed, compensate for the wind), so every frame is a moment the game itself
// produced, repeatable per seed. The same autopilot flies the title-screen attract
// mode, which is why the menu has a living island behind it.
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

// Proportional navigation with drift compensation: shift the aim point upwind by
// the drift expected over the remaining flight time, so the ground track — not
// just the heading — points at the target. Pitch chases a desired climb rate;
// throttle chases a desired speed, with a feed-forward for the climb so the two
// loops stop fighting.
export function autopilotInput(state, target, targetAlt, targetSpeed) {
  const dx = target.x - state.x;
  const dz = target.z - state.z;
  const dist = Math.hypot(dx, dz) || 1;
  const timeToGo = dist / Math.max(18, state.speed);
  const aimX = target.x - (state.windX ?? 0) * timeToGo * 0.75;
  const aimZ = target.z - (state.windZ ?? 0) * timeToGo * 0.75;
  const bearing = Math.atan2(aimX - state.x, -(aimZ - state.z));
  const headingError = wrapAngle(bearing - state.heading);
  const roll = clamp(headingError * 2.1, -1, 1);
  // Terrain guard, predictive rather than eager: project the flight path 320 m
  // ahead at the climb rate the pitch loop is about to settle to (not the
  // momentary one — a steep climb-out that levels into a hillside is exactly
  // the trap), and intervene only when that path intersects the ground. A
  // predicted impact overrides the gentle profile: climb hard, and if the
  // ground is still winning, turn toward the lower side. A normal ring
  // approach, flown above its own terrain by design, never triggers it.
  const speedError = targetSpeed - state.speed;
  let desiredVy = clamp((targetAlt - state.y) * 0.3, -5, 7);
  let terrainRollBias = 0;
  let urgentClimb = false;
  if (!state.grounded) {
    const aheadX = state.x + Math.sin(state.heading) * 320;
    const aheadZ = state.z - Math.cos(state.heading) * 320;
    const groundAhead = Math.max(heightAt(aheadX, aheadZ, state.seed), heightAt(state.x, state.z, state.seed));
    const timeAhead = 320 / Math.max(18, state.speed);
    const plannedVy = Math.min(state.vy, desiredVy + 3);
    const predictedClearance = state.y + plannedVy * timeAhead - groundAhead;
    if (predictedClearance < 26) {
      urgentClimb = true;
      desiredVy = 24;
    }
    if (predictedClearance < 16) {
      const leftH = state.heading - 0.55;
      const rightH = state.heading + 0.55;
      const groundLeft = heightAt(state.x + Math.sin(leftH) * 240, state.z - Math.cos(leftH) * 240, state.seed);
      const groundRight = heightAt(state.x + Math.sin(rightH) * 240, state.z - Math.cos(rightH) * 240, state.seed);
      terrainRollBias = groundLeft < groundRight ? -0.75 : 0.75;
    }
  }
  let pitch = clamp((desiredVy - state.vy) * (urgentClimb ? 0.18 : 0.07) - speedError * 0.015, -0.6, 0.8);
  if (state.grounded) {
    pitch = state.speed > PLANE.stallSpeed + 4 ? 0.8 : 0;
    return { pitch, roll: clamp(headingError, -0.4, 0.4), throttleSet: 1, throttleDelta: 0, drop: false };
  }
  // Climb-out discipline: no hard turns until there is speed and height in hand.
  // A steep bank at rotation speed stalls the wing straight into the field. The
  // one exception is terrain escape, which outranks climb-out politeness.
  if (state.airborneTime < 5 || state.speed < PLANE.stallSpeed + 9) {
    return {
      pitch: Math.max(pitch, urgentClimb ? 0.55 : 0.14),
      roll: terrainRollBias !== 0 ? clamp(roll + terrainRollBias, -0.9, 0.9) : clamp(roll, -0.3, 0.3),
      throttleSet: 1, throttleDelta: 0, drop: false,
    };
  }
  if (state.speed < PLANE.stallSpeed + 5) pitch = Math.min(pitch, -0.3);
  const throttleSet = clamp(0.5 + speedError * 0.06 + Math.max(0, state.pitch) * 0.5, 0.02, 1);
  return { pitch, roll: clamp(roll + terrainRollBias, -1, 1), throttleSet, throttleDelta: 0, drop: false };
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

// Where to point the nose for an objective. Rings are flown like a slalom gate in
// two phases: first to an approach gate on the ring's axis 260 m out, which lines
// the aeroplane up with the hoop; then through the hoop at a point beyond it.
// Pure pursuit of the centre point cuts the corner wide and orbits forever once
// the ring sits inside the turn radius, and a backward crossing never counts — so
// an overshoot sends the autopilot back to the gate to come around again.
export function objectiveAim(state, objective) {
  if (objective.kind !== 'ring') return { aim: objective, aimAlt: objective.y };
  const ring = state.rings[state.nextRing];
  if (!ring) return { aim: objective, aimAlt: objective.y };
  const fx = Math.sin(ring.heading);
  const fz = -Math.cos(ring.heading);
  const rx = Math.cos(ring.heading);
  const rz = Math.sin(ring.heading);
  const along = (state.x - ring.x) * fx + (state.z - ring.z) * fz;
  const lateral = (state.x - ring.x) * rx + (state.z - ring.z) * rz;
  const gate = { x: ring.x - fx * 310, z: ring.z - fz * 310 };
  const gateDist = Math.hypot(state.x - gate.x, state.z - gate.z);
  const linedUp = along > -340 && Math.abs(lateral) < 45;
  if (along < -30 && (linedUp || gateDist < 70)) {
    return { aim: { x: ring.x + fx * 210, z: ring.z + fz * 210 }, aimAlt: ring.y };
  }
  return { aim: gate, aimAlt: ring.y };
}

// Fly the mission objective wherever it currently is: the target moves on to the
// next ring as each one is threaded, exactly as a player would chase it.
function flyObjective(world, targetSpeed, maxSeconds, stopWhen) {
  const steps = Math.floor(maxSeconds / STEP);
  for (let i = 0; i < steps; i += 1) {
    const state = world.state;
    const objective = world.nextObjective();
    const { aim, aimAlt } = objectiveAim(state, objective);
    // Slow down on short final to the ring: a tighter turn radius converges onto
    // the axis instead of crossing the plane still offset.
    const distToAim = Math.hypot(aim.x - state.x, aim.z - state.z);
    const speed = objective.kind === 'ring' && distToAim < 520 ? Math.min(targetSpeed, 38) : targetSpeed;
    const events = world.step(STEP, autopilotInput(state, aim, aimAlt, speed));
    if (stopWhen && stopWhen(state, events)) return events;
    if (state.crashed) return events;
  }
  return 0;
}

// Cover scene: one ring already banked, the aeroplane lined up on the next
// with the hoop large and gold ahead of the nose — and riding the thermal
// that stands off the approach axis, so the spiral column, the THERMAL
// readout and the ring all share the frame with the lit instruments. The
// final stretch is flown straight through the hoop at its own altitude and
// the shutter falls close in, wings near level: a composed shot, not a
// mid-turn scramble.
function stageFlight(world) {
  world.reset(0);
  const state = world.state;
  flyObjective(world, 46, 120, (s) => s.nextRing >= 1);
  const ring = state.rings[state.nextRing];
  if (ring) {
    // Stop on along-track distance to the ring's plane, not raw range: the
    // gate-aligned approach (flyObjective) keeps lateral error small, so
    // 125 m before the plane the hoop is large, centred and unmissable —
    // and the thermal standing 210 m back along the axis is lifting the
    // aeroplane in the same frame.
    const fx = Math.sin(ring.heading);
    const fz = -Math.cos(ring.heading);
    const rx = Math.cos(ring.heading);
    const rz = Math.sin(ring.heading);
    flyObjective(world, 42, 60, (s) => {
      const along = (s.x - ring.x) * fx + (s.z - ring.z) * fz;
      const lateral = (s.x - ring.x) * rx + (s.z - ring.z) * rz;
      // Stop while the thermal (195 m back along the axis) is still lifting
      // the aeroplane, so its spiral and the THERMAL readout share the
      // frame with the hoop; a touch of lateral offset keeps the ring
      // clear of the fuselage instead of hiding behind the canopy.
      const composed = along > -175 && Math.abs(s.roll) < 0.3 && Math.abs(s.y - ring.y) < 20 && Math.abs(lateral) > 10;
      return composed || along > -148;
    });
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
  // A breath after the second ring so its score popup is still up, flown
  // on toward the next hoop until it stands in frame ahead — popup, streak
  // and the next target in one picture. The stop keeps the popup inside
  // its fade window while the hoop closes to readable size.
  flyObjective(world, 44, 6, (s) => {
    const next = s.rings[s.nextRing];
    const dist = next ? Math.hypot(next.x - s.x, next.z - s.z) : 0;
    const popupAge = s.time - s.lastEventAt;
    return (popupAge > 1.1 && dist < 640) || popupAge > 1.9;
  });
  return { screen: SCREEN_PLAY, camera: CAMERA_CHASE, missionIndex: 0 };
}

// Short final to runway 36: PAPI lights, threshold bars and the tower in frame,
// speed and sink inside the green on the approach guide.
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
  // Stop on short final, still short of the threshold, so the strip, the PAPI
  // lights and the tower are all in frame ahead of the nose.
  flyTo(world, threshold, RUNWAY.elevation + 18, 28, 26, (s) => s.z - RUNWAY.z < 475 || s.grounded);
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
