// The island: an analytic heightfield (no stored map) plus seeded scenery placement.
// One island in a bay: a mountain spine running north-east, a lagoon islet, beaches,
// a village by the strip and a lighthouse point. Height is a pure function of (x, z)
// so physics, renderer and screenshots always agree.

import { WORLD, clamp, lerp } from './config.js';

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return function rng() {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash2(x, z) {
  let h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

function valueNoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  return lerp(
    lerp(hash2(xi, zi), hash2(xi + 1, zi), u),
    lerp(hash2(xi, zi + 1), hash2(xi + 1, zi + 1), u), v);
}

function fbm(x, z, octaves) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f, z * f);
    norm += amp; amp *= 0.5; f *= 2.13;
  }
  return sum / norm;
}

function ridged(x, z) {
  const n = fbm(x, z, 4);
  return 1 - Math.abs(n * 2 - 1);
}

// Island mask: two overlapping lobes (main island + lagoon islet to the south-east).
function islandMask(x, z) {
  const d1 = Math.hypot(x * 0.82, z * 1.05) / 2100;
  const d2 = Math.hypot(x - 1500, z + 1250) / 620;
  const d3 = Math.hypot(x + 1700, z - 1500) / 520;
  const m = Math.max(1 - d1 * d1, (1 - d2 * d2) * 0.55, (1 - d3 * d3) * 0.5);
  return clamp(m, 0, 1);
}

export function terrainHeight(x, z) {
  const mask = islandMask(x, z);
  if (mask <= 0) return -14 - fbm(x * 0.001, z * 0.001, 2) * 10;
  const hills = fbm(x * 0.0016 + 7, z * 0.0016 - 3, 4);
  const spine = Math.pow(ridged(x * 0.0009 - 2, z * 0.0009 + 5), 2.2);
  const ridgeLine = Math.exp(-Math.pow((x * 0.55 - z * 0.83 + 260) / 620, 2));
  let h = mask * (6 + hills * 46 + spine * ridgeLine * 210);
  h = h * Math.pow(mask, 0.55) - (1 - mask) * 16;
  // Flatten the airfield shelf so the strip sits on honest flat ground.
  const rw = WORLD.runway;
  const dStrip = Math.hypot(x - rw.x, (z - rw.z) * 0.42);
  const flat = clamp(1 - (dStrip - 190) / 260, 0, 1);
  if (flat > 0) h = lerp(h, 9, flat * flat);
  const dVillage = Math.hypot(x - WORLD.village.x, z - WORLD.village.z);
  const vf = clamp(1 - (dVillage - 120) / 220, 0, 1);
  if (vf > 0) h = lerp(h, 11, vf * vf * 0.85);
  return h;
}

export function terrainSlope(x, z) {
  const e = 14;
  const dx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const dz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

export function onRunway(x, z, pad = 0) {
  const rw = WORLD.runway;
  return Math.abs(x - rw.x) <= rw.width / 2 + pad && Math.abs(z - rw.z) <= rw.length / 2 + pad;
}

// Seeded scenery: trees in groves, village houses, boats, balloons, clouds, buoys.
export function buildScenery(seed) {
  const rng = makeRng(seed * 7919 + 13);
  const trees = [], houses = [], boats = [], balloons = [], clouds = [], buoys = [];
  let guard = 0;
  while (trees.length < 340 && guard++ < 6000) {
    const x = (rng() - 0.5) * 4600, z = (rng() - 0.5) * 4600;
    const h = terrainHeight(x, z);
    if (h < 3 || h > 120 || onRunway(x, z, 60)) continue;
    if (Math.hypot(x - WORLD.village.x, z - WORLD.village.z) < 150) continue;
    trees.push({ x, z, h, s: 0.75 + rng() * 0.9, tone: rng() });
  }
  for (let i = 0; i < 26; i++) {
    const a = rng() * Math.PI * 2, r = 30 + rng() * 150;
    const x = WORLD.village.x + Math.cos(a) * r, z = WORLD.village.z + Math.sin(a) * r * 0.7;
    houses.push({ x, z, h: terrainHeight(x, z), rot: rng() * Math.PI, s: 0.8 + rng() * 0.5, tone: rng() });
  }
  for (let i = 0; i < 9; i++) {
    const x = (rng() - 0.5) * 4200, z = (rng() - 0.5) * 4200;
    if (terrainHeight(x, z) > -4) continue;
    boats.push({ x, z, rot: rng() * Math.PI * 2, drift: 0.4 + rng() * 0.7, tone: rng() });
  }
  const balloonCols = ['#e8546a', '#f2a541', '#4db6d8', '#9a6ad8', '#5ec86a'];
  for (let i = 0; i < 5; i++) {
    balloons.push({
      x: -900 + rng() * 2000, z: -600 + rng() * 1800, y: 210 + rng() * 130,
      col: balloonCols[i % balloonCols.length], phase: rng() * Math.PI * 2,
    });
  }
  for (let i = 0; i < 26; i++) {
    clouds.push({
      x: (rng() - 0.5) * 7000, z: (rng() - 0.5) * 7000,
      y: 330 + rng() * 220, s: 90 + rng() * 190, puffs: 3 + Math.floor(rng() * 3), seed: rng() * 100,
    });
  }
  for (let i = 0; i < 8; i++) {
    buoys.push({ x: 500 + i * 170, z: 300 + Math.sin(i * 1.3) * 90 });
  }
  return { trees, houses, boats, balloons, clouds, buoys };
}

// Ring courses and parcel fields, laid out over recognisable landmarks.
export function buildCourse(seed) {
  const rng = makeRng(seed * 31 + 7);
  const ringPath = [
    [-260, 150, -300], [-420, 185, 260], [-180, 230, 820], [420, 210, 1080],
    [980, 180, 760], [1150, 150, 180], [760, 165, -420], [120, 140, -760],
  ];
  const rings = ringPath.map(([x, y, z], i) => {
    const [nx, , nz] = ringPath[(i + 1) % ringPath.length];
    return {
      x, y, z, r: 30 - i * 1.1, heading: Math.atan2(nx - x, nz - z),
      passed: false, threaded: false,
    };
  });
  const fields = [
    { x: WORLD.village.x + 60, z: WORLD.village.z + 40, r: 55, hit: false },
    { x: 640, z: 980, r: 55, hit: false },
    { x: 1250, z: -520, r: 55, hit: false },
  ];
  const gates = [
    [-700, 150, 500], [-150, 110, 1250], [700, 120, 1250],
    [1450, 110, 500], [1250, 120, -700], [300, 110, -1150],
  ].map(([x, y, z], i, arr) => {
    const [nx, , nz] = arr[(i + 1) % arr.length];
    return { x, y, z, r: 42, heading: Math.atan2(nx - x, nz - z), passed: false, threaded: false };
  });
  const thermals = [
    { x: -300, z: 520, r: 95 }, { x: 700, z: 900, r: 105 },
    { x: 1080, z: -60, r: 90 }, { x: -80, z: -620, r: 85 },
  ];
  void rng;
  return { rings, fields, gates, thermals };
}
