// The island: a heightfield with a bay, a beach, hills and one runway field. Everything
// the renderer and the physics ask about the ground goes through heightAt and biomeAt.
import { fractalNoise, hash2 } from './random.js';
import { SEA_LEVEL, WORLD } from './config.js';

export const RUNWAY = { x: -900, z: 0, heading: 0, length: 620, width: 46, elevation: 6 };
const ISLAND_R = WORLD.size * 0.42;

function islandMask(x, z) {
  const d = Math.hypot(x, z) / ISLAND_R;
  const fall = Math.max(0, 1 - d * d);
  return fall * fall;
}

export function rawHeight(x, z, seed) {
  const mask = islandMask(x, z);
  const hills = fractalNoise(x / 1400, z / 1400, seed, 4);
  const detail = fractalNoise(x / 260, z / 260, seed + 7, 3);
  const ridge = Math.pow(fractalNoise(x / 2600 + 9, z / 2600 - 4, seed + 21, 3), 2.2);
  let h = -26 + mask * (hills * 150 + detail * 22 + ridge * 230);
  // A bay bites into the south-west coast so the water reads as a place, not a rim.
  const bay = Math.exp(-(((x + 1500) / 1500) ** 2 + ((z - 1900) / 1100) ** 2));
  h -= bay * 60;
  return h;
}

function runwayBlend(x, z) {
  const dx = x - RUNWAY.x;
  const dz = z - RUNWAY.z;
  const along = Math.abs(dz);
  const across = Math.abs(dx);
  const inner = 1;
  const feather = 190;
  const d = Math.max(along - RUNWAY.length / 2, across - RUNWAY.width / 2, 0);
  if (d <= 0) return inner;
  if (d >= feather) return 0;
  const t = 1 - d / feather;
  return t * t * (3 - 2 * t);
}

export function heightAt(x, z, seed) {
  const natural = rawHeight(x, z, seed);
  const blend = runwayBlend(x, z);
  if (blend <= 0) return natural;
  return natural * (1 - blend) + RUNWAY.elevation * blend;
}

export function slopeAt(x, z, seed) {
  const e = 14;
  const dx = heightAt(x + e, z, seed) - heightAt(x - e, z, seed);
  const dz = heightAt(x, z + e, seed) - heightAt(x, z - e, seed);
  return Math.hypot(dx, dz) / (2 * e);
}

export function biomeAt(x, z, seed) {
  const h = heightAt(x, z, seed);
  if (h < SEA_LEVEL - 6) return 'deep';
  if (h < SEA_LEVEL) return 'shallow';
  if (h < 4) return 'sand';
  const slope = slopeAt(x, z, seed);
  if (h > 190) return slope > 0.55 ? 'rock' : 'snow';
  if (slope > 0.62) return 'rock';
  const grove = fractalNoise(x / 520, z / 520, seed + 41, 2);
  if (grove > 0.58 && h > 10) return 'forest';
  return h > 70 ? 'grassHigh' : 'grassLow';
}

export function onRunway(x, z) {
  return Math.abs(x - RUNWAY.x) <= RUNWAY.width / 2 && Math.abs(z - RUNWAY.z) <= RUNWAY.length / 2;
}

export function runwayAlignment(heading) {
  const diff = Math.abs(((heading - RUNWAY.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
  return Math.min(diff, Math.PI - diff);
}

// Deterministic scenery scatter: trees on forest cells, houses near the field, a lighthouse
// on the point. The renderer projects these; the physics ignores them.
export function scatterScenery(seed) {
  const items = [];
  const cell = 130;
  for (let gx = -34; gx <= 34; gx += 1) {
    for (let gz = -34; gz <= 34; gz += 1) {
      const x = gx * cell + (hash2(gx, gz, seed + 3) - 0.5) * cell * 0.8;
      const z = gz * cell + (hash2(gz, gx, seed + 5) - 0.5) * cell * 0.8;
      const biome = biomeAt(x, z, seed);
      if (biome === 'forest' && hash2(gx * 3, gz * 7, seed + 9) > 0.25) {
        items.push({ kind: 'tree', x, z, y: heightAt(x, z, seed), scale: 0.8 + hash2(gx, gz, seed + 11) * 0.7 });
      } else if (biome === 'grassLow' && hash2(gx * 5, gz * 2, seed + 13) > 0.93) {
        items.push({ kind: 'tree', x, z, y: heightAt(x, z, seed), scale: 0.7 });
      }
    }
  }
  const village = [
    [-760, -420], [-700, -360], [-820, -300], [-660, -470], [-780, 430], [-710, 380], [-840, 350],
  ];
  for (const [x, z] of village) {
    items.push({ kind: 'house', x, z, y: heightAt(x, z, seed), scale: 1 });
  }
  items.push({ kind: 'tower', x: RUNWAY.x + 90, z: -120, y: heightAt(RUNWAY.x + 90, -120, seed), scale: 1 });
  items.push({ kind: 'lighthouse', x: -2350, z: 2350, y: heightAt(-2350, 2350, seed), scale: 1 });
  items.push({ kind: 'hangar', x: RUNWAY.x + 110, z: 190, y: heightAt(RUNWAY.x + 110, 190, seed), scale: 1 });
  return items;
}

export function cloudField(seed) {
  const clouds = [];
  for (let i = 0; i < 46; i += 1) {
    clouds.push({
      x: (hash2(i, 1, seed + 31) - 0.5) * WORLD.size * 1.7,
      z: (hash2(i, 2, seed + 33) - 0.5) * WORLD.size * 1.7,
      y: 300 + hash2(i, 3, seed + 35) * 260,
      scale: 90 + hash2(i, 4, seed + 37) * 190,
      puffs: 4 + Math.floor(hash2(i, 5, seed + 39) * 4),
      drift: 1.2 + hash2(i, 6, seed + 43) * 2.2,
    });
  }
  return clouds;
}
