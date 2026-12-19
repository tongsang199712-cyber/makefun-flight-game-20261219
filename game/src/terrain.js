// The island: a heightfield with a bay, beaches, a mountain spine, a lagoon islet
// and one runway field. Everything the renderer and the physics ask about the ground
// goes through heightAt and biomeAt, so the picture and the collision never disagree.
import { fractalNoise, hash2, ridgedNoise } from './random.js';
import { SEA_LEVEL, WORLD } from './config.js';

// Home field: a north-south strip on the island's west shoulder, flat enough to
// forgive a first landing, short enough to punish a floaty one.
export const RUNWAY = { x: -900, z: 0, heading: 0, length: 620, width: 46, elevation: 6 };
const ISLAND_R = WORLD.size * 0.42;
// A small islet south-east of the bay, low and sandy, with a lagoon on its lee side.
const ISLET = { x: 2150, z: 2450, radius: 620 };

function islandMask(x, z) {
  const d = Math.hypot(x, z) / ISLAND_R;
  const fall = Math.max(0, 1 - d * d);
  return fall * fall;
}

function isletMask(x, z) {
  const d = Math.hypot(x - ISLET.x, z - ISLET.z) / ISLET.radius;
  const fall = Math.max(0, 1 - d * d);
  return fall * fall;
}

export function rawHeight(x, z, seed) {
  const mask = islandMask(x, z);
  const hills = fractalNoise(x / 1400, z / 1400, seed, 4);
  const detail = fractalNoise(x / 260, z / 260, seed + 7, 3);
  // The spine: ridged noise gives the island a crest the snow line can follow,
  // instead of one anonymous dome.
  const ridge = Math.pow(ridgedNoise(x / 2600 + 9, z / 2600 - 4, seed + 21, 3), 1.6);
  let h = -26 + mask * (hills * 150 + detail * 22 + ridge * 235);
  // A bay bites into the south-west coast so the water reads as a place, not a rim.
  const bay = Math.exp(-(((x + 1500) / 1500) ** 2 + ((z - 1900) / 1100) ** 2));
  h -= bay * 60;
  // The islet rises just clear of the swell; its lagoon side stays shallow.
  const islet = isletMask(x, z);
  if (islet > 0) {
    const isletH = -8 + islet * (26 + fractalNoise(x / 300, z / 300, seed + 53, 2) * 14);
    h = Math.max(h, isletH);
  }
  return h;
}

// The runway is carved into the heightfield with a feathered blend, so the approach
// over the threshold is smooth ground rather than a cliff edge in the mesh.
function runwayBlend(x, z) {
  const dx = x - RUNWAY.x;
  const dz = z - RUNWAY.z;
  const along = Math.abs(dz);
  const across = Math.abs(dx);
  const feather = 190;
  const d = Math.max(along - RUNWAY.length / 2, across - RUNWAY.width / 2, 0);
  if (d <= 0) return 1;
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

// How far the seabed sits below the surface, for water colour and the renderer's
// foam line. Positive on land.
export function waterDepthAt(x, z, seed) {
  return SEA_LEVEL - heightAt(x, z, seed);
}

export function slopeAt(x, z, seed) {
  const e = 14;
  const dx = heightAt(x + e, z, seed) - heightAt(x - e, z, seed);
  const dz = heightAt(x, z + e, seed) - heightAt(x, z - e, seed);
  return Math.hypot(dx, dz) / (2 * e);
}

// Biomes drive both colour and the landing rules' idea of "rough". The lagoon ring
// around the islet gets its own shallow turquoise so it reads from altitude.
export function biomeAt(x, z, seed) {
  const h = heightAt(x, z, seed);
  if (h < SEA_LEVEL) {
    if (h > -5 && isletMask(x, z) > 0.12) return 'lagoon';
    return h < SEA_LEVEL - 6 ? 'deep' : 'shallow';
  }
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

// Smallest angle between a heading and the strip, either direction: landing downwind
// is legal here, just unwise in a crosswind.
export function runwayAlignment(heading) {
  const diff = Math.abs(((heading - RUNWAY.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
  return Math.min(diff, Math.PI - diff);
}

// Deterministic scenery scatter: pines on forest cells, a village by the field, a
// lighthouse on the point, a windmill on the ridge and sailboats anchored in the
// bay. The renderer projects these; the physics ignores them.
export function scatterScenery(seed) {
  const items = [];
  const cell = 130;
  for (let gx = -34; gx <= 34; gx += 1) {
    for (let gz = -34; gz <= 34; gz += 1) {
      const x = gx * cell + (hash2(gx, gz, seed + 3) - 0.5) * cell * 0.8;
      const z = gz * cell + (hash2(gz, gx, seed + 5) - 0.5) * cell * 0.8;
      const biome = biomeAt(x, z, seed);
      if (biome === 'forest' && hash2(gx * 3, gz * 7, seed + 9) > 0.2) {
        items.push({ kind: 'tree', x, z, y: heightAt(x, z, seed), scale: 0.9 + hash2(gx, gz, seed + 11) * 0.8 });
        // Pines grow in stands, not single file: most forest cells get a
        // companion or two offset by a few metres, so groves read as woods
        // from the air instead of a scatter of lone cones.
        if (hash2(gx * 11, gz * 5, seed + 21) > 0.35) {
          const ox = x + (hash2(gx, gz * 3, seed + 23) - 0.5) * 44;
          const oz = z + (hash2(gx * 3, gz, seed + 25) - 0.5) * 44;
          items.push({ kind: 'tree', x: ox, z: oz, y: heightAt(ox, oz, seed), scale: 0.7 + hash2(gx * 7, gz, seed + 27) * 0.6 });
        }
        if (hash2(gx * 13, gz * 7, seed + 29) > 0.62) {
          const ox = x + (hash2(gx * 5, gz * 7, seed + 33) - 0.5) * 60;
          const oz = z + (hash2(gx * 7, gz * 5, seed + 35) - 0.5) * 60;
          items.push({ kind: 'tree', x: ox, z: oz, y: heightAt(ox, oz, seed), scale: 0.6 + hash2(gx, gz * 11, seed + 37) * 0.5 });
        }
      } else if (biome === 'grassLow' && hash2(gx * 5, gz * 2, seed + 13) > 0.9) {
        items.push({ kind: 'tree', x, z, y: heightAt(x, z, seed), scale: 0.85 });
      } else if (biome === 'sand' && hash2(gx * 7, gz * 3, seed + 17) > 0.88) {
        items.push({ kind: 'palm', x, z, y: heightAt(x, z, seed), scale: 0.8 + hash2(gx, gz, seed + 19) * 0.4 });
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
  items.push({ kind: 'lighthouse', x: -2350, z: 2350, y: heightAt(-2350, 2350, seed), scale: 1.3 });
  items.push({ kind: 'hangar', x: RUNWAY.x + 110, z: 190, y: heightAt(RUNWAY.x + 110, 190, seed), scale: 1 });
  // The windmill sits where the ridge catches the sea breeze; its sails turn with
  // the same wind the simulation flies in, a free windsock for the observant.
  items.push({ kind: 'windmill', x: 420, z: -980, y: heightAt(420, -980, seed), scale: 1 });
  // Anchored sailboats in the bay and off the islet: white triangles that make the
  // water read as somewhere people actually go.
  const boats = [[-1700, 1500], [-1300, 2100], [-2100, 1200], [1800, 1900], [2500, 2050], [-900, 1750], [-1950, 1950], [2150, 1600]];
  for (const [x, z] of boats) {
    items.push({ kind: 'boat', x, z, y: SEA_LEVEL, scale: 1.05 + hash2(x, z, seed + 23) * 0.55 });
  }
  // Channel buoys marking the deep water into the bay, blinking at dusk.
  const buoys = [[-1450, 1300], [-1150, 1650], [-1750, 950], [1950, 2150]];
  for (const [x, z] of buoys) {
    items.push({ kind: 'buoy', x, z, y: SEA_LEVEL, scale: 1 });
  }
  return items;
}

// Fair-weather cumulus: a fixed field of clouds drifting slowly east, each a cluster
// of puffs. The renderer also uses them for soft ground shadows.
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
