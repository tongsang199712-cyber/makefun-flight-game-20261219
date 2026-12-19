// The view from behind the aeroplane: a projected heightfield island under a
// golden-hour sky, drawn on one 2D canvas with a small 3D projector. The sun lays a
// glitter path on the bay, foam edges the beaches, clouds throw soft shadows, and
// the aeroplane casts a shadow of its own so height above ground reads at a glance.
import { PALETTE, RING, SEA_LEVEL, VIEW, WORLD } from './config.js';
import { RUNWAY, cloudField, heightAt, scatterScenery } from './terrain.js';
import { fractalNoise, hash2 } from './random.js';
import { EVENT_CRASH, EVENT_LAND, EVENT_RING, EVENT_SCRAPE, EVENT_THREAD } from './world.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';
export const SCREEN_COMPLETE = 'complete';
export const CAMERA_CHASE = 'chase';
export const CAMERA_COCKPIT = 'cockpit';

const FOCAL = VIEW.focal;
// Mesh density: fine enough that colour can be interpolated corner to corner
// (see drawTerrain) instead of stamping one flat tile per cell — the island
// shades like land, not like a checkerboard.
const ROWS = 80;
const COLS = 64;
// The sun sits low in the north-west; terrain shading, water glitter and the sky
// disc all agree on this one direction.
const SUN_DIR = { x: -0.55, y: 0.34, z: -0.76 };

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function parseHex(color) {
  return [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)];
}
function toHex(color) {
  if (color.startsWith('#')) return color;
  const m = color.match(/rgb\((\d+),(\d+),(\d+)\)/);
  if (!m) return '#888888';
  const part = (v) => Number(v).toString(16).padStart(2, '0');
  return `#${part(m[1])}${part(m[2])}${part(m[3])}`;
}
function mixColor(a, b, t) {
  const pa = parseHex(toHex(a));
  const pb = parseHex(toHex(b));
  const r = Math.round(pa[0] + (pb[0] - pa[0]) * t);
  const g = Math.round(pa[1] + (pb[1] - pa[1]) * t);
  const bl = Math.round(pa[2] + (pb[2] - pa[2]) * t);
  return `rgb(${r},${g},${bl})`;
}
function shade(color, f) {
  const p = parseHex(toHex(color));
  const r = clamp(Math.round(p[0] * f), 0, 255);
  const g = clamp(Math.round(p[1] * f), 0, 255);
  const b = clamp(Math.round(p[2] * f), 0, 255);
  return `rgb(${r},${g},${b})`;
}
function fogged(color, dist) {
  const t = clamp((dist - WORLD.fogNear) / (WORLD.fogFar - WORLD.fogNear), 0, 1);
  return t <= 0 ? color : mixColor(toHex(color), PALETTE.horizon, t * 0.85);
}

// RGB-array colour math for the terrain hot path: thousands of corners a
// frame cannot afford hex-string parsing, so palette entries are parsed
// once and everything downstream stays numeric.
const PAL_RGB = new Map();
function palRgb(hex) {
  let rgb = PAL_RGB.get(hex);
  if (!rgb) {
    rgb = parseHex(hex);
    PAL_RGB.set(hex, rgb);
  }
  return rgb;
}
function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}
function shadeRgb(rgb, f) {
  return [
    clamp(Math.round(rgb[0] * f), 0, 255),
    clamp(Math.round(rgb[1] * f), 0, 255),
    clamp(Math.round(rgb[2] * f), 0, 255),
  ];
}
function fogRgb(rgb, dist) {
  const t = clamp((dist - WORLD.fogNear) / (WORLD.fogFar - WORLD.fogNear), 0, 1);
  return t <= 0 ? rgb : mixRgb(rgb, palRgb(PALETTE.horizon), t * 0.85);
}

export function createRenderer(canvas, seed) {
  const ctx = canvas.getContext('2d');
  const scenery = scatterScenery(seed);
  const clouds = cloudField(seed);
  const heightCache = new Map();
  const particles = [];
  let camHeading = 0;
  let camPitch = 0;
  let lastTime = 0;
  let shake = 0; // camera shake energy, fed by scrapes and crashes, decays fast

  // Bilinear height sampling over a cached lattice: the mesh asks for thousands of
  // heights a frame, and the cache keeps that cheap without changing the shape.
  function heightCached(x, z) {
    const cell = 20;
    const gx = Math.floor(x / cell);
    const gz = Math.floor(z / cell);
    const fx = x / cell - gx;
    const fz = z / cell - gz;
    function corner(cx, cz) {
      const key = cx * 100000 + cz;
      let v = heightCache.get(key);
      if (v === undefined) {
        v = heightAt(cx * cell, cz * cell, seed);
        if (heightCache.size > 40000) heightCache.clear();
        heightCache.set(key, v);
      }
      return v;
    }
    const a = corner(gx, gz);
    const b = corner(gx + 1, gz);
    const c = corner(gx, gz + 1);
    const d = corner(gx + 1, gz + 1);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }

  function cloudDriftX(cloud, time) {
    return cloud.x + Math.sin(time * 0.01 + cloud.drift) * 40 + time * cloud.drift * 0.6 % 400;
  }

  // Soft cloud shadow: how much the nearest cloud dims a ground point. Cheap radial
  // falloff per cloud; the mesh calls it once per corner, so the caller
  // pre-filters to clouds near the camera (frameClouds, drift precomputed)
  // once per frame.
  let frameClouds = [];
  function cloudShadowAt(x, z, time) {
    let dim = 0;
    for (const entry of frameClouds) {
      const cloud = entry.cloud;
      const dx = x - entry.x;
      const dz = z - cloud.z;
      const r = cloud.scale * 1.15;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        const f = 1 - Math.sqrt(d2) / r;
        dim = Math.max(dim, f * 0.2);
      }
    }
    return dim;
  }

  function makeCamera(state, cameraMode, dt, time) {
    const k = dt > 0 ? 1 - Math.exp(-dt * 5.5) : 1;
    let dh = state.heading - camHeading;
    dh = ((dh + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    camHeading += dh * k;
    camPitch += (state.pitch * 0.72 - camPitch) * k;
    const fwd = {
      x: Math.sin(camHeading) * Math.cos(camPitch),
      y: Math.sin(camPitch),
      z: -Math.cos(camHeading) * Math.cos(camPitch),
    };
    const right = { x: Math.cos(camHeading), y: 0, z: Math.sin(camHeading) };
    const up = {
      x: -Math.sin(camHeading) * Math.sin(camPitch),
      y: Math.cos(camPitch),
      z: Math.cos(camHeading) * Math.sin(camPitch),
    };
    let pos;
    if (cameraMode === CAMERA_COCKPIT) {
      pos = { x: state.x + fwd.x * 2.2, y: state.y + 1.1, z: state.z + fwd.z * 2.2 };
    } else {
      pos = {
        x: state.x - fwd.x * 27 + up.x * 6.5,
        y: state.y - fwd.y * 27 + up.y * 6.5,
        z: state.z - fwd.z * 27 + up.z * 6.5,
      };
      const ground = heightCached(pos.x, pos.z) + 2.2;
      if (pos.y < ground) pos.y = ground;
    }
    if (shake > 0.01) {
      const s = shake * 0.5;
      pos.x += Math.sin(time * 61) * s;
      pos.y += Math.cos(time * 53) * s;
      pos.z += Math.sin(time * 47 + 2) * s;
    }
    return { pos, fwd, right, up };
  }

  function project(cam, x, y, z) {
    const dx = x - cam.pos.x;
    const dy = y - cam.pos.y;
    const dz = z - cam.pos.z;
    const zc = dx * cam.fwd.x + dy * cam.fwd.y + dz * cam.fwd.z;
    if (zc < 1.5) return null;
    const xc = dx * cam.right.x + dy * cam.right.y + dz * cam.right.z;
    const yc = dx * cam.up.x + dy * cam.up.y + dz * cam.up.z;
    return {
      x: VIEW.width / 2 + (xc / zc) * FOCAL,
      y: VIEW.height / 2 - (yc / zc) * FOCAL,
      z: zc,
      scale: FOCAL / zc,
    };
  }

  function drawSky(state, cam, time) {
    const grad = ctx.createLinearGradient(0, 0, 0, VIEW.height);
    grad.addColorStop(0, PALETTE.skyTop);
    grad.addColorStop(0.34, PALETTE.skyMid);
    grad.addColorStop(0.52, PALETTE.skyLow);
    grad.addColorStop(0.64, PALETTE.horizon);
    grad.addColorStop(1, PALETTE.horizon);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    const sun = project(cam, cam.pos.x + SUN_DIR.x * 4000, cam.pos.y + SUN_DIR.y * 4000, cam.pos.z + SUN_DIR.z * 4000);
    if (sun) {
      // A wide warm halo so the golden hour reads even in a thumbnail: the
      // outer wash tints the whole quarter of sky around the low sun.
      const halo = ctx.createRadialGradient(sun.x, sun.y, 10, sun.x, sun.y, 560);
      halo.addColorStop(0, 'rgba(255,214,140,0.34)');
      halo.addColorStop(0.45, 'rgba(255,190,120,0.14)');
      halo.addColorStop(1, 'rgba(255,190,120,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(sun.x - 570, sun.y - 570, 1140, 1140);
      const glow = ctx.createRadialGradient(sun.x, sun.y, 4, sun.x, sun.y, 280);
      glow.addColorStop(0, 'rgba(255,244,200,0.95)');
      glow.addColorStop(0.18, 'rgba(255,226,160,0.55)');
      glow.addColorStop(1, 'rgba(255,226,160,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(sun.x - 290, sun.y - 290, 580, 580);
      ctx.fillStyle = PALETTE.sun;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,243,196,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, 34, 0, Math.PI * 2);
      ctx.stroke();
    }
    // High cirrus: a few slow, wispy streaks that give the upper sky texture.
    // Kept faint and irregular so they read as vapour, not objects.
    for (let i = 0; i < 5; i += 1) {
      const cx = ((i * 317 + time * (3 + i)) % (VIEW.width + 500)) - 250;
      const cy = 40 + i * 30 - camPitch * 160;
      ctx.fillStyle = 'rgba(255,250,240,0.07)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, 190 + i * 30, 4.5 + i, -0.03, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,250,240,0.05)';
      ctx.beginPath();
      ctx.ellipse(cx + 60, cy + 5, 130 + i * 18, 3 + i * 0.7, -0.05, 0, Math.PI * 2);
      ctx.fill();
    }
    // Two parallax ridge silhouettes so the horizon reads as land, not a line.
    for (let layer = 0; layer < 2; layer += 1) {
      const baseY = VIEW.height * (0.575 + layer * 0.028) - camPitch * 300;
      const amp = 46 - layer * 16;
      ctx.fillStyle = layer === 0 ? 'rgba(90,110,140,0.55)' : 'rgba(70,95,80,0.7)';
      ctx.beginPath();
      ctx.moveTo(0, VIEW.height);
      for (let sx = 0; sx <= VIEW.width; sx += 16) {
        const a = camHeading + (sx / VIEW.width - 0.5) * 1.7;
        const ridge = fractalNoise(Math.cos(a) * 2.4 + layer * 9, Math.sin(a) * 2.4 - layer * 5, seed + 77, 3);
        const h = ridge * amp + Math.sin(a * 3 + layer) * 6;
        ctx.lineTo(sx, baseY - h);
      }
      ctx.lineTo(VIEW.width, VIEW.height);
      ctx.closePath();
      ctx.fill();
    }
  }

  function biomeColorRgb(biome, slope, x, z) {
    // Steep ground sheds its vegetation: grass and forest blend toward bare
    // cliff as the slope rises, so hillsides read as landform instead of one
    // flat green wall. All variation comes from smooth noise, never per-cell
    // hashing: with corner-interpolated quads the colour field is continuous,
    // so meadows drift between greens the way real pasture does.
    const cliffBlend = clamp((slope - 0.42) / 0.5, 0, 1);
    const cliff = palRgb(PALETTE.cliff);
    switch (biome) {
      case 'sand': {
        const grain = fractalNoise(x / 150, z / 150, seed + 6, 2);
        return shadeRgb(palRgb(PALETTE.sand), 0.94 + grain * 0.1);
      }
      case 'forest': {
        const canopy = fractalNoise(x / 280, z / 280, seed, 3);
        const base = shadeRgb(palRgb(PALETTE.forest), 0.84 + canopy * 0.34);
        return cliffBlend > 0 ? mixRgb(base, cliff, cliffBlend * 0.75) : base;
      }
      case 'rock': {
        // Strata: alternating bands softened by smooth patchiness so a big
        // cliff face reads as layered stone, not one flat wall of grey.
        const band = Math.sin((x * 0.05 + z * 0.033)) * 0.5 + 0.5;
        const patch = fractalNoise(x / 210, z / 210, seed + 17, 2);
        return mixRgb(shadeRgb(palRgb(PALETTE.rock), 0.82 + band * 0.2 + patch * 0.14), cliff, patch * 0.35);
      }
      case 'snow': {
        const drift = fractalNoise(x / 320, z / 320, seed + 9, 2);
        return shadeRgb(palRgb(PALETTE.snow), 0.94 + drift * 0.08 - slope * 0.05);
      }
      case 'grassHigh': {
        const base = shadeRgb(palRgb(PALETTE.grassHigh), 0.9 + fractalNoise(x / 340, z / 340, seed + 2, 2) * 0.18);
        return cliffBlend > 0 ? mixRgb(base, cliff, cliffBlend * 0.8) : base;
      }
      default: {
        // Lowland meadow: a broad two-tone drift between the low and high
        // greens, sun-cured dry patches on top, and a fine grain so close
        // ground never looks airbrushed flat.
        const meadow = fractalNoise(x / 650, z / 650, seed + 4, 2);
        let base = mixRgb(palRgb(PALETTE.grassLow), palRgb(PALETTE.grassHigh), meadow * 0.45);
        base = shadeRgb(base, 0.95 + fractalNoise(x / 190, z / 190, seed + 12, 2) * 0.1);
        const dry = fractalNoise(x / 420, z / 420, seed + 31, 2);
        if (dry > 0.52) base = mixRgb(base, palRgb(PALETTE.grassDry), clamp((dry - 0.52) / 0.3, 0, 1) * 0.55);
        return cliffBlend > 0 ? mixRgb(base, cliff, cliffBlend * 0.8) : base;
      }
    }
  }

  // Water colour: depth blend, travelling wave bands, foam where the seabed shelves
  // into the beach, and the sun's glitter path where the view aligns with the sun.
  function waterColorRgb(cam, cx, cz, ch, time) {
    const depthBlend = clamp(-ch / 22, 0, 1);
    let base = mixRgb(palRgb(PALETTE.waterShallow), palRgb(PALETTE.waterDeep), depthBlend);
    if (ch > -5) base = mixRgb(base, palRgb(PALETTE.waterLagoon), clamp((5 + ch) / 5, 0, 1) * 0.35);
    const wave = Math.sin((cx * 0.6 + cz * 0.8) / 46 - time * 1.7) * 0.5 + Math.sin((cx - cz) / 130 + time * 0.7) * 0.5;
    base = shadeRgb(base, 1 + wave * 0.045);
    // Glitter: water lying along the sun's azimuth from the camera catches
    // the light. A broad warm lift under the sparkle keeps the path visible
    // even where individual glints fall between mesh cells.
    const dx = cx - cam.pos.x;
    const dz = cz - cam.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const align = (dx / len) * SUN_DIR.x + (dz / len) * SUN_DIR.z;
    if (align > 0.78) {
      const strength = (align - 0.78) / 0.22;
      base = mixRgb(base, palRgb(PALETTE.sunGlitter), strength * strength * 0.22);
      const sparkle = hash2(Math.floor(cx / 9), Math.floor(cz / 9) + Math.floor(time * 2.6), seed + 8);
      if (sparkle > 0.68) base = mixRgb(base, palRgb(PALETTE.sunGlitter), strength * (sparkle - 0.68) * 2.6);
    }
    // Foam: a breathing white edge where depth shallows toward the sand.
    if (ch > -1.6) {
      const foamPulse = 0.5 + 0.5 * Math.sin(time * 1.4 + (cx + cz) / 90);
      base = mixRgb(base, palRgb(PALETTE.foam), clamp((ch + 1.6) / 1.6, 0, 1) * (0.35 + foamPulse * 0.4));
    }
    return base;
  }

  // Land biome from cached height and mesh slope. Mirrors terrain.js biomeAt
  // thresholds, but reads only the renderer's cached lattice: calling the
  // raw heightfield per mesh corner would cost more than the drawing.
  function biomeCached(wx, wz, h, slope) {
    if (h < 4) return 'sand';
    if (h > 190) return slope > 0.55 ? 'rock' : 'snow';
    if (slope > 0.62) return 'rock';
    if (h > 10 && fractalNoise(wx / 520, wz / 520, seed + 41, 2) > 0.58) return 'forest';
    return h > 70 ? 'grassHigh' : 'grassLow';
  }

  // Colour at one mesh corner as [r, g, b]: biome or water, sun and
  // cloud-shadow lighting, distance haze. Evaluated per corner so each quad
  // can interpolate between its corners instead of stamping a flat tile.
  function cornerColor(cam, wx, wz, h, slope, dist, time) {
    let rgb;
    if (h < SEA_LEVEL) {
      rgb = waterColorRgb(cam, wx, wz, h, time);
    } else {
      rgb = biomeColorRgb(biomeCached(wx, wz, h, slope), slope, wx, wz);
      // Wet sand darkens right at the waterline, tying beach to foam.
      if (h < 1.1) rgb = mixRgb(rgb, palRgb('#c9b183'), 0.35);
    }
    const sunShade = clamp(1.07 - slope * 0.5, 0.64, 1.13);
    const shadowDim = 1 - cloudShadowAt(wx, wz, time);
    return fogRgb(shadeRgb(rgb, sunShade * shadowDim), dist);
  }

  function rgbCss(rgb) {
    return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  }

  function drawTerrain(state, cam, time) {
    frameClouds = clouds
      .map((cloud) => ({ cloud, x: cloudDriftX(cloud, time) }))
      .filter((entry) => Math.hypot(entry.x - cam.pos.x, entry.cloud.z - cam.pos.z) < 3800);
    const grid = [];
    for (let r = 0; r <= ROWS; r += 1) {
      const dist = 24 * Math.pow(1.062, r);
      const halfW = dist * 1.45;
      const row = [];
      for (let c = 0; c <= COLS; c += 1) {
        const off = (c / COLS - 0.5) * 2 * halfW;
        const wx = cam.pos.x + cam.fwd.x * dist + cam.right.x * off;
        const wz = cam.pos.z + cam.fwd.z * dist + cam.right.z * off;
        const h = heightCached(wx, wz);
        const wy = Math.max(h, SEA_LEVEL);
        const p = project(cam, wx, wy, wz);
        row.push({ p, wx, wz, h, dist, color: null });
      }
      grid.push(row);
    }
    // Slopes from mesh neighbours (free: the heights are already here), then
    // one colour per corner.
    for (let r = 0; r <= ROWS; r += 1) {
      for (let c = 0; c <= COLS; c += 1) {
        const pt = grid[r][c];
        if (!pt.p) continue;
        const right = grid[r][Math.min(c + 1, COLS)];
        const down = grid[Math.min(r + 1, ROWS)][c];
        const stepX = Math.max(8, Math.hypot(right.wx - pt.wx, right.wz - pt.wz));
        const stepZ = Math.max(8, Math.hypot(down.wx - pt.wx, down.wz - pt.wz));
        const slope = Math.hypot((right.h - pt.h) / stepX, (down.h - pt.h) / stepZ);
        pt.color = cornerColor(cam, pt.wx, pt.wz, pt.h, slope, pt.dist, time);
      }
    }
    for (let r = ROWS - 1; r >= 0; r -= 1) {
      for (let c = 0; c < COLS; c += 1) {
        const a = grid[r][c];
        const b = grid[r][c + 1];
        const d = grid[r + 1][c + 1];
        const e = grid[r + 1][c];
        if (!a.p || !b.p || !d.p || !e.p) continue;
        // Interpolate colour along the quad's diagonal where the corners
        // actually differ (coastlines, cliff edges, shadow borders):
        // neighbouring quads share corner colours, so the field stays
        // continuous and the mesh grid disappears into the landform. Where
        // the corners agree, a flat fill of their average is the same
        // picture for a fraction of the raster cost.
        const delta = Math.max(
          Math.abs(a.color[0] - d.color[0]),
          Math.abs(a.color[1] - d.color[1]),
          Math.abs(a.color[2] - d.color[2]),
          Math.abs(b.color[0] - e.color[0]),
          Math.abs(b.color[1] - e.color[1]),
          Math.abs(b.color[2] - e.color[2]),
        );
        // Water gets gradients at a lower threshold: its wave shading is
        // subtle per corner, and flat steps there read as a grid on the sea.
        const threshold = (a.h < SEA_LEVEL && d.h < SEA_LEVEL) ? 5 : 13;
        if (delta > threshold) {
          const grad = ctx.createLinearGradient(a.p.x, a.p.y, d.p.x, d.p.y);
          grad.addColorStop(0, rgbCss(a.color));
          grad.addColorStop(1, rgbCss(d.color));
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = rgbCss([
            Math.round((a.color[0] + b.color[0] + d.color[0] + e.color[0]) / 4),
            Math.round((a.color[1] + b.color[1] + d.color[1] + e.color[1]) / 4),
            Math.round((a.color[2] + b.color[2] + d.color[2] + e.color[2]) / 4),
          ]);
        }
        ctx.beginPath();
        ctx.moveTo(a.p.x, a.p.y);
        ctx.lineTo(b.p.x, b.p.y);
        ctx.lineTo(d.p.x, d.p.y);
        ctx.lineTo(e.p.x, e.p.y);
        ctx.closePath();
        ctx.fill();
        // Stroke the same paint over the edges: antialiasing otherwise
        // leaves hairline seams between quads that read as a wireframe.
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    void state;
  }

  // The sun's glitter path, drawn as shimmering dashes on the water along the
  // sun's azimuth: a bright road from the horizon to the aeroplane that no
  // mesh resolution can wash out. Flicker is hashed on time, so the path
  // dances without ever touching Math.random.
  function drawSunGlitter(cam, time) {
    const az = Math.hypot(SUN_DIR.x, SUN_DIR.z) || 1;
    const sx = SUN_DIR.x / az;
    const sz = SUN_DIR.z / az;
    const rx = -sz;
    const rz = sx;
    const tick = Math.floor(time * 3);
    for (let i = 0; i < 46; i += 1) {
      const dist = 130 * Math.pow(1.085, i);
      const spread = 12 + dist * 0.045;
      for (let j = 0; j < 3; j += 1) {
        const h1 = hash2(i * 7 + j, tick, seed + 51);
        if (h1 < 0.34) continue;
        const lateral = (hash2(i * 3 + j, tick + 9, seed + 53) - 0.5) * 2 * spread;
        const wx = cam.pos.x + sx * dist + rx * lateral;
        const wz = cam.pos.z + sz * dist + rz * lateral;
        if (heightCached(wx, wz) >= SEA_LEVEL - 0.5) continue;
        const p = project(cam, wx, SEA_LEVEL + 0.4, wz);
        if (!p) continue;
        const w = clamp(p.scale * (2.2 + h1 * 3.4), 1.5, 46);
        const fade = clamp(1.15 - dist / 4200, 0.15, 1);
        ctx.fillStyle = `rgba(255,233,176,${(0.16 + h1 * 0.4) * fade})`;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, w, Math.max(0.8, w * 0.16), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // The aeroplane's own shadow: a soft wing-shaped blob on the ground beneath it,
  // shrinking and fading with height. Judging the flare is twice as easy with it.
  function drawPlaneShadow(cam, state) {
    if (state.crashed) return;
    const groundY = Math.max(heightCached(state.x, state.z), SEA_LEVEL) + 0.25;
    const agl = state.y - groundY;
    if (agl > 240) return;
    const p = project(cam, state.x, groundY, state.z);
    if (!p) return;
    const fade = clamp(1 - agl / 240, 0, 1);
    const w = clamp(p.scale * 11, 4, 150) * (1 + agl / 300);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-state.heading + camHeading);
    ctx.fillStyle = `rgba(16,24,20,${0.34 * fade})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, w, w * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 0, w * 0.16, w * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawRunway(cam, state, time) {
    const hw = RUNWAY.width / 2;
    const hl = RUNWAY.length / 2;
    const corners = [
      [RUNWAY.x - hw, RUNWAY.z - hl], [RUNWAY.x + hw, RUNWAY.z - hl],
      [RUNWAY.x + hw, RUNWAY.z + hl], [RUNWAY.x - hw, RUNWAY.z + hl],
    ].map(([x, z]) => project(cam, x, RUNWAY.elevation + 0.15, z));
    if (corners.some((p) => !p)) return;
    ctx.fillStyle = fogged(PALETTE.runway, corners[0].z);
    ctx.beginPath();
    corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
    // Centreline dashes and touchdown-zone bars.
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1, corners[0].scale * 0.5);
    for (let i = -5; i <= 5; i += 1) {
      const z = RUNWAY.z + i * 52;
      const a = project(cam, RUNWAY.x, RUNWAY.elevation + 0.2, z - 14);
      const b = project(cam, RUNWAY.x, RUNWAY.elevation + 0.2, z + 14);
      if (a && b) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
    for (const endSign of [-1, 1]) {
      for (let i = -2; i <= 2; i += 1) {
        const a = project(cam, RUNWAY.x + i * 7, RUNWAY.elevation + 0.2, RUNWAY.z + endSign * (hl - 16));
        const b = project(cam, RUNWAY.x + i * 7, RUNWAY.elevation + 0.2, RUNWAY.z + endSign * (hl - 44));
        if (a && b) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      // Aiming-point bars a little way in from each threshold.
      for (const side of [-1, 1]) {
        const a = project(cam, RUNWAY.x + side * 9, RUNWAY.elevation + 0.2, RUNWAY.z + endSign * (hl - 110));
        const b = project(cam, RUNWAY.x + side * 9, RUNWAY.elevation + 0.2, RUNWAY.z + endSign * (hl - 150));
        if (a && b) {
          ctx.lineWidth = Math.max(1.4, corners[0].scale * 0.9);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    // Runway numbers, painted for the pilot on final: 36 northbound, 18 southbound.
    const numSouth = project(cam, RUNWAY.x, RUNWAY.elevation + 0.25, RUNWAY.z + hl - 70);
    if (numSouth && numSouth.z < 2400) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = `800 ${clamp(numSouth.scale * 9, 6, 42)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('36', numSouth.x, numSouth.y);
    }
    const numNorth = project(cam, RUNWAY.x, RUNWAY.elevation + 0.25, RUNWAY.z - hl + 70);
    if (numNorth && numNorth.z < 2400) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = `800 ${clamp(numNorth.scale * 9, 6, 42)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('18', numNorth.x, numNorth.y);
    }
    // Edge lights, gently breathing so the strip reads at dusk distance.
    const blink = Math.sin(time * 4) > 0;
    for (let i = 0; i <= 10; i += 1) {
      const z = RUNWAY.z - hl + (i / 10) * RUNWAY.length;
      for (const side of [-1, 1]) {
        const p = project(cam, RUNWAY.x + side * (hw + 2), RUNWAY.elevation + 0.8, z);
        if (!p) continue;
        ctx.fillStyle = blink ? '#ffe9a8' : '#c9a94e';
        ctx.beginPath();
        ctx.arc(p.x, p.y, clamp(p.scale * 0.55, 1, 5), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Approach light bars marching out from the south threshold, with green
    // threshold lights where the pavement begins: on a dusk final the strip
    // announces itself long before the numbers are readable.
    for (let i = 1; i <= 5; i += 1) {
      const z = RUNWAY.z + hl + i * 62;
      const barHalf = 3 + i * 1.6;
      for (const fx of [-1, -0.5, 0, 0.5, 1]) {
        const p = project(cam, RUNWAY.x + fx * barHalf, RUNWAY.elevation + 1.1, z);
        if (!p) continue;
        ctx.fillStyle = '#fff6d8';
        ctx.shadowColor = '#ffe9a8';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, clamp(p.scale * 0.6, 1, 5), 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }
    for (let i = -3; i <= 3; i += 1) {
      const p = project(cam, RUNWAY.x + i * 6.4, RUNWAY.elevation + 0.9, RUNWAY.z + hl - 3);
      if (!p) continue;
      ctx.fillStyle = '#5ee08a';
      ctx.shadowColor = '#5ee08a';
      ctx.shadowBlur = 7;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(p.scale * 0.55, 1, 4.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    // PAPI glidepath lights beside the south threshold: white over red means on the
    // slope. They answer the aeroplane's actual height over the aiming point.
    const thresholdZ = RUNWAY.z + hl;
    const distToThreshold = Math.max(1, state.z - thresholdZ);
    const idealY = RUNWAY.elevation + Math.tan(0.052) * distToThreshold;
    const heightError = state.y - idealY;
    const whites = state.grounded ? 2 : clamp(Math.round(2 + heightError / 9), 0, 4);
    for (let i = 0; i < 4; i += 1) {
      const p = project(cam, RUNWAY.x - hw - 12 - i * 6.5, RUNWAY.elevation + 1.2, thresholdZ - 60);
      if (!p) continue;
      const r = clamp(p.scale * 1.15, 2, 9);
      ctx.fillStyle = '#20262b';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 1.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = i < whites ? '#fff6d8' : '#ff5040';
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    // A windsock by the tower, streaming with the same breeze the sim flies in.
    const sockBase = project(cam, RUNWAY.x + 66, heightCached(RUNWAY.x + 66, -60), -60);
    if (sockBase && sockBase.z < 2000) {
      const poleTop = project(cam, RUNWAY.x + 66, heightCached(RUNWAY.x + 66, -60) + 9, -60);
      if (poleTop) {
        ctx.strokeStyle = '#d8dde2';
        ctx.lineWidth = Math.max(1, sockBase.scale * 0.3);
        ctx.beginPath();
        ctx.moveTo(sockBase.x, sockBase.y);
        ctx.lineTo(poleTop.x, poleTop.y);
        ctx.stroke();
        const flutter = Math.sin(time * 6) * 0.12;
        const wx = Math.sin(state.windHeading ?? 0) * -1;
        const wz = Math.cos(state.windHeading ?? 0);
        const sockTip = project(cam,
          RUNWAY.x + 66 + wx * 7,
          heightCached(RUNWAY.x + 66, -60) + 9 - 1.2 + flutter,
          -60 + wz * 7);
        if (sockTip) {
          ctx.strokeStyle = '#ff8a5c';
          ctx.lineWidth = Math.max(1.4, sockBase.scale * 0.55);
          ctx.beginPath();
          ctx.moveTo(poleTop.x, poleTop.y);
          ctx.lineTo(sockTip.x, sockTip.y);
          ctx.stroke();
        }
      }
    }
  }

  function drawSceneryItem(cam, item, state, time) {
    const base = project(cam, item.x, item.y, item.z);
    if (!base || base.z > 2800) return;
    const s = base.scale * item.scale;
    if (item.kind === 'tree') {
      const h = 16 * s;
      if (h < 1.2) return;
      // A soft shadow pool first, so the tree sits on the ground, not in it.
      ctx.fillStyle = 'rgba(18,30,20,0.22)';
      ctx.beginPath();
      ctx.ellipse(base.x + s * 1.1, base.y + s * 0.3, s * 3.6, s * 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#5a4030';
      ctx.fillRect(base.x - s * 0.4, base.y - h * 0.2, s * 0.8, h * 0.2);
      for (let tier = 0; tier < 3; tier += 1) {
        const w = (4.6 - tier * 1.15) * s;
        const y0 = base.y - h * (0.16 + tier * 0.27);
        ctx.fillStyle = fogged(tier === 2 ? '#35784a' : '#2c6136', base.z);
        ctx.beginPath();
        ctx.moveTo(base.x - w, y0);
        ctx.lineTo(base.x + w, y0);
        ctx.lineTo(base.x, y0 - h * 0.36);
        ctx.closePath();
        ctx.fill();
      }
    } else if (item.kind === 'palm') {
      const h = 9 * s;
      if (h < 1.2) return;
      ctx.strokeStyle = '#7a5c3e';
      ctx.lineWidth = Math.max(1, s * 0.5);
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.quadraticCurveTo(base.x + s * 1.4, base.y - h * 0.6, base.x + s * 2.2, base.y - h);
      ctx.stroke();
      ctx.strokeStyle = fogged('#3d8a4a', base.z);
      ctx.lineWidth = Math.max(1, s * 0.4);
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * Math.PI - 0.3;
        ctx.beginPath();
        ctx.moveTo(base.x + s * 2.2, base.y - h);
        ctx.quadraticCurveTo(
          base.x + s * 2.2 + Math.cos(a) * 3.4 * s, base.y - h - Math.sin(a) * 2 * s,
          base.x + s * 2.2 + Math.cos(a) * 4.6 * s, base.y - h + s * 1.4,
        );
        ctx.stroke();
      }
    } else if (item.kind === 'house') {
      const w = 13 * s;
      const h = 7.5 * s;
      if (w < 1.5) return;
      ctx.fillStyle = fogged('#e8e0cc', base.z);
      ctx.fillRect(base.x - w / 2, base.y - h, w, h);
      ctx.fillStyle = fogged('#b5523c', base.z);
      ctx.beginPath();
      ctx.moveTo(base.x - w * 0.62, base.y - h);
      ctx.lineTo(base.x + w * 0.62, base.y - h);
      ctx.lineTo(base.x, base.y - h * 1.7);
      ctx.closePath();
      ctx.fill();
      // A lit window: somebody is home, watching you land.
      if (w > 6) {
        ctx.fillStyle = '#ffd98a';
        ctx.fillRect(base.x - w * 0.16, base.y - h * 0.62, w * 0.2, h * 0.26);
      }
    } else if (item.kind === 'tower') {
      const h = 17 * s;
      ctx.fillStyle = fogged('#d8dde2', base.z);
      ctx.fillRect(base.x - 1.6 * s, base.y - h, 3.2 * s, h);
      ctx.fillStyle = '#274b63';
      ctx.fillRect(base.x - 2.6 * s, base.y - h - 2.4 * s, 5.2 * s, 2.4 * s);
      if (Math.sin(time * 2.4) > 0.4) {
        ctx.fillStyle = '#ff5a4d';
        ctx.beginPath();
        ctx.arc(base.x, base.y - h - 3.4 * s, Math.max(1.2, s * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (item.kind === 'lighthouse') {
      const h = 34 * s;
      for (let i = 0; i < 4; i += 1) {
        ctx.fillStyle = i % 2 ? '#e4574d' : '#f2ede2';
        ctx.fillRect(base.x - 2.4 * s, base.y - h * (i + 1) / 4, 4.8 * s, h / 4);
      }
      ctx.fillStyle = '#274b63';
      ctx.fillRect(base.x - 2.8 * s, base.y - h - 2.6 * s, 5.6 * s, 2.6 * s);
      const lampY = base.y - h - 1.2 * s;
      const beamA = time * 0.7;
      const beamGrad = ctx.createRadialGradient(base.x, lampY, 1, base.x, lampY, 30 * s);
      beamGrad.addColorStop(0, 'rgba(255,244,190,0.85)');
      beamGrad.addColorStop(1, 'rgba(255,244,190,0)');
      ctx.fillStyle = beamGrad;
      ctx.fillRect(base.x - 30 * s, lampY - 30 * s, 60 * s, 60 * s);
      ctx.fillStyle = 'rgba(255,240,170,0.34)';
      ctx.beginPath();
      ctx.moveTo(base.x, lampY);
      ctx.lineTo(base.x + Math.cos(beamA) * 85 * s, lampY + Math.sin(beamA) * 10 * s - 4 * s);
      ctx.lineTo(base.x + Math.cos(beamA) * 85 * s, lampY + Math.sin(beamA) * 10 * s + 6 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff6d8';
      ctx.beginPath();
      ctx.arc(base.x, lampY, Math.max(1.4, 1.5 * s), 0, Math.PI * 2);
      ctx.fill();
    } else if (item.kind === 'hangar') {
      const w = 20 * s;
      const h = 8 * s;
      ctx.fillStyle = fogged('#7d8a96', base.z);
      ctx.beginPath();
      ctx.moveTo(base.x - w / 2, base.y);
      ctx.quadraticCurveTo(base.x, base.y - h * 1.8, base.x + w / 2, base.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = fogged('#5d6a76', base.z);
      ctx.fillRect(base.x - w * 0.2, base.y - h * 0.62, w * 0.4, h * 0.62);
    } else if (item.kind === 'windmill') {
      const h = 20 * s;
      ctx.fillStyle = fogged('#e8e0cc', base.z);
      ctx.beginPath();
      ctx.moveTo(base.x - 2.6 * s, base.y);
      ctx.lineTo(base.x - 1.4 * s, base.y - h);
      ctx.lineTo(base.x + 1.4 * s, base.y - h);
      ctx.lineTo(base.x + 2.6 * s, base.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = fogged('#8a5a3c', base.z);
      ctx.beginPath();
      ctx.moveTo(base.x - 1.8 * s, base.y - h);
      ctx.lineTo(base.x + 1.8 * s, base.y - h);
      ctx.lineTo(base.x, base.y - h - 2.6 * s);
      ctx.closePath();
      ctx.fill();
      // Sails turn with the sim's wind: a free wind readout on the ridge.
      const spin = time * (0.5 + (state.windSpeed ?? 3) * 0.22);
      ctx.strokeStyle = '#f2ede2';
      ctx.lineWidth = Math.max(1, s * 0.45);
      for (let i = 0; i < 4; i += 1) {
        const a = spin + i * Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(base.x, base.y - h - 1.2 * s);
        ctx.lineTo(base.x + Math.cos(a) * 7 * s, base.y - h - 1.2 * s + Math.sin(a) * 7 * s);
        ctx.stroke();
      }
    } else if (item.kind === 'boat') {
      const bob = Math.sin(time * 1.3 + item.x * 0.01) * 0.5 * s;
      const w = 10 * s;
      if (w < 1.5) return;
      // A fading V-wake and a soft hull shadow: the boat is moving through
      // water, not pasted on it.
      ctx.strokeStyle = 'rgba(253,246,227,0.4)';
      ctx.lineWidth = Math.max(1, s * 0.4);
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(base.x + side * w * 0.3, base.y + bob + 1.8 * s);
        ctx.quadraticCurveTo(base.x + side * w * 0.75, base.y + bob + 4.5 * s, base.x + side * w * 1.15, base.y + bob + 8.5 * s);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(16,40,50,0.25)';
      ctx.beginPath();
      ctx.ellipse(base.x, base.y + bob + 2 * s, w * 0.55, 1.6 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fogged('#f2ede2', base.z);
      ctx.beginPath();
      ctx.moveTo(base.x - w * 0.5, base.y + bob);
      ctx.lineTo(base.x + w * 0.5, base.y + bob);
      ctx.lineTo(base.x + w * 0.34, base.y + bob + 1.6 * s);
      ctx.lineTo(base.x - w * 0.34, base.y + bob + 1.6 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#6b4a2f';
      ctx.lineWidth = Math.max(1, s * 0.35);
      ctx.beginPath();
      ctx.moveTo(base.x, base.y + bob);
      ctx.lineTo(base.x, base.y + bob - 7 * s);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,252,248,0.95)';
      ctx.beginPath();
      ctx.moveTo(base.x, base.y + bob - 7 * s);
      ctx.lineTo(base.x + 3.6 * s, base.y + bob - 0.6 * s);
      ctx.lineTo(base.x, base.y + bob - 0.6 * s);
      ctx.closePath();
      ctx.fill();
      // A small jib ahead of the mast, catching the same breeze.
      ctx.fillStyle = 'rgba(255,240,214,0.9)';
      ctx.beginPath();
      ctx.moveTo(base.x, base.y + bob - 6.4 * s);
      ctx.lineTo(base.x - 2.6 * s, base.y + bob - 0.8 * s);
      ctx.lineTo(base.x, base.y + bob - 0.8 * s);
      ctx.closePath();
      ctx.fill();
    } else if (item.kind === 'buoy') {
      const bob = Math.sin(time * 1.7 + item.x * 0.02) * 0.4 * s;
      const w = 2.6 * s;
      if (w < 1) return;
      ctx.fillStyle = 'rgba(253,246,227,0.35)';
      ctx.beginPath();
      ctx.ellipse(base.x, base.y + bob + 1.1 * s, w * 1.7, 0.8 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fogged('#e4574d', base.z);
      ctx.beginPath();
      ctx.moveTo(base.x - w * 0.6, base.y + bob + 1 * s);
      ctx.lineTo(base.x + w * 0.6, base.y + bob + 1 * s);
      ctx.lineTo(base.x, base.y + bob - 2.4 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f2ede2';
      ctx.fillRect(base.x - w * 0.42, base.y + bob - 0.9 * s, w * 0.84, 0.7 * s);
      if (Math.sin(time * 2.8 + item.x * 0.01) > 0.3) {
        ctx.fillStyle = '#ffe9a8';
        ctx.beginPath();
        ctx.arc(base.x, base.y + bob - 2.9 * s, Math.max(1, 0.5 * s), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // A thermal, drawn as what it is: two translucent spiral ribbons winding up
  // a faint column, gulls circling in the lift, and a shimmer ring where the
  // air leaves the ground. The same columns the physics lifts on (world.js),
  // so what you see is exactly what will hold you up.
  function drawThermal(cam, thermal, time) {
    const groundY = Math.max(heightCached(thermal.x, thermal.z), SEA_LEVEL);
    const base = project(cam, thermal.x, groundY, thermal.z);
    if (!base || base.z > 3400) return;
    const topY = 430;
    // Shimmer ring on the ground: where the column is born.
    const ringPulse = 0.75 + Math.sin(time * 2.2 + thermal.phase) * 0.25;
    ctx.strokeStyle = `rgba(143,245,226,${0.35 * ringPulse})`;
    ctx.lineWidth = clamp(base.scale * 1.1, 1, 4);
    ctx.beginPath();
    for (let i = 0; i <= 20; i += 1) {
      const a = (i / 20) * Math.PI * 2;
      const p = project(cam, thermal.x + Math.cos(a) * thermal.radius * 0.62, groundY + 0.6, thermal.z + Math.sin(a) * thermal.radius * 0.62);
      if (!p) continue;
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    // Faint column walls: stacked ellipses fading with height.
    for (let k = 1; k <= 5; k += 1) {
      const y = groundY + (topY - groundY) * (k / 6);
      const p = project(cam, thermal.x, y, thermal.z);
      if (!p) continue;
      const w = thermal.radius * (0.42 + k * 0.07) * p.scale;
      ctx.strokeStyle = `rgba(143,245,226,${0.1 - k * 0.012})`;
      ctx.lineWidth = clamp(p.scale * 0.8, 1, 3);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, w, w * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // The spirals themselves: two ribbons half a turn apart, winding upward.
    for (let ribbon = 0; ribbon < 2; ribbon += 1) {
      let prev = null;
      const steps = 34;
      for (let i = 0; i <= steps; i += 1) {
        const u = i / steps;
        const y = groundY + 6 + (topY - groundY) * u;
        const ang = thermal.phase + ribbon * Math.PI + time * 1.5 + u * 11;
        const rad = thermal.radius * (0.24 + u * 0.5);
        const p = project(cam, thermal.x + Math.cos(ang) * rad, y, thermal.z + Math.sin(ang) * rad);
        if (p && prev) {
          ctx.strokeStyle = `rgba(190,255,244,${0.72 * (1 - u * 0.7)})`;
          ctx.lineWidth = clamp(p.scale * 2.1, 1.2, 7);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          // Bright motes riding the spiral, so the column reads at a glance
          // even shrunk to thumbnail size.
          if (i % 3 === 0) {
            ctx.fillStyle = `rgba(220,255,250,${0.38 * (1 - u * 0.6)})`;
            ctx.beginPath();
            ctx.arc(p.x, p.y, clamp(p.scale * 0.95, 0.8, 3.6), 0, Math.PI * 2);
            ctx.fill();
          }
        }
        prev = p;
      }
    }
    // Gulls working the lift: nature's own thermal markers.
    ctx.strokeStyle = 'rgba(250,252,255,0.9)';
    for (let i = 0; i < 3; i += 1) {
      const ang = time * 0.55 + thermal.phase + i * 2.1;
      const y = groundY + 110 + i * 42 + Math.sin(time * 1.3 + i * 2) * 5;
      const p = project(cam, thermal.x + Math.cos(ang) * thermal.radius * 0.5, y, thermal.z + Math.sin(ang) * thermal.radius * 0.5);
      if (!p) continue;
      const w = clamp(p.scale * 4.6, 2, 16);
      const flap = Math.sin(time * 7 + i * 1.7) * w * 0.3;
      ctx.lineWidth = clamp(p.scale * 0.7, 1, 2.6);
      ctx.beginPath();
      ctx.moveTo(p.x - w, p.y + flap);
      ctx.quadraticCurveTo(p.x - w * 0.3, p.y - w * 0.24, p.x, p.y);
      ctx.quadraticCurveTo(p.x + w * 0.3, p.y - w * 0.24, p.x + w, p.y + flap);
      ctx.stroke();
    }
  }

  function drawRing(cam, ring, isNext, time) {
    const centre = project(cam, ring.x, ring.y, ring.z);
    // Near-clip: a ring the aeroplane has just threaded is metres from the
    // camera and would paint a huge arc across the frame. Skip it until it is
    // far enough behind to read as a ring again.
    if (!centre || centre.z > 3400 || centre.z < 34) return;
    if (ring.done && centre.z < 130) return;
    const right = { x: Math.cos(ring.heading), z: Math.sin(ring.heading) };
    const points = [];
    for (let i = 0; i <= 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      const px = ring.x + right.x * Math.cos(a) * RING.radius;
      const py = ring.y + Math.sin(a) * RING.radius;
      const pz = ring.z + right.z * Math.cos(a) * RING.radius;
      const p = project(cam, px, py, pz);
      if (!p) return;
      points.push(p);
    }
    if (isNext) {
      const ground = project(cam, ring.x, Math.max(heightCached(ring.x, ring.z), SEA_LEVEL), ring.z);
      if (ground) {
        const grad = ctx.createLinearGradient(0, centre.y, 0, ground.y);
        grad.addColorStop(0, 'rgba(255,217,77,0.35)');
        grad.addColorStop(1, 'rgba(255,217,77,0.02)');
        ctx.fillStyle = grad;
        const wTop = RING.radius * centre.scale * 0.5;
        ctx.beginPath();
        ctx.moveTo(centre.x - wTop, centre.y);
        ctx.lineTo(centre.x + wTop, centre.y);
        ctx.lineTo(ground.x + wTop * 0.4, ground.y);
        ctx.lineTo(ground.x - wTop * 0.4, ground.y);
        ctx.closePath();
        ctx.fill();
      }
    }
    const color = ring.done ? PALETTE.ringDone : isNext ? PALETTE.ringNext : PALETTE.ringWait;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = isNext ? 20 + Math.sin(time * 5) * 7 : 8;
    ctx.globalAlpha = ring.done ? 0.4 : 0.35;
    ctx.lineWidth = clamp(centre.scale * 2.6, 3, 20);
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.globalAlpha = ring.done ? 0.6 : 1;
    ctx.lineWidth = clamp(centre.scale * 1.3, 1.8, 10);
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = clamp(centre.scale * 0.45, 0.8, 3.5);
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.restore();
    if (isNext) {
      // Rotating chevrons orbit the next ring so the eye finds it in clutter.
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      for (let i = 0; i < 4; i += 1) {
        const a = time * 1.6 + i * Math.PI / 2;
        const px = ring.x + right.x * Math.cos(a) * (RING.radius + 3.5);
        const py = ring.y + Math.sin(a) * (RING.radius + 3.5);
        const pz = ring.z + right.z * Math.cos(a) * (RING.radius + 3.5);
        const p = project(cam, px, py, pz);
        if (!p) continue;
        const sz = clamp(p.scale * 1.1, 2, 8);
        ctx.beginPath();
        ctx.arc(p.x, p.y, sz, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = `700 ${clamp(centre.scale * 3.2, 11, 26)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('▼', centre.x, centre.y - RING.radius * centre.scale - 8);
    }
  }

  function drawTarget(cam, target, time) {
    const groundY = target.y + 0.3;
    const points = [];
    for (let i = 0; i <= 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      const p = project(cam, target.x + Math.cos(a) * 30, groundY, target.z + Math.sin(a) * 30);
      if (!p) return;
      points.push(p);
    }
    ctx.strokeStyle = target.done ? PALETTE.ringDone : PALETTE.target;
    ctx.lineWidth = 3;
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    const centre = project(cam, target.x, groundY, target.z);
    if (centre) {
      const pulse = 1 + Math.sin(time * 4) * 0.12;
      ctx.strokeStyle = 'rgba(255,138,92,0.65)';
      ctx.beginPath();
      points.forEach((p, i) => {
        const x = centre.x + (p.x - centre.x) * pulse * 0.55;
        const y = centre.y + (p.y - centre.y) * pulse * 0.55;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.fillStyle = PALETTE.target;
      ctx.beginPath();
      ctx.arc(centre.x, centre.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      // A flag on a pole at the bullseye: wind, made visible at the drop zone.
      const poleTop = project(cam, target.x, groundY + 11, target.z);
      if (poleTop && !target.done) {
        ctx.strokeStyle = '#e8e0cc';
        ctx.lineWidth = Math.max(1, centre.scale * 0.3);
        ctx.beginPath();
        ctx.moveTo(centre.x, centre.y);
        ctx.lineTo(poleTop.x, poleTop.y);
        ctx.stroke();
        ctx.fillStyle = PALETTE.target;
        ctx.beginPath();
        ctx.moveTo(poleTop.x, poleTop.y);
        ctx.lineTo(poleTop.x + clamp(centre.scale * 3.4, 4, 16), poleTop.y + clamp(centre.scale * 1.1, 2, 6));
        ctx.lineTo(poleTop.x, poleTop.y + clamp(centre.scale * 2.2, 3, 11));
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function drawClouds(cam, state, time) {
    const sorted = clouds
      .map((cloud) => ({ cloud, p: project(cam, cloudDriftX(cloud, time), cloud.y, cloud.z) }))
      .filter((entry) => entry.p && entry.p.z < 6000)
      .sort((a, b) => b.p.z - a.p.z);
    for (const { cloud, p } of sorted) {
      const w = cloud.scale * p.scale * 0.9;
      if (w < 8) continue;
      // Warm-lit tops, cool bellies: two passes sell the golden hour.
      ctx.fillStyle = 'rgba(255,238,214,0.9)';
      for (let i = 0; i < cloud.puffs; i += 1) {
        const off = (i / cloud.puffs - 0.5) * w * 1.5;
        const r = w * (0.34 - Math.abs(i / cloud.puffs - 0.5) * 0.22);
        ctx.beginPath();
        ctx.ellipse(p.x + off, p.y + Math.sin(i * 2.1) * r * 0.18 - r * 0.1, r, r * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(196,212,234,0.55)';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + w * 0.1, w * 0.8, w * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    void state;
  }

  function spawnBurst(x, y, z, color, count, speed, life, size) {
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * Math.PI - Math.PI / 2;
      particles.push({
        x, y, z,
        vx: Math.cos(a) * Math.cos(b) * speed * (0.4 + Math.random() * 0.6),
        vy: Math.sin(b) * speed * 0.6 + 2,
        vz: Math.sin(a) * Math.cos(b) * speed * (0.4 + Math.random() * 0.6),
        life: life * (0.6 + Math.random() * 0.7), age: 0, color, size,
      });
    }
  }

  function drawParticles(cam, dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const part = particles[i];
      part.age += dt;
      if (part.age > part.life) {
        particles.splice(i, 1);
        continue;
      }
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.z += part.vz * dt;
      part.vy -= 2.2 * dt;
      const p = project(cam, part.x, part.y, part.z);
      if (!p) continue;
      const fade = 1 - part.age / part.life;
      ctx.globalAlpha = fade * 0.9;
      ctx.fillStyle = part.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(part.size * p.scale, 0.8, 9), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // The aeroplane from behind and above: a cream-and-red taildragger with control
  // surfaces that answer the stick, a spinning prop, blinking nav lights and a
  // registration on the wing. Bank and pitch come from the simulation, so the
  // picture is the physics.
  function drawPlaneChase(state, controls, time) {
    const cx = VIEW.width / 2;
    const cy = VIEW.height * 0.585 - state.pitch * 120;
    const bank = -state.roll * 0.82;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(bank);
    const w = 360;
    if ((Math.abs(state.roll) > 0.55 || (state.thermalLift ?? 0) > 1) && !state.grounded) {
      // Wingtip ribbons stream in a hard bank — and in rising air, where the
      // column's own spiral wraps past the tips.
      ctx.strokeStyle = (state.thermalLift ?? 0) > 1 ? 'rgba(190,255,244,0.5)' : 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 3;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * w * 0.5, 4);
        ctx.quadraticCurveTo(side * w * 0.56, 26, side * w * 0.5, 66);
        ctx.stroke();
      }
    }
    const wingGrad = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    wingGrad.addColorStop(0, PALETTE.planeRed);
    wingGrad.addColorStop(0.5, PALETTE.planeCream);
    wingGrad.addColorStop(1, PALETTE.planeRed);
    ctx.fillStyle = wingGrad;
    ctx.beginPath();
    ctx.moveTo(-w / 2, 10);
    ctx.lineTo(-46, -12);
    ctx.lineTo(46, -12);
    ctx.lineTo(w / 2, 10);
    ctx.lineTo(w / 2 - 8, 24);
    ctx.lineTo(-w / 2 + 8, 24);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,30,20,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Panel lines and the registration, the details that make it look built.
    ctx.strokeStyle = 'rgba(90,60,40,0.28)';
    ctx.lineWidth = 1;
    for (const fx of [-0.32, -0.16, 0.16, 0.32]) {
      ctx.beginPath();
      ctx.moveTo(fx * w, -6);
      ctx.lineTo(fx * w, 22);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(70,40,30,0.55)';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SC-19', -w * 0.24, 16);
    const ail = (controls ? controls.roll : 0) * 7;
    ctx.fillStyle = '#b83a2a';
    ctx.fillRect(-w / 2 + 12, 20 + ail, 62, 7);
    ctx.fillRect(w / 2 - 74, 20 - ail, 62, 7);
    const bodyGrad = ctx.createLinearGradient(0, -70, 0, 46);
    bodyGrad.addColorStop(0, '#fbf7ec');
    bodyGrad.addColorStop(0.55, '#efe6d2');
    bodyGrad.addColorStop(1, '#cbbfa4');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(-30, 44);
    ctx.quadraticCurveTo(-34, -20, -13, -58);
    ctx.lineTo(13, -58);
    ctx.quadraticCurveTo(34, -20, 30, 44);
    ctx.quadraticCurveTo(0, 56, -30, 44);
    ctx.closePath();
    ctx.fill();
    // Cheatline stripe down the fuselage.
    ctx.fillStyle = PALETTE.planeRed;
    ctx.beginPath();
    ctx.moveTo(-31, 6);
    ctx.quadraticCurveTo(0, 12, 31, 6);
    ctx.lineTo(30, 14);
    ctx.quadraticCurveTo(0, 20, -30, 14);
    ctx.closePath();
    ctx.fill();
    // Tailplane with an elevator that moves with pitch input, and the fin.
    const elev = (controls ? controls.pitch : 0) * 5;
    ctx.fillStyle = PALETTE.planeRed;
    ctx.beginPath();
    ctx.moveTo(-64, 46);
    ctx.lineTo(64, 46);
    ctx.lineTo(54, 58 + elev);
    ctx.lineTo(-54, 58 + elev);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#c73e2c';
    ctx.beginPath();
    ctx.moveTo(-6, 44);
    ctx.lineTo(-6, 8);
    ctx.quadraticCurveTo(0, -2, 6, 8);
    ctx.lineTo(6, 44);
    ctx.closePath();
    ctx.fill();
    const canopyGrad = ctx.createLinearGradient(-16, -52, 16, -18);
    canopyGrad.addColorStop(0, '#bfe6f7');
    canopyGrad.addColorStop(0.5, '#5f9fc4');
    canopyGrad.addColorStop(1, '#2d5a78');
    ctx.fillStyle = canopyGrad;
    ctx.beginPath();
    ctx.ellipse(0, -34, 16, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-5, -42, 5, 9, -0.4, 0, Math.PI * 2);
    ctx.fill();
    const propSpin = time * (6 + state.throttle * 46);
    ctx.fillStyle = 'rgba(240,240,235,0.16)';
    ctx.beginPath();
    ctx.ellipse(0, -56, 46, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,60,50,0.65)';
    ctx.lineWidth = 3.5;
    for (let i = 0; i < 2; i += 1) {
      const a = propSpin + i * Math.PI;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * -43, -56 + Math.sin(a) * 7);
      ctx.lineTo(Math.cos(a) * 43, -56 - Math.sin(a) * 7);
      ctx.stroke();
    }
    ctx.fillStyle = '#8c2f21';
    ctx.beginPath();
    ctx.arc(0, -56, 6, 0, Math.PI * 2);
    ctx.fill();
    if (state.grounded || state.speed < 30) {
      ctx.strokeStyle = '#3a3f46';
      ctx.lineWidth = 4;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 22, 34);
        ctx.lineTo(side * 30, 62);
        ctx.stroke();
        ctx.fillStyle = '#22262c';
        ctx.beginPath();
        ctx.arc(side * 31, 66, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const blink = Math.sin(time * 5) > 0.2;
    ctx.fillStyle = blink ? '#ff5a4d' : '#7a2a24';
    ctx.beginPath();
    ctx.arc(-w / 2 + 4, 14, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = blink ? '#5ee08a' : '#2a6b3f';
    ctx.beginPath();
    ctx.arc(w / 2 - 4, 14, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPlaneCockpit(state, time) {
    const cx = VIEW.width / 2;
    const cy = VIEW.height * 0.72;
    const propSpin = time * (6 + state.throttle * 46);
    ctx.fillStyle = 'rgba(240,240,235,0.14)';
    ctx.beginPath();
    ctx.arc(cx, cy, 150, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,60,50,0.6)';
    ctx.lineWidth = 7;
    for (let i = 0; i < 2; i += 1) {
      const a = propSpin + i * Math.PI;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * -140, cy + Math.sin(a) * -140);
      ctx.lineTo(cx + Math.cos(a) * 140, cy + Math.sin(a) * 140);
      ctx.stroke();
    }
    const noseGrad = ctx.createLinearGradient(0, cy - 60, 0, VIEW.height);
    noseGrad.addColorStop(0, PALETTE.planeRed);
    noseGrad.addColorStop(1, '#8c2f21');
    ctx.fillStyle = noseGrad;
    ctx.beginPath();
    ctx.moveTo(cx - 95, VIEW.height);
    ctx.quadraticCurveTo(cx - 60, cy - 30, cx, cy - 44);
    ctx.quadraticCurveTo(cx + 60, cy - 30, cx + 95, VIEW.height);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#5a2018';
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.fill();
    // Windshield posts and glareshield frame the view like a real cockpit tub.
    ctx.fillStyle = 'rgba(16,21,29,0.92)';
    ctx.beginPath();
    ctx.moveTo(0, VIEW.height);
    ctx.lineTo(0, VIEW.height * 0.52);
    ctx.lineTo(VIEW.width * 0.16, VIEW.height * 0.62);
    ctx.lineTo(VIEW.width * 0.2, VIEW.height);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(VIEW.width, VIEW.height);
    ctx.lineTo(VIEW.width, VIEW.height * 0.52);
    ctx.lineTo(VIEW.width * 0.84, VIEW.height * 0.62);
    ctx.lineTo(VIEW.width * 0.8, VIEW.height);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(0, VIEW.height - 26, VIEW.width, 26);
  }

  function drawParcelsAndBirds(cam, state, time) {
    for (const target of state.targets) drawTarget(cam, target, time);
    for (const parcel of state.parcels) {
      const p = project(cam, parcel.x, parcel.y, parcel.z);
      if (!p) continue;
      const s = clamp(p.scale, 0.4, 6);
      if (!parcel.landed && parcel.vy < -3) {
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(p.x - 7 * s, p.y - 9 * s);
        ctx.lineTo(p.x, p.y);
        ctx.lineTo(p.x + 7 * s, p.y - 9 * s);
        ctx.stroke();
        ctx.fillStyle = '#ffd94d';
        ctx.beginPath();
        ctx.arc(p.x, p.y - 9 * s, 8 * s, Math.PI, 0);
        ctx.fill();
      }
      ctx.fillStyle = '#c98d4b';
      ctx.fillRect(p.x - 3.4 * s, p.y - 2 * s, 6.8 * s, 5 * s);
      ctx.strokeStyle = '#7a5326';
      ctx.strokeRect(p.x - 3.4 * s, p.y - 2 * s, 6.8 * s, 5 * s);
    }
    ctx.strokeStyle = 'rgba(40,45,55,0.85)';
    ctx.lineWidth = 2;
    for (const bird of state.birds) {
      const p = project(cam, bird.x, bird.y, bird.z);
      if (!p || p.z > 1600) continue;
      const flap = Math.sin(time * 9 + bird.phase) * 4 * p.scale;
      const w = 5 * p.scale;
      ctx.beginPath();
      ctx.moveTo(p.x - w, p.y + flap);
      ctx.quadraticCurveTo(p.x - w * 0.3, p.y - 2 * p.scale, p.x, p.y);
      ctx.quadraticCurveTo(p.x + w * 0.3, p.y - 2 * p.scale, p.x + w, p.y + flap);
      ctx.stroke();
    }
  }

  function draw(state, ui) {
    const time = state.time;
    const dt = clamp(time - lastTime, 0, 0.1);
    lastTime = time;
    if (ui.events & EVENT_SCRAPE) shake = Math.min(1, shake + 0.55);
    if (ui.events & EVENT_CRASH) shake = 1;
    shake *= Math.exp(-(dt || 0.016) * 5.5);
    const cam = makeCamera(state, ui.camera, dt || 0.016, time);
    if (ui.events & (EVENT_RING | EVENT_THREAD)) {
      const ring = state.rings[Math.max(0, state.nextRing - 1)];
      if (ring) spawnBurst(ring.x, ring.y, ring.z, '#ffd94d', 26, 9, 0.9, 0.5);
    }
    if (ui.events & EVENT_LAND) spawnBurst(state.x, state.y - 1, state.z, '#e8dcc0', 20, 5, 0.8, 0.7);
    if (ui.events & EVENT_CRASH) spawnBurst(state.x, state.y + 1, state.z, '#ff7a4d', 40, 8, 1.6, 0.9);
    // Exhaust puffs at high throttle: a faint trail that sells the power setting.
    if (!state.crashed && state.throttle > 0.72 && Math.random() < 0.5) {
      const back = {
        x: state.x - Math.sin(state.heading) * 4,
        y: state.y - 0.6,
        z: state.z + Math.cos(state.heading) * 4,
      };
      particles.push({
        x: back.x, y: back.y, z: back.z,
        vx: -Math.sin(state.heading) * 3, vy: 0.6, vz: Math.cos(state.heading) * 3,
        life: 0.7, age: 0, color: '#cfd4d8', size: 0.55,
      });
    }
    drawSky(state, cam, time);
    drawTerrain(state, cam, time);
    drawSunGlitter(cam, time);
    drawRunway(cam, state, time);
    drawPlaneShadow(cam, state);
    const visible = scenery
      .map((item) => ({ item, d: Math.hypot(item.x - state.x, item.z - state.z) }))
      .filter((entry) => entry.d < 2900)
      .sort((a, b) => b.d - a.d);
    for (const entry of visible) drawSceneryItem(cam, entry.item, state, time);
    for (const thermal of state.thermals ?? []) drawThermal(cam, thermal, time);
    for (let i = state.rings.length - 1; i >= 0; i -= 1) {
      drawRing(cam, state.rings[i], i === state.nextRing, time);
    }
    drawParcelsAndBirds(cam, state, time);
    drawClouds(cam, state, time);
    drawParticles(cam, dt || 0.016);
    if (state.crashed) {
      if (Math.random() < 0.4) spawnBurst(state.x, state.y + 1, state.z, '#555b63', 2, 2, 2.2, 1.1);
    } else if (ui.camera === CAMERA_COCKPIT) {
      drawPlaneCockpit(state, time);
    } else {
      drawPlaneChase(state, ui.controls, time);
    }
    // Soft vignette keeps the eye on the aeroplane.
    const vig = ctx.createRadialGradient(VIEW.width / 2, VIEW.height / 2, VIEW.height * 0.42, VIEW.width / 2, VIEW.height / 2, VIEW.height * 0.95);
    vig.addColorStop(0, 'rgba(10,16,28,0)');
    vig.addColorStop(1, 'rgba(10,16,28,0.22)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    return { project: (x, y, z) => project(cam, x, y, z), cam };
  }

  return { draw, heightAt: heightCached };
}
