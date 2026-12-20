// Controls: keyboard (arrows/WASD steer, Shift/Ctrl throttle), mouse steering,
// touch drag with a throttle lever, and gamepad. One input object the world reads.

export function createInput(canvas) {
  const input = {
    pitch: 0, roll: 0, throttleDelta: 0, throttleSet: null,
    keys: new Set(), mouseActive: false, mouseX: 0.5, mouseY: 0.5,
    touchSteer: null, touchThrottle: null, touchMode: false,
    pressed: new Set(),
  };
  const press = (code) => input.pressed.add(code);

  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    if (!e.repeat) press(e.code);
    input.keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => input.keys.delete(e.code));

  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    input.mouseX = (e.clientX - r.left) / r.width;
    input.mouseY = (e.clientY - r.top) / r.height;
    input.mouseActive = true;
  });
  canvas.addEventListener('mouseleave', () => { input.mouseActive = false; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    input.wheelDelta = (input.wheelDelta || 0) + (e.deltaY < 0 ? 0.08 : -0.08);
  }, { passive: false });
  canvas.addEventListener('mousedown', () => press('MouseDown'));

  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    input.touchMode = true;
    press('TouchTap');
    for (const t of e.changedTouches) {
      const r = canvas.getBoundingClientRect();
      const x = (t.clientX - r.left) / r.width, y = (t.clientY - r.top) / r.height;
      if (x > 0.82) input.touchThrottle = { id: t.identifier, y };
      else input.touchSteer = { id: t.identifier, x, y, sx: x, sy: y };
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const r = canvas.getBoundingClientRect();
      const x = (t.clientX - r.left) / r.width, y = (t.clientY - r.top) / r.height;
      if (input.touchSteer && t.identifier === input.touchSteer.id) { input.touchSteer.x = x; input.touchSteer.y = y; }
      if (input.touchThrottle && t.identifier === input.touchThrottle.id) input.touchThrottle.y = y;
    }
  }, { passive: false });
  const endTouch = (e) => {
    for (const t of e.changedTouches) {
      if (input.touchSteer && t.identifier === input.touchSteer.id) input.touchSteer = null;
      if (input.touchThrottle && t.identifier === input.touchThrottle.id) input.touchThrottle = null;
    }
  };
  canvas.addEventListener('touchend', endTouch);
  canvas.addEventListener('touchcancel', endTouch);
  return input;
}

export function pollInput(input) {
  const k = input.keys;
  let pitch = 0, roll = 0, throttleDelta = 0;
  if (k.has('ArrowUp') || k.has('KeyW')) pitch += 1;
  if (k.has('ArrowDown') || k.has('KeyS')) pitch -= 1;
  if (k.has('ArrowRight') || k.has('KeyD')) roll += 1;
  if (k.has('ArrowLeft') || k.has('KeyA')) roll -= 1;
  if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('PageUp')) throttleDelta += 1;
  if (k.has('ControlLeft') || k.has('ControlRight') || k.has('PageDown')) throttleDelta -= 1;

  if (input.mouseActive && pitch === 0 && roll === 0) {
    roll = Math.max(-1, Math.min(1, (input.mouseX - 0.5) * 2.6));
    pitch = Math.max(-1, Math.min(1, (0.5 - input.mouseY) * 2.6));
  }
  if (input.touchSteer) {
    roll = Math.max(-1, Math.min(1, (input.touchSteer.x - input.touchSteer.sx) * 4.2));
    pitch = Math.max(-1, Math.min(1, (input.touchSteer.sy - input.touchSteer.y) * 4.2));
  }
  input.throttleSet = null;
  if (input.touchThrottle) {
    input.throttleSet = Math.max(0, Math.min(1, 1 - (input.touchThrottle.y - 0.35) / 0.45));
  }
  if (input.wheelDelta) {
    throttleDelta += input.wheelDelta * 8;
    input.wheelDelta = 0;
  }

  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const pad of pads) {
    if (!pad) continue;
    const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
    if (Math.abs(ax) > 0.12) roll = ax;
    if (Math.abs(ay) > 0.12) pitch = -ay;
    const rt = pad.buttons[7]?.value || 0, lt = pad.buttons[6]?.value || 0;
    if (rt > 0.05 || lt > 0.05) input.throttleSet = Math.max(0, Math.min(1, 0.5 + rt * 0.5 - lt * 0.5));
    if (pad.buttons[1]?.pressed) input.pressed.add('GamepadB');
    if (pad.buttons[9]?.pressed) input.pressed.add('GamepadStart');
  }

  input.pitch = pitch;
  input.roll = roll;
  input.throttleDelta = throttleDelta;
  const pressed = new Set(input.pressed);
  input.pressed.clear();
  return pressed;
}
