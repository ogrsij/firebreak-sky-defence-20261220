// FIREBREAK renderer: a software-3D valley at dusk — faceted terrain, pine
// forest, the lake, burning front with flame and smoke, villages, the strip,
// and the red-and-white water bomber in chase or cockpit view.
import { terrainHeight, groundKind, hash2, LAKE, RUNWAY, ASSETS, CELL, GRID } from './world.js';
import { clamp } from './flight.js';

export const W = 1280, H = 720;

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function css(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }

export class Renderer {
  constructor(ctx) { this.ctx = ctx; this.time = 0; }
  // Camera sits behind/above the aircraft (chase) or at the pilot's eyes.
  project(cam, x, y, z) {
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.alt;
    const sin = Math.sin(-cam.heading), cos = Math.cos(-cam.heading);
    const fwd = dx * Math.sin(cam.heading) + dy * Math.cos(cam.heading);
    const right = dx * cos - dy * sin * -1;
    const rx = dx * Math.cos(cam.heading) - dy * Math.sin(cam.heading);
    if (fwd < 18) return null;
    const f = 620 / fwd;
    const horizon = H * 0.46 + cam.pitch * 520;
    return { sx: W / 2 + rx * f, sy: horizon - dz * f, f, fwd, right: rx };
  }
  drawScene(state) {
    const { ctx } = this;
    this.time = state.time;
    const p = state.plane, mission = state.mission;
    const cockpit = state.view === 'cockpit';
    const back = cockpit ? 0 : 95, up = cockpit ? 4 : 34;
    const cam = {
      x: p.x - Math.sin(p.heading) * back,
      y: p.y - Math.cos(p.heading) * back,
      alt: p.alt + up,
      heading: p.heading,
      pitch: p.pitch * 0.55,
    };
    this.sky(cam, mission);
    this.terrain(cam, state);
    this.assets(cam, state);
    this.fire(cam, state);
    this.waterParcels(cam, state);
    if (!cockpit) this.aircraft(cam, state);
    else this.cockpitFrame(state);
    if (state.aim && !p.onGround) this.aimMarker(cam, state);
  }
  sky(cam, mission) {
    const { ctx } = this;
    const dusk = mission.dusk;
    const horizon = H * 0.46 + cam.pitch * 520;
    const g = ctx.createLinearGradient(0, 0, 0, horizon + 90);
    g.addColorStop(0, css(mix([86, 130, 178], [38, 48, 86], dusk)));
    g.addColorStop(0.55, css(mix([196, 178, 150], [128, 84, 84], dusk)));
    g.addColorStop(1, css(mix([248, 196, 128], [232, 116, 64], dusk)));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, horizon + 90);
    // Low sun to the west; its bearing moves across the sky as you turn.
    const sunBearing = -Math.PI / 2;
    let rel = sunBearing - cam.heading;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    if (Math.abs(rel) < 1.15) {
      const sx = W / 2 + Math.tan(rel) * 620, sy = horizon - 46 - dusk * 10;
      const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, 230);
      glow.addColorStop(0, 'rgba(255,214,150,0.95)');
      glow.addColorStop(0.25, 'rgba(255,160,90,0.45)');
      glow.addColorStop(1, 'rgba(255,140,80,0)');
      ctx.fillStyle = glow; ctx.fillRect(sx - 240, sy - 240, 480, 480);
      ctx.fillStyle = '#ffe9bd';
      ctx.beginPath(); ctx.arc(sx, sy, 27, 0, 7); ctx.fill();
    }
    // Smoke haze band and drifting cloud puffs.
    ctx.fillStyle = `rgba(70,58,64,${0.16 + dusk * 0.2})`;
    ctx.fillRect(0, horizon - 120, W, 120);
    for (let i = 0; i < 26; i++) {
      const a = hash2(i, 31) * Math.PI * 2;
      let rel2 = a - cam.heading;
      while (rel2 > Math.PI) rel2 -= Math.PI * 2;
      while (rel2 < -Math.PI) rel2 += Math.PI * 2;
      if (Math.abs(rel2) > 1.2) continue;
      const sx = W / 2 + Math.tan(rel2) * 620;
      const sy = 40 + hash2(i, 47) * (horizon - 150);
      const s = 46 + hash2(i, 59) * 110;
      ctx.fillStyle = `rgba(${dusk > 0.7 ? '92,76,88' : '238,226,214'},0.34)`;
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.ellipse(sx + (k - 1.5) * s * 0.42, sy + Math.sin(k * 2.1 + i) * 6, s * 0.5, s * 0.17, 0, 0, 7);
        ctx.fill();
      }
    }
  }
  terrain(cam, state) {
    const { ctx } = this;
    const step = 150, range = 2700;
    const cells = [];
    const gx0 = Math.floor((cam.x - range) / step), gx1 = Math.floor((cam.x + range) / step);
    const gy0 = Math.floor((cam.y - range) / step), gy1 = Math.floor((cam.y + range) / step);
    for (let gy = gy0; gy < gy1; gy++) for (let gx = gx0; gx < gx1; gx++) {
      const x = gx * step, y = gy * step;
      const cx = x + step / 2, cy = y + step / 2;
      const dist = Math.hypot(cx - cam.x, cy - cam.y);
      if (dist > range) continue;
      const pts = [[x, y], [x + step, y], [x + step, y + step], [x, y + step]]
        .map(([px, py]) => this.project(cam, px, py, terrainHeight(px, py)));
      if (pts.some(q => !q)) continue;
      cells.push({ pts, cx, cy, dist, gx, gy });
    }
    cells.sort((a, b) => b.dist - a.dist);
    const dusk = state.mission.dusk;
    for (const c of cells) {
      const kind = groundKind(c.cx, c.cy);
      const h = terrainHeight(c.cx, c.cy);
      const fireCell = state.fire.idx(c.cx, c.cy);
      const fs = fireCell >= 0 ? state.fire.cells[fireCell] : 0;
      let col;
      if (kind === 'water') col = mix([64, 132, 178], [96, 92, 130], dusk * 0.6);
      else if (kind === 'runway') col = [88, 84, 80];
      else if (fs === 2) col = [38, 34, 32];                       // burned black
      else if (fs === 3) col = [52, 84, 62];                       // soaked dark green
      else if (kind === 'rock') col = [128, 112, 104];
      else if (kind === 'alpine') col = mix([150, 158, 150], [226, 232, 240], clamp((h - 500) / 260, 0, 1));
      else if (kind === 'settled') col = [150, 138, 96];
      else col = mix([52, 104, 52], [96, 128, 58], hash2(c.gx, c.gy));
      // Slope shading from the west sun + aerial perspective.
      const shade = 0.82 + clamp((terrainHeight(c.cx + 120, c.cy) - h) / 90, -0.25, 0.3);
      col = col.map(v => v * shade);
      const fog = clamp((c.dist - 900) / 2400, 0, 0.72);
      col = mix(col, mix([214, 178, 150], [150, 104, 96], dusk), fog);
      ctx.fillStyle = css(col);
      ctx.beginPath();
      ctx.moveTo(c.pts[0].sx, c.pts[0].sy);
      for (let i = 1; i < 4; i++) ctx.lineTo(c.pts[i].sx, c.pts[i].sy);
      ctx.closePath(); ctx.fill();
      if (kind === 'water') {                                      // sun glitter
        ctx.fillStyle = 'rgba(255,220,170,0.18)';
        ctx.fillRect(c.pts[0].sx, c.pts[0].sy, Math.max(2, step * c.pts[0].f * 0.4), 2);
      }
      // Pine trees on near forest cells.
      if (kind === 'forest' && fs !== 2 && c.dist < 1900) {
        const n = c.dist < 900 ? 5 : 3;
        for (let t = 0; t < n; t++) {
          const tx = c.cx + (hash2(c.gx * 7 + t, c.gy) - 0.5) * step;
          const ty = c.cy + (hash2(c.gx, c.gy * 7 + t) - 0.5) * step;
          const base = this.project(cam, tx, ty, terrainHeight(tx, ty));
          if (!base) continue;
          const th = 26 * base.f;
          if (th < 3) continue;
          ctx.fillStyle = css(mix([30, 74, 40], [150, 120, 110], fog));
          ctx.beginPath();
          ctx.moveTo(base.sx, base.sy - th);
          ctx.lineTo(base.sx - th * 0.3, base.sy);
          ctx.lineTo(base.sx + th * 0.3, base.sy);
          ctx.closePath(); ctx.fill();
        }
      }
    }
    this.runwayMarkings(cam);
  }
  runwayMarkings(cam) {
    const { ctx } = this;
    const c = Math.cos(RUNWAY.heading), s = Math.sin(RUNWAY.heading);
    const corner = (along, across) => this.project(cam,
      RUNWAY.x + s * along + c * across, RUNWAY.y + c * along - s * across, 76);
    const quad = [corner(-475, -45), corner(475, -45), corner(475, 45), corner(-475, 45)];
    if (quad.some(q => !q)) return;
    ctx.fillStyle = 'rgba(70,66,62,0.9)';
    ctx.beginPath(); quad.forEach((q, i) => i ? ctx.lineTo(q.sx, q.sy) : ctx.moveTo(q.sx, q.sy));
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,244,214,0.9)'; ctx.lineWidth = 2;
    ctx.setLineDash([14, 12]);
    const a = corner(-450, 0), b = corner(450, 0);
    ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
    ctx.setLineDash([]);
    for (let i = -4; i <= 4; i++) {                                 // edge lights
      for (const side of [-52, 52]) {
        const q = corner(i * 110, side);
        if (!q) continue;
        ctx.fillStyle = '#ffd98a';
        ctx.beginPath(); ctx.arc(q.sx, q.sy, Math.max(1.6, 3.2 * q.f), 0, 7); ctx.fill();
      }
    }
  }
  assets(cam, state) {
    const { ctx } = this;
    for (const a of ASSETS) {
      const dist = Math.hypot(a.x - cam.x, a.y - cam.y);
      if (dist > 3400) continue;
      const st = state.fire.assetState(a);
      if (a.kind !== 'forest') {
        const houses = a.kind === 'village' ? 26 : a.kind === 'depot' ? 8 : 12;
        for (let i = 0; i < houses; i++) {
          const ang = hash2(i, a.x) * Math.PI * 2;
          const rad = hash2(i, a.y) * a.r * 0.62;
          const hx = a.x + Math.cos(ang) * rad, hy = a.y + Math.sin(ang) * rad;
          const base = this.project(cam, hx, hy, terrainHeight(hx, hy));
          if (!base || base.f < 0.02) continue;
          const w = 34 * base.f, hgt = (a.kind === 'depot' ? 20 : 15) * base.f;
          if (w < 2) continue;
          const burned = hash2(i, 99) * 100 > st.savedPct;
          ctx.fillStyle = burned ? '#2c2724' : (a.kind === 'depot' ? '#b8bcc0' : '#e8dcc4');
          ctx.fillRect(base.sx - w / 2, base.sy - hgt, w, hgt);
          ctx.fillStyle = burned ? '#1c1917' : '#8a4a38';
          ctx.beginPath();
          ctx.moveTo(base.sx - w * 0.62, base.sy - hgt);
          ctx.lineTo(base.sx, base.sy - hgt - w * 0.34);
          ctx.lineTo(base.sx + w * 0.62, base.sy - hgt);
          ctx.closePath(); ctx.fill();
          if (!burned && base.f > 0.06) {                           // lit windows
            ctx.fillStyle = '#ffd98a';
            ctx.fillRect(base.sx - w * 0.28, base.sy - hgt * 0.62, Math.max(1.4, w * 0.16), Math.max(1.4, hgt * 0.3));
            ctx.fillRect(base.sx + w * 0.12, base.sy - hgt * 0.62, Math.max(1.4, w * 0.16), Math.max(1.4, hgt * 0.3));
          }
        }
      }
      const label = this.project(cam, a.x, a.y, terrainHeight(a.x, a.y) + 130);
      if (label && dist < 3000) {
        ctx.font = '600 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        const text = `${a.name}  ${st.savedPct}%`;
        const w = ctx.measureText(text).width + 16;
        ctx.fillStyle = 'rgba(16,20,26,0.62)';
        ctx.fillRect(label.sx - w / 2, label.sy - 12, w, 20);
        ctx.fillStyle = st.burning > 0 ? '#ffb27a' : '#ffe9bd';
        ctx.fillText(text, label.sx, label.sy + 2);
      }
    }
  }
  fire(cam, state) {
    const { ctx } = this;
    const fire = state.fire;
    const items = [];
    for (let gy = 0; gy < GRID; gy++) for (let gx = 0; gx < GRID; gx++) {
      const i = gy * GRID + gx;
      if (fire.cells[i] !== 1) continue;
      const x = gx * CELL + 50, y = gy * CELL + 50;
      const dist = Math.hypot(x - cam.x, y - cam.y);
      if (dist > 3600) continue;
      items.push({ x, y, dist, heat: fire.heat[i], gx, gy });
    }
    items.sort((a, b) => b.dist - a.dist);
    for (const it of items) {
      const base = this.project(cam, it.x, it.y, terrainHeight(it.x, it.y));
      if (!base) continue;
      const s = Math.max(2, 62 * base.f * (0.7 + it.heat * 0.35));
      // Smoke column leaning with the wind.
      const lean = Math.sin(fire.windDir - cam.heading) * s * 1.6;
      for (let k = 0; k < 3; k++) {
        const t = k / 3;
        ctx.fillStyle = `rgba(52,46,50,${0.34 - t * 0.1})`;
        ctx.beginPath();
        ctx.ellipse(base.sx + lean * t, base.sy - s * (1.1 + t * 2.2), s * (0.55 + t * 0.8), s * 0.42, 0, 0, 7);
        ctx.fill();
      }
      // Layered flame tongues, flickering.
      const flick = 0.85 + Math.sin(this.time * 9 + it.gx * 3.1 + it.gy * 1.7) * 0.22;
      const layers = [['rgba(214,64,22,0.88)', 1], ['rgba(244,124,32,0.92)', 0.72], ['rgba(255,196,84,0.95)', 0.44]];
      for (const [col, k] of layers) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(base.sx - s * 0.5 * k, base.sy);
        ctx.quadraticCurveTo(base.sx - s * 0.34 * k, base.sy - s * 0.8 * k * flick,
          base.sx + lean * 0.12, base.sy - s * 1.55 * k * flick);
        ctx.quadraticCurveTo(base.sx + s * 0.36 * k, base.sy - s * 0.75 * k * flick,
          base.sx + s * 0.5 * k, base.sy);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,120,40,0.35)';                     // ground glow
      ctx.beginPath(); ctx.ellipse(base.sx, base.sy, s * 0.85, s * 0.2, 0, 0, 7); ctx.fill();
    }
  }
  waterParcels(cam, state) {
    const { ctx } = this;
    for (const w of state.parcels) {
      const q = this.project(cam, w.x, w.y, w.alt);
      if (!q) continue;
      const s = Math.max(3, 46 * q.f);
      ctx.fillStyle = 'rgba(150,205,245,0.85)';
      for (let i = 0; i < 7; i++) {
        const ox = (hash2(i, w.seed) - 0.5) * s * 1.5;
        const oy = (hash2(w.seed, i) - 0.5) * s * 0.7;
        ctx.beginPath(); ctx.ellipse(q.sx + ox, q.sy + oy, s * 0.34, s * 0.2, 0, 0, 7); ctx.fill();
      }
    }
    for (const sp of state.splashes) {
      const q = this.project(cam, sp.x, sp.y, terrainHeight(sp.x, sp.y) + 8);
      if (!q) continue;
      const age = state.time - sp.t;
      const s = (60 + age * 190) * q.f;
      ctx.strokeStyle = `rgba(190,228,255,${Math.max(0, 0.85 - age * 0.8)})`;
      ctx.lineWidth = Math.max(1.5, 5 * q.f);
      ctx.beginPath(); ctx.ellipse(q.sx, q.sy, s, s * 0.3, 0, 0, 7); ctx.stroke();
      ctx.fillStyle = `rgba(220,240,255,${Math.max(0, 0.5 - age * 0.45)})`;
      ctx.beginPath(); ctx.ellipse(q.sx, q.sy - s * 0.18, s * 0.55, s * 0.34, 0, 0, 7); ctx.fill();
    }
  }
  aimMarker(cam, state) {
    const { ctx } = this;
    const q = this.project(cam, state.aim.x, state.aim.y, terrainHeight(state.aim.x, state.aim.y) + 6);
    if (!q) return;
    const r = Math.max(9, 120 * q.f);
    ctx.strokeStyle = state.plane.water >= 8 ? 'rgba(140,220,255,0.95)' : 'rgba(255,170,120,0.7)';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(q.sx, q.sy, r, r * 0.34, 0, 0, 7); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(q.sx - r * 0.4, q.sy); ctx.lineTo(q.sx + r * 0.4, q.sy);
    ctx.moveTo(q.sx, q.sy - r * 0.16); ctx.lineTo(q.sx, q.sy + r * 0.16);
    ctx.stroke();
  }
  aircraft(cam, state) {
    const { ctx } = this;
    const p = state.plane;
    const cx = W / 2, cy = H * 0.58;
    const bank = -p.roll, pitchPx = p.pitch * 90;
    ctx.save();
    ctx.translate(cx, cy + pitchPx * 0.25);
    ctx.rotate(bank * 0.82);
    const s = 1.55;
    ctx.scale(s, s);
    // Shadow-soft underside, then the red-and-white airframe from behind.
    ctx.fillStyle = 'rgba(20,16,14,0.35)';
    ctx.beginPath(); ctx.ellipse(0, 34, 88, 13, 0, 0, 7); ctx.fill();
    // Wings with red tips and flaps.
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#e8e2d4';
      ctx.beginPath();
      ctx.moveTo(side * 10, -4); ctx.lineTo(side * 118, 8); ctx.lineTo(side * 122, 20); ctx.lineTo(side * 12, 12);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#c33d2a';
      ctx.beginPath();
      ctx.moveTo(side * 96, 5); ctx.lineTo(side * 118, 8); ctx.lineTo(side * 122, 20); ctx.lineTo(side * 98, 17);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(90,80,70,0.55)';
      ctx.fillRect(side > 0 ? 30 : -86, 11, 56, 2.4);
      // Engine nacelle + spinning prop disc.
      ctx.fillStyle = '#d8d0be';
      ctx.beginPath(); ctx.ellipse(side * 46, 6, 13, 10, 0, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(40,36,34,0.28)';
      ctx.beginPath(); ctx.ellipse(side * 46, 2, 26, 26, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(40,36,34,0.5)'; ctx.lineWidth = 2;
      const pa = this.time * 38 + side;
      ctx.beginPath();
      ctx.moveTo(side * 46 + Math.cos(pa) * 24, 2 + Math.sin(pa) * 24);
      ctx.lineTo(side * 46 - Math.cos(pa) * 24, 2 - Math.sin(pa) * 24);
      ctx.stroke();
      // Floats on struts.
      ctx.strokeStyle = '#6a6258'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(side * 26, 16); ctx.lineTo(side * 34, 40); ctx.stroke();
      ctx.fillStyle = '#c33d2a';
      ctx.beginPath(); ctx.ellipse(side * 36, 45, 30, 7, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#f2ead8';
      ctx.beginPath(); ctx.ellipse(side * 36, 42, 30, 4.4, 0, 0, 7); ctx.fill();
    }
    // Fuselage, cheatline, tail fin with registration.
    const body = ctx.createLinearGradient(0, -34, 0, 30);
    body.addColorStop(0, '#f6f0e0'); body.addColorStop(0.6, '#e4dac4'); body.addColorStop(1, '#b8a888');
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.ellipse(0, 2, 27, 34, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#c33d2a';
    ctx.fillRect(-27, 8, 54, 8);
    ctx.fillStyle = '#2c3e50';
    ctx.beginPath(); ctx.ellipse(0, -22, 17, 11, 0, 0, 7); ctx.fill();   // canopy glass
    ctx.fillStyle = 'rgba(190,225,250,0.65)';
    ctx.beginPath(); ctx.ellipse(-5, -26, 8, 4.6, -0.4, 0, 7); ctx.fill();
    ctx.fillStyle = '#c33d2a';
    ctx.beginPath();
    ctx.moveTo(-4, -6); ctx.lineTo(0, -58); ctx.lineTo(7, -58); ctx.lineTo(9, -4);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f6f0e0';
    ctx.font = '700 9px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('FB-07', 2, -34);
    for (const side of [-1, 1]) {                                     // tailplane
      ctx.fillStyle = '#e8e2d4';
      ctx.beginPath();
      ctx.moveTo(side * 4, -2); ctx.lineTo(side * 44, 4); ctx.lineTo(side * 44, 11); ctx.lineTo(side * 5, 8);
      ctx.closePath(); ctx.fill();
    }
    if (p.scooping) {                                                 // spray at the floats
      ctx.fillStyle = 'rgba(220,242,255,0.8)';
      for (let i = 0; i < 16; i++) {
        const ox = (hash2(i, Math.floor(this.time * 9)) - 0.5) * 150;
        ctx.beginPath(); ctx.arc(ox, 48 + hash2(i, 3) * 16, 2.6, 0, 7); ctx.fill();
      }
    }
    ctx.restore();
  }
  cockpitFrame(state) {
    const { ctx } = this;
    const p = state.plane;
    // Window pillars kept slim and outboard so the fire stays visible.
    ctx.fillStyle = '#23282e';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(W / 2 + side * 430, 0);
      ctx.lineTo(W / 2 + side * 560, 0);
      ctx.lineTo(W / 2 + side * 640, H * 0.72);
      ctx.lineTo(W / 2 + side * 520, H * 0.72);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillRect(0, 0, W, 26);
    // Glareshield and panel with rivets, yoke and throttle quadrant.
    const panelY = H - 168;
    const g = ctx.createLinearGradient(0, panelY, 0, H);
    g.addColorStop(0, '#39414a'); g.addColorStop(0.18, '#272d34'); g.addColorStop(1, '#171b20');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(90, H); ctx.lineTo(170, panelY); ctx.lineTo(W - 170, panelY); ctx.lineTo(W - 90, H);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,220,170,0.14)';
    ctx.fillRect(170, panelY, W - 340, 5);
    ctx.fillStyle = '#0f1216';
    for (let i = 0; i < 18; i++) {
      ctx.beginPath(); ctx.arc(210 + i * 50, panelY + 16, 2.6, 0, 7); ctx.fill();
    }
    // Yoke moves with roll and pitch.
    const yx = W / 2 - 190, yy = H - 74 + p.pitch * 36;
    ctx.save(); ctx.translate(yx, yy); ctx.rotate(-p.roll * 0.8);
    ctx.strokeStyle = '#101318'; ctx.lineWidth = 13; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-62, -16); ctx.quadraticCurveTo(0, 22, 62, -16); ctx.stroke();
    ctx.fillStyle = '#1c2128'; ctx.fillRect(-16, -8, 32, 26);
    ctx.restore();
    // Throttle lever.
    const tx = W / 2 + 215, ty = H - 52;
    ctx.fillStyle = '#101318'; ctx.fillRect(tx - 34, ty - 66, 68, 76);
    ctx.strokeStyle = '#c8b490'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx, ty - 18 - p.throttle * 44); ctx.stroke();
    ctx.fillStyle = '#c33d2a';
    ctx.beginPath(); ctx.arc(tx, ty - 22 - p.throttle * 44, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8dcc0'; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('THROTTLE', tx, ty + 24);
    // Prop blur arcs at the edges only.
    ctx.strokeStyle = 'rgba(30,28,28,0.16)'; ctx.lineWidth = 26;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(W / 2 + side * 330, H * 0.42, 150, side > 0 ? 2.4 : -0.7, side > 0 ? 3.6 : 0.5);
      ctx.stroke();
    }
  }
}
