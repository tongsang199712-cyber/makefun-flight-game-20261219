// Skyline Courier: every number the game tunes by, in one place. Distances are metres,
// speeds metres per second inside the simulation; the HUD converts to knots and feet.
export const VIEW = { width: 1280, height: 800 };
export const STEP = 1 / 60;
export const GRAVITY = 9.81;
export const SEA_LEVEL = 0;
export const WORLD = { size: 9000, ceiling: 620, fogNear: 900, fogFar: 5200 };
export const PLANE = {
  stallSpeed: 21,
  cruiseSpeed: 46,
  maxSpeed: 78,
  minSpeed: 12,
  thrustAccel: 13.5,
  dragQuad: 0.0021,
  pitchRate: 0.85,
  rollRate: 2.4,
  maxPitch: 0.62,
  maxRoll: 1.15,
  gearHeight: 1.6,
  fuelCapacity: 100,
  fuelBurnIdle: 0.10,
  fuelBurnFull: 0.85,
};
export const LANDING = {
  gentleSink: 2.6,
  hardSink: 5.2,
  maxTouchSpeed: 34,
  maxBankDeg: 12,
  refuelRate: 14,
  repairRate: 9,
};
export const RING = { radius: 16, threadRadius: 8, score: 100, threadScore: 175, pillarHeight: 260 };
export const PARCEL = { gravity: 6.5, drag: 0.55, chuteDrag: 2.6, bullseye: 14, good: 38, ok: 85 };
export const BEST_KEY = 'skyline-courier-best';
export const MISSIONS = [
  {
    id: 'rings',
    name: 'Ring Run',
    blurb: 'Thread 8 sky rings over the bay. Centre hits pay extra.',
    kind: 'rings',
    count: 8,
    parSeconds: 150,
  },
  {
    id: 'parcels',
    name: 'Parcel Drop',
    blurb: 'Drop 3 parcels onto the marked fields. Space releases.',
    kind: 'parcels',
    count: 3,
    parSeconds: 210,
  },
  {
    id: 'tour',
    name: 'Coast Tour',
    blurb: 'Fly the coast checkpoints low, then land back home.',
    kind: 'tour',
    count: 6,
    parSeconds: 240,
  },
];
export const PALETTE = {
  skyTop: '#2b5ea7',
  skyMid: '#7fb2dd',
  skyLow: '#f6c98b',
  horizon: '#f9dcb2',
  sun: '#fff3c4',
  waterDeep: '#1d5f7a',
  waterShallow: '#3f9db8',
  sand: '#e8d29a',
  grassLow: '#69a854',
  grassHigh: '#4c8a44',
  forest: '#2f6b3a',
  rock: '#8a7f72',
  snow: '#f4f7f5',
  runway: '#3c4148',
  panel: '#10151d',
  instrument: '#7df0d4',
  instrumentDim: '#2b7a6b',
  warn: '#ffb347',
  danger: '#ff6b5e',
  ringNext: '#ffd94d',
  ringDone: '#5ee08a',
  ringWait: '#9fd8ff',
};
