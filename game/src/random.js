// Deterministic randomness: one seeded generator drives courses, scatter and weather,
// and value noise shapes the terrain heightfield. Same seed, same island, every run —
// which is what makes the screenshot scenes repeatable and the courses fair.

// xorshift32: tiny, fast, and plenty random for placing rings and trees. The seed is
// kept on the returned object so terrain queries can share it without a second channel.
export function createRandom(seed) {
  let state = (seed >>> 0) || 1;
  function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  }
  function range(min, max) {
    return min + next() * (max - min);
  }
  function int(min, max) {
    return min + Math.floor(next() * (max - min + 1));
  }
  function pick(list) {
    return list[Math.floor(next() * list.length) % list.length];
  }
  function chance(p) {
    return next() < p;
  }
  // Fisher-Yates on a copy, for course leg orderings that must not repeat.
  function shuffled(list) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  return { next, range, int, pick, chance, shuffled, seed: seed >>> 0 };
}

// Integer lattice hash for value noise: mixes the cell coordinates with the seed so
// neighbouring cells decorrelate while the field stays smooth between them.
export function hash2(x, z, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// A one-dimensional sibling for weather and water shimmer, where a full 2D hash
// would be wasted work.
export function hash1(n, seed) {
  let h = Math.imul((n | 0) + 1, 2654435761) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 15), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) {
  // Smoothstep: zero slope at both ends keeps noise cells from creasing.
  return t * t * (3 - 2 * t);
}

export function valueNoise(x, z, seed) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);
  const u = smooth(xf);
  const v = smooth(zf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Fractal (multi-octave) noise: broad swells from the low octaves, detail from the
// high ones. The frequency ratio is deliberately not exactly 2, which breaks up the
// axis-aligned repetition a clean doubling would leave in the hills.
export function fractalNoise(x, z, seed, octaves) {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * freq, z * freq, seed + i * 101) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

// Ridged noise for the mountain spine: folding the field at its midpoint turns
// rolling hills into a crest line the snow can sit on.
export function ridgedNoise(x, z, seed, octaves) {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    const n = 1 - Math.abs(valueNoise(x * freq, z * freq, seed + i * 131) * 2 - 1);
    sum += n * n * amp;
    norm += amp;
    amp *= 0.52;
    freq *= 2.11;
  }
  return sum / norm;
}
