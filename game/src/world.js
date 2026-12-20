// Flight model and mission logic. Arcade-honest physics: throttle drives speed,
// pitch trades speed for height, bank turns, the wing stalls below stall speed,
// thermals lift, parcels drift with the wind, and the runway pays for gentle
// arrivals. All state lives in one object the renderer and HUD only read.

import { PLANE, LANDING, WIND, SCORING, WORLD, MISSIONS, clamp, lerp, wrapAngle } from './config.js';
import { terrainHeight, onRunway, buildScenery, buildCourse } from './terrain.js';

export function createWorld(seed = 1) {
  return {
    seed,
    scenery: buildScenery(seed),
    course: buildCourse(seed),
    plane: null,
    missionIndex: 0,
    phase: 'title', // title | flying | paused | landed | crashed | complete
    score: 0, streak: 0, time: 0, parcelsLeft: 6, parcelsHit: 0,
    objectiveIndex: 0, landingMode: false,
    parcels: [], particles: [], popups: [], callout: null,
    thermalLift: 0, stall: false, buffet: 0, shake: 0, fovKick: 0,
    lastEvent: null, endReason: '', landingGrade: '', scoreBreakdown: [],
    windGust: 0, goBanner: 0,
  };
}

export function startMission(world, index) {
  const m = MISSIONS[index];
  world.course = buildCourse(world.seed);
  world.missionIndex = index;
  world.phase = 'flying';
  world.score = 0; world.streak = 0; world.time = 0;
  world.parcelsLeft = 6; world.parcelsHit = 0;
  world.objectiveIndex = 0; world.landingMode = false;
  world.parcels = []; world.particles = []; world.popups = [];
  world.callout = null; world.scoreBreakdown = []; world.endReason = '';
  world.goBanner = 2.2;
  world.plane = {
    x: m.start.x, y: m.start.y, z: m.start.z,
    heading: m.start.heading, pitch: 0, roll: 0,
    speed: m.start.speed, throttle: 0.72,
    vy: 0, fuel: PLANE.fuelCapacity, hull: 100,
    propPhase: 0, onGround: false, prevRingDist: null,
  };
  say(world, m.name + ' — GO!', m.brief, 2.4);
}

export function say(world, title, sub, seconds = 1.8) {
  world.callout = { title, sub, t: seconds, max: seconds };
}

function popup(world, text, col = '#ffd94d') {
  world.popups.push({ text, col, t: 1.5, max: 1.5 });
}

export function burst(world, x, y, z, col, n = 26, spread = 9) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.5) * 1.6;
    const sp = spread * (0.4 + Math.random());
    world.particles.push({
      x, y, z, vx: Math.cos(a) * sp, vy: Math.sin(e) * sp + 2, vz: Math.sin(a) * sp,
      life: 0.7 + Math.random() * 0.7, max: 1.4, col, size: 2 + Math.random() * 3,
    });
  }
}

export function activeTargets(world) {
  const m = MISSIONS[world.missionIndex];
  if (world.landingMode) return null;
  if (m.id === 'rings') return world.course.rings[world.objectiveIndex] || null;
  if (m.id === 'coast') return world.course.gates[world.objectiveIndex] || null;
  return world.course.fields.find((f) => !f.hit) || null;
}

export function objectiveLabel(world) {
  const m = MISSIONS[world.missionIndex];
  if (world.landingMode) return 'LAND AT HOME FIELD';
  if (m.id === 'rings') return `RING ${world.objectiveIndex + 1}/8`;
  if (m.id === 'coast') return `GATE ${world.objectiveIndex + 1}/6`;
  return `PARCELS ${world.parcelsHit}/3 · ${world.parcelsLeft} ABOARD`;
}

export function thermalLiftAt(world, x, y, z) {
  let lift = 0;
  for (const t of world.course.thermals) {
    const d = Math.hypot(x - t.x, z - t.z);
    if (d < t.r && y > terrainHeight(t.x, t.z) && y < 460) {
      lift = Math.max(lift, 5.2 * (1 - d / t.r));
    }
  }
  return lift;
}

function finishMission(world) {
  const m = MISSIONS[world.missionIndex];
  const p = world.plane;
  const timeBonus = Math.max(0, Math.round((m.par - world.time) * SCORING.parSecondBonus));
  const fuelBonus = Math.round(p.fuel * SCORING.fuelBonus);
  world.score += timeBonus + fuelBonus;
  world.scoreBreakdown.push(['Time bonus', timeBonus], ['Fuel saved', fuelBonus]);
  world.phase = 'complete';
  world.endReason = 'Mission complete — welcome home.';
  world.lastEvent = 'complete';
}

function crash(world, reason) {
  world.phase = 'crashed';
  world.endReason = reason;
  world.lastEvent = 'crash';
  world.shake = 1;
  burst(world, world.plane.x, world.plane.y, world.plane.z, '#ff9a5e', 40, 14);
}

function checkRingPass(world, ring, isGate) {
  const p = world.plane;
  const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
  const rel = (p.x - ring.x) * fx + (p.z - ring.z) * fz;
  const prev = p.prevRingDist;
  p.prevRingDist = rel;
  if (prev === null || prev === undefined) return;
  if ((prev < 0 && rel >= 0) || (prev > 0 && rel <= 0)) {
    const lat = Math.hypot(p.x - ring.x - fx * rel, p.z - ring.z - fz * rel);
    const dy = p.y - ring.y;
    const dist = Math.hypot(lat, dy);
    if (dist <= ring.r) {
      ring.passed = true;
      const threaded = dist <= ring.r * 0.42;
      ring.threaded = threaded;
      world.streak = threaded ? world.streak + 1 : 0;
      let gain = isGate ? SCORING.checkpoint : SCORING.ring;
      if (threaded) gain = SCORING.threaded + (world.streak - 1) * SCORING.streakStep;
      world.score += gain;
      world.scoreBreakdown.push([threaded ? `Threaded x${world.streak}` : (isGate ? 'Gate' : 'Ring'), gain]);
      popup(world, threaded ? `THREADED x${world.streak} +${gain}` : `+${gain}`, threaded ? '#ffd94d' : '#5ee8d2');
      burst(world, ring.x, ring.y, ring.z, threaded ? '#ffd94d' : '#5ee8d2', threaded ? 36 : 20, 10);
      world.lastEvent = threaded ? 'threaded' : 'ring';
      world.objectiveIndex++;
      p.prevRingDist = null;
      const total = isGate ? 6 : 8;
      if (world.objectiveIndex >= total) {
        world.landingMode = true;
        say(world, 'ALL CLEAR — BRING HER HOME', 'Land gently on the strip to finish.', 3);
      }
    } else if (Math.abs(rel) < 4 && dist <= ring.r * 1.7) {
      world.streak = 0;
      popup(world, 'SO CLOSE — CIRCLE BACK', '#ffb84d');
      world.lastEvent = 'nearmiss';
    }
  }
}

export function dropParcel(world) {
  const p = world.plane;
  if (!p || world.phase !== 'flying' || world.parcelsLeft <= 0) return;
  world.parcelsLeft--;
  world.parcels.push({
    x: p.x, y: p.y - 2, z: p.z,
    vx: Math.sin(p.heading) * p.speed * 0.85, vy: 0, vz: Math.cos(p.heading) * p.speed * 0.85,
    landed: false, score: 0,
  });
  world.lastEvent = 'drop';
}

function stepParcels(world, dt) {
  const wx = Math.sin(WIND.heading + Math.PI) * WIND.speed;
  const wz = Math.cos(WIND.heading + Math.PI) * WIND.speed;
  for (const parcel of world.parcels) {
    if (parcel.landed) continue;
    parcel.vy = Math.max(parcel.vy - 9.8 * dt, -6.5); // chute caps the sink
    parcel.vx = lerp(parcel.vx, wx, dt * 0.5);
    parcel.vz = lerp(parcel.vz, wz, dt * 0.5);
    parcel.x += parcel.vx * dt; parcel.y += parcel.vy * dt; parcel.z += parcel.vz * dt;
    const ground = Math.max(terrainHeight(parcel.x, parcel.z), 0);
    if (parcel.y <= ground + 1) {
      parcel.y = ground + 1; parcel.landed = true;
      let best = null, bestD = 1e9;
      for (const f of world.course.fields) {
        const d = Math.hypot(parcel.x - f.x, parcel.z - f.z);
        if (d < bestD) { bestD = d; best = f; }
      }
      if (best && !best.hit && bestD <= best.r) {
        best.hit = true; world.parcelsHit++;
        const gain = bestD <= best.r * 0.35 ? SCORING.parcelBullseye : SCORING.parcelHit;
        parcel.score = gain; world.score += gain;
        world.scoreBreakdown.push([gain >= 300 ? 'Bullseye parcel' : 'Parcel delivered', gain]);
        popup(world, gain >= 300 ? `BULLSEYE +${gain}` : `DELIVERED +${gain}`, '#6fe89a');
        burst(world, parcel.x, parcel.y + 2, parcel.z, '#6fe89a', 24, 7);
        world.lastEvent = 'parcelHit';
        if (world.parcelsHit >= 3) {
          world.landingMode = true;
          say(world, 'ALL DELIVERED — BRING HER HOME', 'Land gently on the strip to finish.', 3);
        }
      } else {
        popup(world, 'MISSED THE FIELD', '#ffb84d');
        world.lastEvent = 'parcelMiss';
        if (world.parcelsLeft <= 0 && world.parcelsHit < 3 && world.parcels.every((q) => q.landed)) {
          say(world, 'OUT OF PARCELS', 'Land home and try the run again.', 3);
          world.landingMode = true;
        }
      }
    }
  }
}

export function stepWorld(world, input, dt) {
  world.lastEvent = null;
  if (world.callout) { world.callout.t -= dt; if (world.callout.t <= 0) world.callout = null; }
  world.goBanner = Math.max(0, world.goBanner - dt);
  for (const pop of world.popups) pop.t -= dt;
  world.popups = world.popups.filter((p) => p.t > 0);
  for (const pt of world.particles) {
    pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt; pt.vy -= 2.2 * dt;
  }
  world.particles = world.particles.filter((p) => p.life > 0);
  world.shake = Math.max(0, world.shake - dt * 2.2);
  if (world.phase !== 'flying' || !world.plane) return;

  const p = world.plane;
  world.time += dt;
  world.windGust = Math.sin(world.time * 0.7) * 0.4 + Math.sin(world.time * 2.3) * 0.2;

  // Controls: pitch/roll ease toward the stick, throttle is a lever.
  const targetPitch = clamp(input.pitch, -1, 1) * PLANE.maxPitch;
  const targetRoll = clamp(input.roll, -1, 1) * PLANE.maxRoll;
  p.pitch += clamp(targetPitch - p.pitch, -PLANE.pitchRate * dt, PLANE.pitchRate * dt);
  p.roll += clamp(targetRoll - p.roll, -PLANE.rollRate * dt, PLANE.rollRate * dt);
  p.throttle = clamp(p.throttle + input.throttleDelta * dt * 0.55, 0, 1);
  if (input.throttleSet !== null && input.throttleSet !== undefined) p.throttle = clamp(input.throttleSet, 0, 1);

  // Speed: thrust against drag and gravity along the flight path.
  const thrust = p.throttle * PLANE.thrustAccel;
  const drag = PLANE.dragQuad * p.speed * p.speed + (1 - p.throttle) * 0.6;
  const grav = -Math.sin(p.pitch) * 9.81;
  p.speed = clamp(p.speed + (thrust - drag + grav) * dt, PLANE.minSpeed, PLANE.maxSpeed + 12);

  // Stall: below stall speed the wing lets go — nose drops, sink builds.
  world.stall = p.speed < PLANE.stallSpeed;
  world.buffet = p.speed < PLANE.stallWarnSpeed ? clamp((PLANE.stallWarnSpeed - p.speed) / 6, 0, 1) : 0;
  let pitchEff = p.pitch;
  if (world.stall) pitchEff = Math.min(pitchEff, -0.28);

  // Turn from bank; lift from speed and thermals.
  const turnRate = Math.sin(p.roll) * 0.62 * clamp(p.speed / 40, 0.5, 1.3);
  p.heading = wrapAngle(p.heading + turnRate * dt);
  world.thermalLift = thermalLiftAt(world, p.x, p.y, p.z);
  const liftSink = world.stall ? -7.5 : Math.sin(pitchEff) * p.speed;
  p.vy = liftSink + world.thermalLift * (world.stall ? 0.25 : 1) + world.windGust * 0.3;

  const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
  const horiz = Math.cos(pitchEff) * p.speed;
  p.x += fx * horiz * dt; p.z += fz * horiz * dt; p.y += p.vy * dt;
  p.propPhase += dt * (6 + p.throttle * 46);
  p.fuel = Math.max(0, p.fuel - (PLANE.fuelBurnIdle + p.throttle * PLANE.fuelBurnFull) * dt * 0.55);
  if (p.fuel <= 0) { p.throttle = 0; if (!world._fuelWarned) { world._fuelWarned = true; say(world, 'TANKS DRY', 'Glide for the strip — thermals are free lift.', 3); } }
  world.fovKick = lerp(world.fovKick, clamp((p.speed - 50) / 90, 0, 0.34), dt * 2);

  // Soft boundary: a gentle push home rather than a wall.
  const distHome = Math.hypot(p.x, p.z);
  if (distHome > WORLD.softBoundary) {
    const home = Math.atan2(-p.x, -p.z);
    p.heading = wrapAngle(p.heading + wrapAngle(home - p.heading) * dt * 0.25);
  }
  p.y = Math.min(p.y, WORLD.ceiling);

  // Ground contact.
  const ground = Math.max(terrainHeight(p.x, p.z), 0);
  const agl = p.y - ground;
  if (agl <= 1.6) {
    const onStrip = onRunway(p.x, p.z, 2);
    const sink = -p.vy;
    const bankDeg = Math.abs(p.roll) * 57.3;
    if (onStrip && sink <= LANDING.hardSink && bankDeg <= LANDING.maxBankDeg + 8 && p.speed <= LANDING.maxTouchSpeed + 14) {
      p.y = ground + 1.6; p.onGround = true;
      const grade = sink <= LANDING.butterSink ? 'BUTTER' : sink <= LANDING.gentleSink ? 'GENTLE' : 'FIRM';
      const gain = grade === 'BUTTER' ? SCORING.landingButter : grade === 'GENTLE' ? SCORING.landingGentle : SCORING.landingHard;
      world.landingGrade = grade;
      world.score += gain;
      world.scoreBreakdown.push([`${grade} landing`, gain]);
      popup(world, `${grade} LANDING +${gain}`, '#6fe89a');
      world.lastEvent = 'landed';
      p.fuel = Math.min(PLANE.fuelCapacity, p.fuel + 40);
      p.hull = Math.min(100, p.hull + 30);
      if (world.landingMode) finishMission(world);
      else { world.phase = 'landed'; world.endReason = 'Down safe. Press Enter to take off again.'; }
    } else if (onStrip) {
      crash(world, sink > LANDING.hardSink ? 'Came in too hot — the strip ran out.' : 'Touched down banked over. Keep the wings level.');
    } else if (ground <= 0.5) {
      crash(world, 'Ditched in the bay. The strip was right there.');
    } else if (sink <= 3.2 && p.speed <= 30 && bankDeg <= 16) {
      p.hull -= 18;
      if (p.hull <= 0) crash(world, 'One rough field too many — the airframe gave up.');
      else { world.phase = 'landed'; world.endReason = 'Rough field landing. Hull patched a little — Enter to fly on.'; p.y = ground + 1.6; p.onGround = true; world.lastEvent = 'landed'; }
    } else {
      crash(world, 'Flew into the island. Watch the terrain and the stall.');
    }
    return;
  }

  // Objectives.
  const m = MISSIONS[world.missionIndex];
  if (!world.landingMode) {
    if (m.id === 'rings') { const r = world.course.rings[world.objectiveIndex]; if (r) checkRingPass(world, r, false); }
    else if (m.id === 'coast') { const g = world.course.gates[world.objectiveIndex]; if (g) checkRingPass(world, g, true); }
  }
  stepParcels(world, dt);

  // Wingtip vortices and exhaust at high bank / throttle.
  if (Math.abs(p.roll) > 0.55 && Math.random() < 0.5) {
    const rx = Math.cos(p.heading), rz = -Math.sin(p.heading);
    burst(world, p.x + rx * 7, p.y, p.z + rz * 7, 'rgba(255,255,255,0.8)', 1, 0.6);
    burst(world, p.x - rx * 7, p.y, p.z - rz * 7, 'rgba(255,255,255,0.8)', 1, 0.6);
  }
}

export function takeOff(world) {
  const p = world.plane;
  if (!p) return;
  world.phase = 'flying';
  p.onGround = false;
  p.y += 6; p.speed = 34; p.throttle = 0.9; p.pitch = 0.18;
  say(world, 'AIRBORNE', 'Back to work, courier.', 1.6);
}

export function bestScoreKey(index) { return `skyline-courier-best-${index}`; }
