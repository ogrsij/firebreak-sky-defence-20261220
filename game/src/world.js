// FIREBREAK world: terrain, the living fire grid, assets and missions.
// The fire is a real cellular simulation: wind, slope, fuel and wet ground
// decide where it goes, and every drop of water changes that outcome.

export const WORLD = 6400;          // metres, square valley
export const CELL = 100;            // fire grid cell size
export const GRID = WORLD / CELL;   // 64 x 64

export function hash2(x, y) {
  let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function smoothNoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Lake in the west, runway strip in the south-east, ridge along the north.
export const LAKE = { x: 1250, y: 3300, rx: 950, ry: 1500 };
export const RUNWAY = { x: 5050, y: 1050, heading: -0.85, length: 950, width: 90 };
export const ASSETS = [
  { id: 'village', name: 'Emberford Village', x: 4300, y: 3600, r: 420, value: 40, kind: 'village' },
  { id: 'depot', name: 'Fuel Depot', x: 5250, y: 2550, r: 300, value: 30, kind: 'depot' },
  { id: 'mill', name: 'Sawmill & School', x: 3450, y: 5050, r: 340, value: 20, kind: 'mill' },
  { id: 'forest', name: 'Old Pine Forest', x: 2700, y: 2100, r: 700, value: 10, kind: 'forest' },
];

export function lakeFactor(x, y) {
  const dx = (x - LAKE.x) / LAKE.rx, dy = (y - LAKE.y) / LAKE.ry;
  return dx * dx + dy * dy;
}
export function runwayLocal(x, y) {
  // Heading vector is (sin h, cos h); across is (cos h, -sin h). This is
  // the exact inverse of the renderer's corner transform, so drawing,
  // takeoff roll and landing judgement share one axis convention.
  const dx = x - RUNWAY.x, dy = y - RUNWAY.y;
  const s = Math.sin(RUNWAY.heading), c = Math.cos(RUNWAY.heading);
  return { along: dx * s + dy * c, across: dx * c - dy * s };
}

export function terrainHeight(x, y) {
  const lf = lakeFactor(x, y);
  let h = 60 + smoothNoise(x / 1500, y / 1500) * 260 + smoothNoise(x / 520, y / 520) * 90;
  h += Math.max(0, (y - 4300) / 2100) ** 2 * 620;           // northern ridge
  h += Math.max(0, (x - 5400) / 1000) ** 2 * 300;           // eastern shoulder
  h += Math.max(0, (900 - x) / 900) ** 2 * 240;             // western hills
  const rl = runwayLocal(x, y);
  const flat = Math.max(0, 1 - Math.max(Math.abs(rl.along) / 1700, Math.abs(rl.across) / 340));
  h = h * (1 - flat) + 74 * flat;                           // airfield bench
  for (const a of ASSETS) {
    if (a.kind === 'forest') continue;
    const d = Math.hypot(x - a.x, y - a.y);
    const f = Math.max(0, 1 - d / (a.r * 1.7));
    h = h * (1 - f * 0.75) + (95 + a.x / 90) * f * 0.75;    // settled ground
  }
  // Lake basin carved with a long smooth ramp: no cliff at the shoreline.
  if (lf < 3.4) {
    const bed = -8 + Math.min(1, lf) * 12;                  // -8 centre -> 4 shore
    const t = clamp01((lf - 0.8) / 2.6);
    const s = t * t * (3 - 2 * t);
    h = bed * (1 - s) + Math.max(h, 14) * s;
  }
  return h;
}

export function groundKind(x, y) {
  if (lakeFactor(x, y) < 1) return 'water';
  const rl = runwayLocal(x, y);
  if (Math.abs(rl.along) < RUNWAY.length / 2 && Math.abs(rl.across) < RUNWAY.width / 2) return 'runway';
  for (const a of ASSETS) if (Math.hypot(x - a.x, y - a.y) < a.r * 0.72 && a.kind !== 'forest') return 'settled';
  const h = terrainHeight(x, y);
  if (h > 620) return 'rock';
  if (h > 500) return 'alpine';
  return 'forest';
}

// ---- missions -------------------------------------------------------------
export const MISSIONS = [
  { name: 'First Smoke', sub: 'A campfire escaped west of Emberford', wind: 4, windDir: 0.9,
    ignitions: [[3050, 3300]], time: 420, fuel: 100, tank: 100, gusts: 0.2, dusk: 0.25,
    brief: 'Scoop from the lake, douse the front, keep Emberford clear.' },
  { name: 'Crosswind Line', sub: 'The ridge wind is pushing fire at the sawmill', wind: 8, windDir: 2.2,
    ignitions: [[2850, 4550], [3150, 4750]], time: 480, fuel: 100, tank: 100, gusts: 0.5, dusk: 0.4,
    brief: 'Two heads of fire. Cut a wet line ahead of the mill.' },
  { name: 'Depot Defence', sub: 'Sparks are drifting toward the fuel depot', wind: 7, windDir: -0.4,
    ignitions: [[4500, 2350]], time: 480, fuel: 92, tank: 100, gusts: 0.6, dusk: 0.55,
    brief: 'If the depot burns, the valley loses its fuel. Hold the east flank.' },
  { name: 'Two Valleys', sub: 'Lightning started fires north and south', wind: 9, windDir: 1.5,
    ignitions: [[2500, 1750], [3600, 4700]], time: 540, fuel: 100, tank: 100, gusts: 0.8, dusk: 0.65,
    brief: 'You cannot be everywhere. Choose what to save first.' },
  { name: 'The Long Afternoon', sub: 'Dry pine, rising wind, one long front', wind: 11, windDir: 0.4,
    ignitions: [[2300, 2600], [2650, 2950], [2400, 3350]], time: 600, fuel: 100, tank: 100, gusts: 1, dusk: 0.8,
    brief: 'A wall of fire walking east. Slow it, split it, drown the head.' },
  { name: 'FIREBREAK', sub: 'Everything burns toward Emberford at dusk', wind: 13, windDir: 1.1,
    ignitions: [[2600, 3000], [3000, 3900], [3950, 4700], [4550, 2200]], time: 660, fuel: 100, tank: 100, gusts: 1.3, dusk: 1,
    brief: 'The sky is our last line of defence. Hold the town.' },
];

// ---- fire grid ------------------------------------------------------------
// state: 0 fuel, 1 burning, 2 burned, 3 soaked (resists ignition), 4 bare/water
export class FireGrid {
  constructor(mission, seed = 7) {
    this.cells = new Uint8Array(GRID * GRID);
    this.heat = new Float32Array(GRID * GRID);
    this.wet = new Float32Array(GRID * GRID);
    this.fuel = new Float32Array(GRID * GRID);
    this.wind = mission.wind; this.windDir = mission.windDir;
    this.burnedHa = 0; this.drops = 0; this.waterUsed = 0; this.extinguished = 0;
    this.tickCount = 0;
    for (let gy = 0; gy < GRID; gy++) for (let gx = 0; gx < GRID; gx++) {
      const x = gx * CELL + 50, y = gy * CELL + 50, i = gy * GRID + gx;
      const kind = groundKind(x, y);
      if (kind === 'water' || kind === 'runway') { this.cells[i] = 4; this.fuel[i] = 0; }
      else if (kind === 'rock') { this.cells[i] = 4; this.fuel[i] = 0.1; }
      else {
        this.fuel[i] = (kind === 'settled' ? 0.45 : kind === 'alpine' ? 0.55 : 1) *
          (0.7 + hash2(gx * 3 + seed, gy * 5) * 0.6);
      }
    }
    for (const [x, y] of mission.ignitions) this.igniteAt(x, y, 2);
  }
  idx(x, y) {
    const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
    if (gx < 0 || gy < 0 || gx >= GRID || gy >= GRID) return -1;
    return gy * GRID + gx;
  }
  igniteAt(x, y, radius = 1) {
    const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
    for (let j = -radius; j <= radius; j++) for (let i = -radius; i <= radius; i++) {
      if (i * i + j * j > radius * radius + 1) continue;
      const cx = gx + i, cy = gy + j;
      if (cx < 0 || cy < 0 || cx >= GRID || cy >= GRID) continue;
      const k = cy * GRID + cx;
      if (this.cells[k] === 0 && this.fuel[k] > 0.15) { this.cells[k] = 1; this.heat[k] = 0.7; }
    }
  }
  burningCount() { let n = 0; for (const c of this.cells) if (c === 1) n++; return n; }
  // One simulation step (called twice a second of game time).
  tick(rand) {
    this.tickCount++;
    const wx = Math.sin(this.windDir), wy = Math.cos(this.windDir);
    const next = [];
    for (let gy = 0; gy < GRID; gy++) for (let gx = 0; gx < GRID; gx++) {
      const i = gy * GRID + gx;
      if (this.wet[i] > 0) {
        this.wet[i] = Math.max(0, this.wet[i] - 0.012);
        if (this.cells[i] === 3 && this.wet[i] <= 0) this.cells[i] = 0;
      }
      if (this.cells[i] !== 1) continue;
      // Heat saturates: a mature front is fiercer than a new ignition,
      // but a full tank must still be able to kill cells after the
      // minutes it takes to take off, scoop and reach the fire.
      this.heat[i] = Math.min(1.85, this.heat[i] + 0.16);
      this.fuel[i] -= 0.008 * (0.7 + this.heat[i] * 0.3);
      if (this.fuel[i] <= 0) { this.cells[i] = 2; this.burnedHa += 1; continue; }
      const hHere = terrainHeight(gx * CELL + 50, gy * CELL + 50);
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        if (!j && !k) continue;
        const nx = gx + k, ny = gy + j;
        if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue;
        const n = ny * GRID + nx;
        if (this.cells[n] !== 0 && this.cells[n] !== 3) continue;
        const len = Math.hypot(k, j);
        const align = (k * wx + j * wy) / len;                    // downwind spreads fast
        const slope = (terrainHeight(nx * CELL + 50, ny * CELL + 50) - hHere) / 160;
        let p = 0.0016 * this.heat[i] * this.fuel[n];
        p *= 1 + align * (0.55 + this.wind * 0.16);               // wind drive
        p *= 1 + Math.max(-0.4, Math.min(0.9, slope));            // fire runs uphill
        if (this.cells[n] === 3) p *= Math.max(0.02, 0.35 - this.wet[n] * 0.3);
        if (rand() < p) next.push(n);
      }
    }
    for (const n of next) if (this.cells[n] === 0 || this.cells[n] === 3) {
      this.cells[n] = 1; this.heat[n] = 0.45;
    }
  }
  // A water drop landing at (x,y): strength falls with altitude and speed,
  // handled by the caller. Soaks ground and kills burning cells it covers.
  dropWater(x, y, radius, strength, amount = strength) {
    this.drops++; this.waterUsed += amount;   // actual tank units released
    let killed = 0, cooled = 0, heatRemoved = 0;
    const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
    const r = Math.ceil(radius / CELL);
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const cx = gx + i, cy = gy + j;
      if (cx < 0 || cy < 0 || cx >= GRID || cy >= GRID) continue;
      const d = Math.hypot(cx * CELL + 50 - x, cy * CELL + 50 - y);
      if (d > radius) continue;
      const k = cy * GRID + cx;
      const dose = strength * (1 - d / (radius * 1.25));
      if (this.cells[k] === 1) {
        const before = this.heat[k];
        this.heat[k] -= dose * 2.05;
        heatRemoved += Math.max(0, before - Math.max(0, this.heat[k]));
        if (this.heat[k] <= 0.12) {
          this.cells[k] = 3; this.wet[k] = Math.min(1.4, 0.6 + dose); killed++;
        } else if (dose > 0.08) cooled++;
      } else if (this.cells[k] === 0) {
        this.cells[k] = 3; this.wet[k] = Math.min(1.4, this.wet[k] + dose * 0.9);
      }
    }
    this.extinguished += killed;
    // Callers distinguish a clean miss from a hit that only weakened
    // the front (cooled cells / heat removed) in their feedback.
    this.lastDrop = { killed, cooled, heatRemoved };
    return killed;
  }
  assetState(asset) {
    let total = 0, burned = 0, burning = 0;
    const gx = Math.floor(asset.x / CELL), gy = Math.floor(asset.y / CELL);
    const r = Math.ceil(asset.r / CELL);
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const cx = gx + i, cy = gy + j;
      if (cx < 0 || cy < 0 || cx >= GRID || cy >= GRID) continue;
      if (Math.hypot(cx * CELL + 50 - asset.x, cy * CELL + 50 - asset.y) > asset.r) continue;
      const c = this.cells[cy * GRID + cx];
      if (c === 4) continue;
      total++; if (c === 2) burned++; if (c === 1) burning++;
    }
    return { total, burned, burning, savedPct: total ? Math.round(100 * (1 - burned / total)) : 100 };
  }
  protectedHa() {
    let n = 0;
    for (let i = 0; i < this.cells.length; i++)
      if (this.cells[i] === 0 || this.cells[i] === 3) n++;
    return n;
  }
}
