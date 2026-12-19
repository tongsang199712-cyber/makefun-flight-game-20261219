// Pilot controls: keyboard, mouse steering and touch. read() returns one frame of
// intent: pitch and roll in -1..1, a throttle nudge or an absolute throttle set by
// the on-screen lever, plus one-shot actions (drop, pause, restart, camera, confirm).
export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_RESTART = 4;
export const ACTION_CAMERA = 8;
export const ACTION_MISSION = 16;

export function createInput(canvas) {
  const keys = new Set();
  const pointer = { active: false, x: 0, y: 0, id: null };
  const touch = { steerId: null, steerX: 0, steerY: 0, throttle: null, dropQueued: false };
  let actions = 0;
  let missionPick = 0;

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
        touch.throttle = Math.max(0, Math.min(1, 1 - (point.y - 0.25) / 1.5));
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
        touch.throttle = Math.max(0, Math.min(1, 1 - (point.y - 0.25) / 1.5));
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
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  function read() {
    let pitch = 0;
    let roll = 0;
    if (keys.has('arrowup') || keys.has('w')) pitch += 1;
    if (keys.has('arrowdown') || keys.has('s')) pitch -= 1;
    if (keys.has('arrowleft') || keys.has('a')) roll -= 1;
    if (keys.has('arrowright') || keys.has('d')) roll += 1;
    if (pitch === 0 && roll === 0 && pointer.active) {
      roll = Math.max(-1, Math.min(1, pointer.x * 1.5));
      pitch = Math.max(-1, Math.min(1, -pointer.y * 1.4));
    }
    if (touch.steerId !== null) {
      roll = Math.max(-1, Math.min(1, touch.steerX * 1.8));
      pitch = Math.max(-1, Math.min(1, -touch.steerY * 1.6));
    }
    let throttleDelta = 0;
    if (keys.has('shift')) throttleDelta += 0.85;
    if (keys.has('control')) throttleDelta -= 0.85;
    if (keys.has('pageup')) throttleDelta += 0.85;
    if (keys.has('pagedown')) throttleDelta -= 0.85;
    const drop = keys.has(' ') || touch.dropQueued;
    touch.dropQueued = false;
    const frame = {
      pitch, roll, throttleDelta,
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
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
  }

  return { read, dispose };
}
