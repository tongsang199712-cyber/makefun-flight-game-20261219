// The simulation: one small aeroplane over the island. step() advances flight physics
// (thrust, drag, coordinated turns, the stall), a veering sea breeze with gusts, ring
// and parcel scoring with streaks, graded landings, fuel and hull damage — and returns
// event flags the presentation layer turns into sound, popups and camera shake.
import { GRAVITY, LANDING, MISSIONS, PARCEL, PLANE, RING, SCORING, SEA_LEVEL, THERMAL, WIND, WORLD } from './config.js';
import { RUNWAY, heightAt, onRunway, runwayAlignment } from './terrain.js';

export const EVENT_RING = 1;
export const EVENT_THREAD = 2;
export const EVENT_CRASH = 4;
export const EVENT_LAND = 8;
export const EVENT_TAKEOFF = 16;
export const EVENT_DROP = 32;
export const EVENT_PARCEL_SCORE = 64;
export const EVENT_COMPLETE = 128;
export const EVENT_SCRAPE = 256;
export const EVENT_STALL = 512;
export const EVENT_REFUELLED = 1024;
export const EVENT_STALL_WARN = 2048; // buffet zone: the horn sounds before the break
export const EVENT_LOW_FUEL = 4096;
export const EVENT_BUTTER = 8192; // a greaser landing, worth its own chime
export const EVENT_THERMAL = 16384; // entered rising air: the island is lifting you

function wrapAngle(a) {
  return ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// A ring course is a walk north from the strip: each leg turns a little from the
// last, so the course flows like a slalom instead of zig-zagging across the map.
// When a leg would leave the island's airspace the course bends back toward the
// middle rather than clamping to the edge — clamped courses pile rings on top of
// each other with impossible headings. Low courses (the Coast Tour) hug the
// terrain; the Ring Run floats higher.
function ringCourse(random, count, low) {
  const rings = [];
  let heading = random.range(-0.6, 0.6);
  let x = RUNWAY.x;
  let z = RUNWAY.z - 700;
  for (let i = 0; i < count; i += 1) {
    heading += random.range(-0.85, 0.85);
    let leg = random.range(650, 1050);
    let nx = x + Math.sin(heading) * leg;
    let nz = z - Math.cos(heading) * leg;
    if (Math.hypot(nx, nz) > 2950) {
      // Bend homeward: aim the leg back across the island with a fresh turn.
      heading = Math.atan2(-x, z) + random.range(-0.5, 0.5);
      leg = random.range(700, 1000);
      nx = x + Math.sin(heading) * leg;
      nz = z - Math.cos(heading) * leg;
    }
    x = clamp(nx, -3200, 3200);
    z = clamp(nz, -3200, 3200);
    const ground = Math.max(heightAt(x, z, random.seed), SEA_LEVEL);
    const alt = low ? ground + random.range(45, 85) : ground + random.range(70, 190);
    rings.push({ x, y: alt, z, heading, done: false, threaded: false });
  }
  return rings;
}

// Delivery fields sit on dry, reasonably flat ground, spread far enough apart that
// each drop is its own little navigation problem.
function parcelTargets(random, count) {
  const targets = [];
  for (let i = 0; i < count; i += 1) {
    let x = 0;
    let z = 0;
    let guard = 0;
    do {
      x = random.range(-2600, 2600);
      z = random.range(-2600, 2600);
      guard += 1;
    } while (heightAt(x, z, random.seed) < 6 && guard < 40);
    targets.push({ x, z, y: heightAt(x, z, random.seed), done: false, best: 0 });
  }
  return targets;
}

// Thermals are seeded along the mission course so the lift sits where the
// flying happens: beside alternate rings (or delivery fields), offset to one
// side so the pilot chooses between the direct line and the free climb. Two
// more stand over the bay and the ridge for free-flight wandering. Placement
// uses only the mission geometry, so a seed always grows the same columns.
function thermalField(random, rings, targets) {
  const thermals = [];
  const anchors = rings.length > 0 ? rings : targets;
  for (let i = 1; i < anchors.length && thermals.length < THERMAL.count - 2; i += 2) {
    const a = anchors[i];
    const side = i % 4 === 1 ? 1 : -1;
    // Sit just off the approach axis, a couple of hundred metres before the
    // gate: a pilot lined up early rides the lift in, a pilot cutting the
    // corner misses it. For delivery fields, offset upwind of the target.
    const fx = a.heading !== undefined ? Math.sin(a.heading) : 0;
    const fz = a.heading !== undefined ? -Math.cos(a.heading) : -1;
    const rx = a.heading !== undefined ? Math.cos(a.heading) : 1;
    const rz = a.heading !== undefined ? Math.sin(a.heading) : 0;
    thermals.push({
      x: clamp(a.x - fx * 195 + rx * 55 * side + random.range(-25, 25), -3200, 3200),
      z: clamp(a.z - fz * 195 + rz * 55 * side + random.range(-25, 25), -3200, 3200),
      radius: THERMAL.radius * random.range(0.85, 1.2),
      strength: THERMAL.strength * random.range(0.85, 1.15),
      phase: random.range(0, Math.PI * 2),
    });
  }
  thermals.push({ x: -1650, z: 1650, radius: THERMAL.radius * 1.25, strength: THERMAL.strength * 0.9, phase: 1.7 });
  thermals.push({ x: 520, z: -1050, radius: THERMAL.radius, strength: THERMAL.strength * 1.05, phase: 4.1 });
  return thermals;
}

// Lift from every column at a point: strongest at the core, fading with
// distance, with height (columns top out), and near the ground where the
// rising air has not organised yet. Pure function of position — the renderer
// draws the same columns the physics feels.
export function thermalLiftAt(thermals, x, y, z) {
  let lift = 0;
  for (const t of thermals) {
    const d = Math.hypot(x - t.x, z - t.z);
    if (d >= t.radius) continue;
    const core = 1 - d / t.radius;
    const heightFade = clamp((THERMAL.top - y) / 140, 0, 1);
    const groundFade = clamp(y / 26, 0, 1);
    lift += t.strength * core * core * (3 - 2 * core) * heightFade * groundFade;
  }
  return lift;
}

export function createWorld(random) {
  const state = {
    seed: random.seed,
    missionIndex: 0,
    x: RUNWAY.x, y: RUNWAY.elevation + PLANE.gearHeight, z: RUNWAY.z + 200,
    heading: 0, pitch: 0, roll: 0,
    speed: 0, throttle: 0, vy: 0,
    fuel: PLANE.fuelCapacity, hull: 100,
    score: 0, time: 0, airborneTime: 0,
    grounded: true, crashed: false, crashCause: '',
    complete: false, stalled: false, stallWarning: false,
    rings: [], targets: [], parcels: [], birds: [], thermals: [],
    thermalLift: 0, thermalAnnouncedAt: -99,
    nextRing: 0, parcelsDropped: 0, landings: 0,
    threadStreak: 0, // consecutive threaded rings, feeds the streak bonus
    windX: 0, windZ: 0, windSpeed: 0, windHeading: WIND.baseHeading, gust: 0,
    dropHeld: false,
    lowFuelAnnounced: false,
    completionBonusGiven: false,
    lastEventText: '', lastEventAt: -9,
    touchSink: 0, bounce: 0,
  };

  function loadMission(index) {
    state.missionIndex = index;
    const mission = MISSIONS[index];
    if (mission.kind === 'parcels') {
      state.targets = parcelTargets(random, mission.count);
      state.rings = [];
    } else {
      state.rings = ringCourse(random, mission.count, mission.kind === 'tour');
      state.targets = [];
    }
    state.nextRing = 0;
    state.parcels = [];
    state.parcelsDropped = 0;
    state.threadStreak = 0;
    state.thermals = thermalField(random, state.rings, state.targets);
    state.thermalLift = 0;
    state.thermalAnnouncedAt = -99;
  }

  function reset(missionIndex) {
    state.x = RUNWAY.x;
    state.y = RUNWAY.elevation + PLANE.gearHeight;
    state.z = RUNWAY.z + 200;
    state.heading = 0;
    state.pitch = 0;
    state.roll = 0;
    state.speed = 0;
    state.throttle = 0;
    state.vy = 0;
    state.fuel = PLANE.fuelCapacity;
    state.hull = 100;
    state.score = 0;
    state.time = 0;
    state.airborneTime = 0;
    state.grounded = true;
    state.crashed = false;
    state.crashCause = '';
    state.complete = false;
    state.stalled = false;
    state.stallWarning = false;
    state.landings = 0;
    state.threadStreak = 0;
    state.lowFuelAnnounced = false;
    state.completionBonusGiven = false;
    state.lastEventText = '';
    state.lastEventAt = -9;
    state.birds = [];
    for (let i = 0; i < 3; i += 1) {
      state.birds.push({
        x: random.range(-1800, 1800), y: random.range(90, 180), z: random.range(-1800, 1800),
        heading: random.range(0, Math.PI * 2), speed: random.range(9, 14), phase: random.range(0, 9),
      });
    }
    loadMission(missionIndex ?? state.missionIndex);
  }

  function forwardVector() {
    const cp = Math.cos(state.pitch);
    return {
      x: Math.sin(state.heading) * cp,
      y: Math.sin(state.pitch),
      z: -Math.cos(state.heading) * cp,
    };
  }

  // The sea breeze: a steady base flow that veers slowly, plus a gust cycle. Over
  // low land the gusts sharpen (mechanical turbulence off the hills), which is why
  // the last fifty feet of an approach feel alive. Wind is a ground-track effect:
  // it moves the aeroplane over the map without changing its airspeed.
  function updateWind(dt) {
    state.windHeading = WIND.baseHeading + Math.sin(state.time * WIND.veerRate) * 0.55;
    const gustPhase = state.time * (Math.PI * 2 / WIND.gustPeriod);
    state.gust = Math.sin(gustPhase) * 0.6 + Math.sin(gustPhase * 2.7 + 1.3) * 0.4;
    const ground = Math.max(heightAt(state.x, state.z, state.seed), SEA_LEVEL);
    const agl = state.y - ground;
    const coastal = !state.grounded && agl < 60 && ground > SEA_LEVEL + 1 ? WIND.coastalBoost : 0;
    state.windSpeed = Math.max(0.4, WIND.baseSpeed + state.gust * WIND.gustAmplitude * (1 + coastal));
    // Heading is where the wind blows FROM; the air mass moves the other way.
    state.windX = -Math.sin(state.windHeading) * state.windSpeed;
    state.windZ = Math.cos(state.windHeading) * state.windSpeed;
    void dt;
  }

  function announce(text) {
    state.lastEventText = text;
    state.lastEventAt = state.time;
  }

  function crash(cause) {
    state.crashed = true;
    state.crashCause = cause;
    state.speed = 0;
    return EVENT_CRASH;
  }

  // Ring scoring is a plane-crossing test: the step before and after straddle the
  // ring's plane, so a fast pass can never tunnel through undetected. Threading the
  // middle builds a streak; a plain pass or a miss resets it.
  function checkRings(prev, events) {
    const ring = state.rings[state.nextRing];
    if (!ring || state.grounded) return events;
    const fx = Math.sin(ring.heading);
    const fz = -Math.cos(ring.heading);
    const before = (prev.x - ring.x) * fx + (prev.z - ring.z) * fz;
    const after = (state.x - ring.x) * fx + (state.z - ring.z) * fz;
    if (before < 0 && after >= 0) {
      const t = before / (before - after || 1);
      const px = prev.x + (state.x - prev.x) * t;
      const py = prev.y + (state.y - prev.y) * t;
      const pz = prev.z + (state.z - prev.z) * t;
      const lateral = Math.hypot(px - ring.x, pz - ring.z);
      const vertical = Math.abs(py - ring.y);
      const dist = Math.hypot(lateral, vertical);
      if (dist <= RING.radius) {
        ring.done = true;
        const threaded = dist <= RING.threadRadius;
        ring.threaded = threaded;
        let gained = threaded ? RING.threadScore : RING.score;
        if (threaded) {
          state.threadStreak += 1;
          gained += RING.streakBonus * Math.min(state.threadStreak - 1, RING.streakCap);
        } else {
          state.threadStreak = 0;
        }
        state.score += gained;
        state.nextRing += 1;
        announce(threaded
          ? (state.threadStreak > 1 ? `THREADED x${state.threadStreak} +${gained}` : `THREADED +${gained}`)
          : `RING +${gained}`);
        events |= threaded ? EVENT_THREAD : EVENT_RING;
        if (state.nextRing >= state.rings.length && MISSIONS[state.missionIndex].kind !== 'tour') {
          state.complete = true;
          events |= EVENT_COMPLETE;
        }
      } else if (dist <= RING.radius * 1.9) {
        state.threadStreak = 0;
        announce('SO CLOSE — LOOP BACK');
      }
    }
    return events;
  }

  // Parcels leave with the aeroplane's velocity, shed speed under the chute, and
  // drift downwind — lead the target upwind, like the real thing.
  function stepParcels(dt, events) {
    for (const parcel of state.parcels) {
      if (parcel.landed) continue;
      parcel.vy -= PARCEL.gravity * dt;
      const dragK = parcel.vy < -7 ? PARCEL.chuteDrag : PARCEL.drag;
      parcel.vx -= parcel.vx * dragK * dt * 0.35;
      parcel.vz -= parcel.vz * dragK * dt * 0.35;
      parcel.vy = Math.max(parcel.vy, -PARCEL.terminalSink);
      const chute = parcel.vy < -7 ? 0.85 : 0.3; // under canopy the wind owns it
      parcel.x += (parcel.vx + state.windX * chute) * dt;
      parcel.y += parcel.vy * dt;
      parcel.z += (parcel.vz + state.windZ * chute) * dt;
      const ground = Math.max(heightAt(parcel.x, parcel.z, state.seed), SEA_LEVEL);
      if (parcel.y <= ground + 0.6) {
        parcel.y = ground + 0.6;
        parcel.landed = true;
        let bestTarget = null;
        let bestDist = Infinity;
        for (const target of state.targets) {
          if (target.done) continue;
          const d = Math.hypot(parcel.x - target.x, parcel.z - target.z);
          if (d < bestDist) { bestDist = d; bestTarget = target; }
        }
        if (bestTarget && bestDist <= PARCEL.ok) {
          const gained = bestDist <= PARCEL.bullseye ? SCORING.parcelBullseye
            : bestDist <= PARCEL.good ? SCORING.parcelGood : SCORING.parcelOk;
          bestTarget.done = true;
          bestTarget.best = gained;
          state.score += gained;
          announce(gained === SCORING.parcelBullseye ? `BULLSEYE +${gained}` : `DELIVERED +${gained}`);
          events |= EVENT_PARCEL_SCORE;
          if (state.targets.every((t) => t.done)) {
            state.complete = true;
            events |= EVENT_COMPLETE;
          }
        } else {
          announce('PARCEL MISSED THE FIELD');
        }
      }
    }
    return events;
  }

  function stepGround(dt, input, events) {
    state.thermalLift = 0;
    const thrust = state.fuel > 0 ? state.throttle * PLANE.thrustAccel : 0;
    state.speed += (thrust - PLANE.dragQuad * state.speed * state.speed - 0.6) * dt;
    if (state.throttle < 0.05) state.speed -= 4.5 * dt; // brakes and rolling drag
    state.speed = Math.max(0, state.speed);
    // Nosewheel steering bites as speed builds; a parked aeroplane cannot pirouette.
    state.heading += input.roll * Math.min(1, state.speed / 18) * 0.5 * dt;
    state.x += Math.sin(state.heading) * state.speed * dt;
    state.z -= Math.cos(state.heading) * state.speed * dt;
    const ground = heightAt(state.x, state.z, state.seed);
    state.y = ground + PLANE.gearHeight;
    state.pitch *= 0.8;
    state.roll *= 0.8;
    state.vy = 0;
    if (!onRunway(state.x, state.z) && state.speed > 16) {
      state.hull -= 14 * dt;
      if (state.hull <= 0) return crash('Rough ground tore the gear off');
      events |= EVENT_SCRAPE;
    }
    if (state.speed > PLANE.stallSpeed + 3 && input.pitch > 0.25) {
      state.grounded = false;
      state.pitch = 0.16;
      state.y += 0.4;
      events |= EVENT_TAKEOFF;
      announce('AIRBORNE');
    }
    // Parked on the strip: the ground crew tops the tanks and patches the panels.
    if (onRunway(state.x, state.z) && state.speed < 2) {
      const before = state.fuel;
      state.fuel = Math.min(PLANE.fuelCapacity, state.fuel + LANDING.refuelRate * dt);
      state.hull = Math.min(100, state.hull + LANDING.repairRate * dt);
      if (before < PLANE.fuelCapacity - 1 && state.fuel >= PLANE.fuelCapacity - 1) {
        events |= EVENT_REFUELLED;
        state.lowFuelAnnounced = false;
        announce('REFUELLED + REPAIRED');
      }
      if (MISSIONS[state.missionIndex].kind === 'tour' && state.nextRing >= state.rings.length && state.airborneTime > 20) {
        state.complete = true;
        events |= EVENT_COMPLETE;
      }
    }
    return events;
  }

  // Touchdown grading: the strip judges sink, speed, bank and alignment together,
  // and the verdict is written to read as what actually happened.
  function settleOnStrip(sink, ground) {
    state.grounded = true;
    state.y = ground + PLANE.gearHeight;
    state.pitch = 0;
    state.roll = 0;
    state.landings += 1;
    const onPaved = onRunway(state.x, state.z);
    let gained;
    let text;
    let events = EVENT_LAND;
    if (!onPaved) {
      gained = SCORING.landingGrass;
      state.hull -= 8;
      text = `GRASS STRIP +${gained}`;
    } else if (sink <= LANDING.butterSink) {
      gained = SCORING.landingButter;
      text = `BUTTER! +${gained}`;
      events |= EVENT_BUTTER;
    } else if (sink <= LANDING.gentleSink) {
      gained = SCORING.landingSmooth;
      text = `GREASED IT +${gained}`;
    } else {
      gained = SCORING.landingFirm;
      state.hull -= 12;
      text = `FIRM LANDING +${gained}`;
    }
    state.score += gained;
    announce(text);
    if (MISSIONS[state.missionIndex].kind === 'tour' && state.nextRing >= state.rings.length) {
      state.complete = true;
      events |= EVENT_COMPLETE;
    }
    return events;
  }

  function stepAir(dt, input, events) {
    const prev = { x: state.x, y: state.y, z: state.z };
    state.airborneTime += dt;
    // Gusts nudge the wings; the pilot's stick stays the loudest voice.
    const gustRoll = state.gust * 0.05 * (state.y - Math.max(heightAt(state.x, state.z, state.seed), SEA_LEVEL) < 60 ? 1.6 : 1);
    const targetRoll = input.roll * PLANE.maxRoll + gustRoll;
    state.roll += clamp(targetRoll - state.roll, -PLANE.rollRate * dt, PLANE.rollRate * dt);
    // Pitch authority grows with airspeed: at the stall the elevator goes mushy,
    // which is the aeroplane telling you to lower the nose first.
    const authority = 0.55 + Math.min(1, state.speed / 40) * 0.6;
    state.pitch += input.pitch * PLANE.pitchRate * dt * authority;
    state.pitch = clamp(state.pitch, -PLANE.maxPitch, PLANE.maxPitch);
    // Coordinated turn: bank makes the turn, speed sets its radius.
    const turnRate = Math.sin(state.roll) * GRAVITY / Math.max(14, state.speed) * 1.9;
    state.heading = wrapAngle(state.heading + turnRate * dt);
    const thrust = state.fuel > 0 ? state.throttle * PLANE.thrustAccel : 0;
    const dragK = PLANE.dragQuad + (state.throttle < 0.2 ? PLANE.idleDragBonus : 0);
    const accel = thrust - dragK * state.speed * state.speed - GRAVITY * Math.sin(state.pitch);
    state.speed = clamp(state.speed + accel * dt, PLANE.minSpeed, PLANE.maxSpeed);
    state.stallWarning = state.speed < PLANE.stallWarnSpeed;
    state.stalled = state.speed < PLANE.stallSpeed;
    if (state.stalled) {
      state.pitch -= 0.9 * dt; // the nose drops on its own; recovery is nose-down, power on
      events |= EVENT_STALL;
    } else if (state.stallWarning) {
      events |= EVENT_STALL_WARN;
    }
    const fwd = forwardVector();
    const liftSink = state.stalled ? -7.5 : -Math.max(0, (PLANE.stallSpeed + 6 - state.speed)) * 0.22;
    // Rising air adds its climb on top of whatever the wing is doing. It
    // cannot save a stall (the nose still drops), but flown level it is a
    // free elevator: circle in the core, throttle back, watch fuel last.
    const wasLift = state.thermalLift;
    state.thermalLift = thermalLiftAt(state.thermals, state.x, state.y, state.z);
    if (state.thermalLift >= THERMAL.announceAt && wasLift < THERMAL.announceAt
      && state.time - state.thermalAnnouncedAt > THERMAL.announceCooldown) {
      state.thermalAnnouncedAt = state.time;
      announce('THERMAL +LIFT — RIDE IT');
      events |= EVENT_THERMAL;
    }
    state.vy = fwd.y * state.speed + liftSink + state.thermalLift;
    state.x += (fwd.x * state.speed + state.windX) * dt;
    state.z += (fwd.z * state.speed + state.windZ) * dt;
    state.y += state.vy * dt;
    if (state.y > WORLD.ceiling) {
      state.y = WORLD.ceiling;
      state.pitch = Math.min(state.pitch, 0);
    }
    // Soft boundary: far out to sea the breeze itself turns you homeward, so a
    // distracted pilot drifts back to the island instead of into the void.
    const range = Math.hypot(state.x, state.z);
    if (range > WORLD.softBoundary) {
      const home = Math.atan2(-state.x, state.z);
      state.heading = wrapAngle(state.heading + wrapAngle(home - state.heading) * 0.25 * dt);
    }
    const ground = Math.max(heightAt(state.x, state.z, state.seed), SEA_LEVEL);
    const clearance = state.y - PLANE.gearHeight - ground;
    if (clearance <= 0) {
      const sink = -state.vy;
      state.touchSink = sink;
      const aligned = runwayAlignment(state.heading) < 0.35;
      const bankOk = Math.abs(state.roll) * 180 / Math.PI <= LANDING.maxBankDeg + 6;
      const onStrip = Math.abs(state.x - RUNWAY.x) <= RUNWAY.width * 1.6 && Math.abs(state.z - RUNWAY.z) <= RUNWAY.length / 2 + 30;
      if (onStrip && aligned && bankOk && sink <= LANDING.hardSink && state.speed <= LANDING.maxTouchSpeed + 8) {
        events |= settleOnStrip(sink, ground);
      } else if (sink <= LANDING.gentleSink && state.speed <= 32 && ground > SEA_LEVEL + 1) {
        // A gentle arrival on grass settles into a rough ground roll instead of
        // bouncing: survivable, costly, and it reads as what happened.
        state.grounded = true;
        state.y = ground + PLANE.gearHeight;
        state.pitch = 0;
        state.roll = 0;
        state.landings += 1;
        state.hull -= 10;
        state.score += SCORING.landingRoughField;
        announce(`ROUGH FIELD LANDING +${SCORING.landingRoughField}`);
        events |= EVENT_LAND;
        if (state.hull <= 0) return crash('The airframe gave up');
      } else if (sink <= LANDING.hardSink && state.speed <= 34 && ground > SEA_LEVEL + 1) {
        // Too firm to settle, too gentle to wreck: a bounce that costs hull and
        // gives the pilot one more chance to fly it properly.
        state.y = ground + PLANE.gearHeight + 1.2;
        state.vy = 2.2;
        state.pitch = Math.max(state.pitch, 0.05);
        state.hull -= 16;
        announce('ROUGH TOUCH — HULL DAMAGED');
        events |= EVENT_SCRAPE;
        if (state.hull <= 0) return crash('The airframe gave up');
      } else {
        const cause = ground <= SEA_LEVEL + 0.5 ? 'Ditched in the bay' : sink > 9 ? 'Flew straight into the hillside' : 'Came in too hot and cartwheeled';
        state.y = ground + PLANE.gearHeight;
        return crash(cause);
      }
    }
    for (const bird of state.birds) {
      bird.heading += Math.sin(state.time * 0.4 + bird.phase) * 0.3 * dt;
      bird.x += Math.sin(bird.heading) * bird.speed * dt;
      bird.z -= Math.cos(bird.heading) * bird.speed * dt;
      bird.y += Math.sin(state.time * 1.7 + bird.phase) * 2.2 * dt;
      const d = Math.hypot(bird.x - state.x, bird.y - state.y, bird.z - state.z);
      if (d < 4.5) {
        state.hull -= 18;
        bird.y += 30;
        bird.x += 60;
        announce('BIRD STRIKE!');
        events |= EVENT_SCRAPE;
        if (state.hull <= 0) return crash('Bird strike took the engine out');
      }
    }
    events = checkRings(prev, events);
    return events;
  }

  function step(dt, input) {
    if (state.crashed) return 0;
    let events = 0;
    state.time += dt;
    updateWind(dt);
    state.throttle = clamp(state.throttle + input.throttleDelta * dt, 0, 1);
    if (input.throttleSet !== null && input.throttleSet !== undefined) {
      state.throttle = clamp(input.throttleSet, 0, 1);
    }
    if (state.fuel > 0) {
      state.fuel = Math.max(0, state.fuel - (PLANE.fuelBurnIdle + state.throttle * (PLANE.fuelBurnFull - PLANE.fuelBurnIdle)) * dt);
    }
    if (state.fuel < PLANE.lowFuelAt && !state.lowFuelAnnounced && !state.grounded) {
      state.lowFuelAnnounced = true;
      events |= EVENT_LOW_FUEL;
    }
    // The release is edge-triggered: one press, one parcel. A held Space bar must
    // not dump the whole rack in six frames.
    const dropPressed = input.drop && !state.dropHeld;
    state.dropHeld = Boolean(input.drop);
    if (dropPressed && !state.grounded && MISSIONS[state.missionIndex].kind === 'parcels' && state.parcelsDropped < PARCEL.maxDrops) {
      const fwd = forwardVector();
      state.parcels.push({
        x: state.x, y: state.y - 1.5, z: state.z,
        vx: fwd.x * state.speed, vy: state.vy - 1, vz: fwd.z * state.speed, landed: false,
      });
      state.parcelsDropped += 1;
      events |= EVENT_DROP;
    }
    events = state.grounded ? stepGround(dt, input, events) : stepAir(dt, input, events);
    events = stepParcels(dt, events);
    if (state.complete && !state.completionBonusGiven) {
      state.completionBonusGiven = true;
      const par = MISSIONS[state.missionIndex].parSeconds;
      const timeBonus = Math.max(0, Math.round((par - state.time) * SCORING.parBonusPerSecond));
      const fuelBonus = Math.round(state.fuel * SCORING.fuelBonusPerUnit);
      const total = SCORING.missionComplete + timeBonus + fuelBonus;
      state.score += total;
      announce(`MISSION COMPLETE +${total}`);
    }
    return events;
  }

  // The one thing the pilot is flying toward right now, for the HUD arrow, the
  // radar and the autopilot alike.
  function nextObjective() {
    const mission = MISSIONS[state.missionIndex];
    if (mission.kind === 'parcels') {
      const target = state.targets.find((t) => !t.done);
      if (!target) return { label: 'All delivered — land anywhere safe', x: RUNWAY.x, y: RUNWAY.elevation + 40, z: RUNWAY.z, kind: 'runway' };
      const done = state.targets.filter((t) => t.done).length;
      return { label: `PARCEL ${done + 1}/${state.targets.length}`, x: target.x, y: target.y + 30, z: target.z, kind: 'target' };
    }
    const ring = state.rings[state.nextRing];
    if (!ring) return { label: 'LAND AT HOME FIELD', x: RUNWAY.x, y: RUNWAY.elevation + 30, z: RUNWAY.z, kind: 'runway' };
    return { label: `RING ${state.nextRing + 1}/${state.rings.length}`, x: ring.x, y: ring.y, z: ring.z, kind: 'ring' };
  }

  reset(0);
  return { state, step, reset, nextObjective };
}
