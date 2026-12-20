// Renderer: a projected heightfield mesh with directional shading, glittering water,
// a golden-hour sky with aurora ribbons, billboard scenery, glowing sky rings and a
// hand-drawn aeroplane. Everything is canvas 2D — no assets, no libraries.

import { VIEW, PALETTE, SUN, WORLD, clamp, lerp, wrapAngle } from './config.js';
import { terrainHeight } from './terrain.js';

const W = VIEW.width, H = VIEW.height;

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixCol(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}
function css(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }
const C = {};
for (const k of Object.keys(PALETTE)) if (PALETTE[k].startsWith('#')) C[k] = hexRgb(PALETTE[k]);

function hash2(x, z) {
  const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

// Smooth value noise so ground colour blends instead of checkerboarding.
function smoothNoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  return lerp(
    lerp(hash2(xi, zi), hash2(xi + 1, zi), u),
    lerp(hash2(xi, zi + 1), hash2(xi + 1, zi + 1), u), v);
}

export function makeCamera(world, time) {
  const p = world.plane;
  const cinematic = world.phase === 'title';
  let heading, pitch, roll, px, py, pz;
  if (cinematic || !p) {
    const a = time * 0.045;
    px = Math.sin(a) * 900; pz = Math.cos(a) * 900 - 200; py = 240;
    heading = a + Math.PI / 2 + 0.5; pitch = -0.06; roll = 0.34;
  } else {
    heading = p.heading; pitch = p.pitch * 0.5; roll = p.roll * 0.38;
    px = p.x; py = p.y; pz = p.z;
  }
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const rx = Math.cos(heading), rz = -Math.sin(heading);
  const dist = cinematic ? 30 : 27, height = cinematic ? 8 : 7.5;
  const cam = {
    x: px - fx * dist, y: py + height, z: pz - fz * dist,
    fx, fz, rx, rz, heading, pitch, roll,
    focal: 720 * (1 + (world.fovKick || 0)),
    shakeX: 0, shakeY: 0,
  };
  if (world.shake > 0 || world.buffet > 0) {
    const s = (world.shake * 7 + world.buffet * 2.4);
    cam.shakeX = (Math.random() - 0.5) * s;
    cam.shakeY = (Math.random() - 0.5) * s;
  }
  return cam;
}

export function project(cam, x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const fwd = dx * cam.fx + dz * cam.fz;
  if (fwd < 2) return null;
  let right = dx * cam.rx + dz * cam.rz;
  let up = dy - fwd * Math.tan(cam.pitch);
  // Roll the view: horizon tilts against the bank.
  const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
  const r2 = right * cr - up * sr;
  const u2 = right * sr + up * cr;
  right = r2; up = u2;
  const s = cam.focal / fwd;
  return { x: W / 2 + right * s + cam.shakeX, y: H * 0.52 - up * s + cam.shakeY, d: fwd, s };
}

function groundColor(x, z, h, time) {
  let col;
  if (h < 0.5) {
    const depth = clamp(-h / 22, 0, 1);
    col = mixCol(C.seaShallow, C.seaDeep, depth);
    // Sun glitter: fine sparkle where the view runs toward the sun.
    const glint = hash2(Math.floor(x / 9), Math.floor(z / 9) + Math.floor(time * 2.2));
    if (glint > 0.96) col = mixCol(col, C.seaGlitter, 0.22);
    const wave = smoothNoise(x / 120, z / 120);
    col = mixCol(col, C.seaShallow, wave * 0.14);
    return col;
  }
  if (h < 2.6) return mixCol(C.sand, C.grassLow, clamp((h - 0.5) / 2.1, 0, 1) * 0.5);
  const e = 16;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  const slope = Math.hypot(gx, gz);
  // Directional light from the low western sun.
  const sunX = Math.sin(SUN.azimuth), sunZ = Math.cos(SUN.azimuth);
  const light = clamp(0.82 + (-gx * sunX - gz * sunZ) * 0.9, 0.62, 1.18);
  col = mixCol(C.grassLow, C.grassHigh, clamp(h / 90, 0, 1));
  const dry = smoothNoise(x / 240, z / 240);
  if (dry > 0.58) col = mixCol(col, C.dry, clamp((dry - 0.58) * 1.6, 0, 0.5));
  const patch = smoothNoise(x / 90 + 40, z / 90 - 17);
  col = mixCol(col, C.grassHigh, clamp((patch - 0.45) * 0.5, 0, 0.3));
  if (slope > 0.42 || h > 120) col = mixCol(col, C.rock, clamp((slope - 0.3) * 1.6 + (h - 110) / 160, 0, 0.9));
  if (h > 195) col = mixCol(col, C.snow, clamp((h - 195) / 55, 0, 1));
  const varn = 0.97 + smoothNoise(x / 55, z / 55) * 0.06;
  return [col[0] * light * varn, col[1] * light * varn, col[2] * light * varn];
}

function drawSky(ctx, cam, time) {
  const g = ctx.createLinearGradient(0, 0, 0, H * 0.72);
  g.addColorStop(0, PALETTE.skyTop);
  g.addColorStop(0.42, PALETTE.skyMid);
  g.addColorStop(0.78, PALETTE.skyLow);
  g.addColorStop(1, PALETTE.horizon);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Stars fading in at the zenith.
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 60; i++) {
    const sx = hash2(i, 3) * W, sy = hash2(i, 9) * H * 0.3;
    ctx.globalAlpha = 0.5 * (1 - sy / (H * 0.3));
    ctx.fillRect(sx, sy, 1.6, 1.6);
  }
  ctx.globalAlpha = 1;

  // Aurora ribbons drifting over the bay: soft curtains with ray streaks.
  for (let band = 0; band < 3; band++) {
    const baseY = 40 + band * 30;
    const grad = ctx.createLinearGradient(0, baseY - 26, 0, baseY + 78);
    grad.addColorStop(0, 'rgba(94,232,210,0)');
    grad.addColorStop(0.45, band === 1 ? 'rgba(140,110,230,0.13)' : 'rgba(94,232,210,0.15)');
    grad.addColorStop(1, 'rgba(94,232,210,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, baseY + 66);
    for (let x = 0; x <= W; x += 24) {
      const y = baseY + Math.sin(x * 0.0035 + time * 0.14 + band * 1.9) * 26 + Math.sin(x * 0.013 - time * 0.09 + band) * 10;
      ctx.lineTo(x, y);
    }
    for (let x = W; x >= 0; x -= 24) {
      const y = baseY + 70 + Math.sin(x * 0.0035 + time * 0.14 + band * 1.9) * 26 + Math.sin(x * 0.02 + time * 0.2) * 6;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  // Sun disc and glow, placed by azimuth relative to the camera heading.
  const rel = wrapAngle(SUN.azimuth - cam.heading);
  if (Math.abs(rel) < 1.5) {
    const sx = W / 2 + Math.tan(rel) * cam.focal;
    const sy = H * 0.52 - Math.tan(SUN.elevation - cam.pitch) * cam.focal;
    const glow = ctx.createRadialGradient(sx, sy, 8, sx, sy, 300);
    glow.addColorStop(0, 'rgba(255,220,150,0.85)');
    glow.addColorStop(0.25, 'rgba(255,190,110,0.35)');
    glow.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sx - 300, sy - 300, 600, 600);
    ctx.fillStyle = '#fff3cf';
    ctx.beginPath(); ctx.arc(sx, sy, 26, 0, Math.PI * 2); ctx.fill();
  }
}

function drawTerrain(ctx, cam, time) {
  const rows = [];
  let d = 22;
  for (let i = 0; i < 54; i++) { rows.push(d); d *= 1.118; }
  const cols = 57;
  const grid = [];
  for (const dist of rows) {
    const row = [];
    const half = dist * 1.5 + 40;
    for (let j = 0; j < cols; j++) {
      const lat = -half + (2 * half * j) / (cols - 1);
      const wx = cam.x + cam.fx * dist + cam.rx * lat;
      const wz = cam.z + cam.fz * dist + cam.rz * lat;
      const h = terrainHeight(wx, wz);
      const y = Math.max(h, 0);
      row.push({ wx, wz, h, pt: project(cam, wx, y, wz), dist });
    }
    grid.push(row);
  }
  for (let i = grid.length - 2; i >= 0; i--) {
    for (let j = 0; j < cols - 1; j++) {
      const a = grid[i][j], b = grid[i][j + 1], c = grid[i + 1][j + 1], e = grid[i + 1][j];
      if (!a.pt || !b.pt || !c.pt || !e.pt) continue;
      const cx = (a.wx + c.wx) / 2, cz = (a.wz + c.wz) / 2;
      const ch = (a.h + b.h + c.h + e.h) / 4;
      let col = groundColor(cx, cz, ch, time);
      const fogT = clamp((a.dist - WORLD.fogNear) / (WORLD.fogFar - WORLD.fogNear), 0, 1);
      if (fogT > 0) col = mixCol(col, C.fog, fogT * 0.88);
      ctx.fillStyle = css(col);
      ctx.beginPath();
      ctx.moveTo(a.pt.x, a.pt.y); ctx.lineTo(b.pt.x, b.pt.y);
      ctx.lineTo(c.pt.x, c.pt.y); ctx.lineTo(e.pt.x, e.pt.y);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = css(col);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

function drawGroundCircle(ctx, cam, cx, cz, r, stroke, width, fill) {
  ctx.beginPath();
  let started = false;
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    const pt = project(cam, x, Math.max(terrainHeight(x, z), 0) + 0.6, z);
    if (!pt) { started = false; continue; }
    if (!started) { ctx.moveTo(pt.x, pt.y); started = true; } else ctx.lineTo(pt.x, pt.y);
  }
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke();
}

function drawRunway(ctx, cam, world, time) {
  const rw = WORLD.runway;
  const corners = [
    [rw.x - rw.width / 2, rw.z - rw.length / 2], [rw.x + rw.width / 2, rw.z - rw.length / 2],
    [rw.x + rw.width / 2, rw.z + rw.length / 2], [rw.x - rw.width / 2, rw.z + rw.length / 2],
  ].map(([x, z]) => project(cam, x, terrainHeight(x, z) + 0.5, z));
  if (corners.some((c) => !c)) return;
  ctx.fillStyle = '#3a4150';
  ctx.beginPath();
  corners.forEach((c, i) => i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y));
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2; ctx.stroke();
  // Threshold bars and centreline dashes.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const end of [-1, 1]) {
    for (let i = -2; i <= 2; i++) {
      const x = rw.x + i * 4.4, z = rw.z + end * (rw.length / 2 - 9);
      const pt = project(cam, x, terrainHeight(x, z) + 0.7, z);
      if (pt) ctx.fillRect(pt.x - 1.4 * pt.s * 0.06, pt.y - 3 * pt.s * 0.06, 2.8 * pt.s * 0.06, 6 * pt.s * 0.06);
    }
  }
  for (let i = -8; i <= 8; i++) {
    if (i === 0) continue;
    const z = rw.z + i * 22;
    const pt = project(cam, rw.x, terrainHeight(rw.x, z) + 0.7, z);
    if (pt) ctx.fillRect(pt.x - 0.8, pt.y - 2.4 * pt.s * 0.05, 1.6, 4.8 * pt.s * 0.05);
  }
  // Edge lights and approach row, glowing in the dusk.
  const blink = 0.6 + 0.4 * Math.sin(time * 3);
  for (let i = -9; i <= 9; i++) {
    for (const side of [-1, 1]) {
      const x = rw.x + side * (rw.width / 2 + 1.5), z = rw.z + i * 22;
      const pt = project(cam, x, terrainHeight(x, z) + 1, z);
      if (!pt) continue;
      ctx.fillStyle = `rgba(255,217,77,${blink})`;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, clamp(pt.s * 0.14, 1, 4), 0, Math.PI * 2); ctx.fill();
    }
  }
  for (let i = 1; i <= 6; i++) {
    const z = rw.z - rw.length / 2 - i * 26;
    const pt = project(cam, rw.x, Math.max(terrainHeight(rw.x, z), 0) + 1.2, z);
    if (!pt) continue;
    ctx.fillStyle = 'rgba(160,230,255,0.9)';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, clamp(pt.s * 0.16, 1, 4.5), 0, Math.PI * 2); ctx.fill();
  }
  // PAPI: two white, two red when on the glidepath.
  const p = world.plane;
  if (p) {
    const dz = p.z - (rw.z - rw.length / 2);
    const glide = dz > 0 ? (p.y - terrainHeight(rw.x, rw.z)) / dz : 0;
    const whites = glide > 0.085 ? 4 : glide > 0.062 ? 3 : glide > 0.045 ? 2 : glide > 0.028 ? 1 : 0;
    for (let i = 0; i < 4; i++) {
      const x = rw.x - rw.width / 2 - 6 - i * 3, z = rw.z - rw.length / 2 + 30;
      const pt = project(cam, x, terrainHeight(x, z) + 1.4, z);
      if (!pt) continue;
      ctx.fillStyle = i < whites ? '#ffffff' : '#ff5040';
      ctx.beginPath(); ctx.arc(pt.x, pt.y, clamp(pt.s * 0.2, 1.4, 5), 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawRing(ctx, cam, ring, isNext, isGate, time, index) {
  const rx = Math.cos(ring.heading), rz = -Math.sin(ring.heading);
  const pts = [];
  for (let i = 0; i <= 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    const x = ring.x + rx * Math.cos(a) * ring.r;
    const z = ring.z + rz * Math.cos(a) * ring.r;
    const y = ring.y + Math.sin(a) * ring.r;
    pts.push(project(cam, x, y, z));
  }
  if (pts.some((p) => !p)) return;
  const centre = project(cam, ring.x, ring.y, ring.z);
  if (!centre) return;
  const pulse = isNext ? 0.75 + 0.25 * Math.sin(time * 4) : 0.8;
  const col = ring.passed ? '#6fe89a' : isNext ? PALETTE.ringGold : PALETTE.ringDim;
  if (isNext) {
    // Light pillar so the objective reads from across the bay.
    const gy = Math.max(terrainHeight(ring.x, ring.z), 0);
    const base = project(cam, ring.x, gy, ring.z);
    if (base) {
      const grad = ctx.createLinearGradient(0, centre.y, 0, base.y);
      grad.addColorStop(0, 'rgba(255,217,77,0.30)');
      grad.addColorStop(1, 'rgba(255,217,77,0.02)');
      ctx.fillStyle = grad;
      const wdt = clamp(centre.s * 2.2, 2, 26);
      ctx.fillRect(centre.x - wdt / 2, centre.y, wdt, base.y - centre.y);
    }
  }
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath();
  ctx.fillStyle = ring.passed ? 'rgba(111,232,154,0.10)' : isNext ? 'rgba(255,217,77,0.13)' : 'rgba(87,216,200,0.07)';
  ctx.fill();
  ctx.save();
  ctx.shadowColor = col;
  ctx.shadowBlur = isNext ? 22 * pulse : 8;
  ctx.strokeStyle = col;
  ctx.globalAlpha = ring.passed ? 0.55 : pulse;
  ctx.lineWidth = clamp(centre.s * (isNext ? 1.5 : 0.9), 2, 13);
  ctx.stroke();
  ctx.restore();
  ctx.globalAlpha = 1;
  // Rotating chevrons on the next ring pull the eye to the centre.
  if (isNext) {
    ctx.fillStyle = '#fff3cf';
    for (let i = 0; i < 4; i++) {
      const a = time * 1.6 + i * Math.PI / 2;
      const px = centre.x + Math.cos(a) * ring.r * centre.s;
      const py = centre.y + Math.sin(a) * ring.r * centre.s * 0.92;
      ctx.beginPath(); ctx.arc(px, py, clamp(centre.s * 0.5, 2, 7), 0, Math.PI * 2); ctx.fill();
    }
  }
  const label = `${isGate ? 'G' : ''}${index + 1}`;
  const labelSize = clamp(centre.s * 2.4, 10, 30);
  ctx.font = `700 ${labelSize}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(10,18,30,0.55)';
  const tw = ctx.measureText(label).width + 12;
  const labelY = centre.y - ring.r * centre.s - labelSize - 10;
  ctx.fillRect(centre.x - tw / 2, labelY, tw, labelSize + 6);
  ctx.fillStyle = col;
  ctx.fillText(label, centre.x, labelY + labelSize);
}

function drawThermal(ctx, cam, t, time) {
  const gy = Math.max(terrainHeight(t.x, t.z), 0);
  for (let k = 0; k < 3; k++) {
    const frac = ((time * 0.14 + k / 3) % 1);
    const y = gy + 14 + frac * 300;
    const r = t.r * (0.45 + frac * 0.4);
    const c = project(cam, t.x, y, t.z);
    if (!c) continue;
    ctx.strokeStyle = `rgba(94,232,210,${0.34 * (1 - frac)})`;
    ctx.lineWidth = clamp(c.s * 0.5, 1, 4);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, r * c.s, r * c.s * 0.3, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Gulls riding the column.
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 3; i++) {
    const a = time * 0.9 + i * 2.1;
    const gx = t.x + Math.cos(a) * t.r * 0.55, gz = t.z + Math.sin(a) * t.r * 0.55;
    const gy2 = gy + 90 + i * 26 + Math.sin(time * 1.7 + i) * 6;
    const c = project(cam, gx, gy2, gz);
    if (!c) continue;
    const s = clamp(c.s * 1.1, 2, 9);
    ctx.beginPath();
    ctx.moveTo(c.x - s, c.y); ctx.quadraticCurveTo(c.x - s * 0.4, c.y - s * 0.5, c.x, c.y);
    ctx.quadraticCurveTo(c.x + s * 0.4, c.y - s * 0.5, c.x + s, c.y);
    ctx.stroke();
  }
}

function drawObjects(ctx, cam, world, time) {
  const sc = world.scenery;
  const items = [];
  const push = (x, y, z, fn) => { const pt = project(cam, x, y, z); if (pt && pt.d < 4200) items.push({ d: pt.d, pt, fn }); };
  for (const t of sc.trees) push(t.x, t.h, t.z, (pt) => {
    const s = clamp(pt.s * 2.6 * t.s, 1.5, 46);
    ctx.fillStyle = '#5a4632';
    ctx.fillRect(pt.x - s * 0.06, pt.y - s * 0.3, s * 0.12, s * 0.3);
    ctx.fillStyle = t.tone > 0.5 ? '#2f6b34' : '#3d7d3a';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y - s * 1.5); ctx.lineTo(pt.x - s * 0.42, pt.y - s * 0.25); ctx.lineTo(pt.x + s * 0.42, pt.y - s * 0.25);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y - s * 1.05); ctx.lineTo(pt.x - s * 0.3, pt.y - s * 0.5); ctx.lineTo(pt.x + s * 0.3, pt.y - s * 0.5);
    ctx.closePath(); ctx.fill();
  });
  for (const hse of sc.houses) push(hse.x, hse.h, hse.z, (pt) => {
    const s = clamp(pt.s * 3.4 * hse.s, 2, 60);
    ctx.fillStyle = hse.tone > 0.5 ? '#f2e7d0' : '#e8dcc4';
    ctx.fillRect(pt.x - s * 0.5, pt.y - s * 0.55, s, s * 0.55);
    ctx.fillStyle = hse.tone > 0.6 ? '#c8543c' : '#a84a3a';
    ctx.beginPath();
    ctx.moveTo(pt.x - s * 0.62, pt.y - s * 0.55); ctx.lineTo(pt.x, pt.y - s * 1.0); ctx.lineTo(pt.x + s * 0.62, pt.y - s * 0.55);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,217,120,0.95)';
    ctx.fillRect(pt.x - s * 0.12, pt.y - s * 0.38, s * 0.24, s * 0.2);
  });
  for (const b of sc.boats) push(b.x, 0, b.z, (pt) => {
    const s = clamp(pt.s * 3.2, 2, 44);
    const bob = Math.sin(time * 1.3 + b.x) * s * 0.04;
    ctx.fillStyle = '#7a4a34';
    ctx.beginPath();
    ctx.moveTo(pt.x - s * 0.55, pt.y + bob); ctx.lineTo(pt.x + s * 0.55, pt.y + bob);
    ctx.lineTo(pt.x + s * 0.36, pt.y + s * 0.16 + bob); ctx.lineTo(pt.x - s * 0.36, pt.y + s * 0.16 + bob);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f6f1e2';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y - s * 0.95 + bob); ctx.lineTo(pt.x, pt.y + bob); ctx.lineTo(pt.x + s * 0.42, pt.y + bob);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.beginPath(); ctx.moveTo(pt.x - s * 0.5, pt.y + s * 0.2); ctx.lineTo(pt.x - s * 1.1, pt.y + s * 0.3); ctx.stroke();
  });
  for (const b of sc.balloons) {
    const bx = b.x + Math.sin(time * 0.05 + b.phase) * 60;
    const by = b.y + Math.sin(time * 0.4 + b.phase) * 6;
    push(bx, by, b.z, (pt) => {
      const s = clamp(pt.s * 4.6, 3, 70);
      ctx.fillStyle = b.col;
      ctx.beginPath(); ctx.arc(pt.x, pt.y - s * 0.5, s * 0.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.arc(pt.x - s * 0.16, pt.y - s * 0.68, s * 0.18, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(60,40,20,0.7)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pt.x - s * 0.3, pt.y - s * 0.12); ctx.lineTo(pt.x - s * 0.12, pt.y + s * 0.22);
      ctx.moveTo(pt.x + s * 0.3, pt.y - s * 0.12); ctx.lineTo(pt.x + s * 0.12, pt.y + s * 0.22);
      ctx.stroke();
      ctx.fillStyle = '#8a5f38';
      ctx.fillRect(pt.x - s * 0.13, pt.y + s * 0.2, s * 0.26, s * 0.18);
    });
  }
  for (const bu of sc.buoys) push(bu.x, 0, bu.z, (pt) => {
    const s = clamp(pt.s * 1.2, 1.5, 12);
    ctx.fillStyle = '#e86a3c';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y - s); ctx.lineTo(pt.x - s * 0.5, pt.y); ctx.lineTo(pt.x + s * 0.5, pt.y);
    ctx.closePath(); ctx.fill();
  });
  // Lighthouse with a sweeping beam.
  const lh = WORLD.lighthouse;
  push(lh.x, terrainHeight(lh.x, lh.z), lh.z, (pt) => {
    const s = clamp(pt.s * 5.2, 3, 90);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? '#e8e2d2' : '#c8543c';
      const y0 = pt.y - s * (i * 0.24), wdt = s * (0.34 - i * 0.035);
      ctx.fillRect(pt.x - wdt / 2, y0 - s * 0.24, wdt, s * 0.24);
    }
    ctx.fillStyle = '#2c3444';
    ctx.fillRect(pt.x - s * 0.16, pt.y - s * 1.08, s * 0.32, s * 0.12);
    const beamA = time * 0.5;
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y - s * 1.02);
    ctx.lineTo(pt.x + Math.cos(beamA) * s * 4.5, pt.y - s * 1.02 + Math.sin(beamA) * s * 0.7);
    ctx.lineTo(pt.x + Math.cos(beamA) * s * 4.5, pt.y - s * 0.7 + Math.sin(beamA) * s * 0.7);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#fff3cf';
    ctx.beginPath(); ctx.arc(pt.x, pt.y - s * 1.02, clamp(s * 0.07, 1.5, 6), 0, Math.PI * 2); ctx.fill();
  });
  items.sort((a, b) => b.d - a.d);
  for (const it of items) it.fn(it.pt);
}

function drawPlane(ctx, cam, world, time) {
  const p = world.plane;
  const cinematic = world.phase === 'title';
  // Ground shadow first.
  const px = cinematic ? cam.x + cam.fx * 30 : p.x;
  const pz = cinematic ? cam.z + cam.fz * 30 : p.z;
  const py = cinematic ? cam.y - 8 : p.y;
  const gy = Math.max(terrainHeight(px, pz), 0);
  const sh = project(cam, px, gy + 0.4, pz);
  if (sh) {
    const agl = py - gy;
    ctx.fillStyle = `rgba(20,30,20,${clamp(0.4 - agl / 900, 0.05, 0.38)})`;
    ctx.beginPath();
    ctx.ellipse(sh.x, sh.y, clamp(sh.s * 6, 4, 60), clamp(sh.s * 1.8, 2, 18), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (world.cockpit) return;
  const c = project(cam, px, py, pz);
  if (!c) return;
  const roll = cinematic ? 0.34 : p.roll;
  const pitchVis = cinematic ? 0 : -p.pitch * 0.35;
  const s = clamp(c.s * 3.4, 70, 230);
  // Anchor the aeroplane low-centre like a chase camera: it stays composed in
  // frame through banks instead of wandering with the rolled projection.
  const anchorX = W / 2 + (cinematic ? 60 : Math.sin(roll) * 26);
  const anchorY = H * 0.66 + pitchVis * 46;
  ctx.save();
  ctx.translate(anchorX, anchorY);
  ctx.rotate(roll * 0.92);
  const wing = s * 1.85;
  // Wings with red tips and a cream centre section.
  const wingGrad = ctx.createLinearGradient(-wing, 0, wing, 0);
  wingGrad.addColorStop(0, '#d8503f'); wingGrad.addColorStop(0.18, '#e8705c');
  wingGrad.addColorStop(0.5, '#f3e3c2'); wingGrad.addColorStop(0.82, '#e8705c'); wingGrad.addColorStop(1, '#d8503f');
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-wing, -s * 0.04); ctx.lineTo(-s * 0.16, -s * 0.13); ctx.lineTo(s * 0.16, -s * 0.13); ctx.lineTo(wing, -s * 0.04);
  ctx.lineTo(wing * 0.96, s * 0.13); ctx.lineTo(s * 0.16, s * 0.17); ctx.lineTo(-s * 0.16, s * 0.17); ctx.lineTo(-wing * 0.96, s * 0.13);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(90,40,30,0.35)'; ctx.lineWidth = 1.4; ctx.stroke();
  // Registration on the left wing.
  ctx.fillStyle = 'rgba(70,40,30,0.75)';
  ctx.font = `700 ${s * 0.11}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('SC-19', -wing * 0.55, s * 0.1);
  // Tailplane and fin.
  ctx.fillStyle = '#e8705c';
  ctx.beginPath();
  ctx.moveTo(-s * 0.52, s * 0.52); ctx.lineTo(s * 0.52, s * 0.52); ctx.lineTo(s * 0.44, s * 0.66); ctx.lineTo(-s * 0.44, s * 0.66);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#d8503f';
  ctx.beginPath();
  ctx.moveTo(-s * 0.05, s * 0.3); ctx.lineTo(s * 0.05, s * 0.3); ctx.lineTo(s * 0.04, s * 0.62); ctx.lineTo(-s * 0.04, s * 0.62);
  ctx.closePath(); ctx.fill();
  // Fuselage with a warm belly shadow and a red cheatline.
  const bodyGrad = ctx.createLinearGradient(0, -s * 0.42, 0, s * 0.62);
  bodyGrad.addColorStop(0, '#fdf6e3'); bodyGrad.addColorStop(0.55, '#f3e3c2'); bodyGrad.addColorStop(1, '#d9b98a');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.ellipse(0, s * 0.08, s * 0.19, s * 0.52, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(90,40,30,0.3)'; ctx.stroke();
  ctx.fillStyle = '#d8503f';
  ctx.fillRect(-s * 0.045, -s * 0.3, s * 0.09, s * 0.85);
  // Canopy with a sky shine.
  const canGrad = ctx.createLinearGradient(-s * 0.1, -s * 0.3, s * 0.1, -s * 0.05);
  canGrad.addColorStop(0, '#9fd8f2'); canGrad.addColorStop(0.5, '#3f7fb8'); canGrad.addColorStop(1, '#27557f');
  ctx.fillStyle = canGrad;
  ctx.beginPath();
  ctx.ellipse(0, -s * 0.18, s * 0.115, s * 0.19, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.beginPath();
  ctx.ellipse(-s * 0.04, -s * 0.24, s * 0.035, s * 0.07, -0.4, 0, Math.PI * 2);
  ctx.fill();
  // Propeller: blurred disc plus two ghost blades.
  const propA = cinematic ? time * 30 : p.propPhase;
  ctx.fillStyle = 'rgba(40,36,32,0.20)';
  ctx.beginPath(); ctx.ellipse(0, -s * 0.46, s * 0.34, s * 0.05, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(40,36,32,0.75)'; ctx.lineWidth = s * 0.045;
  ctx.beginPath();
  ctx.moveTo(Math.cos(propA) * -s * 0.33, -s * 0.46 + Math.sin(propA) * s * 0.02);
  ctx.lineTo(Math.cos(propA) * s * 0.33, -s * 0.46 - Math.sin(propA) * s * 0.02);
  ctx.stroke();
  ctx.fillStyle = '#8a3b2e';
  ctx.beginPath(); ctx.arc(0, -s * 0.46, s * 0.045, 0, Math.PI * 2); ctx.fill();
  // Navigation lights and strobe.
  const strobe = (time % 1.4) < 0.08;
  ctx.fillStyle = '#ff5040';
  ctx.beginPath(); ctx.arc(-wing, s * 0.02, s * 0.035, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#4dff7a';
  ctx.beginPath(); ctx.arc(wing, s * 0.02, s * 0.035, 0, Math.PI * 2); ctx.fill();
  if (strobe) {
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(0, s * 0.6, s * 0.05, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawSpeedStreaks(ctx, world) {
  const p = world.plane;
  if (!p || world.phase !== 'flying') return;
  const k = clamp((p.speed - 52) / 30, 0, 1);
  if (k <= 0) return;
  ctx.strokeStyle = `rgba(255,255,255,${0.28 * k})`;
  ctx.lineWidth = 2;
  for (let i = 0; i < 14; i++) {
    const a = hash2(i, Math.floor(performance.now() / 90)) * Math.PI * 2;
    const r0 = 190 + hash2(i, 7) * 160, len = 26 + k * 60;
    ctx.beginPath();
    ctx.moveTo(W / 2 + Math.cos(a) * r0, H / 2 + Math.sin(a) * r0 * 0.7);
    ctx.lineTo(W / 2 + Math.cos(a) * (r0 + len), H / 2 + Math.sin(a) * (r0 + len) * 0.7);
    ctx.stroke();
  }
}

function drawCockpit(ctx, world) {
  if (!world.cockpit) return;
  ctx.fillStyle = '#1c2432';
  ctx.beginPath();
  ctx.moveTo(0, H); ctx.lineTo(0, H - 120); ctx.quadraticCurveTo(W / 2, H - 190, W, H - 120); ctx.lineTo(W, H);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#0d1420';
  ctx.beginPath(); ctx.ellipse(W / 2, H - 66, 190, 56, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#ffd94d';
  ctx.font = '700 17px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('SKYLINE COURIER · SC-19', W / 2, H - 60);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillText('C — chase view', W / 2, H - 38);
}

export function renderWorld(ctx, world, time) {
  const cam = makeCamera(world, time);
  drawSky(ctx, cam, time);
  drawTerrain(ctx, cam, time);
  drawRunway(ctx, cam, world, time);
  // Farmland patchwork around the village and the southern plain: flat fields in
  // alternating greens and wheat, edged with darker hedgerows.
  const fields = [
    [-760, -760, 150, 100, '#8fbf5e'], [-560, -820, 170, 90, '#d8c078'], [-380, -740, 130, 110, '#6fae4e'],
    [-820, -560, 120, 90, '#a8c86a'], [-180, -880, 160, 100, '#7fb457'], [60, -800, 140, 90, '#cbb26a'],
    [240, -900, 150, 100, '#8fbf5e'], [-640, -380, 130, 80, '#7fb457'], [420, -760, 120, 90, '#d8c078'],
  ];
  for (const [fx0, fz0, fw, fd, col] of fields) {
    const cornerH = [[fx0, fz0], [fx0 + fw, fz0], [fx0 + fw, fz0 + fd], [fx0, fz0 + fd]]
      .map(([x, z]) => terrainHeight(x, z));
    // Fields only lie on flat, low ground — never draped over a mountainside.
    if (Math.max(...cornerH) > 42 || Math.max(...cornerH) - Math.min(...cornerH) > 13) continue;
    const pts = [[fx0, fz0], [fx0 + fw, fz0], [fx0 + fw, fz0 + fd], [fx0, fz0 + fd]]
      .map(([x, z]) => project(cam, x, Math.max(terrainHeight(x, z), 0) + 0.7, z));
    if (pts.some((p) => !p)) continue;
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(46,84,36,0.65)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  const m = world.missionIndex;
  // Parcel fields: bullseye targets on the ground.
  if (m === 1) {
    for (const f of world.course.fields) {
      drawGroundCircle(ctx, cam, f.x, f.z, f.r, f.hit ? '#6fe89a' : '#ff6b5e', 4, f.hit ? 'rgba(111,232,154,0.14)' : 'rgba(255,107,94,0.12)');
      drawGroundCircle(ctx, cam, f.x, f.z, f.r * 0.55, '#ffffff', 3, null);
      drawGroundCircle(ctx, cam, f.x, f.z, f.r * 0.2, '#ffd94d', 3, 'rgba(255,217,77,0.25)');
    }
  }
  for (const t of world.course.thermals) drawThermal(ctx, cam, t, time);
  drawObjects(ctx, cam, world, time);

  const list = m === 0 ? world.course.rings : m === 2 ? world.course.gates : [];
  const sorted = list.map((r, i) => ({ r, i })).sort((a, b) => {
    const pa = project(cam, a.r.x, a.r.y, a.r.z), pb = project(cam, b.r.x, b.r.y, b.r.z);
    return (pb ? pb.d : 0) - (pa ? pa.d : 0);
  });
  for (const { r, i } of sorted) {
    if (r.passed && i < world.objectiveIndex - 1) continue;
    drawRing(ctx, cam, r, i === world.objectiveIndex && !world.landingMode, m === 2, time, i);
  }
  if (world.landingMode) {
    const rw = WORLD.runway;
    const c = project(cam, rw.x, terrainHeight(rw.x, rw.z) + 30, rw.z);
    if (c) {
      ctx.fillStyle = 'rgba(111,232,154,0.9)';
      ctx.font = `800 ${clamp(c.s * 2.6, 12, 30)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('HOME FIELD', c.x, c.y);
    }
  }

  // Parcels under canopy.
  for (const parcel of world.parcels) {
    const pt = project(cam, parcel.x, parcel.y, parcel.z);
    if (!pt) continue;
    const s = clamp(pt.s * 3.4, 3, 44);
    if (!parcel.landed) {
      ctx.fillStyle = '#f2a541';
      ctx.beginPath(); ctx.arc(pt.x, pt.y - s * 0.7, s * 0.7, Math.PI, 0); ctx.fill();
      ctx.strokeStyle = 'rgba(60,40,20,0.8)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pt.x - s * 0.6, pt.y - s * 0.7); ctx.lineTo(pt.x, pt.y);
      ctx.moveTo(pt.x + s * 0.6, pt.y - s * 0.7); ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
    ctx.fillStyle = '#a8763e';
    ctx.fillRect(pt.x - s * 0.28, pt.y, s * 0.56, s * 0.44);
  }

  // Particles.
  for (const pt of world.particles) {
    const pr = project(cam, pt.x, pt.y, pt.z);
    if (!pr) continue;
    ctx.globalAlpha = clamp(pt.life / pt.max, 0, 1) * 0.85;
    ctx.fillStyle = pt.col;
    ctx.beginPath(); ctx.arc(pr.x, pr.y, clamp(pr.s * pt.size * 0.2, 0.8, 5.5), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  drawPlane(ctx, cam, world, time);
  drawSpeedStreaks(ctx, world);
  drawCockpit(ctx, world);

  // Soft vignette for a finished, photographic feel.
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(10,16,28,0)');
  vg.addColorStop(1, 'rgba(10,16,28,0.26)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  return cam;
}
