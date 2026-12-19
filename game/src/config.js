// Skyline Courier tuning table. Every number the simulation, renderer and HUD agree on
// lives here, so balance changes never mean hunting through three files. Distances are
// metres and speeds metres per second inside the simulation; the HUD converts to knots
// and feet for the pilot. Angles are radians, headings measured clockwise from north.

export const VIEW = { width: 1280, height: 800, focal: 640 };
export const STEP = 1 / 60; // fixed physics step; rendering interpolates by frame rate
export const GRAVITY = 9.81;
export const SEA_LEVEL = 0;

// The playfield: a 9 km square of sea with one island in the middle. The ceiling is
// a soft lid — the aeroplane levels off there rather than hitting a wall.
export const WORLD = {
  size: 9000,
  ceiling: 620,
  fogNear: 900, // distance haze starts here...
  fogFar: 5200, // ...and is full golden-hour haze by here
  softBoundary: 4200, // beyond this the wind gently turns you home (see world.js)
};

// One light aeroplane, tuned to feel like a friendly taildragger: forgiving at cruise,
// honest about the stall, and thirsty enough that fuel is a real decision.
export const PLANE = {
  stallSpeed: 21, // ~41 kt: below this the wing lets go
  stallWarnSpeed: 24.5, // buffet and the horn start a little before the break
  cruiseSpeed: 46,
  maxSpeed: 78,
  minSpeed: 12,
  thrustAccel: 13.5,
  dragQuad: 0.0021,
  idleDragBonus: 0.0012, // a windmilling prop at idle brakes like a speed brake
  pitchRate: 0.85,
  rollRate: 2.4,
  maxPitch: 0.62,
  maxRoll: 1.15,
  gearHeight: 1.6,
  fuelCapacity: 100,
  fuelBurnIdle: 0.10,
  fuelBurnFull: 0.85,
  lowFuelAt: 18, // HUD warning threshold, also the "land soon" decision point
};

// Landing envelope. Touch down inside it and the strip pays out; stray outside and
// the airframe keeps the receipt. Sink rates are metres per second at contact.
export const LANDING = {
  butterSink: 1.4, // a greaser: full marks, crowd goes mild
  gentleSink: 2.6,
  hardSink: 5.2,
  maxTouchSpeed: 34,
  maxBankDeg: 12,
  refuelRate: 14, // parked on the strip, tanks fill and panels get patched
  repairRate: 9,
};

// A sea breeze off the bay. The wind veers slowly through the sortie and gusts near
// the coast, so final approach is never quite the same twice. Parcels drift with it.
export const WIND = {
  baseSpeed: 3.2, // m/s, about 6 kt
  baseHeading: 2.35, // blowing from the south-west, across the strip
  veerRate: 0.011, // radians per second of slow direction wander
  gustAmplitude: 1.6,
  gustPeriod: 17, // seconds per gust cycle
  coastalBoost: 0.5, // extra turbulence factor below 60 m over land
};

export const RING = {
  radius: 16,
  threadRadius: 8, // cross inside this and it counts as threaded, not just flown
  score: 100,
  threadScore: 175,
  streakBonus: 25, // per consecutive threaded ring, capped by streakCap
  streakCap: 4,
  pillarHeight: 260, // the light pillar under the next ring, visible across the bay
};

// Thermals: columns of rising air over sun-warmed ground. Ride one and the
// island itself lifts you — throttle back, save fuel, climb for free. The
// spiral columns are drawn in the world and marked on the radar, so finding
// lift is a navigation decision, not luck.
export const THERMAL = {
  count: 6, // columns per sortie, seeded along the course and the bay
  radius: 135, // metres of usable lift around the core
  strength: 5.6, // peak climb rate at the core, m/s
  top: 430, // lift fades out by this altitude
  announceAt: 1.1, // lift (m/s) that triggers the THERMAL callout
  announceCooldown: 9, // seconds between callouts, so circling stays quiet
};

export const PARCEL = {
  gravity: 6.5, // parcels fall slower than physics: the chute is generous
  drag: 0.55,
  chuteDrag: 2.6,
  terminalSink: 8.5,
  bullseye: 14,
  good: 38,
  ok: 85,
  maxDrops: 6, // three deliveries needed, six parcels carried: two misses forgiven
};

// Score table, kept together so the debrief and the popups always agree.
export const SCORING = {
  landingButter: 200,
  landingSmooth: 150,
  landingFirm: 60,
  landingGrass: 40,
  landingRoughField: 25,
  parcelBullseye: 300,
  parcelGood: 180,
  parcelOk: 90,
  missionComplete: 250,
  parBonusPerSecond: 2, // finishing under par pays by the second
  fuelBonusPerUnit: 1, // and unburned fuel is worth a point a unit
};

export const BEST_KEY = 'skyline-courier-best';
export const BEST_MISSION_KEY = 'skyline-courier-best-mission';

export const MISSIONS = [
  {
    id: 'rings',
    name: 'Ring Run',
    blurb: 'Thread 8 sky rings over the bay. Centre hits pay extra, streaks pay more.',
    kind: 'rings',
    count: 8,
    parSeconds: 150,
  },
  {
    id: 'parcels',
    name: 'Parcel Drop',
    blurb: 'Drop 3 parcels onto the marked fields. Space releases; mind the drift.',
    kind: 'parcels',
    count: 3,
    parSeconds: 210,
  },
  {
    id: 'tour',
    name: 'Coast Tour',
    blurb: 'Fly the coast checkpoints low, then land back home on the strip.',
    kind: 'tour',
    count: 6,
    parSeconds: 240,
  },
];

// Golden hour over a teal bay. One palette for sky, sea, island and instruments so
// the whole frame reads as a single late-afternoon moment.
export const PALETTE = {
  skyTop: '#274e8f',
  skyMid: '#7ea8d8',
  skyLow: '#f2b47e',
  horizon: '#f9d9a8',
  sun: '#fff3c4',
  sunGlitter: '#ffe9b0', // the specular path the low sun lays on the water
  waterDeep: '#1d5f7a',
  waterShallow: '#3f9db8',
  waterLagoon: '#57c4b8',
  foam: '#fdf6e3',
  sand: '#e8d29a',
  grassLow: '#69a854',
  grassDry: '#b5a55e', // sun-cured patches that break up the lowland green
  grassHigh: '#4c8a44',
  forest: '#2f6b3a',
  rock: '#8a7f72',
  cliff: '#77665a', // steep faces the low sun cannot reach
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
  target: '#ff8a5c',
  thermal: '#8ff5e2', // rising-air spirals and their radar marks
  planeRed: '#d94f3d',
  planeCream: '#f2ede2',
};
