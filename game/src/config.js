// Skyline Courier v4 — tuning table. Every number the simulation, renderer and HUD
// agree on lives here. Distances are metres, speeds metres per second inside the
// simulation; the HUD converts to knots and feet. Headings are radians clockwise
// from north (+z), east is +x.

export const VIEW = { width: 1280, height: 800 };
export const STEP = 1 / 60;

export const WORLD = {
  ceiling: 640,
  fogNear: 700,
  fogFar: 4200,
  softBoundary: 3800,
  runway: { x: -260, z: -420, heading: 0, length: 420, width: 26 }, // strip runs north
  lighthouse: { x: 1180, z: 640 },
  village: { x: -520, z: -640 },
};

// A friendly taildragger: forgiving at cruise, honest about the stall.
export const PLANE = {
  stallSpeed: 21,
  stallWarnSpeed: 25,
  cruiseSpeed: 47,
  maxSpeed: 82,
  minSpeed: 10,
  thrustAccel: 15,
  dragQuad: 0.0046,
  pitchRate: 1.05,
  rollRate: 2.9,
  maxPitch: 0.66,
  maxRoll: 1.22,
  fuelCapacity: 100,
  fuelBurnIdle: 0.09,
  fuelBurnFull: 0.8,
  lowFuelAt: 18,
};

export const LANDING = {
  butterSink: 1.5,
  gentleSink: 2.8,
  hardSink: 5.4,
  maxTouchSpeed: 36,
  maxBankDeg: 14,
  refuelRate: 16,
  repairRate: 10,
};

export const WIND = { speed: 3.4, heading: 2.3 }; // from the south-west, m/s

export const SCORING = {
  ring: 100,
  threaded: 200,
  streakStep: 50,
  parcelBullseye: 300,
  parcelHit: 150,
  checkpoint: 80,
  landingButter: 250,
  landingGentle: 150,
  landingHard: 60,
  parSecondBonus: 4,
  fuelBonus: 1,
};

export const MISSIONS = [
  {
    id: 'rings', name: 'RING RUN', par: 150,
    brief: 'Thread 8 sky rings over the bay.',
    detail: 'Centre hits pay THREADED. Streaks pay more.',
    start: { x: -260, y: 150, z: -900, heading: 0, speed: 47 },
  },
  {
    id: 'parcels', name: 'PARCEL DROP', par: 210,
    brief: 'Drop 3 parcels onto the marked fields.',
    detail: 'Space releases. Lead upwind: chutes drift.',
    start: { x: -1000, y: 190, z: -900, heading: 1.05, speed: 47 },
  },
  {
    id: 'coast', name: 'COAST TOUR', par: 240,
    brief: 'Fly the low coast checkpoints.',
    detail: 'Six gates around the island, then land back home.',
    start: { x: -260, y: 120, z: -900, heading: 0, speed: 47 },
  },
];

// Golden-hour palette: deep blue zenith, teal band, warm horizon, sun west-north-west.
export const PALETTE = {
  skyTop: '#274a7d', skyMid: '#5d94c9', skyLow: '#c9a06a', horizon: '#f2b26b',
  fog: '#e8b07e',
  seaDeep: '#1d5f7a', seaShallow: '#3f9db4', seaGlitter: '#ffd98a',
  sand: '#ecd9a8', grassLow: '#79b356', grassHigh: '#4e8a3e', dry: '#c2b06a',
  rock: '#8a7a68', rockDark: '#6b5d4f', snow: '#f4f7fa',
  ringGold: '#ffd94d', ringNext: '#ffe98a', ringDim: '#57d8c8',
  panel: 'rgba(10,18,30,0.82)', panelEdge: 'rgba(255,255,255,0.22)',
  ink: '#f4f1e6', dim: '#b9c6d4', good: '#6fe89a', warn: '#ffb84d', bad: '#ff6b5e',
  accent: '#ffd94d', teal: '#5ee8d2',
};

export const SUN = { azimuth: -0.18, elevation: 0.14 }; // radians, north-north-west, low golden sun

export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function wrapAngle(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
export function knots(ms) { return ms * 1.94384; }
export function feet(m) { return m * 3.28084; }
