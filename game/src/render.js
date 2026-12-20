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
    this.distantRidges(cam, mission);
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
    g.addColorStop(0, css(mix([74, 122, 176], [34, 44, 82], dusk)));
    g.addColorStop(0.38, css(mix([132, 164, 196], [86, 76, 110], dusk)));
    g.addColorStop(0.68, css(mix([222, 190, 152], [164, 102, 92], dusk)));
    g.addColorStop(0.9, css(mix([250, 206, 140], [238, 128, 72], dusk)));
    g.addColorStop(1, css(mix([252, 220, 168], [244, 150, 88], dusk)));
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
    ctx.fillStyle = `rgba(70,58,64,${0.07 + dusk * 0.1})`;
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
      for (let k = 0; k < 7; k++) {
        const px = sx + (hash2(i * 9 + k, 71) - 0.5) * s * 1.7;
        const py = sy + (hash2(i, k * 13 + 5) - 0.5) * s * 0.34;
        const pr = s * (0.24 + hash2(k, i + 3) * 0.3);
        const cg = ctx.createRadialGradient(px, py - pr * 0.35, 2, px, py, pr);
        const top = dusk > 0.7 ? '150,118,124' : '252,240,224';
        const bot = dusk > 0.7 ? '84,70,86' : '196,178,176';
        cg.addColorStop(0, `rgba(${top},0.34)`);
        cg.addColorStop(0.65, `rgba(${bot},0.22)`);
        cg.addColorStop(1, `rgba(${bot},0)`);
        ctx.fillStyle = cg;
        ctx.beginPath(); ctx.ellipse(px, py, pr * 1.25, pr * 0.62, 0, 0, 7); ctx.fill();
      }
    }
  }
  distantRidges(cam, mission) {
    const { ctx } = this;
    const horizon = H * 0.46 + cam.pitch * 520;
    const layers = [
      { amp: 118, base: horizon + 6, col: mix([116, 138, 164], [84, 82, 116], mission.dusk), snow: 0.55 },
      { amp: 82, base: horizon + 26, col: mix([84, 110, 116], [66, 70, 92], mission.dusk), snow: 0.3 },
    ];
    for (const [li, L] of layers.entries()) {
      ctx.fillStyle = css(L.col, 0.92);
      ctx.beginPath(); ctx.moveTo(-40, L.base + 90);
      const peaks = [];
      for (let x = -40; x <= W + 40; x += 46) {
        const worldA = cam.heading + Math.atan2(x - W / 2, 620);
        const n = Math.sin(worldA * 7 + li * 2.4) * 0.5 + Math.sin(worldA * 17 + li) * 0.32 + Math.sin(worldA * 31) * 0.18;
        const y = L.base - (0.35 + Math.abs(n)) * L.amp;
        peaks.push([x, y]); ctx.lineTo(x, y);
      }
      ctx.lineTo(W + 40, L.base + 90); ctx.closePath(); ctx.fill();
      ctx.fillStyle = `rgba(240,246,252,${L.snow})`;
      for (const [x, y] of peaks) {
        if (y > L.base - L.amp * 0.92) continue;
        ctx.beginPath(); ctx.moveTo(x - 17, y + 17); ctx.lineTo(x, y); ctx.lineTo(x + 17, y + 17);
        ctx.lineTo(x + 6, y + 12); ctx.lineTo(x, y + 18); ctx.lineTo(x - 7, y + 11); ctx.closePath(); ctx.fill();
      }
    }
  }
  terrain(cam, state) {
    const { ctx } = this;
    const step = 118, range = 2550;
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
      if (kind === 'water') col = mix([38, 110, 160], [74, 82, 124], dusk * 0.6);
      else if (kind === 'runway') col = [88, 84, 80];
      else if (fs === 2) col = [38, 34, 32];                       // burned black
      else if (fs === 3) col = [52, 84, 62];                       // soaked dark green
      else if (kind === 'rock') col = [128, 112, 104];
      else if (kind === 'alpine') col = mix([150, 158, 150], [226, 232, 240], clamp((h - 500) / 260, 0, 1));
      else if (kind === 'settled') col = [150, 138, 96];
      else col = mix(mix([40, 92, 48], [86, 126, 56], hash2(c.gx, c.gy)), [126, 138, 72], clamp((h - 260) / 700, 0, 0.45));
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
      if (kind === 'water' && c.dist < 2200) {                     // ripples + sun glitter
        for (let r = 0; r < 3; r++) {
          const ph = hash2(c.gx * 3 + r, c.gy * 5) * 6.28 + this.time * (0.7 + r * 0.23);
          const q = c.pts[r % 4];
          ctx.strokeStyle = `rgba(${r ? '190,226,248' : '255,222,170'},${0.16 + 0.1 * Math.sin(ph)})`;
          ctx.lineWidth = Math.max(1, 2.2 * q.f);
          ctx.beginPath();
          ctx.moveTo(q.sx - step * q.f * 0.32, q.sy + Math.sin(ph) * 2);
          ctx.quadraticCurveTo(q.sx, q.sy - 3 * q.f, q.sx + step * q.f * 0.32, q.sy + Math.cos(ph) * 2);
          ctx.stroke();
        }
      }
      // Varied pines on near forest; charred trunks where burned, dark wet
      // canopy where soaked. Three silhouettes, trunks and layered crowns.
      if ((kind === 'forest' || fs === 2) && c.dist < 2000) {
        const n = c.dist < 850 ? 6 : c.dist < 1400 ? 4 : 2;
        for (let t = 0; t < n; t++) {
          const tx = c.cx + (hash2(c.gx * 7 + t, c.gy) - 0.5) * step;
          const ty = c.cy + (hash2(c.gx, c.gy * 7 + t) - 0.5) * step;
          if (groundKind(tx, ty) === 'water') continue;
          const base = this.project(cam, tx, ty, terrainHeight(tx, ty));
          if (!base) continue;
          const variety = hash2(t * 31 + c.gx, c.gy * 17);
          const th = (22 + variety * 17) * base.f;
          if (th < 3) continue;
          if (fs === 2) {                                          // charred snag
            ctx.strokeStyle = css(mix([26, 22, 20], [140, 116, 106], fog));
            ctx.lineWidth = Math.max(1, th * 0.07);
            ctx.beginPath(); ctx.moveTo(base.sx, base.sy);
            ctx.lineTo(base.sx + (variety - 0.5) * th * 0.3, base.sy - th * 0.82); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(base.sx, base.sy - th * 0.5);
            ctx.lineTo(base.sx - th * 0.2, base.sy - th * 0.68);
            ctx.moveTo(base.sx, base.sy - th * 0.62);
            ctx.lineTo(base.sx + th * 0.18, base.sy - th * 0.78); ctx.stroke();
            continue;
          }
          ctx.strokeStyle = css(mix([74, 52, 36], [150, 120, 110], fog));
          ctx.lineWidth = Math.max(1, th * 0.08);
          ctx.beginPath(); ctx.moveTo(base.sx, base.sy); ctx.lineTo(base.sx, base.sy - th * 0.22); ctx.stroke();
          const green = fs === 3 ? [24, 62, 44] : mix([26, 72, 38], [64, 116, 52], variety);
          const lit = mix(green, [150, 168, 92], 0.32);
          const tiers = variety > 0.66 ? 2 : 3;
          for (let k = 0; k < tiers; k++) {
            const ty2 = base.sy - th * (0.18 + k * 0.27);
            const tw = th * (0.34 - k * 0.075) * (variety > 0.66 ? 1.25 : 1);
            const topY = ty2 - th * 0.34;
            ctx.fillStyle = css(mix(green, [150, 120, 110], fog));
            ctx.beginPath(); ctx.moveTo(base.sx, topY); ctx.lineTo(base.sx - tw, ty2); ctx.lineTo(base.sx + tw * 0.25, ty2); ctx.closePath(); ctx.fill();
            ctx.fillStyle = css(mix(lit, [170, 140, 124], fog));
            ctx.beginPath(); ctx.moveTo(base.sx, topY); ctx.lineTo(base.sx + tw, ty2); ctx.lineTo(base.sx + tw * 0.25, ty2); ctx.closePath(); ctx.fill();
          }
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
          ctx.fillStyle = burned ? '#211d1a' : 'rgba(120,100,78,0.45)';
          ctx.fillRect(base.sx + w * 0.18, base.sy - hgt, w * 0.32, hgt);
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
      if (label && dist < 3000 && label.sx > 96 && label.sx < W - 96) {
        ctx.font = '600 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        const text = `${a.name}  ${st.savedPct}%`;
        const w = ctx.measureText(text).width + 16;
        ctx.fillStyle = 'rgba(16,20,26,0.62)';
        const lx = Math.max(w / 2 + 6, Math.min(W - w / 2 - 6, label.sx));
        ctx.fillRect(lx - w / 2, label.sy - 12, w, 20);
        ctx.fillStyle = st.burning > 0 ? '#ffb27a' : '#ffe9bd';
        ctx.fillText(text, lx, label.sy + 2);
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
      const seed = hash2(it.gx * 13, it.gy * 29);
      const s = Math.max(2, 34 * base.f * (0.62 + it.heat * 0.42) * (0.82 + seed * 0.4));
      const lean = Math.sin(fire.windDir - cam.heading) * s * (1.2 + fire.wind * 0.16);
      // Smoke: irregular shaded puffs rising and drifting downwind.
      const puffs = it.dist < 1500 ? 5 : 3;
      for (let k = 0; k < puffs; k++) {
        const t = k / puffs;
        const wob = Math.sin(this.time * 0.55 + seed * 9 + k * 1.7) * s * 0.22;
        const px = base.sx + lean * t * 1.7 + wob + (hash2(it.gx + k, it.gy) - 0.5) * s * 0.7;
        const py = base.sy - s * (1.15 + t * 3.1);
        const pr = s * (0.5 + t * 1.05) * (0.8 + hash2(k, it.gx) * 0.45);
        const g = ctx.createRadialGradient(px, py - pr * 0.4, 1, px, py, pr);
        const warm = k === 0;
        g.addColorStop(0, warm ? `rgba(150,104,86,${0.42 - t * 0.16})` : `rgba(104,96,102,${0.4 - t * 0.18})`);
        g.addColorStop(0.62, `rgba(62,56,62,${0.34 - t * 0.15})`);
        g.addColorStop(1, 'rgba(52,48,54,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(px, py, pr * 1.18, pr * 0.78, 0, 0, 7); ctx.fill();
      }
      // Ground glow + charred base.
      ctx.fillStyle = 'rgba(255,110,36,0.32)';
      ctx.beginPath(); ctx.ellipse(base.sx, base.sy, s * 0.95, s * 0.22, 0, 0, 7); ctx.fill();
      // Several irregular tongues per cell, layered red/orange/yellow.
      const tongues = it.dist < 1700 ? 4 : 2;
      for (let tI = 0; tI < tongues; tI++) {
        const off = (hash2(it.gx * 7 + tI, it.gy * 11) - 0.5) * s * 1.05;
        const hgt = s * (1.05 + hash2(tI, it.gy * 3) * 0.95) * (0.85 + Math.sin(this.time * (7 + tI) + seed * 20 + tI * 2.4) * 0.2);
        const wid = s * (0.3 + hash2(it.gx, tI * 7) * 0.2);
        const tipX = base.sx + off + lean * 0.16 + Math.sin(this.time * 5 + tI * 3 + seed * 8) * s * 0.09;
        const layers = [['rgba(196,48,18,0.9)', 1], ['rgba(240,108,26,0.94)', 0.7], ['rgba(255,190,72,0.96)', 0.42], ['rgba(255,236,170,0.95)', 0.2]];
        for (const [col, k] of layers) {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(base.sx + off - wid * k, base.sy);
          ctx.quadraticCurveTo(base.sx + off - wid * 0.72 * k, base.sy - hgt * 0.55 * k, tipX, base.sy - hgt * k - (1 - k) * s * 0.1);
          ctx.quadraticCurveTo(base.sx + off + wid * 0.78 * k, base.sy - hgt * 0.5 * k, base.sx + off + wid * k, base.sy);
          ctx.closePath(); ctx.fill();
        }
      }
      // Embers carried downwind (near cells only, capped).
      if (it.dist < 1400) {
        ctx.fillStyle = 'rgba(255,176,84,0.9)';
        for (let e = 0; e < 3; e++) {
          const ph = (this.time * (0.5 + e * 0.17) + seed + e * 0.37) % 1;
          ctx.beginPath();
          ctx.arc(base.sx + lean * ph * 1.5 + Math.sin(ph * 9 + e) * s * 0.2,
            base.sy - s * (0.7 + ph * 2.1), Math.max(0.8, s * 0.035 * (1 - ph)), 0, 7);
          ctx.fill();
        }
      }
    }
  }
  waterParcels(cam, state) {
    const { ctx } = this;
    // Scoop wake: V-wake and spray behind the hull while scooping.
    const p = state.plane;
    if (p.scooping) {
      for (let i = 1; i <= 7; i++) {
        const bx = p.x - Math.sin(p.heading) * i * 46;
        const by = p.y - Math.cos(p.heading) * i * 46;
        const q = this.project(cam, bx, by, terrainHeight(bx, by) + 3);
        if (!q) continue;
        const wdt = i * 26 * q.f;
        ctx.strokeStyle = `rgba(225,246,255,${0.62 - i * 0.075})`;
        ctx.lineWidth = Math.max(1.2, 4.5 * q.f);
        ctx.beginPath();
        ctx.moveTo(q.sx - wdt, q.sy + i * 2.2 * q.f);
        ctx.quadraticCurveTo(q.sx, q.sy - 4 * q.f, q.sx + wdt, q.sy + i * 2.2 * q.f);
        ctx.stroke();
      }
    }
    for (const w of state.parcels) {
      const q = this.project(cam, w.x, w.y, w.alt);
      if (!q) continue;
      const s = Math.min(44, Math.max(3, 52 * q.f));
      // Translucent falling curtain stretched along its velocity, plus droplets.
      const tail = this.project(cam, w.x - w.vx * 0.55, w.y - w.vy * 0.55, w.alt - w.vz * 0.55);
      if (tail) {
        const g = ctx.createLinearGradient(tail.sx, tail.sy, q.sx, q.sy);
        g.addColorStop(0, 'rgba(170,220,250,0.12)');
        g.addColorStop(1, 'rgba(150,210,248,0.62)');
        ctx.strokeStyle = g; ctx.lineCap = 'round';
        ctx.lineWidth = Math.min(36, Math.max(3, s * 0.85));
        ctx.beginPath(); ctx.moveTo(tail.sx, tail.sy); ctx.lineTo(q.sx, q.sy); ctx.stroke();
        ctx.strokeStyle = 'rgba(235,250,255,0.5)';
        ctx.lineWidth = Math.max(1.4, s * 0.3);
        ctx.beginPath(); ctx.moveTo(tail.sx, tail.sy); ctx.lineTo(q.sx, q.sy); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(205,238,255,0.85)';
      for (let i = 0; i < 12; i++) {
        const ox = (hash2(i, w.seed) - 0.5) * s * 1.9;
        const oy = (hash2(w.seed, i) - 0.5) * s * 1.1;
        ctx.beginPath(); ctx.arc(q.sx + ox, q.sy + oy, Math.max(0.9, s * (0.05 + hash2(i * 3, w.seed) * 0.07)), 0, 7); ctx.fill();
      }
    }
    for (const sp of state.splashes) {
      const q = this.project(cam, sp.x, sp.y, terrainHeight(sp.x, sp.y) + 8);
      if (!q) continue;
      const age = state.time - sp.t;
      const s = Math.min(150, (64 + age * 210) * q.f);
      // Expanding foam ring, spray crown, then rising steam.
      ctx.strokeStyle = `rgba(205,238,255,${Math.max(0, 0.9 - age * 0.62)})`;
      ctx.lineWidth = Math.max(1.5, 6 * q.f);
      ctx.beginPath(); ctx.ellipse(q.sx, q.sy, s, s * 0.3, 0, 0, 7); ctx.stroke();
      ctx.fillStyle = `rgba(230,248,255,${Math.max(0, 0.55 - age * 0.5)})`;
      for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2 + sp.x * 0.01;
        ctx.beginPath();
        ctx.arc(q.sx + Math.cos(a) * s * 0.62, q.sy - Math.abs(Math.sin(a)) * s * 0.3 - age * 26 * q.f,
          Math.max(1, s * 0.09), 0, 7);
        ctx.fill();
      }
      for (let k = 0; k < 4; k++) {
        const px = q.sx + (hash2(k, sp.x | 0) - 0.5) * s * 1.1;
        const py = q.sy - s * (0.28 + age * 0.75) - k * s * 0.16;
        const pr = s * (0.3 + k * 0.11 + age * 0.22);
        const g = ctx.createRadialGradient(px, py, 1, px, py, pr);
        g.addColorStop(0, `rgba(242,246,248,${Math.max(0, 0.5 - age * 0.34)})`);
        g.addColorStop(1, 'rgba(242,246,248,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(px, py, pr * 1.2, pr * 0.72, 0, 0, 7); ctx.fill();
      }
    }
  }
  aimMarker(cam, state) {
    const { ctx } = this;
    const q = this.project(cam, state.aim.x, state.aim.y, terrainHeight(state.aim.x, state.aim.y) + 6);
    if (!q) return;
    const r = Math.min(120, Math.max(9, 120 * q.f));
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
    const cx = W / 2, cy = H * 0.585;
    ctx.save();
    ctx.translate(cx, cy + p.pitch * 22);
    ctx.rotate(-p.roll * 0.85);
    const s = 1.5;
    ctx.scale(s, s);
    const IVORY = '#f2ead6', IVORY_SH = '#cfc2a4', RED = '#c03924', RED_SH = '#8e2a1a', DARK = '#33302c';
    // Soft shadow far below only when low (reads as height, not a blob).
    const agl = p.alt - terrainHeight(p.x, p.y);
    if (agl < 260) {
      ctx.fillStyle = `rgba(18,22,20,${0.3 * (1 - agl / 260)})`;
      ctx.beginPath(); ctx.ellipse(6, 58 + agl * 0.12, 96, 12, 0, 0, 7); ctx.fill();
    }
    // Tailplane first (behind fin), with red tips and shading.
    for (const side of [-1, 1]) {
      ctx.fillStyle = IVORY_SH;
      ctx.beginPath();
      ctx.moveTo(side * 3, -14); ctx.lineTo(side * 52, -6); ctx.lineTo(side * 54, 1); ctx.lineTo(side * 5, -4);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = RED;
      ctx.beginPath();
      ctx.moveTo(side * 42, -8); ctx.lineTo(side * 52, -6); ctx.lineTo(side * 54, 1); ctx.lineTo(side * 44, -1);
      ctx.closePath(); ctx.fill();
    }
    // Main wing: slight dihedral, tapered, top lit / underside shaded,
    // red tip bands, flap and aileron lines, panel seams.
    for (const side of [-1, 1]) {
      const tipY = -16, rootY = 2;
      ctx.fillStyle = IVORY;
      ctx.beginPath();
      ctx.moveTo(side * 8, rootY - 9);
      ctx.lineTo(side * 132, tipY - 4);
      ctx.lineTo(side * 136, tipY + 5);
      ctx.lineTo(side * 10, rootY + 7);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(120,104,80,0.35)';                    // trailing shade
      ctx.beginPath();
      ctx.moveTo(side * 10, rootY + 2); ctx.lineTo(side * 136, tipY + 5);
      ctx.lineTo(side * 10, rootY + 7); ctx.closePath(); ctx.fill();
      ctx.fillStyle = RED;                                          // tip band
      ctx.beginPath();
      ctx.moveTo(side * 106, tipY + 1); ctx.lineTo(side * 132, tipY - 4);
      ctx.lineTo(side * 136, tipY + 5); ctx.lineTo(side * 108, tipY + 9);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(96,84,66,0.55)'; ctx.lineWidth = 1.1;
      ctx.beginPath();                                             // flap line
      ctx.moveTo(side * 18, rootY + 3.4); ctx.lineTo(side * 104, tipY + 7.4); ctx.stroke();
      for (const fx of [44, 72]) {                                 // panel seams
        ctx.beginPath();
        ctx.moveTo(side * fx, rootY - 6 + (fx / 132) * (tipY - rootY + 5));
        ctx.lineTo(side * fx, rootY + 6 + (fx / 132) * (tipY - rootY + 3));
        ctx.stroke();
      }
      // Engine nacelle: cowling, exhaust, prop disc with blade blur + hub.
      const ex = side * 52, ey = -8;
      ctx.fillStyle = IVORY_SH;
      ctx.beginPath(); ctx.ellipse(ex, ey + 7, 13, 12, 0, 0, 7); ctx.fill();
      ctx.fillStyle = RED;
      ctx.beginPath(); ctx.ellipse(ex, ey + 2, 12.4, 9, 0, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,240,214,0.5)';
      ctx.beginPath(); ctx.ellipse(ex - 4, ey - 2, 5, 3, -0.5, 0, 7); ctx.fill();
      ctx.fillStyle = DARK;
      ctx.fillRect(ex + side * 9, ey + 10, 5, 3.4);                // exhaust
      const propR = 30;
      const pg = ctx.createRadialGradient(ex, ey - 3, 3, ex, ey - 3, propR);
      pg.addColorStop(0, 'rgba(44,40,38,0.05)');
      pg.addColorStop(0.82, 'rgba(44,40,38,0.16)');
      pg.addColorStop(0.97, 'rgba(44,40,38,0.34)');
      pg.addColorStop(1, 'rgba(44,40,38,0)');
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.arc(ex, ey - 3, propR, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(38,34,32,0.55)'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
      for (let b = 0; b < 3; b++) {
        const pa = this.time * 42 + side + b * 2.094;
        ctx.beginPath();
        ctx.moveTo(ex, ey - 3);
        ctx.lineTo(ex + Math.cos(pa) * propR * 0.94, ey - 3 + Math.sin(pa) * propR * 0.94);
        ctx.stroke();
      }
      ctx.fillStyle = '#e8dcc0';
      ctx.beginPath(); ctx.arc(ex, ey - 3, 4.4, 0, 7); ctx.fill();
      // Wing float: torpedo body on twin struts with cross-bracing.
      const fx2 = side * 88, fy = 34;
      ctx.strokeStyle = '#5c554b'; ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(side * 78, -4); ctx.lineTo(fx2 - 6, fy - 4);
      ctx.moveTo(side * 98, -6); ctx.lineTo(fx2 + 7, fy - 4);
      ctx.moveTo(side * 78, -4); ctx.lineTo(fx2 + 7, fy - 4);
      ctx.stroke();
      const fg = ctx.createLinearGradient(0, fy - 10, 0, fy + 11);
      fg.addColorStop(0, '#f6efdc'); fg.addColorStop(0.45, RED); fg.addColorStop(1, RED_SH);
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(fx2 - 17, fy + 2);
      ctx.quadraticCurveTo(fx2 - 12, fy - 10, fx2 + 4, fy - 10);
      ctx.quadraticCurveTo(fx2 + 18, fy - 7, fx2 + 18, fy + 1);
      ctx.quadraticCurveTo(fx2 + 10, fy + 11, fx2 - 4, fy + 11);
      ctx.quadraticCurveTo(fx2 - 16, fy + 10, fx2 - 17, fy + 2);
      ctx.closePath(); ctx.fill();
    }
    // Boat hull fuselage: rounded deck, V bottom, step, cheatline, windows.
    const hull = ctx.createLinearGradient(-24, 0, 24, 0);
    hull.addColorStop(0, '#d9cdb0'); hull.addColorStop(0.32, '#f8f2e2');
    hull.addColorStop(0.62, '#efe4ca'); hull.addColorStop(1, '#b3a17e');
    ctx.fillStyle = hull;
    ctx.beginPath();
    ctx.moveTo(-21, -26);
    ctx.quadraticCurveTo(-25, 2, -16, 22);
    ctx.quadraticCurveTo(-8, 36, 0, 40);                           // V bottom
    ctx.quadraticCurveTo(8, 36, 16, 22);
    ctx.quadraticCurveTo(25, 2, 21, -26);
    ctx.quadraticCurveTo(10, -36, 0, -36);
    ctx.quadraticCurveTo(-10, -36, -21, -26);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(120,100,74,0.4)';                        // hull shading right
    ctx.beginPath();
    ctx.moveTo(6, -34); ctx.quadraticCurveTo(25, 2, 16, 22);
    ctx.quadraticCurveTo(8, 36, 0, 40); ctx.quadraticCurveTo(10, 10, 6, -34);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = RED;                                           // cheatline
    ctx.beginPath();
    ctx.moveTo(-23.4, 6); ctx.quadraticCurveTo(0, 12, 23.4, 6);
    ctx.lineTo(21.6, 15); ctx.quadraticCurveTo(0, 21, -21.6, 15);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = RED_SH;                                        // hull bottom paint
    ctx.beginPath();
    ctx.moveTo(-16, 22); ctx.quadraticCurveTo(0, 30, 16, 22);
    ctx.quadraticCurveTo(8, 36, 0, 40); ctx.quadraticCurveTo(-8, 36, -16, 22);
    ctx.closePath(); ctx.fill();
    // Cabin windows row + cockpit glass with frames and glint.
    ctx.fillStyle = '#22384a';
    for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.roundRect(side * 16.5 - 2.6, -12 + i * 8, 5.2, 4.6, 2);
      ctx.fill();
    }
    const glass = ctx.createLinearGradient(-14, -36, 14, -18);
    glass.addColorStop(0, '#7fb2cc'); glass.addColorStop(0.5, '#2c4a60'); glass.addColorStop(1, '#16262f');
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.moveTo(-15, -24); ctx.quadraticCurveTo(0, -35, 15, -24);
    ctx.quadraticCurveTo(12, -16, 0, -15); ctx.quadraticCurveTo(-12, -16, -15, -24);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(240,234,216,0.85)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(0, -15.4);
    ctx.moveTo(-8, -30); ctx.lineTo(-6.4, -16.4);
    ctx.moveTo(8, -30); ctx.lineTo(6.4, -16.4); ctx.stroke();
    ctx.fillStyle = 'rgba(220,242,255,0.55)';
    ctx.beginPath(); ctx.ellipse(-6, -28, 5.4, 2.6, -0.5, 0, 7); ctx.fill();
    // Dorsal fin rising to the tail, red with ivory flash + registration.
    const fin = ctx.createLinearGradient(-8, 0, 10, 0);
    fin.addColorStop(0, RED_SH); fin.addColorStop(0.45, RED); fin.addColorStop(1, '#a93420');
    ctx.fillStyle = fin;
    ctx.beginPath();
    ctx.moveTo(-10, -18);
    ctx.quadraticCurveTo(-8, -52, -1, -68);
    ctx.quadraticCurveTo(9, -68, 11, -58);
    ctx.quadraticCurveTo(11, -34, 10, -16);
    ctx.quadraticCurveTo(0, -11, -10, -18);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = IVORY;
    ctx.beginPath();
    ctx.moveTo(-4.6, -44); ctx.quadraticCurveTo(2, -47, 8.6, -45);
    ctx.lineTo(8.8, -38); ctx.quadraticCurveTo(2, -40, -4.2, -37);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff6e2';
    ctx.font = '800 8.6px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('FB-07', 1.2, -54);
    // Navigation lights.
    ctx.fillStyle = '#ff5a4a'; ctx.beginPath(); ctx.arc(-136, -11, 3, 0, 7); ctx.fill();
    ctx.fillStyle = '#5aff8a'; ctx.beginPath(); ctx.arc(136, -11, 3, 0, 7); ctx.fill();
    if (p.scooping) {                                              // hull spray fans
      for (const side of [-1, 1]) {
        ctx.strokeStyle = 'rgba(228,248,255,0.75)'; ctx.lineWidth = 2.4;
        for (let i = 0; i < 6; i++) {
          const ph = hash2(i, Math.floor(this.time * 11));
          ctx.beginPath();
          ctx.moveTo(side * 14, 34);
          ctx.quadraticCurveTo(side * (44 + ph * 30), 30 - ph * 12, side * (78 + ph * 44), 46 + ph * 10);
          ctx.stroke();
        }
      }
      ctx.fillStyle = 'rgba(235,250,255,0.9)';
      for (let i = 0; i < 22; i++) {
        const ox = (hash2(i, Math.floor(this.time * 10)) - 0.5) * 210;
        ctx.beginPath(); ctx.arc(ox, 42 + hash2(i, 3) * 20, 1.8 + hash2(i, 8) * 1.8, 0, 7); ctx.fill();
      }
    }
    if (p.water > 4 && state.parcels.length) {                     // drop doors open cue
      ctx.fillStyle = 'rgba(170,220,250,0.8)';
      ctx.beginPath(); ctx.ellipse(0, 44, 13, 4.6, 0, 0, 7); ctx.fill();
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
      ctx.moveTo(W / 2 + side * 545, 0);
      ctx.lineTo(W / 2 + side * 610, 0);
      ctx.lineTo(W / 2 + side * 660, H * 0.72);
      ctx.lineTo(W / 2 + side * 585, H * 0.72);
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
    // Live instrument cluster on the panel (speed / attitude / altitude / tank).
    const dial = (x, y, r, frac, label, col) => {
      ctx.fillStyle = '#10151b'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(216,184,120,0.85)'; ctx.lineWidth = 2; ctx.stroke();
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI * 0.75 + i / 10 * Math.PI * 1.5;
        ctx.strokeStyle = 'rgba(243,232,210,0.8)'; ctx.lineWidth = i % 5 ? 1 : 2;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * (r - 6), y + Math.sin(a) * (r - 6));
        ctx.lineTo(x + Math.cos(a) * (r - 2), y + Math.sin(a) * (r - 2)); ctx.stroke();
      }
      const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
      ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * (r - 10), y + Math.sin(a) * (r - 10)); ctx.stroke();
      ctx.fillStyle = '#d8b878'; ctx.beginPath(); ctx.arc(x, y, 3.6, 0, 7); ctx.fill();
      ctx.fillStyle = '#e8dcc0'; ctx.font = '700 10px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(label, x, y + r - 7);
    };
    const gy = H - 86;
    dial(W / 2 - 92, gy, 44, p.speed * 3.6 / 300, 'SPD', '#f3e8d2');
    // Attitude ball
    ctx.save();
    ctx.beginPath(); ctx.arc(W / 2 + 8, gy, 44, 0, 7); ctx.clip();
    ctx.translate(W / 2 + 8, gy); ctx.rotate(p.roll);
    ctx.fillStyle = '#4a7ea6'; ctx.fillRect(-60, -60 + p.pitch * 90, 120, 60);
    ctx.fillStyle = '#7a5a3c'; ctx.fillRect(-60, p.pitch * 90, 120, 60);
    ctx.fillStyle = '#fff'; ctx.fillRect(-60, p.pitch * 90 - 1.4, 120, 2.8);
    ctx.restore();
    ctx.strokeStyle = 'rgba(216,184,120,0.85)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(W / 2 + 8, gy, 44, 0, 7); ctx.stroke();
    ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(W / 2 - 22, gy); ctx.lineTo(W / 2 - 4, gy);
    ctx.moveTo(W / 2 + 20, gy); ctx.lineTo(W / 2 + 38, gy); ctx.stroke();
    dial(W / 2 + 108, gy, 44, Math.max(0, p.alt - terrainHeight(p.x, p.y)) / 900, 'ALT', '#d8b878');
    // Prop blur arcs at the edges only.
    ctx.strokeStyle = 'rgba(30,28,28,0.16)'; ctx.lineWidth = 26;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(W / 2 + side * 330, H * 0.42, 150, side > 0 ? 2.4 : -0.7, side > 0 ? 3.6 : 0.5);
      ctx.stroke();
    }
  }
}
