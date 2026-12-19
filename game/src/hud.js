// Instruments and screens: the lit panel a pilot flies by — compass tape with an
// objective bug, speed and altitude tapes with a radio-altimeter readout, artificial
// horizon, throttle/fuel/hull gauges, wind and vertical-speed readouts, a heading-up
// radar — plus title, pause and debrief screens drawn over the live scene. Everything
// is big, high-contrast and readable at a glance, because the pilot is busy.
import { LANDING, MISSIONS, PALETTE, PLANE, VIEW } from './config.js';
import { RUNWAY } from './terrain.js';
import { SCREEN_COMPLETE, SCREEN_OVER, SCREEN_PAUSED, SCREEN_TITLE } from './render.js';

const KT = 1.94384;
const FT = 3.28084;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function panel(ctx, x, y, w, h, alpha) {
  ctx.fillStyle = `rgba(13,19,29,${alpha ?? 0.82})`;
  ctx.strokeStyle = 'rgba(125,240,212,0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fill();
  ctx.stroke();
}
function label(ctx, text, x, y, size, color, align) {
  ctx.fillStyle = color;
  ctx.font = `700 ${size}px system-ui, sans-serif`;
  ctx.textAlign = align ?? 'left';
  ctx.fillText(text, x, y);
}
function headingDeg(heading) {
  return ((heading * 180 / Math.PI) % 360 + 360) % 360;
}
function compassPoint(deg) {
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return points[Math.round(deg / 45) % 8];
}
function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
function wrapAngle(a) {
  return ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}

export function createHud(canvas) {
  const ctx = canvas.getContext('2d');

  // Compass tape with a gold bug riding it at the objective's bearing: steer until
  // the bug sits under the lubber line and you are pointed at your next job.
  function drawCompass(state, objective) {
    const w = 420;
    const x = VIEW.width / 2 - w / 2;
    const y = 14;
    panel(ctx, x, y, w, 44, 0.78);
    const deg = headingDeg(state.heading);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 8, y + 4, w - 16, 36);
    ctx.clip();
    for (let d = -70; d <= 70; d += 5) {
      const hd = Math.round((((deg + d) % 360) + 360) % 360 / 5) * 5 % 360;
      const px = VIEW.width / 2 + d * 3.4;
      const major = hd % 45 === 0;
      ctx.strokeStyle = major ? PALETTE.instrument : 'rgba(125,240,212,0.4)';
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(px, y + 30);
      ctx.lineTo(px, y + (major ? 16 : 22));
      ctx.stroke();
      if (major) label(ctx, compassPoint(hd), px, y + 14, 12, PALETTE.instrument, 'center');
      else if (hd % 30 === 0) label(ctx, String(hd / 10), px, y + 14, 9, 'rgba(125,240,212,0.55)', 'center');
    }
    if (objective) {
      const bearing = Math.atan2(objective.x - state.x, -(objective.z - state.z));
      const rel = wrapAngle(bearing - state.heading) * 180 / Math.PI;
      const bx = VIEW.width / 2 + clamp(rel, -62, 62) * 3.4;
      ctx.fillStyle = PALETTE.ringNext;
      ctx.beginPath();
      ctx.moveTo(bx - 5, y + 6);
      ctx.lineTo(bx + 5, y + 6);
      ctx.lineTo(bx, y + 14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = PALETTE.ringNext;
    ctx.beginPath();
    ctx.moveTo(VIEW.width / 2 - 6, y + 42);
    ctx.lineTo(VIEW.width / 2 + 6, y + 42);
    ctx.lineTo(VIEW.width / 2, y + 32);
    ctx.closePath();
    ctx.fill();
    label(ctx, `HDG ${String(Math.round(deg)).padStart(3, '0')}°`, VIEW.width / 2, y + 58, 13, '#ffffff', 'center');
  }

  function drawTape(x, title, value, unit, step, range, dangerBelow, warnBelow, format) {
    const h = 300;
    const y = VIEW.height / 2 - h / 2;
    panel(ctx, x, y, 74, h, 0.78);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 4, y + 26, 66, h - 52);
    ctx.clip();
    const perUnit = (h - 60) / range;
    const start = Math.floor((value - range / 2) / step) * step;
    for (let v = start; v < value + range / 2 + step; v += step) {
      if (v < 0) continue;
      const py = y + h / 2 - (v - value) * perUnit;
      const danger = dangerBelow !== null && v < dangerBelow;
      const warn = !danger && warnBelow !== null && v < warnBelow;
      ctx.strokeStyle = danger ? PALETTE.danger : warn ? PALETTE.warn : 'rgba(125,240,212,0.5)';
      ctx.beginPath();
      ctx.moveTo(x + 52, py);
      ctx.lineTo(x + 66, py);
      ctx.stroke();
      label(ctx, format(v), x + 48, py + 4, 11, danger ? PALETTE.danger : warn ? PALETTE.warn : PALETTE.instrument, 'right');
    }
    ctx.restore();
    ctx.fillStyle = PALETTE.ringNext;
    ctx.beginPath();
    ctx.roundRect(x + 8, y + h / 2 - 14, 58, 28, 5);
    ctx.fill();
    label(ctx, format(value), x + 37, y + h / 2 + 5, 15, '#1c2430', 'center');
    label(ctx, title, x + 37, y + 18, 11, '#ffffff', 'center');
    label(ctx, unit, x + 37, y + h - 8, 10, 'rgba(255,255,255,0.7)', 'center');
  }

  function drawHorizon(cx, cy, r, state) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-state.roll);
    const pitchPx = state.pitch * r * 1.5;
    const skyGrad = ctx.createLinearGradient(0, -r, 0, pitchPx);
    skyGrad.addColorStop(0, '#4a8fd4');
    skyGrad.addColorStop(1, '#3d7dc4');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
    ctx.fillStyle = '#8a6a42';
    ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r * 1.6, pitchPx);
    ctx.lineTo(r * 1.6, pitchPx);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.2;
    for (const off of [-24, -12, 12, 24]) {
      const wLine = Math.abs(off) === 12 ? r * 0.45 : r * 0.28;
      ctx.beginPath();
      ctx.moveTo(-wLine, pitchPx + off * r / 30);
      ctx.lineTo(wLine, pitchPx + off * r / 30);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = PALETTE.ringNext;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.62, cy);
    ctx.lineTo(cx - r * 0.2, cy);
    ctx.lineTo(cx - r * 0.2, cy + r * 0.14);
    ctx.moveTo(cx + r * 0.62, cy);
    ctx.lineTo(cx + r * 0.2, cy);
    ctx.lineTo(cx + r * 0.2, cy + r * 0.14);
    ctx.stroke();
    ctx.fillStyle = PALETTE.ringNext;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(125,240,212,0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    // Bank pointer at the top of the bezel.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-state.roll);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -r + 2);
    ctx.lineTo(-4, -r + 10);
    ctx.lineTo(4, -r + 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function gauge(x, y, w, title, frac, color, text) {
    label(ctx, title, x, y - 6, 11, '#ffffff');
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, 13, 4);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, Math.max(4, w * clamp(frac, 0, 1)), 13, 4);
    ctx.fill();
    label(ctx, text, x + w + 8, y + 11, 12, '#ffffff');
  }

  function drawRadar(state, objective, x, y, r) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(10,26,22,0.9)';
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.strokeStyle = 'rgba(94,224,138,0.35)';
    for (const rr of [r * 0.4, r * 0.7, r]) {
      ctx.beginPath();
      ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // A slow sweep so the scope feels alive; blips brighten as it passes.
    const sweep = (state.time * 0.9) % (Math.PI * 2);
    ctx.strokeStyle = 'rgba(94,224,138,0.5)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(sweep) * r, y - Math.cos(sweep) * r);
    ctx.stroke();
    const scale = r / 2600;
    function blip(wx, wz, color, size, shape) {
      const dx = (wx - state.x) * scale;
      const dz = (wz - state.z) * scale;
      const cos = Math.cos(-state.heading);
      const sin = Math.sin(-state.heading);
      const rx = dx * cos - dz * sin;
      const ry = dx * sin + dz * cos;
      const dist = Math.hypot(rx, ry);
      if (dist > r - 4) {
        // Off-scope objectives clamp to the rim so the pilot still gets a bearing.
        const k = (r - 6) / (dist || 1);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x + rx * k, y + ry * k, 2.4, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      ctx.fillStyle = color;
      if (shape === 'square') ctx.fillRect(x + rx - size, y + ry - size, size * 2, size * 2);
      else {
        ctx.beginPath();
        ctx.arc(x + rx, y + ry, size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    blip(RUNWAY.x, RUNWAY.z, '#ffffff', 3.4, 'square');
    // Thermals ride the scope as cyan rings: free altitude, marked.
    for (const t of state.thermals ?? []) blip(t.x, t.z, PALETTE.thermal, 2.6);
    for (let i = 0; i < state.rings.length; i += 1) {
      const ring = state.rings[i];
      blip(ring.x, ring.z, ring.done ? '#2f7a4d' : i === state.nextRing ? PALETTE.ringNext : '#5aa7d6', i === state.nextRing ? 3.6 : 2.2);
    }
    for (const target of state.targets) blip(target.x, target.z, target.done ? '#2f7a4d' : PALETTE.target, 3.2);
    ctx.restore();
    ctx.strokeStyle = 'rgba(125,240,212,0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x, y - 7);
    ctx.lineTo(x - 4.5, y + 5);
    ctx.lineTo(x + 4.5, y + 5);
    ctx.closePath();
    ctx.fill();
    label(ctx, 'RADAR', x, y + r + 15, 10, 'rgba(255,255,255,0.75)', 'center');
    void objective;
  }

  function drawPanel(state, objective, heightAt) {
    const y = VIEW.height - 148;
    panel(ctx, VIEW.width / 2 - 340, y, 680, 136, 0.86);
    drawHorizon(VIEW.width / 2 - 252, y + 68, 52, state);
    const gx = VIEW.width / 2 - 160;
    gauge(gx, y + 30, 170, 'THROTTLE', state.throttle, '#ffd94d', `${Math.round(state.throttle * 100)}%`);
    const fuelColor = state.fuel < 20 ? PALETTE.danger : state.fuel < 40 ? PALETTE.warn : '#5ee08a';
    gauge(gx, y + 66, 170, 'FUEL', state.fuel / PLANE.fuelCapacity, fuelColor, `${Math.round(state.fuel)}`);
    const hullColor = state.hull < 30 ? PALETTE.danger : state.hull < 60 ? PALETTE.warn : '#7df0d4';
    gauge(gx, y + 102, 170, 'HULL', state.hull / 100, hullColor, `${Math.round(state.hull)}%`);
    const vs = state.vy * FT * 60;
    const vsColor = state.vy < -LANDING.hardSink ? PALETTE.danger : state.vy < -LANDING.gentleSink ? PALETTE.warn : PALETTE.instrument;
    label(ctx, `V/S ${vs >= 0 ? '+' : ''}${Math.round(vs)} fpm`, gx + 232, y + 42, 13, vsColor);
    label(ctx, `RPM ${Math.round(700 + state.throttle * 1600)}`, gx + 232, y + 66, 13, PALETTE.instrument);
    // Wind readout: direction it blows from, speed in knots, with a gust note.
    const windDeg = Math.round(headingDeg(state.windHeading ?? 0));
    const windKt = Math.round((state.windSpeed ?? 0) * KT);
    const gustNote = Math.abs(state.gust ?? 0) > 0.55 ? ' GUSTY' : '';
    label(ctx, `WIND ${String(windDeg).padStart(3, '0')}°/${windKt}kt${gustNote}`, gx + 232, y + 90, 12, '#ffffff');
    const dist = Math.round(Math.hypot(objective.x - state.x, objective.z - state.z));
    label(ctx, `${objective.label} · ${dist} m`, gx + 232, y + 114, 12, PALETTE.ringNext);
    // Variometer callout: while the column is lifting you, say so in numbers.
    if ((state.thermalLift ?? 0) > 0.25 && !state.grounded) {
      label(ctx, `THERMAL +${state.thermalLift.toFixed(1)} m/s`, gx + 232, y + 18, 12, PALETTE.thermal);
    }
    // Radio altimeter: height over the ground directly below, the number that
    // matters in the flare. Turns amber low, red very low.
    const aglFt = Math.max(0, (state.y - Math.max(heightAt(state.x, state.z), 0)) * FT);
    const aglColor = aglFt < 60 ? PALETTE.danger : aglFt < 200 ? PALETTE.warn : PALETTE.instrument;
    label(ctx, `AGL ${Math.round(aglFt)} ft`, VIEW.width / 2 - 252, y + 132, 12, aglColor, 'center');
    drawRadar(state, objective, VIEW.width / 2 + 282, y + 64, 50);
  }

  // Mission card with progress pips: rings threaded, parcels delivered, at a glance.
  function drawObjectiveCard(state, objective, best) {
    panel(ctx, 16, 14, 300, 110, 0.8);
    const mission = MISSIONS[state.missionIndex];
    label(ctx, mission.name.toUpperCase(), 30, 38, 15, '#ffffff');
    label(ctx, objective.label, 30, 60, 13, PALETTE.ringNext);
    label(ctx, `SCORE ${state.score}   BEST ${Math.max(best, state.score)}`, 30, 82, 13, PALETTE.instrument);
    label(ctx, `TIME ${formatTime(state.time)} / PAR ${formatTime(mission.parSeconds)}`, 30, 100, 11, 'rgba(255,255,255,0.75)');
    const items = mission.kind === 'parcels' ? state.targets : state.rings;
    items.forEach((item, i) => {
      const px = 34 + i * 22;
      const py = 114;
      ctx.fillStyle = item.done ? (item.threaded ? PALETTE.ringNext : PALETTE.ringDone) : 'rgba(255,255,255,0.25)';
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fill();
      if (!item.done && i === (mission.kind === 'parcels' ? items.findIndex((t) => !t.done) : state.nextRing)) {
        ctx.strokeStyle = PALETTE.ringNext;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(px, py, 8, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    if ((state.threadStreak ?? 0) >= 2) {
      label(ctx, `STREAK x${state.threadStreak}`, 30 + items.length * 22 + 8, 118, 12, PALETTE.ringNext);
    }
  }

  function drawObjectiveArrow(state, objective, view) {
    if (!view || state.grounded) return;
    const p = view.project(objective.x, objective.y, objective.z);
    const cx = VIEW.width / 2;
    const cy = VIEW.height / 2;
    if (p && p.x > 60 && p.x < VIEW.width - 60 && p.y > 60 && p.y < VIEW.height - 180) {
      ctx.strokeStyle = PALETTE.ringNext;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p.x - 24, p.y);
      ctx.lineTo(p.x - 9, p.y);
      ctx.moveTo(p.x + 9, p.y);
      ctx.lineTo(p.x + 24, p.y);
      ctx.moveTo(p.x, p.y - 24);
      ctx.lineTo(p.x, p.y - 9);
      ctx.moveTo(p.x, p.y + 9);
      ctx.lineTo(p.x, p.y + 24);
      ctx.stroke();
      const dist = Math.round(Math.hypot(objective.x - state.x, objective.z - state.z));
      label(ctx, `${dist} m`, p.x, p.y + 36, 12, '#ffffff', 'center');
      return;
    }
    const bearing = Math.atan2(objective.x - state.x, -(objective.z - state.z));
    const rel = wrapAngle(bearing - state.heading);
    const ax = cx + Math.sin(rel) * 190;
    const ay = cy - Math.cos(rel) * 150 - 40;
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(rel);
    ctx.fillStyle = PALETTE.ringNext;
    ctx.beginPath();
    ctx.moveTo(0, -15);
    ctx.lineTo(10, 10);
    ctx.lineTo(0, 4);
    ctx.lineTo(-10, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    const dist = Math.round(Math.hypot(objective.x - state.x, objective.z - state.z));
    label(ctx, `${dist} m`, ax, ay + 30, 12, '#ffffff', 'center');
  }

  // On final approach to the strip, the three numbers that decide the landing turn
  // green when they are inside the envelope: sink, speed and bank. It only
  // appears on an actual approach — descending, roughly aligned with the strip,
  // and not in the first seconds after takeoff, when the same numbers would be
  // nonsense (a climb-out is not a sink rate).
  function drawApproachGuide(state) {
    if (state.grounded || state.airborneTime < 8 || state.vy > 3) return;
    const distToStrip = Math.hypot(state.x - RUNWAY.x, state.z - RUNWAY.z);
    if (distToStrip > 1400 || state.y - RUNWAY.elevation > 160) return;
    const sink = Math.max(0, -state.vy);
    const speedKt = state.speed * KT;
    const bankDeg = Math.abs(state.roll) * 180 / Math.PI;
    const sinkOk = sink <= LANDING.gentleSink;
    const speedOk = state.speed <= LANDING.maxTouchSpeed;
    const bankOk = bankDeg <= LANDING.maxBankDeg + 6;
    const x = VIEW.width / 2 - 190;
    const y = VIEW.height - 196;
    panel(ctx, x, y, 380, 40, 0.75);
    label(ctx, `SINK ${Math.round(sink * FT * 60)}`, x + 18, y + 26, 13, sinkOk ? PALETTE.ringDone : PALETTE.danger);
    label(ctx, `SPD ${Math.round(speedKt)}kt`, x + 140, y + 26, 13, speedOk ? PALETTE.ringDone : PALETTE.warn);
    label(ctx, `BANK ${Math.round(bankDeg)}°`, x + 258, y + 26, 13, bankOk ? PALETTE.ringDone : PALETTE.danger);
  }

  function drawWarnings(state, heightAt) {
    const warnings = [];
    if (state.stalled && !state.grounded) warnings.push(['STALL — NOSE DOWN, ADD POWER', PALETTE.danger]);
    else if (state.stallWarning && !state.grounded) warnings.push(['STALL WARNING — EASE THE NOSE DOWN', PALETTE.warn]);
    if (state.fuel <= 0 && !state.grounded) warnings.push(['ENGINE OUT — GLIDE TO THE FIELD', PALETTE.danger]);
    else if (state.fuel < PLANE.lowFuelAt) warnings.push(['LOW FUEL — LAND TO REFUEL', PALETTE.warn]);
    if (!state.grounded) {
      const ground = Math.max(heightAt(state.x, state.z), 0);
      const clearance = state.y - ground;
      if (clearance < 34 && state.vy < -3) warnings.push(['PULL UP!', PALETTE.danger]);
    }
    if (state.hull < 30) warnings.push(['HULL CRITICAL — LAND GENTLY', PALETTE.danger]);
    warnings.forEach(([text, color], i) => {
      const y = 132 + i * 30;
      panel(ctx, VIEW.width / 2 - 210, y - 19, 420, 27, 0.72);
      label(ctx, text, VIEW.width / 2, y, 14, color, 'center');
    });
  }

  function drawPopup(state) {
    const age = state.time - state.lastEventAt;
    if (!state.lastEventText || age > 2.4) return;
    const alpha = age < 0.15 ? age / 0.15 : age > 1.9 ? (2.4 - age) / 0.5 : 1;
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    const scale = 1 + Math.max(0, 0.25 - age) * 0.8;
    ctx.translate(VIEW.width / 2, VIEW.height * 0.37);
    ctx.scale(scale, scale);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 6;
    label(ctx, state.lastEventText, 0, 0, 30, PALETTE.ringNext, 'center');
    ctx.restore();
  }

  function drawTouchControls(state) {
    panel(ctx, VIEW.width - 118, 250, 84, 330, 0.55);
    label(ctx, 'THR', VIEW.width - 76, 272, 12, '#ffffff', 'center');
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath();
    ctx.roundRect(VIEW.width - 92, 284, 32, 270, 8);
    ctx.fill();
    const fillH = 270 * state.throttle;
    ctx.fillStyle = PALETTE.ringNext;
    ctx.beginPath();
    ctx.roundRect(VIEW.width - 92, 284 + 270 - fillH, 32, fillH, 8);
    ctx.fill();
    label(ctx, 'DROP', VIEW.width - 76, VIEW.height - 196, 12, '#ffffff', 'center');
    ctx.strokeStyle = PALETTE.ringNext;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(VIEW.width - 76, VIEW.height - 228, 26, 0, Math.PI * 2);
    ctx.stroke();
    label(ctx, 'STEER: DRAG', 90, VIEW.height - 170, 11, 'rgba(255,255,255,0.7)');
  }

  function drawTitle(state, best, missionIndex, missionBest) {
    ctx.fillStyle = 'rgba(8,14,24,0.34)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 8;
    label(ctx, 'SKYLINE COURIER', VIEW.width / 2, 96, 60, '#ffffff', 'center');
    ctx.shadowBlur = 0;
    label(ctx, 'Fly the bay. Thread the rings. Bring her home.', VIEW.width / 2, 130, 18, PALETTE.ringNext, 'center');
    const cardW = 300;
    const gap = 22;
    const total = cardW * 3 + gap * 2;
    const startX = VIEW.width / 2 - total / 2;
    MISSIONS.forEach((mission, i) => {
      const x = startX + i * (cardW + gap);
      const selected = i === missionIndex;
      panel(ctx, x, 152, cardW, 124, selected ? 0.92 : 0.7);
      if (selected) {
        ctx.strokeStyle = PALETTE.ringNext;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(x, 152, cardW, 124, 10);
        ctx.stroke();
      }
      label(ctx, `${i + 1} · ${mission.name.toUpperCase()}`, x + 18, 182, 17, selected ? PALETTE.ringNext : '#ffffff');
      ctx.font = '400 13px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.textAlign = 'left';
      const words = mission.blurb.split(' ');
      let line = '';
      let ly = 206;
      for (const word of words) {
        if ((line + word).length > 34) {
          ctx.fillText(line, x + 18, ly);
          ly += 18;
          line = '';
        }
        line += `${word} `;
      }
      ctx.fillText(line, x + 18, ly);
      label(ctx, `PAR ${formatTime(mission.parSeconds)}`, x + 18, 256, 12, PALETTE.instrument);
      const mb = missionBest ? missionBest[i] : 0;
      if (mb > 0) label(ctx, `BEST ${mb}`, x + cardW - 18, 256, 12, PALETTE.ringNext, 'right');
    });
    panel(ctx, VIEW.width / 2 - 330, 292, 660, 130, 0.78);
    label(ctx, 'Shift / Ctrl — throttle      Arrows / WASD / mouse — steer', VIEW.width / 2, 320, 15, '#ffffff', 'center');
    label(ctx, 'Space — drop parcel      C — cockpit view      P — pause      R — restart', VIEW.width / 2, 344, 15, '#ffffff', 'center');
    label(ctx, 'Land gently on the runway to refuel and repair. Watch the stall!', VIEW.width / 2, 368, 14, PALETTE.warn, 'center');
    label(ctx, 'Mind the sea breeze: parcels drift, and final approach gusts.', VIEW.width / 2, 390, 13, PALETTE.instrument, 'center');
    label(ctx, 'Ride the spiral thermals: rising air climbs for free — throttle back and save fuel.', VIEW.width / 2, 412, 12, PALETTE.thermal, 'center');
    label(ctx, 'v3', VIEW.width - 22, 30, 13, 'rgba(255,255,255,0.55)', 'right');
    const pulse = 0.75 + Math.sin(state.time * 3) * 0.25;
    ctx.globalAlpha = pulse;
    label(ctx, 'PRESS ENTER OR TAP TO FLY', VIEW.width / 2, 640, 24, PALETTE.ringNext, 'center');
    ctx.globalAlpha = 1;
    label(ctx, `BEST ${best}`, VIEW.width / 2, 670, 14, 'rgba(255,255,255,0.8)', 'center');
    label(ctx, 'Touch: drag to steer, right lever for throttle. Gamepad works too.', VIEW.width / 2, 696, 12, 'rgba(255,255,255,0.65)', 'center');
  }

  function drawPaused() {
    ctx.fillStyle = 'rgba(8,14,24,0.45)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    label(ctx, 'PAUSED', VIEW.width / 2, VIEW.height / 2 - 16, 44, '#ffffff', 'center');
    label(ctx, 'P to resume · R to restart · M to mute', VIEW.width / 2, VIEW.height / 2 + 24, 16, PALETTE.instrument, 'center');
  }

  function drawOver(state, best) {
    ctx.fillStyle = 'rgba(20,8,6,0.42)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    label(ctx, 'CRASHED', VIEW.width / 2, 210, 58, PALETTE.danger, 'center');
    label(ctx, state.crashCause, VIEW.width / 2, 248, 19, '#ffffff', 'center');
    panel(ctx, VIEW.width / 2 - 240, 278, 480, 150, 0.85);
    const ringsDone = state.rings.filter((r) => r.done).length;
    const delivered = state.targets.filter((t) => t.done).length;
    label(ctx, `SCORE ${state.score}    BEST ${Math.max(best, state.score)}`, VIEW.width / 2, 316, 18, PALETTE.ringNext, 'center');
    label(ctx, `Rings ${ringsDone}/${state.rings.length} · Parcels ${delivered}/${state.targets.length} · Landings ${state.landings}`, VIEW.width / 2, 348, 15, '#ffffff', 'center');
    label(ctx, `Air time ${formatTime(state.airborneTime)} · Sortie ${formatTime(state.time)}`, VIEW.width / 2, 376, 15, PALETTE.instrument, 'center');
    label(ctx, 'PRESS R OR ENTER TO FLY AGAIN', VIEW.width / 2, 486, 20, '#ffffff', 'center');
  }

  function drawComplete(state, best) {
    ctx.fillStyle = 'rgba(6,20,14,0.4)';
    ctx.fillRect(0, 0, VIEW.width, VIEW.height);
    label(ctx, 'MISSION COMPLETE', VIEW.width / 2, 210, 50, PALETTE.ringDone, 'center');
    label(ctx, MISSIONS[state.missionIndex].name, VIEW.width / 2, 246, 19, '#ffffff', 'center');
    panel(ctx, VIEW.width / 2 - 240, 276, 480, 150, 0.85);
    label(ctx, `SCORE ${state.score}    BEST ${Math.max(best, state.score)}`, VIEW.width / 2, 314, 18, PALETTE.ringNext, 'center');
    label(ctx, `Time ${formatTime(state.time)} · Par ${formatTime(MISSIONS[state.missionIndex].parSeconds)}`, VIEW.width / 2, 346, 15, '#ffffff', 'center');
    label(ctx, `Fuel left ${Math.round(state.fuel)} · Hull ${Math.round(state.hull)}% · Landings ${state.landings}`, VIEW.width / 2, 374, 15, PALETTE.instrument, 'center');
    label(ctx, 'ENTER — NEXT SORTIE · R — FLY IT AGAIN', VIEW.width / 2, 486, 19, '#ffffff', 'center');
  }

  function draw(state, ui, view, heightAt) {
    const objective = ui.objective;
    if (ui.screen === SCREEN_TITLE) {
      drawTitle(state, ui.best, ui.missionIndex, ui.missionBest);
      return;
    }
    drawCompass(state, objective);
    drawObjectiveCard(state, objective, ui.best);
    drawTape(14, 'SPEED', state.speed * KT, 'KNOTS', 10, 90,
      PLANE.stallSpeed * KT, PLANE.stallWarnSpeed * KT, (v) => String(Math.round(v)));
    const altFt = Math.max(0, state.y * FT);
    drawTape(VIEW.width - 88, 'ALT', altFt, 'FEET', 100, 900, null, null, (v) => String(Math.round(v)));
    drawObjectiveArrow(state, objective, view);
    drawApproachGuide(state);
    drawPanel(state, objective, heightAt);
    drawWarnings(state, heightAt);
    drawPopup(state);
    if (ui.usingTouch) drawTouchControls(state);
    label(ctx, ui.camera === 'cockpit' ? 'COCKPIT · C for chase' : 'CHASE · C for cockpit', VIEW.width - 16, 34, 11, 'rgba(255,255,255,0.65)', 'right');
    if (ui.screen === SCREEN_PAUSED) drawPaused();
    if (ui.screen === SCREEN_OVER) drawOver(state, ui.best);
    if (ui.screen === SCREEN_COMPLETE) drawComplete(state, ui.best);
  }

  return { draw };
}
