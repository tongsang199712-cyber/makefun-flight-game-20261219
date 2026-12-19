// Pilot controls: keyboard, mouse steering, touch and gamepad. read() returns one
// frame of intent — pitch and roll in -1..1, a throttle nudge or an absolute throttle
// set by the on-screen lever, plus one-shot actions (confirm, pause, restart, camera,
// mission pick). Stick inputs are smoothed toward their targets so a tapped key
// eases in like a real control column instead of snapping.
export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_RESTART = 4;
export const ACTION_CAMERA = 8;
export const ACTION_MISSION = 16;

const STICK_SMOOTHING = 14; // per-second approach rate toward the stick target
const MOUSE_DEADZONE = 0.06; // hands-off centre band so the plane flies straight

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function withDeadzone(v, zone) {
  if (Math.abs(v) < zone) return 0;
  return (v - Math.sign(v) * zone) / (1 - zone);
}

export function createInput(canvas) {
  const keys = new Set();
  const pointer = { active: false, x: 0, y: 0, id: null };
  const touch = { steerId: null, steerX: 0, steerY: 0, throttle: null, dropQueued: false };
  const stick = { pitch: 0, roll: 0 }; // smoothed output state
  let actions = 0;
  let missionPick = 0;
  let lastReadAt = performance.now();

  function onKeyDown(event) {
    const key = event.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
    if (event.repeat) return;
    keys.add(key);
    if (key === 'enter') actions |= ACTION_CONFIRM;
    if (key === 'p' || key === 'escape') actions |= ACTION_PAUSE;
    if (key === 'r') actions |= ACTION_RESTART;
    if (key === 'c') actions |= ACTION_CAMERA;
    if (key === '1' || key === '2' || key === '3') {
      missionPick = Number(key) - 1;
      actions |= ACTION_MISSION;
    }
  }
  function onKeyUp(event) {
    keys.delete(event.key.toLowerCase());
  }
  // If the window loses focus mid-keypress the keyup never arrives; clear the set
  // so the aeroplane does not fly itself into the sea while the pilot alt-tabs.
  function onBlur() {
    keys.clear();
    pointer.active = false;
    touch.steerId = null;
  }
  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width * 2 - 1,
      y: (event.clientY - rect.top) / rect.height * 2 - 1,
    };
  }
  function onPointerDown(event) {
    const point = canvasPoint(event);
    if (event.pointerType === 'touch') {
      if (point.x > 0.62 && point.y > 0.25) {
        touch.throttle = clamp(1 - (point.y - 0.25) / 1.5, 0, 1);
      } else if (point.x > 0.3 && point.y > 0.72) {
        touch.dropQueued = true;
      } else {
        touch.steerId = event.pointerId;
        touch.steerX = point.x;
        touch.steerY = point.y;
      }
    } else {
      pointer.active = true;
      pointer.id = event.pointerId;
      pointer.x = point.x;
      pointer.y = point.y;
    }
    actions |= ACTION_CONFIRM;
  }
  function onPointerMove(event) {
    const point = canvasPoint(event);
    if (event.pointerType === 'touch') {
      if (event.pointerId === touch.steerId) {
        touch.steerX = point.x;
        touch.steerY = point.y;
      } else if (point.x > 0.62 && point.y > 0.25) {
        touch.throttle = clamp(1 - (point.y - 0.25) / 1.5, 0, 1);
      }
    } else if (pointer.active && event.pointerId === pointer.id) {
      pointer.x = point.x;
      pointer.y = point.y;
    } else if (event.pointerType === 'mouse') {
      pointer.x = point.x;
      pointer.y = point.y;
      pointer.active = true;
    }
  }
  function onPointerUp(event) {
    if (event.pointerId === touch.steerId) touch.steerId = null;
    if (event.pointerId === pointer.id) pointer.active = false;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  // Gamepad: left stick steers, triggers work the throttle, A confirms, B drops.
  // Polled inside read() so it needs no event plumbing of its own.
  function readGamepad(target) {
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const rollAxis = withDeadzone(pad.axes[0] ?? 0, 0.14);
      const pitchAxis = withDeadzone(pad.axes[1] ?? 0, 0.14);
      if (rollAxis !== 0 || pitchAxis !== 0) {
        target.roll = clamp(rollAxis * 1.25, -1, 1);
        target.pitch = clamp(-pitchAxis * 1.25, -1, 1);
        target.fromPad = true;
      }
      const up = pad.buttons[7]?.value ?? 0; // right trigger
      const down = pad.buttons[6]?.value ?? 0; // left trigger
      if (up > 0.05 || down > 0.05) target.throttleDelta += (up - down) * 0.9;
      if (pad.buttons[0]?.pressed) actions |= ACTION_CONFIRM;
      if (pad.buttons[1]?.pressed) target.drop = true;
      if (pad.buttons[9]?.pressed) actions |= ACTION_PAUSE;
      break;
    }
  }

  function read() {
    const now = performance.now();
    const dt = clamp((now - lastReadAt) / 1000, 0, 0.1);
    lastReadAt = now;
    const target = { pitch: 0, roll: 0, throttleDelta: 0, drop: false, fromPad: false };
    if (keys.has('arrowup') || keys.has('w')) target.pitch += 1;
    if (keys.has('arrowdown') || keys.has('s')) target.pitch -= 1;
    if (keys.has('arrowleft') || keys.has('a')) target.roll -= 1;
    if (keys.has('arrowright') || keys.has('d')) target.roll += 1;
    if (target.pitch === 0 && target.roll === 0 && pointer.active) {
      target.roll = clamp(withDeadzone(pointer.x, MOUSE_DEADZONE) * 1.5, -1, 1);
      target.pitch = clamp(withDeadzone(-pointer.y, MOUSE_DEADZONE) * 1.4, -1, 1);
    }
    if (touch.steerId !== null) {
      target.roll = clamp(touch.steerX * 1.8, -1, 1);
      target.pitch = clamp(-touch.steerY * 1.6, -1, 1);
    }
    readGamepad(target);
    // Ease the stick toward its target; full deflection still arrives in a blink,
    // but a one-frame key tap no longer kicks the nose.
    const k = 1 - Math.exp(-STICK_SMOOTHING * dt);
    stick.pitch += (target.pitch - stick.pitch) * k;
    stick.roll += (target.roll - stick.roll) * k;
    if (Math.abs(stick.pitch) < 0.004) stick.pitch = 0;
    if (Math.abs(stick.roll) < 0.004) stick.roll = 0;
    let throttleDelta = target.throttleDelta;
    if (keys.has('shift')) throttleDelta += 0.85;
    if (keys.has('control')) throttleDelta -= 0.85;
    if (keys.has('pageup')) throttleDelta += 0.85;
    if (keys.has('pagedown')) throttleDelta -= 0.85;
    const drop = keys.has(' ') || touch.dropQueued || target.drop;
    touch.dropQueued = false;
    const frame = {
      pitch: stick.pitch,
      roll: stick.roll,
      throttleDelta,
      throttleSet: touch.throttle,
      drop,
      actions,
      missionPick,
      usingTouch: touch.steerId !== null || touch.throttle !== null,
    };
    actions = 0;
    return frame;
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
  }

  return { read, dispose };
}
