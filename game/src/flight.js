// FIREBREAK flight model: throttle, pitch, roll, yaw, stall, wind drift,
// turbulence over the fire, lake scooping, water drops and landing judgement.
import { terrainHeight, lakeFactor, runwayLocal, RUNWAY } from './world.js';

export class Aircraft {
  constructor(mission, upgrades = {}) {
    // Start on the runway, lined up into the strip heading.
    const back = -RUNWAY.length / 2 + 90;
    this.x = RUNWAY.x + Math.sin(RUNWAY.heading) * back;
    this.y = RUNWAY.y + Math.cos(RUNWAY.heading) * back;
    this.alt = terrainHeight(this.x, this.y) + 3;
    this.heading = RUNWAY.heading;
    this.pitch = 0; this.roll = 0;
    this.speed = 0; this.throttle = 0; this.vs = 0;
    this.fuel = mission.fuel; this.water = 0;
    this.tankCap = 100 + (upgrades.tank || 0) * 35;
    this.engineBoost = 1 + (upgrades.engine || 0) * 0.14;
    this.armour = 1 - (upgrades.armour || 0) * 0.22;
    this.damage = { engine: 0, wing: 0, gear: 0, tail: 0 };
    this.onGround = true; this.crashed = false; this.stalled = false;
    this.scooping = false; this.distance = 0; this.dropsMade = 0;
    this.peakHeat = 0; this.landing = null;
  }
  damageTotal() {
    const d = this.damage;
    return Math.round((d.engine + d.wing + d.gear + d.tail) / 4);
  }
  // input: {pitch -1..1, roll -1..1, yaw -1..1, throttleDelta}
  step(dt, input, env) {
    if (this.crashed) return;
    const ground = terrainHeight(this.x, this.y);
    const agl = this.alt - ground;
    this.throttle = clamp(this.throttle + input.throttleDelta * dt * 0.55, 0, 1);
    if (this.fuel <= 0) this.throttle = 0;
    const authority = clamp(this.speed / 46, 0.25, 1.15);       // controls bite with speed
    const wingLoss = 1 - this.damage.wing / 220;
    this.roll += ((input.roll * 0.85) - this.roll) * Math.min(1, dt * 3.2);
    this.pitch += ((input.pitch * 0.5) - this.pitch) * Math.min(1, dt * 2.6);
    if (!this.onGround) {
      const turn = Math.tan(this.roll) * 9.81 / Math.max(24, this.speed) * wingLoss;
      this.heading += (turn + input.yaw * 0.16 * authority) * dt;
    } else {
      this.heading += input.yaw * 0.35 * dt * clamp(this.speed / 18, 0, 1);
    }
    // Energy: engine pushes, drag and climbing bleed, diving gains.
    const engine = this.throttle * 15.5 * this.engineBoost * (1 - this.damage.engine / 160);
    const drag = 0.0031 * this.speed * this.speed + Math.abs(this.roll) * 2.2;
    const gravity = -Math.sin(this.pitch) * 9.2;
    this.speed = Math.max(0, this.speed + (engine - drag + gravity) * dt);
    this.fuel = Math.max(0, this.fuel - this.throttle * dt * 0.16);
    const stallSpeed = 27 + this.water / this.tankCap * 6 + this.damage.wing / 14;
    this.stalled = !this.onGround && this.speed < stallSpeed;
    let climb = Math.sin(this.pitch) * this.speed * authority;
    if (this.stalled) climb -= (stallSpeed - this.speed) * 0.85;  // nose drops, lift fades
    // Liftoff needs rotate speed AND a deliberate pitch-up: without it the
    // hull stays glued to the strip however the ground falls away.
    if (this.onGround && this.speed > 40 && this.pitch > 0.1 && climb > 1.2) this.onGround = false;
    if (this.onGround) climb = 0;
    // Fire thermals and gusts shove the aircraft around near the front.
    const turb = env.turbulence * (0.5 + env.gusts);
    const shake = Math.sin(env.time * 7.3 + this.x * 0.01) * turb;
    this.vs = this.onGround ? 0 : climb + shake * 2.4;
    this.alt = this.onGround ? ground + 3 : this.alt + this.vs * dt;
    // Parked or slow-taxiing aircraft are held by brakes and hull
    // friction: wind drift only builds once genuinely rolling/flying.
    // (Full wind on a parked plane walked it off the strip and the
    // rough-field branch then ate the gear to 25% damage in 16 s.)
    const windFactor = this.onGround ? clamp((this.speed - 6) / 30, 0, 1) : 1;
    if (this.onGround) {
      this.pitch *= Math.max(0, 1 - dt * 2.2);        // nose settles on rollout
      if (this.throttle < 0.3)
        this.speed = Math.max(0, this.speed - dt * 9); // brakes bite
    }
    const vx = Math.sin(this.heading) * this.speed + env.windX * windFactor;
    const vy = Math.cos(this.heading) * this.speed + env.windY * windFactor;
    this.x += vx * dt; this.y += vy * dt;
    this.distance += this.speed * dt;
    this.x = clamp(this.x, 120, 6280); this.y = clamp(this.y, 120, 6280);
    // Scooping: skim the lake straight and level to fill the tank.
    const overLake = lakeFactor(this.x, this.y) < 0.92;
    this.scooping = overLake && agl < 26 && agl > 2 && this.speed > 34 && this.speed < 78 &&
      Math.abs(this.roll) < 0.32 && this.water < this.tankCap;
    if (this.scooping) {
      this.water = Math.min(this.tankCap, this.water + dt * 26);
      this.speed -= dt * 3.2;                                    // scoop drag
      this.alt = Math.max(this.alt, ground + 7);
    }
    // Ground contact.
    const wasOnGround = this.onGround;
    const g2 = terrainHeight(this.x, this.y);
    if (this.alt <= g2 + 3) {
      const rl = runwayLocal(this.x, this.y);
      const onStrip = Math.abs(rl.along) < RUNWAY.length / 2 && Math.abs(rl.across) < 60;
      const headingErr = Math.abs(angleDiff(this.heading, RUNWAY.heading));
      const gentle = this.vs > -6.5 && Math.abs(this.roll) < 0.3;
      if (overLake && this.speed > 30) {
        this.hurt('gear', 26); this.hurt('wing', 18);           // dug a float in
        this.speed *= 0.55; this.alt = g2 + 6;
        if (this.damageTotal() > 62) this.crash('The scoop tore the floats away');
      } else if (onStrip && gentle && headingErr < 0.5) {
        if (!this.onGround && this.speed > 24) this.recordLanding(rl, headingErr);
        this.onGround = true; this.alt = g2 + 3; this.vs = 0;
        this.pitch *= 0.8; this.roll *= 0.7;
        this.speed = Math.max(0, this.speed - dt * (this.throttle > 0.4 ? -2 : 7));
      } else if (this.speed < 16 && gentle) {
        this.onGround = true; this.alt = g2 + 3; this.vs = 0;   // rough-field stop
        if (!wasOnGround) this.hurt('gear', 8);  // once, on touchdown only
      } else {
        this.crash(onStrip ? 'Hard arrival on the strip' : 'Struck the terrain');
      }
    } else if (!this.onGround && agl > 14) {
      this.onGround = false;
    }
    // Heat damage when low over burning ground.
    if (env.heatBelow > 0 && agl < 130) {
      this.peakHeat = Math.max(this.peakHeat, env.heatBelow);
      this.hurt('engine', env.heatBelow * dt * 1.5);
      this.hurt('tail', env.heatBelow * dt * 0.8);
    }
    if (this.damage.engine >= 100) this.crash('Engine cooked by the fire');
  }
  recordLanding(rl, headingErr) {
    const centre = Math.abs(rl.across);
    const score = Math.max(0, Math.round(100
      - Math.max(0, -this.vs - 1.5) * 9
      - centre * 0.55
      - headingErr * 46
      - Math.abs(this.roll) * 55
      - Math.max(0, this.speed - 52) * 0.7));
    this.landing = { score, sink: this.vs, centre: Math.round(centre), speed: Math.round(this.speed * 3.6) };
    if (score < 42) { this.hurt('gear', 22); this.hurt('wing', 10); }
  }
  hurt(part, amount) {
    this.damage[part] = clamp(this.damage[part] + amount * this.armour, 0, 100);
  }
  crash(reason) { this.crashed = true; this.crashReason = reason; this.speed = 0; }
  // Release the tank: returns the falling-water parcel, or null if empty.
  releaseWater(env) {
    if (this.water < 8 || this.onGround) return null;
    const amount = this.water;
    this.water = 0; this.dropsMade++;
    return {
      x: this.x, y: this.y, alt: this.alt - 4,
      vx: Math.sin(this.heading) * this.speed + env.windX,
      vy: Math.cos(this.heading) * this.speed + env.windY,
      vz: this.vs, amount,
      // Release-instant values: drop quality is judged on these, not on
      // wherever the aircraft happens to be when the water lands.
      releaseAgl: Math.max(0, this.alt - terrainHeight(this.x, this.y)),
      releaseSpeed: this.speed, trail: [],
    };
  }
  // Where a drop released now would land: the pilot's aim marker.
  aimPoint(env) {
    let { x, y, alt } = this;
    let vx = Math.sin(this.heading) * this.speed + env.windX;
    let vy = Math.cos(this.heading) * this.speed + env.windY;
    let vz = this.vs;
    for (let t = 0; t < 14; t += 0.12) {
      vz -= 9.8 * 0.12;
      vx += (env.windX - vx) * 0.05; vy += (env.windY - vy) * 0.05;
      x += vx * 0.12; y += vy * 0.12; alt += vz * 0.12;
      if (alt <= terrainHeight(x, y)) break;
    }
    return { x, y };
  }
}

export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export function compass(heading) {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const deg = ((heading * 180 / Math.PI) % 360 + 360) % 360;
  return { deg: Math.round(deg), name: names[Math.round(deg / 45) % 8] };
}
