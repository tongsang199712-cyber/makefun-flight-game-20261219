// HUD and screens: slim glass panels that leave the sky to the aeroplane.
// Speed, altitude and heading stay big and glanceable; score feedback pops at
// centre screen; the title screen sells the bay before the first key press.

import { VIEW, PALETTE, MISSIONS, PLANE, WORLD, clamp, knots, feet, wrapAngle } from './config.js';
import { terrainHeight } from './terrain.js';
import { objectiveLabel, activeTargets } from './world.js';
import { project } from './render.js';

const W = VIEW.width, H = VIEW.height;

function panel(ctx, x, y, w, h, r = 12) {
  ctx.fillStyle = PALETTE.panel;
  ctx.strokeStyle = PALETTE.panelEdge;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill(); ctx.stroke();
}

function fmtTime(s) {
  const m = Math.floor(s / 60), ss = Math.floor(s % 60);
  return `${m}:${String(ss).padStart(2, '0')}`;
}

function drawCompass(ctx, world, cam) {
  const p = world.plane;
  if (!p) return;
  const w = 420, x = W / 2 - w / 2, y = 14;
  panel(ctx, x, y, w, 44, 10);
  const hdgDeg = ((p.heading * 57.2958) % 360 + 360) % 360;
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let d = -60; d <= 60; d += 10) {
    const deg = ((Math.round(hdgDeg / 10) * 10 + d) % 360 + 360) % 360;
    const px = W / 2 + (deg - hdgDeg > 180 ? deg - hdgDeg - 360 : deg - hdgDeg < -180 ? deg - hdgDeg + 360 : deg - hdgDeg) * 3.2;
    if (px < x + 8 || px > x + w - 8) continue;
    if (names[deg]) {
      ctx.fillStyle = PALETTE.teal;
      ctx.fillText(names[deg], px, y + 20);
    } else if (deg % 30 === 0) {
      ctx.fillStyle = PALETTE.dim;
      ctx.fillText(String(deg / 10), px, y + 20);
    }
    ctx.fillStyle = PALETTE.dim;
    ctx.fillRect(px - 0.75, y + 26, 1.5, deg % 30 === 0 ? 9 : 5);
  }
  // Objective bug.
  const t = world.landingMode ? { x: WORLD.runway.x, z: WORLD.runway.z } : activeTargets(world);
  if (t) {
    const bearing = Math.atan2(t.x - p.x, t.z - p.z);
    const rel = wrapAngle(bearing - p.heading) * 57.2958;
    const bx = W / 2 + clamp(rel, -62, 62) * 3.2;
    ctx.fillStyle = PALETTE.accent;
    ctx.beginPath();
    ctx.moveTo(bx, y + 30); ctx.lineTo(bx - 6, y + 40); ctx.lineTo(bx + 6, y + 40);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = PALETTE.accent;
  ctx.beginPath();
  ctx.moveTo(W / 2, y + 2); ctx.lineTo(W / 2 - 7, y + 12); ctx.lineTo(W / 2 + 7, y + 12);
  ctx.closePath(); ctx.fill();
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.ink;
  ctx.fillText(`HDG ${String(Math.round(hdgDeg)).padStart(3, '0')}°`, W / 2, y + 62);
}

function bar(ctx, x, y, w, frac, col, label, value) {
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText(label, x, y + 4);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath(); ctx.roundRect(x + 62, y - 6, w, 10, 5); ctx.fill();
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.roundRect(x + 62, y - 6, Math.max(4, w * clamp(frac, 0, 1)), 10, 5); ctx.fill();
  ctx.fillStyle = PALETTE.ink;
  ctx.textAlign = 'right';
  ctx.fillText(value, x + 62 + w + 42, y + 4);
}

function drawFlightHud(ctx, world, cam, best) {
  const p = world.plane;
  if (!p) return;
  const m = MISSIONS[world.missionIndex];
  // Mission + score, top-left.
  panel(ctx, 16, 14, 252, 96);
  ctx.textAlign = 'left';
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.ink;
  ctx.fillText(m.name, 30, 40);
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.accent;
  ctx.fillText(objectiveLabel(world), 30, 62);
  ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.teal;
  ctx.fillText(`SCORE ${world.score}`, 30, 84);
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText(`BEST ${Math.max(best, world.score)}`, 140, 84);
  // Progress dots.
  const total = m.id === 'rings' ? 8 : m.id === 'coast' ? 6 : 3;
  const done = m.id === 'parcels' ? world.parcelsHit : world.objectiveIndex;
  for (let i = 0; i < total; i++) {
    ctx.fillStyle = i < done ? PALETTE.good : i === done && !world.landingMode ? PALETTE.accent : 'rgba(255,255,255,0.25)';
    ctx.beginPath(); ctx.arc(34 + i * 17, 100, 5, 0, Math.PI * 2); ctx.fill();
  }
  if (world.streak > 1) {
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.accent;
    ctx.fillText(`STREAK x${world.streak}`, 34 + total * 17 + 6, 105);
  }
  // Time, top-right.
  panel(ctx, W - 196, 14, 180, 56);
  ctx.textAlign = 'right';
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillStyle = world.time > m.par ? PALETTE.warn : PALETTE.ink;
  ctx.fillText(fmtTime(world.time), W - 32, 40);
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText(`PAR ${fmtTime(m.par)}`, W - 32, 59);
  ctx.textAlign = 'left';
  ctx.fillStyle = PALETTE.dim;
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillText(world.cockpit ? 'COCKPIT · C' : 'CHASE · C', W - 182, 59);

  drawCompass(ctx, world, cam);

  // Speed and altitude as big numerals, bottom corners.
  panel(ctx, 16, H - 118, 168, 102);
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText('SPEED · KNOTS', 30, H - 96);
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillStyle = p.speed < PLANE.stallWarnSpeed ? PALETTE.bad : PALETTE.ink;
  ctx.fillText(String(Math.round(knots(p.speed))), 30, H - 56);
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText(`STALL ${Math.round(knots(PLANE.stallSpeed))}`, 30, H - 32);
  panel(ctx, W - 184, H - 118, 168, 102);
  ctx.fillStyle = PALETTE.dim;
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.fillText('ALTITUDE · FEET', W - 170, H - 96);
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.ink;
  ctx.fillText(String(Math.round(feet(p.y))), W - 170, H - 56);
  const agl = p.y - Math.max(terrainHeight(p.x, p.z), 0);
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillStyle = agl < 40 ? PALETTE.warn : PALETTE.dim;
  ctx.fillText(`AGL ${Math.round(feet(agl))} ft`, W - 170, H - 32);

  // Centre-bottom: horizon + engine bars + radar, one slim strip.
  panel(ctx, W / 2 - 262, H - 118, 524, 102);
  const hx = W / 2 - 196, hy = H - 67, hr = 38;
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.clip();
  ctx.translate(hx, hy);
  ctx.rotate(-p.roll);
  const pitchPx = clamp(p.pitch * 60, -30, 30);
  ctx.fillStyle = '#4d8fd0';
  ctx.fillRect(-hr, -hr + pitchPx, hr * 2, hr);
  ctx.fillStyle = '#8a6a44';
  ctx.fillRect(-hr, pitchPx, hr * 2, hr);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-hr, pitchPx); ctx.lineTo(hr, pitchPx); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = PALETTE.panelEdge; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = PALETTE.accent; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(hx - 20, hy); ctx.lineTo(hx - 6, hy); ctx.lineTo(hx, hy + 5); ctx.lineTo(hx + 6, hy); ctx.lineTo(hx + 20, hy);
  ctx.stroke();

  bar(ctx, W / 2 - 140, H - 92, 120, p.throttle, PALETTE.accent, 'THROTTLE', `${Math.round(p.throttle * 100)}%`);
  bar(ctx, W / 2 - 140, H - 66, 120, p.fuel / 100, p.fuel < PLANE.lowFuelAt ? PALETTE.bad : PALETTE.good, 'FUEL', String(Math.round(p.fuel)));
  bar(ctx, W / 2 - 140, H - 40, 120, p.hull / 100, p.hull < 40 ? PALETTE.bad : PALETTE.teal, 'HULL', `${Math.round(p.hull)}%`);

  ctx.font = '700 12.5px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const rx = W / 2 + 96;
  ctx.fillStyle = world.thermalLift > 0.4 ? PALETTE.teal : PALETTE.dim;
  ctx.fillText(world.thermalLift > 0.4 ? `THERMAL +${world.thermalLift.toFixed(1)} m/s` : 'THERMAL —', rx, H - 88);
  ctx.fillStyle = PALETTE.ink;
  ctx.fillText(`V/S ${Math.round(feet(p.vy) * 60)} fpm`, rx, H - 66);
  const t = world.landingMode ? { x: WORLD.runway.x, z: WORLD.runway.z } : activeTargets(world);
  if (t) {
    const dist = Math.round(Math.hypot(t.x - p.x, t.z - p.z));
    ctx.fillStyle = PALETTE.accent;
    ctx.fillText(`${world.landingMode ? 'HOME' : 'NEXT'} · ${dist} m`, rx, H - 44);
  }

  // Radar.
  const rdx = W / 2 + 216, rdy = H - 67, rdr = 36;
  ctx.fillStyle = 'rgba(8,20,16,0.9)';
  ctx.beginPath(); ctx.arc(rdx, rdy, rdr, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(111,232,154,0.5)'; ctx.lineWidth = 1;
  for (const rr of [rdr, rdr * 0.62, rdr * 0.3]) { ctx.beginPath(); ctx.arc(rdx, rdy, rr, 0, Math.PI * 2); ctx.stroke(); }
  const plot = (x, z, col, size = 3) => {
    const dx = (x - p.x) / 2600 * rdr, dz = (z - p.z) / 2600 * rdr;
    const cr = Math.cos(-p.heading), sr = Math.sin(-p.heading);
    const px = rdx + dx * cr - dz * sr, py = rdy - (dx * sr + dz * cr);
    if (Math.hypot(px - rdx, py - rdy) > rdr - 3) return;
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(px, py, size, 0, Math.PI * 2); ctx.fill();
  };
  for (const th of world.course.thermals) plot(th.x, th.z, 'rgba(94,232,210,0.8)', 2.5);
  plot(WORLD.runway.x, WORLD.runway.z, '#ffffff', 3.5);
  if (t) plot(t.x, t.z, PALETTE.accent, 4);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(rdx, rdy - 6); ctx.lineTo(rdx - 4, rdy + 5); ctx.lineTo(rdx + 4, rdy + 5);
  ctx.closePath(); ctx.fill();
  ctx.font = '700 10px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.dim;
  ctx.textAlign = 'center';
  ctx.fillText('RADAR', rdx, rdy + rdr + 13);

  // Objective arrow when the target is off-screen or behind.
  if (t) {
    const tp = project(cam, t.x, t.y !== undefined ? t.y : 40, t.z);
    const bearing = Math.atan2(t.x - p.x, t.z - p.z);
    const rel = wrapAngle(bearing - p.heading);
    if (!tp || tp.x < 40 || tp.x > W - 40 || tp.y < 30 || tp.y > H - 130) {
      const ax = clamp(W / 2 + Math.sin(rel) * 340, 60, W - 60);
      const ay = Math.abs(rel) > 2.4 ? H - 150 : 120;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(rel);
      ctx.fillStyle = PALETTE.accent;
      ctx.beginPath();
      ctx.moveTo(0, -16); ctx.lineTo(-10, 10); ctx.lineTo(0, 4); ctx.lineTo(10, 10);
      ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.font = '800 13px system-ui, sans-serif';
      ctx.fillStyle = PALETTE.accent;
      ctx.fillText(`${Math.round(Math.hypot(t.x - p.x, t.z - p.z))} m`, ax, ay + 30);
    } else {
      ctx.font = '800 13px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(10,18,30,0.6)';
      const label = `${Math.round(Math.hypot(t.x - p.x, t.z - p.z))} m`;
      ctx.fillRect(tp.x - 26, tp.y + 26, 52, 20);
      ctx.fillStyle = PALETTE.ink;
      ctx.fillText(label, tp.x, tp.y + 41);
    }
  }

  // Landing guide on final.
  const rw = WORLD.runway;
  const dzStrip = p.z - (rw.z - rw.length / 2);
  if (world.landingMode && dzStrip > -950 && dzStrip < 60 && Math.abs(p.x - rw.x) < 300) {
    const sink = Math.round(-p.vy * 10) / 10;
    const spd = Math.round(knots(p.speed));
    const bank = Math.round(Math.abs(p.roll) * 57.3);
    panel(ctx, W / 2 - 190, H - 168, 380, 38, 10);
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.fillStyle = sink <= 2.8 ? PALETTE.good : PALETTE.warn;
    ctx.fillText(`SINK ${sink}`, W / 2 - 120, H - 143);
    ctx.fillStyle = spd <= 70 ? PALETTE.good : PALETTE.warn;
    ctx.fillText(`SPD ${spd}kt`, W / 2, H - 143);
    ctx.fillStyle = bank <= 12 ? PALETTE.good : PALETTE.warn;
    ctx.fillText(`BANK ${bank}°`, W / 2 + 120, H - 143);
  }

  // Stall warning.
  if (world.stall || world.buffet > 0.55) {
    const blink = Math.floor(performance.now() / 220) % 2 === 0;
    ctx.fillStyle = blink ? 'rgba(200,40,30,0.92)' : 'rgba(120,20,16,0.92)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 110, 96, 220, 38, 10); ctx.fill();
    ctx.font = '900 20px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('STALL — NOSE DOWN', W / 2, 122);
  } else if (world.thermalLift > 1.2) {
    ctx.fillStyle = 'rgba(10,40,40,0.85)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 120, 96, 240, 34, 10); ctx.fill();
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.teal;
    ctx.fillText('THERMAL +LIFT — RIDE IT', W / 2, 119);
  }

  // Score popups and callouts.
  let py = 168;
  for (const pop of world.popups) {
    const k = pop.t / pop.max;
    const scale = 1 + (1 - k) * 0.0 + Math.sin(clamp(k, 0, 1) * Math.PI) * 0.16;
    ctx.save();
    ctx.translate(W / 2, py);
    ctx.scale(scale, scale);
    ctx.globalAlpha = clamp(k * 1.6, 0, 1);
    ctx.font = '900 34px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(10,18,30,0.55)';
    ctx.fillText(pop.text, 2, 2);
    ctx.fillStyle = pop.col;
    ctx.fillText(pop.text, 0, 0);
    ctx.restore();
    py += 42;
  }
  ctx.globalAlpha = 1;
  if (world.callout) {
    const c = world.callout;
    const a = clamp(Math.min(c.t, c.max - c.t) * 2.4, 0, 1);
    ctx.globalAlpha = a;
    panel(ctx, W / 2 - 280, 210, 560, 74, 14);
    ctx.font = '900 26px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.accent;
    ctx.fillText(c.title, W / 2, 244);
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(c.sub, W / 2, 268);
    ctx.globalAlpha = 1;
  }
  if (world.goBanner > 0) {
    ctx.font = '900 52px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(10,18,30,0.5)';
    ctx.fillText('GO!', W / 2 + 3, 343);
    ctx.fillStyle = PALETTE.accent;
    ctx.fillText('GO!', W / 2, 340);
  }
}

function drawTitle(ctx, world, selected, bests) {
  ctx.textAlign = 'center';
  ctx.font = '900 74px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(8,14,24,0.55)';
  ctx.fillText('SKYLINE COURIER', W / 2 + 3, 103);
  ctx.fillStyle = '#fdf6e3';
  ctx.fillText('SKYLINE COURIER', W / 2, 100);
  ctx.font = '700 21px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.accent;
  ctx.fillText('Fly the bay. Thread the rings. Bring her home.', W / 2, 134);
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.textAlign = 'right';
  ctx.fillText('v4', W - 18, 26);

  const cardW = 352, gap = 18, x0 = W / 2 - (cardW * 3 + gap * 2) / 2, y0 = 162;
  MISSIONS.forEach((m, i) => {
    const x = x0 + i * (cardW + gap);
    panel(ctx, x, y0, cardW, 128, 14);
    if (i === selected) {
      ctx.strokeStyle = PALETTE.accent; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(x, y0, cardW, 128, 14); ctx.stroke();
    }
    ctx.textAlign = 'left';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillStyle = i === selected ? PALETTE.accent : PALETTE.ink;
    ctx.fillText(`${i + 1} · ${m.name}`, x + 18, y0 + 34);
    ctx.font = '600 14.5px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(m.brief, x + 18, y0 + 60);
    ctx.fillStyle = PALETTE.dim;
    ctx.fillText(m.detail, x + 18, y0 + 82);
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.teal;
    ctx.fillText(`PAR ${fmtTime(m.par)}${bests[i] ? ` · BEST ${bests[i]}` : ''}`, x + 18, y0 + 108);
  });

  panel(ctx, W / 2 - 430, 312, 860, 118, 14);
  ctx.textAlign = 'center';
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.ink;
  ctx.fillText('Arrows / WASD / mouse — steer · Shift / Ctrl — throttle · Space — drop parcel', W / 2, 344);
  ctx.fillText('C — cockpit · P — pause · R — restart · M — mute · Touch drag steers', W / 2, 370);
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.warn;
  ctx.fillText('Land gently on the runway to finish. Watch the stall — nose down and add power.', W / 2, 398);
  ctx.fillStyle = PALETTE.teal;
  ctx.fillText('Ride the spiral thermals: rising air climbs for free — throttle back and save fuel.', W / 2, 420);

  const pulse = 0.75 + 0.25 * Math.sin(performance.now() / 300);
  ctx.globalAlpha = pulse;
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.accent;
  ctx.fillText('PRESS ENTER OR TAP TO FLY', W / 2, H - 92);
  ctx.globalAlpha = 1;
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText('You start airborne, lined up on the first objective. Keys 1–3 pick a mission.', W / 2, H - 60);
}

function drawEndScreen(ctx, world, best) {
  ctx.fillStyle = 'rgba(8,14,24,0.55)';
  ctx.fillRect(0, 0, W, H);
  const complete = world.phase === 'complete';
  panel(ctx, W / 2 - 300, 170, 600, 400, 18);
  ctx.textAlign = 'center';
  ctx.font = '900 40px system-ui, sans-serif';
  ctx.fillStyle = complete ? PALETTE.good : world.phase === 'crashed' ? PALETTE.bad : PALETTE.accent;
  ctx.fillText(complete ? 'MISSION COMPLETE' : world.phase === 'crashed' ? 'DOWN IN THE BAY' : 'DOWN SAFE', W / 2, 232);
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.ink;
  ctx.fillText(world.endReason, W / 2, 264);
  if (world.landingGrade) {
    ctx.font = '800 17px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.teal;
    ctx.fillText(`Landing grade: ${world.landingGrade}`, W / 2, 292);
  }
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.accent;
  ctx.fillText(`SCORE ${world.score}`, W / 2, 348);
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText(`Time ${fmtTime(world.time)} · Best ${Math.max(best, world.score)}`, W / 2, 376);
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.ink;
  const lines = world.scoreBreakdown.slice(-6);
  lines.forEach(([label, gain], i) => {
    ctx.textAlign = 'left';
    ctx.fillText(label, W / 2 - 180, 408 + i * 22);
    ctx.textAlign = 'right';
    ctx.fillText(`+${gain}`, W / 2 + 180, 408 + i * 22);
  });
  ctx.textAlign = 'center';
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.accent;
  ctx.fillText(world.phase === 'landed' ? 'ENTER — TAKE OFF AGAIN · R — RESTART' : 'ENTER — FLY AGAIN · T — TITLE', W / 2, 548);
}

export function drawHud(ctx, world, cam, ui) {
  if (world.phase === 'title') { drawTitle(ctx, world, ui.selected, ui.bests); return; }
  drawFlightHud(ctx, world, cam, ui.bests[world.missionIndex] || 0);
  if (world.phase === 'paused') {
    ctx.fillStyle = 'rgba(8,14,24,0.5)';
    ctx.fillRect(0, 0, W, H);
    ctx.font = '900 44px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText('PAUSED', W / 2, H / 2 - 10);
    ctx.font = '700 17px system-ui, sans-serif';
    ctx.fillStyle = PALETTE.dim;
    ctx.fillText('P — resume · R — restart · T — title', W / 2, H / 2 + 26);
  }
  if (world.phase === 'crashed' || world.phase === 'complete' || world.phase === 'landed') {
    drawEndScreen(ctx, world, ui.bests[world.missionIndex] || 0);
  }
  if (ui.touchMode && world.phase === 'flying') {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(110, H - 230, 52, 0, Math.PI * 2); ctx.stroke();
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.textAlign = 'center';
    ctx.fillText('DRAG TO STEER', 110, H - 226);
    ctx.fillText('THROTTLE', W - 90, H - 300);
    ctx.strokeRect(W - 104, H - 290, 28, 130);
  }
}
