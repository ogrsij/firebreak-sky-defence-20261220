// FIREBREAK renderer: a software-3D valley at dusk — faceted terrain, pine
// forest, the lake, burning front with flame and smoke, villages, the strip,
// and the red-and-white water bomber in chase or cockpit view.
import { terrainHeight, groundKind, hash2, lakeFactor, LAKE, RUNWAY, ASSETS, CELL, GRID } from './world.js';
import { clamp } from './flight.js';

export const W = 1280, H = 720;

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function css(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }

export class Renderer {
  constructor(ctx) {
    this.ctx = ctx; this.time = 0; this.dropBlend = 0; this.pendingLabels = [];
    this.camHeading = null; this.camRoll = 0; this.camPitch = 0; this.focal = 620;
  }
  // Camera sits behind/above the aircraft (chase) or at the pilot's eyes.
  // Heading, roll and pitch lag the airframe slightly, giving the shot
  // inertia; speed widens the focal length for a gentle FOV rush.
  projectRaw(cam, x, y, z) {
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.alt;
    return {
      fwd: dx * Math.sin(cam.heading) + dy * Math.cos(cam.heading),
      right: dx * Math.cos(cam.heading) - dy * Math.sin(cam.heading), dz,
    };
  }
  projectCam(cam, q) {
    if (q.fwd < 18) return null;
    const f = cam.focal / q.fwd;
    const horizon = H * 0.46 + cam.pitch * 520;
    let sx = W / 2 + q.right * f, sy = horizon - q.dz * f;
    const tilt = -cam.roll * (cam.cockpit ? 0.72 : 0.34);
    const cx = sx - W / 2, cy = sy - H * 0.46;
    sx = W / 2 + cx * Math.cos(tilt) - cy * Math.sin(tilt);
    sy = H * 0.46 + cx * Math.sin(tilt) + cy * Math.cos(tilt);
    return { sx, sy, f, fwd: q.fwd, right: q.right };
  }
  project(cam, x, y, z) { return this.projectCam(cam, this.projectRaw(cam, x, y, z)); }
  // Sutherland–Hodgman clip against the near plane in camera space.
  // Discarding a whole terrain quad when one corner passes behind the
  // camera punched black/white holes in the mesh (v5 scoop/cover shots).
  clipNear(cam, worldPts) {
    let poly = worldPts.map(([x, y, z]) => this.projectRaw(cam, x, y, z));
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const aIn = a.fwd >= 18, bIn = b.fwd >= 18;
      if (aIn) out.push(a);
      if (aIn !== bIn) {
        const t = (18 - a.fwd) / (b.fwd - a.fwd);
        out.push({ fwd: 18, right: a.right + (b.right - a.right) * t,
                   dz: a.dz + (b.dz - a.dz) * t });
      }
    }
    return out.map(q => this.projectCam(cam, q)).filter(Boolean);
  }
  drawScene(state) {
    const { ctx } = this;
    this.time = state.time;
    const p = state.plane, mission = state.mission;
    const cockpit = state.view === 'cockpit';
    // Lagged camera state: heading follows with inertia so a banked turn
    // reveals the aircraft from the diagonal rear, not dead astern.
    if (this.camHeading === null) this.camHeading = p.heading;
    let dh = p.heading - this.camHeading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    this.camHeading += dh * (cockpit ? 0.5 : 0.16);
    this.camRoll += (p.roll - this.camRoll) * 0.14;
    this.camPitch += (p.pitch - this.camPitch) * 0.18;
    const targetFocal = 620 - clamp((p.speed - 46) / 60, 0, 1) * 92;
    this.focal += (targetFocal - this.focal) * 0.05;
    const back = cockpit ? 0 : 118, up = cockpit ? 4 : 62;
    // Lateral offset opposite the bank (never while scooping: level shot).
    const side = cockpit || p.scooping ? 0 : -this.camRoll * 46;
    const cam = {
      x: p.x - Math.sin(this.camHeading) * back + Math.cos(this.camHeading) * side,
      y: p.y - Math.cos(this.camHeading) * back - Math.sin(this.camHeading) * side,
      alt: p.alt + up - Math.abs(this.camRoll) * 10,
      heading: this.camHeading,
      pitch: this.camPitch * 0.62,
      roll: this.camRoll, focal: this.focal, cockpit,
    };
    // While water is falling, tilt the chase camera down so the sheet
    // stays in frame below the aircraft instead of leaving the bottom.
    this.dropBlend += ((state.parcels.length && !cockpit ? 1 : 0) - this.dropBlend) * 0.16;
    cam.pitch -= this.dropBlend * 0.3;
    this.sky(cam, mission);
    this.distantRidges(cam, mission);
    this.terrain(cam, state);
    this.pendingLabels = [];
    this.assets(cam, state);
    this.fire(cam, state);
    this.waterParcels(cam, state);
    this.drawLabels();
    if (!cockpit) this.aircraft(cam, state);
    else this.cockpitFrame(state);
    if (state.aim && !p.onGround) this.aimMarker(cam, state);
    // Firelight wash + cinematic vignette, tied to actual heat below.
    const heat = clamp(state.heatBelow || 0, 0, 1.4);
    if (heat > 0.04) {
      const fg = ctx.createRadialGradient(W / 2, H * 0.72, 60, W / 2, H * 0.72, 640);
      fg.addColorStop(0, `rgba(255,126,44,${0.16 * heat})`);
      fg.addColorStop(1, 'rgba(255,90,30,0)');
      ctx.fillStyle = fg; ctx.fillRect(0, 0, W, H);
    }
    if (!this.vignette) {  // pre-rendered once: full-screen gradients cost fps
      this.vignette = document.createElement('canvas');
      this.vignette.width = W; this.vignette.height = H;
      const vc = this.vignette.getContext('2d');
      const vg = vc.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
      vg.addColorStop(0, 'rgba(8,10,16,0)'); vg.addColorStop(1, 'rgba(8,10,16,0.3)');
      vc.fillStyle = vg; vc.fillRect(0, 0, W, H);
    }
    ctx.drawImage(this.vignette, 0, 0);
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
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // Low sun to the west; its bearing moves across the sky as you turn.
    const sunBearing = -Math.PI / 2;
    let rel = sunBearing - cam.heading;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    if (Math.abs(rel) < 1.15) {
      const sx = W / 2 + Math.tan(rel) * cam.focal;
      const sy = horizon - 46 - dusk * 10 + (sx - W / 2) * Math.sin(-cam.roll * 0.34);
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
    for (let i = 0; i < 16; i++) {
      const a = hash2(i, 31) * Math.PI * 2;
      let rel2 = a - cam.heading;
      while (rel2 > Math.PI) rel2 -= Math.PI * 2;
      while (rel2 < -Math.PI) rel2 += Math.PI * 2;
      if (Math.abs(rel2) > 1.2) continue;
      const sx = W / 2 + Math.tan(rel2) * cam.focal;
      const sy = 40 + hash2(i, 47) * (horizon - 150);
      const s = 46 + hash2(i, 59) * 110;
      for (let k = 0; k < 5; k++) {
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
    // Five receding ranges (v5 depth): each nearer layer is darker,
    // greener and lower, with its own irregular ridge line — the
    // midground must never meet the distance in one straight wall.
    const layers = [
      { amp: 118, base: horizon - 6, col: mix([122, 148, 172], [88, 88, 122], mission.dusk), snow: 0.5 },
      { amp: 92, base: horizon + 16, col: mix([88, 124, 140], [66, 76, 104], mission.dusk), snow: 0.3 },
      { amp: 70, base: horizon + 38, col: mix([62, 108, 104], [52, 70, 88], mission.dusk), snow: 0.14 },
      { amp: 52, base: horizon + 62, col: mix([48, 98, 76], [44, 64, 70], mission.dusk), snow: 0 },
      { amp: 36, base: horizon + 90, col: mix([40, 90, 60], [38, 58, 58], mission.dusk), snow: 0 },
    ];
    for (const [li, L] of layers.entries()) {
      ctx.fillStyle = css(L.col, 0.92);
      ctx.beginPath(); ctx.moveTo(-40, L.base + 90);
      const peaks = [];
      for (let x = -40; x <= W + 40; x += 26) {
        const worldA = cam.heading + Math.atan2(x - W / 2, cam.focal);
        const n = Math.sin(worldA * 5 + li * 2.4) * 0.46 + Math.sin(worldA * 13 + li * 1.7) * 0.34 +
          Math.sin(worldA * 29 + li) * 0.2 + Math.sin(worldA * 53) * 0.08;
        const y = L.base - (0.22 + Math.abs(n)) * L.amp;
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
    // Ground base under the whole frame first: any mesh gap reads as
    // hazy valley floor, never black void or bare sky below the horizon.
    const horizon = H * 0.46 + cam.pitch * 520;
    const base = ctx.createLinearGradient(0, horizon - 60, 0, H);
    const duskB = state.mission.dusk;
    base.addColorStop(0, css(mix([96, 124, 112], [92, 78, 88], duskB)));
    base.addColorStop(0.35, css(mix([52, 96, 62], [54, 66, 62], duskB)));
    base.addColorStop(1, css(mix([30, 72, 44], [30, 48, 42], duskB)));
    // Irregular top edge following a far tree line: a straight fill
    // edge read as a giant green wall against the ridges (v6 cover).
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.moveTo(-40, H);
    for (let x = -40; x <= W + 40; x += 34) {
      const worldA = cam.heading + Math.atan2(x - W / 2, cam.focal);
      const n = Math.sin(worldA * 9 + 1.3) * 16 + Math.sin(worldA * 23) * 9 + Math.sin(worldA * 47) * 4;
      ctx.lineTo(x, horizon + 74 + n);
    }
    ctx.lineTo(W + 40, H); ctx.closePath(); ctx.fill();
    // Distant canopy speckle on the skirt so it reads as forest depth.
    ctx.fillStyle = 'rgba(24,58,36,0.35)';
    for (let i = 0; i < 130; i++) {
      const sx = hash2(i, 77) * W;
      const sy = horizon + 92 + hash2(i, 91) * 130;
      const r = 3 + hash2(i, 55) * 7;
      ctx.beginPath(); ctx.moveTo(sx, sy - r * 1.6);
      ctx.lineTo(sx - r, sy); ctx.lineTo(sx + r, sy); ctx.closePath(); ctx.fill();
    }
    const step = 128, range = 1700;
    const cells = [];
    const gx0 = Math.floor((cam.x - range) / step), gx1 = Math.floor((cam.x + range) / step);
    const gy0 = Math.floor((cam.y - range) / step), gy1 = Math.floor((cam.y + range) / step);
    for (let gy = gy0; gy < gy1; gy++) for (let gx = gx0; gx < gx1; gx++) {
      const x = gx * step, y = gy * step;
      const cx = x + step / 2, cy = y + step / 2;
      const dist = Math.hypot(cx - cam.x, cy - cam.y);
      if (dist > range) continue;
      const pts = this.clipNear(cam,
        [[x, y], [x + step, y], [x + step, y + step], [x, y + step]]
          .map(([px, py]) => [px, py, terrainHeight(px, py)]));
      if (pts.length < 3) continue;
      cells.push({ pts, cx, cy, dist, gx, gy });
    }
    cells.sort((a, b) => b.dist - a.dist);
    const dusk = state.mission.dusk;
    // Ground colour at any point, blended by height, moisture and a
    // fine noise field so neighbouring patches melt into each other
    // instead of meeting in hard 128 m colour steps (v10 environment).
    const groundCol = (wx, wy) => {
      const kind = groundKind(wx, wy);
      const hh = terrainHeight(wx, wy);
      const fc = state.fire.idx(wx, wy);
      const fs2 = fc >= 0 ? state.fire.cells[fc] : 0;
      const nz = hash2(Math.floor(wx / 64), Math.floor(wy / 64)) * 0.6 +
        hash2(Math.floor(wx / 256), Math.floor(wy / 256)) * 0.4;
      let col;
      if (kind === 'water') {
        const depth = clamp(1 - lakeFactor(wx, wy), 0, 1);
        col = mix(mix([104, 172, 188], [18, 72, 122], depth), [70, 80, 126], dusk * 0.42);
        // Sunset specular path: glitter where the view grazes west.
        const viewA = Math.atan2(wx - cam.x, wy - cam.y);
        let rel = viewA + Math.PI / 2;
        while (rel > Math.PI) rel -= Math.PI * 2;
        while (rel < -Math.PI) rel += Math.PI * 2;
        // Smooth wave glitter, not hash blocks: angular specular
        // patches read as white polygons on the shore (v10).
        const wave = 0.5 + 0.5 * Math.sin(wx * 0.021 + Math.sin(wy * 0.017) * 3.1) *
          Math.sin(wy * 0.026 + Math.sin(wx * 0.013) * 2.4);
        const spec = Math.exp(-rel * rel * 5.5) * (0.3 + wave * 0.7);
        col = mix(col, [255, 196, 128], clamp(spec, 0, 0.55));
      }
      else if (kind === 'runway') col = [88, 84, 80];
      else if (fs2 === 2) col = mix([30, 26, 24], [58, 48, 40], nz);
      else if (fs2 === 3) col = mix([40, 74, 54], [66, 98, 66], nz);
      else if (kind === 'rock') col = mix([96, 90, 88], [126, 116, 106], nz);
      else if (kind === 'alpine') col = mix([96, 118, 98], [176, 186, 190], clamp((hh - 480) / 330, 0, 1));
      else if (kind === 'settled') col = mix([138, 126, 88], [164, 150, 104], nz);
      else {
        col = mix(mix([24, 68, 36], [76, 122, 54], nz), [112, 132, 68],
          clamp((hh - 240) / 720, 0, 0.42));
        if (nz > 0.82) col = mix(col, [128, 116, 58], 0.35);   // dry clearings
      }
      // Slope shading from the west sun, both axes, low contrast.
      const shade = 0.93 + clamp((terrainHeight(wx + 90, wy) - hh) / 300, -0.1, 0.11) +
        clamp((terrainHeight(wx, wy + 90) - hh) / 900, -0.04, 0.04);
      return col.map(v => v * shade);
    };
    for (const c of cells) {
      const kind = groundKind(c.cx, c.cy);
      const fireCell = state.fire.idx(c.cx, c.cy);
      const fs = fireCell >= 0 ? state.fire.cells[fireCell] : 0;
      const fog = clamp((c.dist - 1100) / 2600, 0, 0.58);
      const fogCol = mix([168, 178, 170], [132, 104, 102], dusk);
      // 2x2 sub-patches with their own blended colour: the big flat
      // triangles of v9 become rolling, mottled ground.
      const sub = c.dist < 1150 ? 2 : 1, ss = step / sub;
      for (let sj = 0; sj < sub; sj++) for (let si = 0; si < sub; si++) {
        const x0 = c.gx * step + si * ss, y0 = c.gy * step + sj * ss;
        const pts = sub === 1 ? c.pts : this.clipNear(cam,
          [[x0, y0], [x0 + ss, y0], [x0 + ss, y0 + ss], [x0, y0 + ss]]
            .map(([px, py]) => [px, py, terrainHeight(px, py)]));
        if (pts.length < 3) continue;
        const col = mix(groundCol(x0 + ss / 2, y0 + ss / 2), fogCol, fog);
        ctx.fillStyle = css(col);
        ctx.beginPath();
        ctx.moveTo(pts[0].sx, pts[0].sy);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = css(col); ctx.lineWidth = 1.6; ctx.stroke();
      }
      if (kind === 'water' && c.dist < 2200) {                     // ripples + sun glitter
        for (let r = 0; r < 5; r++) {
          const ph = hash2(c.gx * 3 + r, c.gy * 5) * 6.28 + this.time * (0.7 + r * 0.23);
          const q = c.pts[r % c.pts.length];   // clipped quads may have <4 pts
          const warm = r % 2 === 0;
          ctx.strokeStyle = `rgba(${warm ? '255,214,150' : '190,226,248'},${0.14 + 0.13 * Math.sin(ph)})`;
          ctx.lineWidth = Math.max(1, 2 * q.f);
          const gx2 = q.sx + (hash2(r, c.gx) - 0.5) * step * q.f * 0.7;
          ctx.beginPath();
          ctx.moveTo(gx2 - step * q.f * 0.2, q.sy + Math.sin(ph) * 2);
          ctx.quadraticCurveTo(gx2, q.sy - 3 * q.f, gx2 + step * q.f * 0.2, q.sy + Math.cos(ph) * 2);
          ctx.stroke();
        }
        // Foam lace along the shoreline: short broken dashes hugging
        // the water edge, never a closed white polygon outline (v10).
        if (lakeFactor(c.cx, c.cy) > 0.82) {
          ctx.lineCap = 'round';
          for (let i = 0; i < c.pts.length; i++) {
            const a = c.pts[i], b = c.pts[(i + 1) % c.pts.length];
            for (let seg = 0; seg < 3; seg++) {
              if (hash2(c.gx * 17 + i * 3 + seg, c.gy * 13) < 0.42) continue;
              const t0 = seg / 3 + 0.06, t1 = seg / 3 + 0.26;
              ctx.strokeStyle = `rgba(238,250,252,${0.16 + hash2(seg, c.gx + i) * 0.2})`;
              ctx.lineWidth = Math.max(1, 2.2 * a.f);
              ctx.beginPath();
              ctx.moveTo(a.sx + (b.sx - a.sx) * t0, a.sy + (b.sy - a.sy) * t0);
              ctx.lineTo(a.sx + (b.sx - a.sx) * t1, a.sy + (b.sy - a.sy) * t1);
              ctx.stroke();
            }
          }
        }
      }
      // Varied pines on near forest; charred trunks where burned, dark wet
      // canopy where soaked. Three silhouettes, trunks and layered crowns.
      if ((kind === 'forest' || fs === 2) && c.dist < 1650) {
        // Canopy texture first: many small crowns so the valley reads as
        // continuous forest at screenshot size, then hero pines on top.
        if (fs !== 2) {
          const dots = c.dist < 900 ? 5 : c.dist < 1400 ? 3 : 2;
          for (let dI = 0; dI < dots; dI++) {
            const dx = c.cx + (hash2(c.gx * 13 + dI, c.gy * 7) - 0.5) * step;
            const dy = c.cy + (hash2(c.gx * 5, c.gy * 13 + dI) - 0.5) * step;
            if (groundKind(dx, dy) === 'water') continue;
            const q = this.project(cam, dx, dy, terrainHeight(dx, dy));
            if (!q) continue;
            const r = Math.max(1.2, (6 + hash2(dI, c.gx) * 12) * q.f);
            const hv = hash2(dI * 3, c.gy);
            // Conifer forest throughout: spruce dark to pine mid to
            // larch olive. Round broadleaf crowns read as polka dots /
            // eggs at screenshot size (v10), so every crown is a spire.
            const tone = hv > 0.86 ? [96, 124, 54] :
              mix([16, 50, 28], [72, 116, 52], hv);
            // Long dusk shadow thrown east of every crown.
            ctx.fillStyle = 'rgba(14,34,22,0.34)';
            ctx.beginPath();
            ctx.ellipse(q.sx + r * 0.9, q.sy + r * 0.12, r * 1.15, r * 0.3, 0, 0, 7);
            ctx.fill();
            // Tiered conifer silhouette: three jagged skirts narrowing
            // to a spire, shaded east / lit west, never a round blob.
            const lean2 = (hash2(dI, c.gy * 3) - 0.5) * r * 0.44;
            const topY = q.sy - r * (1.7 + hv * 0.9);
            const skirt = (sideSign, col) => {
              ctx.fillStyle = col;
              ctx.beginPath();
              ctx.moveTo(q.sx + lean2, topY);
              for (let k = 1; k <= 3; k++) {
                const fy = topY + (q.sy - topY) * k / 3;
                const fw = r * (0.2 + k * 0.21) * sideSign;
                ctx.lineTo(q.sx + lean2 * (1 - k / 3) + fw, fy - r * 0.16);
                ctx.lineTo(q.sx + lean2 * (1 - k / 3) + fw * 0.62, fy);
              }
              ctx.lineTo(q.sx, q.sy);
              ctx.closePath(); ctx.fill();
            };
            skirt(-1, css(mix(mix(tone, [255, 190, 120], 0.16), [150, 160, 150], fog), 0.95));
            skirt(1, css(mix(mix(tone, [8, 30, 18], 0.34), [130, 140, 132], fog), 0.95));
          }
        }
        const cluster = hash2(Math.floor(c.gx / 3), Math.floor(c.gy / 3));
        const n = Math.round((c.dist < 850 ? 5 : c.dist < 1400 ? 3 : 1) * (0.45 + cluster * 1.1));
        for (let t = 0; t < n; t++) {
          const tx = c.cx + (hash2(c.gx * 7 + t, c.gy) - 0.5) * step;
          const ty = c.cy + (hash2(c.gx, c.gy * 7 + t) - 0.5) * step;
          if (groundKind(tx, ty) === 'water') continue;
          const base = this.project(cam, tx, ty, terrainHeight(tx, ty));
          if (!base) continue;
          const variety = hash2(t * 31 + c.gx, c.gy * 17);
          const th = Math.min(56, (17 + variety * 26) * base.f);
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
          const tiers = 3;
          for (let k = 0; k < tiers; k++) {
            const ty2 = base.sy - th * (0.16 + k * 0.26);
            const tw = th * (0.3 - k * 0.07);
            const topY = ty2 - th * 0.36;
            // Jagged skirt edges (branch notches) instead of clean
            // triangles, west tier sunlit, east tier in shade.
            const tier = (sign, col) => {
              ctx.fillStyle = col;
              ctx.beginPath(); ctx.moveTo(base.sx, topY);
              ctx.lineTo(base.sx + sign * tw * 0.55, ty2 - th * 0.13);
              ctx.lineTo(base.sx + sign * tw * 0.4, ty2 - th * 0.1);
              ctx.lineTo(base.sx + sign * tw, ty2);
              ctx.lineTo(base.sx + sign * tw * 0.2, ty2);
              ctx.closePath(); ctx.fill();
            };
            tier(-1, css(mix(lit, [170, 140, 124], fog)));
            tier(1, css(mix(green, [150, 120, 110], fog)));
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
      if (label && dist < 3000 && label.sx > 40 && label.sx < W - 40) {
        ctx.font = '600 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        const text = `${a.name}  ${st.savedPct}%`;
        const w = ctx.measureText(text).width + 16;
        // Keep clear of the aircraft silhouette and every HUD panel:
        // try offsets around the anchor, take the first collision-free one.
        // Centre warning stack (STALL / THERMAL / LOW FUEL / message)
        // is dynamic: labels must dodge wherever it currently sits.
        const warnCount = (state.plane.stalled ? 1 : 0) +
          (state.heatBelow > 0.4 ? 1 : 0) +
          (state.plane.fuel < 18 && !state.plane.onGround ? 1 : 0) +
          (state.message && state.time < state.messageUntil ? 1 : 0);
        const blocked = [
          ...(state.view === 'cockpit'
            ? [[0, 0, 96, H], [W - 110, 0, 110, H], [80, H - 180, W - 160, 180]]
            : [[400, 165, 480, 400]]), // aircraft wingspan / cockpit pillars+panel
          [10, 8, 370, 104], [442, 8, 396, 62], [1034, 8, 238, 316],
          [10, H - 158, 402, 150], [942, H - 158, 330, 150],
          ...(warnCount ? [[W / 2 - 330, 92, 660, warnCount * 44 + 8]] : []),
          ...this.pendingLabels.map(L => [L.lx - L.w / 2, L.ly - 14, L.w, 24]),
        ];
        const hits = (x, y) => blocked.some(([bx, by, bw, bh]) =>
          x + w / 2 > bx && x - w / 2 < bx + bw && y + 10 > by && y - 14 < by + bh);
        let placed = null;
        for (const [ox, oy] of [[0, 0], [0, -44], [0, 40], [-150, -20], [150, -20],
                                [0, -88], [-210, 24], [210, 24], [0, 84]]) {
          const lx = Math.max(w / 2 + 14, Math.min(W - w / 2 - 14, label.sx + ox));
          const ly = Math.max(24, Math.min(H - 24, label.sy + oy));
          if (!hits(lx, ly)) { placed = [lx, ly]; break; }
        }
        if (placed) this.pendingLabels.push({
          lx: placed[0], ly: placed[1], ax: label.sx, ay: label.sy,
          w, text, burning: st.burning > 0,
        });
      }
    }
  }
  drawLabels() {
    const { ctx } = this;
    ctx.font = '600 13px system-ui, sans-serif'; ctx.textAlign = 'center';
    for (const L of this.pendingLabels) {
      if (Math.abs(L.lx - L.ax) > 26 || Math.abs(L.ly - L.ay) > 26) {
        ctx.strokeStyle = 'rgba(255,233,189,0.55)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(L.ax, L.ay); ctx.lineTo(L.lx, L.ly + 4); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(16,20,26,0.7)';
      ctx.fillRect(L.lx - L.w / 2, L.ly - 12, L.w, 20);
      ctx.fillStyle = L.burning ? '#ffb27a' : '#ffe9bd';
      ctx.fillText(L.text, L.lx, L.ly + 2);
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
    const density = clamp(items.length / 90, 0.45, 1.5);   // bigger fire, denser smoke
    for (const it of items) {
      const base = this.project(cam, it.x, it.y, terrainHeight(it.x, it.y));
      if (!base) continue;
      const seed = hash2(it.gx * 13, it.gy * 29);
      // Visual flame size is tuned separately from simulation heat: the
      // capped heat (for drop balance) must not shrink the fire's look.
      const visualHeat = clamp(0.72 + it.heat * 0.42, 0.72, 1.5);
      const s = Math.min(48, Math.max(2, 21 * base.f * visualHeat * (0.85 + seed * 0.5)));
      const lean = Math.sin(fire.windDir - cam.heading) * s * (1.1 + fire.wind * 0.15);
      // Smoke: overlapping irregular masses, each a cluster of offset lobes
      // with its own tone, rising and shearing downwind.
      const masses = it.dist < 1600 ? 3 : 2;
      for (let k = 0; k < masses; k++) {
        const t = k / masses;
        const rise = (this.time * 0.14 + seed + k * 0.27) % 1;
        const px = base.sx + lean * (t + rise * 0.8) * 1.9 +
          Math.sin(this.time * 0.5 + seed * 9 + k * 2.1) * s * 0.3;
        const py = base.sy - s * (1.5 + t * 3.4 + rise * 1.3);
        const pr = s * (1.25 + t * 2.5) * density * (0.85 + hash2(k, it.gx) * 0.4);
        const lobes = 3;
        for (let L = 0; L < lobes; L++) {
          const la = hash2(it.gx * 3 + L, it.gy + k * 7) * 6.28;
          const lx = px + Math.cos(la) * pr * 0.42, ly = py + Math.sin(la) * pr * 0.26;
          const lr = pr * (0.42 + hash2(L, it.gy * 3 + k) * 0.34);
          const tone = 52 + hash2(L * 7, k + it.gx) * 66 + (k === 0 ? 26 : 0);
          const g = ctx.createRadialGradient(lx, ly - lr * 0.45, 1, lx, ly, lr);
          g.addColorStop(0, `rgba(${tone + 30},${tone + 14},${tone + 10},${Math.min(0.9,(0.85 - t * 0.25) * density)})`);
          g.addColorStop(0.6, `rgba(${tone},${tone - 4},${tone},${(0.58 - t * 0.2) * density})`);
          g.addColorStop(1, `rgba(${tone - 12},${tone - 14},${tone - 10},0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          // Irregular outline, not an ellipse: radius wobbles by angle.
          for (let aI = 0; aI <= 9; aI++) {
            const a = aI / 9 * Math.PI * 2;
            const rr = lr * (0.82 + hash2(Math.floor(a * 3) + L * 11, it.gy + k) * 0.36);
            const vx = lx + Math.cos(a) * rr * 1.22, vy = ly + Math.sin(a) * rr * 0.74;
            aI ? ctx.lineTo(vx, vy) : ctx.moveTo(vx, vy);
          }
          ctx.closePath(); ctx.fill();
        }
      }
      // Orange firelight on the forest floor, feathered to nothing at
      // every edge: the gradient is drawn in squashed space so its
      // falloff matches the ellipse (a circular gradient clipped by a
      // flat ellipse left a hard orange oval, v10).
      ctx.save();
      ctx.translate(base.sx, base.sy); ctx.scale(1, 0.26);
      const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, s * 2.3);
      glow.addColorStop(0, 'rgba(255,158,54,0.72)');
      glow.addColorStop(0.4, 'rgba(244,104,34,0.36)');
      glow.addColorStop(0.75, 'rgba(232,84,28,0.13)');
      glow.addColorStop(1, 'rgba(255,90,30,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(0, 0, s * 2.3, 0, 7); ctx.fill();
      ctx.restore();
      // Lit smoke base: the underside of the column catches the fire.
      ctx.save();
      ctx.translate(base.sx, base.sy - s * 1.6); ctx.scale(1, 0.6);
      const under = ctx.createRadialGradient(0, 0, 1, 0, 0, s * 1.6);
      under.addColorStop(0, 'rgba(255,140,64,0.32)');
      under.addColorStop(0.65, 'rgba(255,110,44,0.12)');
      under.addColorStop(1, 'rgba(255,110,44,0)');
      ctx.fillStyle = under;
      ctx.beginPath(); ctx.arc(0, 0, s * 1.6, 0, 7); ctx.fill();
      ctx.restore();
      // Flame body: many small curved tongues merged into one irregular
      // silhouette per layer, dark red shell to white-hot core.
      const layers = [
        ['rgba(178,40,14,0.88)', 1.0], ['rgba(232,92,20,0.92)', 0.74],
        ['rgba(255,164,52,0.95)', 0.5], ['rgba(255,224,150,0.96)', 0.27],
      ];
      ctx.save();
      ctx.shadowColor = 'rgba(255,120,36,0.85)';
      ctx.shadowBlur = it.dist < 1100 ? Math.min(12, s * 0.3) : 0;
      for (const [col, k] of layers) {
        ctx.fillStyle = col;
        const tongues = it.dist < 1800 ? 15 : 6;
        for (let tI = 0; tI < tongues; tI++) {
          const hs = hash2(it.gx * 7 + tI * 3, it.gy * 11 + tI);
          const off = (hs - 0.5) * s * 1.25 * k;
          const flick = 0.82 + Math.sin(this.time * (6.5 + hs * 5) + seed * 24 + tI * 2.7) * 0.24;
          const hgt = s * (0.55 + hs * 0.75) * k * flick * visualHeat;
          const wid = s * (0.16 + hs * 0.14) * (0.55 + k * 0.6);
          const sway = Math.sin(this.time * 5.4 + tI * 3.1 + seed * 10) * s * 0.22 +
            Math.sin(this.time * 11 + tI * 5.3) * s * 0.06 + lean * 0.2 * k;
          const bx = base.sx + off, by = base.sy + s * 0.04;
          ctx.beginPath();
          ctx.moveTo(bx - wid, by);
          ctx.bezierCurveTo(bx - wid * 1.15, by - hgt * 0.34,
            bx - wid * 0.28 + sway * 0.4, by - hgt * 0.62, bx + sway, by - hgt);
          ctx.bezierCurveTo(bx + wid * 0.5 + sway * 0.5, by - hgt * 0.58,
            bx + wid * 1.1, by - hgt * 0.3, bx + wid, by);
          ctx.quadraticCurveTo(bx, by + s * 0.09, bx - wid, by);
          ctx.closePath(); ctx.fill();
        }
      }
      ctx.restore();
      if (it.dist < 1600) {                                  // embers
        ctx.fillStyle = 'rgba(255,196,102,0.95)';
        for (let e = 0; e < 9; e++) {
          const ph = (this.time * (0.45 + e * 0.16) + seed + e * 0.29) % 1;
          ctx.beginPath();
          ctx.arc(base.sx + lean * ph * 1.7 + Math.sin(ph * 11 + e * 2) * s * 0.24,
            base.sy - s * (0.6 + ph * 2.4), Math.max(0.8, s * 0.04 * (1 - ph)), 0, 7);
          ctx.fill();
        }
      }
    }
  }
  waterParcels(cam, state) {
    const { ctx } = this;
    const p = state.plane;
    if (p.scooping) {                                        // V-wake + foam
      // Sun glitter path and the airframe's broken reflection on the lake.
      const refl = ctx.createLinearGradient(0, H * 0.52, 0, H * 0.92);
      refl.addColorStop(0, 'rgba(255,214,160,0.20)');
      refl.addColorStop(1, 'rgba(255,214,160,0)');
      ctx.fillStyle = refl;
      ctx.beginPath();
      ctx.moveTo(W / 2 - 46, H * 0.54); ctx.lineTo(W / 2 + 46, H * 0.54);
      ctx.lineTo(W / 2 + 190, H * 0.94); ctx.lineTo(W / 2 - 190, H * 0.94);
      ctx.closePath(); ctx.fill();
      for (let i = 0; i < 34; i++) {
        const ry = H * 0.56 + hash2(i, Math.floor(this.time * 6)) * H * 0.34;
        const rw = 18 + (ry / H) * 150;
        ctx.strokeStyle = i % 4 ? 'rgba(240,252,255,0.4)' : 'rgba(192,64,40,0.34)';
        ctx.lineWidth = 2 + hash2(i, 3) * 3;
        const rx = W / 2 + (hash2(i * 7, 2) - 0.5) * rw * 1.5;
        ctx.beginPath(); ctx.moveTo(rx - rw * 0.32, ry); ctx.lineTo(rx + rw * 0.32, ry); ctx.stroke();
      }
      for (let i = 1; i <= 10; i++) {
        const bx = p.x - Math.sin(p.heading) * i * 48;
        const by = p.y - Math.cos(p.heading) * i * 48;
        const q = this.project(cam, bx, by, terrainHeight(bx, by) + 3);
        if (!q) continue;
        const wdt = i * 30 * q.f;
        ctx.strokeStyle = `rgba(232,250,255,${Math.max(0.08, 0.72 - i * 0.065)})`;
        ctx.lineWidth = Math.max(1.2, 5 * q.f);
        ctx.beginPath();
        ctx.moveTo(q.sx - wdt, q.sy + i * 2.4 * q.f);
        ctx.quadraticCurveTo(q.sx, q.sy - 5 * q.f, q.sx + wdt, q.sy + i * 2.4 * q.f);
        ctx.stroke();
        ctx.fillStyle = `rgba(240,252,255,${0.5 - i * 0.05})`;
        for (let dI = 0; dI < 5; dI++) {
          const fx = q.sx + (hash2(i * 7 + dI, Math.floor(this.time * 8)) - 0.5) * wdt * 1.7;
          ctx.beginPath(); ctx.arc(fx, q.sy + (hash2(dI, i) - 0.5) * 8 * q.f,
            Math.max(1, 3.4 * q.f), 0, 7); ctx.fill();
        }
      }
    }
    for (const w of state.parcels) {
      // A widening translucent sheet along the actual fall trajectory:
      // narrow at the doors, billowing as it drops, white foam at the edges.
      const pts = (w.trail && w.trail.length > 2 ? w.trail : [w])
        .map(t => this.project(cam, t.x, t.y, t.alt)).filter(Boolean);
      if (!pts.length) continue;
      const head = pts[pts.length - 1];
      // Curtain from the bomb doors to the falling head: narrow at the
      // hull, billowing wider as it drops, streaked and foam-edged.
      const top = { sx: W / 2, sy: H * 0.56 - this.dropBlend * 122 + 44 };
      const botW = Math.min(118, Math.max(22, 84 * head.f * (0.55 + w.amount / 120)));
      const topW = botW * 0.18;
      for (const [scale, col] of [[1, 'rgba(126,196,238,0.10)'],
                                  [0.66, 'rgba(178,226,250,0.14)'],
                                  [0.36, 'rgba(236,252,255,0.18)']]) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(top.sx - topW * scale, top.sy);
        // Concave sides and a ragged lower edge: a falling band of water
        // dispersing under gravity, never a smooth dome.
        ctx.bezierCurveTo(top.sx - botW * scale * 0.34, top.sy + (head.sy - top.sy) * 0.38,
          head.sx - botW * scale * 0.78, top.sy + (head.sy - top.sy) * 0.72,
          head.sx - botW * scale, head.sy);
        for (let i = 1; i <= 6; i++) {
          const fx = head.sx - botW * scale + (2 * botW * scale) * i / 6;
          const fy = head.sy + Math.sin(i * 2.7 + w.seed) * botW * 0.055 + botW * 0.03;
          ctx.lineTo(fx, fy);
        }
        ctx.bezierCurveTo(head.sx + botW * scale * 0.78, top.sy + (head.sy - top.sy) * 0.72,
          top.sx + botW * scale * 0.34, top.sy + (head.sy - top.sy) * 0.38,
          top.sx + topW * scale, top.sy);
        ctx.closePath(); ctx.fill();
      }
      ctx.strokeStyle = 'rgba(240,252,255,0.5)'; ctx.lineWidth = 1.6;
      for (let i = -3; i <= 3; i++) {
        ctx.beginPath();
        ctx.moveTo(top.sx + i * topW * 0.26, top.sy + 4);
        ctx.quadraticCurveTo(head.sx + i * botW * 0.3, (top.sy + head.sy) / 2,
          head.sx + i * botW * 0.27, head.sy);
        ctx.stroke();
      }
      // Individual streams, spray and mist: the drop is an aggregate of
      // falling water, not a uniform translucent fan.
      ctx.lineCap = 'round';
      for (let i = 0; i < 90; i++) {
        const t0 = hash2(i * 7, w.seed * 3);
        const spread = (hash2(w.seed, i * 11) - 0.5) * 2;
        const x0 = top.sx + (head.sx - top.sx) * t0 + spread * (topW + (botW - topW) * t0);
        const y0 = top.sy + (head.sy - top.sy) * t0;
        const len = 14 + hash2(i, 5) * 42;
        ctx.strokeStyle = `rgba(${i % 3 ? '214,242,255' : '150,208,244'},${0.35 + hash2(i, 9) * 0.5})`;
        ctx.lineWidth = 1 + hash2(i * 3, 4) * 2.6;
        ctx.beginPath(); ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(x0 + spread * 7, y0 + len * 0.55,
          x0 + spread * 13, y0 + len);
        ctx.stroke();
      }
      for (let i = 0; i < 26; i++) {                          // mist puffs
        const t = 0.35 + hash2(i * 13, w.seed) * 0.65;
        const mx = top.sx + (head.sx - top.sx) * t +
          (hash2(w.seed * 7, i) - 0.5) * 2.3 * botW * t;
        const my = top.sy + (head.sy - top.sy) * t;
        const mr = 9 + hash2(i, 21) * 26;
        const mg = ctx.createRadialGradient(mx, my, 1, mx, my, mr);
        mg.addColorStop(0, 'rgba(240,252,255,0.34)');
        mg.addColorStop(1, 'rgba(240,252,255,0)');
        ctx.fillStyle = mg;
        ctx.beginPath(); ctx.ellipse(mx, my, mr * 1.3, mr * 0.72, 0, 0, 7); ctx.fill();
      }
      ctx.fillStyle = 'rgba(244,253,255,0.9)';
      for (let i = 0; i < 90; i++) {
        const t = hash2(i, w.seed);
        const ex = top.sx + (head.sx - top.sx) * t +
          (hash2(w.seed, i) - 0.5) * 2 * (topW + (botW - topW) * t);
        const ey = top.sy + (head.sy - top.sy) * t;
        ctx.beginPath(); ctx.arc(ex, ey, 1.2 + hash2(i * 3, w.seed) * 2.6, 0, 7); ctx.fill();
      }
    }
    for (const sp of state.splashes) {
      const q = this.project(cam, sp.x, sp.y, terrainHeight(sp.x, sp.y) + 8);
      if (!q) continue;
      const age = state.time - sp.t;
      const s = Math.min(190, (80 + age * 260) * q.f);
      ctx.strokeStyle = `rgba(214,244,255,${Math.max(0, 0.92 - age * 0.6)})`;
      ctx.lineWidth = Math.max(1.6, 7 * q.f);
      ctx.beginPath(); ctx.ellipse(q.sx, q.sy, s, s * 0.3, 0, 0, 7); ctx.stroke();
      ctx.strokeStyle = `rgba(240,252,255,${Math.max(0, 0.6 - age * 0.45)})`;
      ctx.beginPath(); ctx.ellipse(q.sx, q.sy, s * 0.62, s * 0.19, 0, 0, 7); ctx.stroke();
      ctx.fillStyle = `rgba(238,252,255,${Math.max(0, 0.75 - age * 0.55)})`;
      for (let i = 0; i < 14; i++) {
        const a = i / 14 * Math.PI * 2 + sp.x * 0.01;
        ctx.beginPath();
        ctx.arc(q.sx + Math.cos(a) * s * 0.7,
          q.sy - Math.abs(Math.sin(a)) * s * 0.42 - age * 30 * q.f,
          Math.max(1.2, s * 0.08), 0, 7);
        ctx.fill();
      }
      for (let k = 0; k < 9; k++) {                          // steam column
        const px = q.sx + (hash2(k, sp.x | 0) - 0.5) * s * 1.5;
        const py = q.sy - s * (0.24 + age * 0.95) - k * s * 0.2;
        const pr = s * (0.34 + k * 0.14 + age * 0.3);
        const g = ctx.createRadialGradient(px, py - pr * 0.4, 1, px, py, pr);
        g.addColorStop(0, `rgba(250,252,253,${Math.max(0, 0.78 - age * 0.34)})`);
        g.addColorStop(0.55, `rgba(232,240,244,${Math.max(0, 0.42 - age * 0.2)})`);
        g.addColorStop(1, 'rgba(246,250,252,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(px, py, pr * 1.25, pr * 0.74, 0, 0, 7); ctx.fill();
      }
    }
  }
  aimMarker(cam, state) {
    const { ctx } = this;
    const raw = this.projectRaw(cam, state.aim.x, state.aim.y,
      terrainHeight(state.aim.x, state.aim.y) + 6);
    const q = this.projectCam(cam, raw);
    // The true impact point is never faked: when it falls behind the
    // cockpit panel, below the frame or behind the aircraft, show a
    // direction cue at the edge of the visible area instead of a ring
    // drawn over the instruments (v9 cockpit overlap).
    const panelTop = cam.cockpit ? H - 176 : H - 24;
    const visible = q && q.sx > 30 && q.sx < W - 30 && q.sy > 70 && q.sy < panelTop;
    ctx.strokeStyle = state.plane.water >= 8 ? 'rgba(140,220,255,0.95)' : 'rgba(255,170,120,0.7)';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 2.5;
    if (visible) {
      const r = Math.min(120, Math.max(9, 120 * q.f));
      ctx.beginPath(); ctx.ellipse(q.sx, q.sy, r, r * 0.34, 0, 0, 7); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(q.sx - r * 0.4, q.sy); ctx.lineTo(q.sx + r * 0.4, q.sy);
      ctx.moveTo(q.sx, q.sy - r * 0.16); ctx.lineTo(q.sx, q.sy + r * 0.16);
      ctx.stroke();
      return;
    }
    // Direction from screen centre toward the real point (or straight
    // down when it is behind/below the nose), clamped inside the glass.
    let dx, dy;
    if (!q || raw.fwd < 18) { dx = clamp(raw.right, -1, 1) * 0.6; dy = 1; }
    else { dx = q.sx - W / 2; dy = q.sy - H * 0.42; }
    const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    // Keep the cue clear of the touch button stacks on both margins.
    const cx = clamp(W / 2 + dx * 430, state.touchMode ? 190 : 110,
      state.touchMode ? W - 190 : W - 110);
    const cy = clamp(H * 0.42 + dy * 210, 110, panelTop - 34);
    const dist = Math.round(Math.hypot(state.aim.x - state.plane.x,
      state.aim.y - state.plane.y));
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(Math.atan2(dy, dx));
    ctx.beginPath();
    ctx.moveTo(26, 0); ctx.lineTo(-12, -15); ctx.lineTo(-4, 0); ctx.lineTo(-12, 15);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`DROP AIM ${dist} m`, cx, cy + 36);
  }
  aircraft(cam, state) {
    // Chase view from above-behind: the airframe is drawn in plan-oblique
    // so its length reads — nose far and small, tail near, wing across the
    // middle, engines ahead of the leading edge, boat hull underneath.
    const { ctx } = this;
    const p = state.plane;
    ctx.save();
    // Diagonal-rear in a bank: the airframe slides opposite the turn and
    // foreshortens, so flank, hull depth and wing thickness read in 3D.
    const bank = p.scooping ? 0 : p.roll;
    ctx.translate(W / 2 + bank * 54,
      H * 0.58 + p.pitch * 26 - this.dropBlend * 122 + Math.abs(bank) * 14);
    ctx.rotate(-p.roll * 0.82);
    // Rear-above oblique: shear grows with bank so the flank, wing
    // thickness and nacelle depth stay visible instead of a flat
    // illustration simply rotating in the picture plane.
    // A constant rear-quarter bias keeps the view oblique even in level
    // flight; bank deepens it instead of creating it from nothing.
    const oblique = bank + (bank >= 0 ? 0.22 : -0.22);
    // Climb foreshortens the hull and lifts the tail toward camera;
    // descent stretches it away — posture, not just rotation.
    ctx.transform(1.08 * (1 - Math.abs(bank) * 0.12), oblique * 0.13,
      -oblique * 0.22, 1.1 * (1 - clamp(p.pitch, -1, 1) * 0.13), 0, 0);
    const IVORY = '#f4ecd8', IVORY_SH = '#c9b995', RED = '#c03924',
      RED_SH = '#8a2817', DARK = '#2e2b28';
    const agl = p.alt - terrainHeight(p.x, p.y);
    if (agl < 300) {
      ctx.fillStyle = `rgba(16,20,18,${0.3 * (1 - agl / 300)})`;
      ctx.beginPath(); ctx.ellipse(10, 96 + agl * 0.1, 118, 13, 0, 0, 7); ctx.fill();
    }
    // Wing underside + fuselage flank: offset copies in shadow tone give
    // thickness and a visible side wall, so banking reads as a solid
    // airframe seen from rear-above, not a flat illustration rotating.
    const flank = clamp(bank, -1, 1);
    ctx.fillStyle = 'rgba(84,66,48,0.85)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 10, -24 + Math.abs(flank) * 5);
      ctx.lineTo(side * 148, -38 + Math.abs(flank) * 5);
      ctx.lineTo(side * 148, -26);
      ctx.lineTo(side * 12, 2);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = flank >= 0 ? 'rgba(122,96,64,0.9)' : 'rgba(150,124,88,0.9)';
    ctx.beginPath();
    const fx0 = flank >= 0 ? 14 : -14;
    ctx.moveTo(fx0, -78);
    ctx.bezierCurveTo(fx0 + flank * 10, -40, fx0 + flank * 11, 0, fx0 * 0.45 + flank * 5, 62);
    ctx.lineTo(fx0 * 0.45, 62);
    ctx.bezierCurveTo(fx0 * 0.8, 0, fx0 * 0.85, -40, fx0 * 0.7, -74);
    ctx.closePath(); ctx.fill();
    // ---- tailplane (nearest, widest chord) with red tips
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(0, 52, 0, 78);
      g.addColorStop(0, IVORY); g.addColorStop(1, IVORY_SH);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(side * 4, 56); ctx.lineTo(side * 62, 62);
      ctx.lineTo(side * 64, 72); ctx.lineTo(side * 5, 74);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = RED;
      ctx.beginPath();
      ctx.moveTo(side * 48, 60.4); ctx.lineTo(side * 62, 62);
      ctx.lineTo(side * 64, 72); ctx.lineTo(side * 50, 71.4);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(96,84,66,0.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(side * 8, 68); ctx.lineTo(side * 60, 68.6); ctx.stroke();
    }
    // ---- main wing: swept, tapered, dihedral; lit top, shaded trailing edge
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(0, -34, 0, 8);
      g.addColorStop(0, '#faf3e0'); g.addColorStop(0.55, IVORY); g.addColorStop(1, IVORY_SH);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(side * 10, -30);                    // root leading edge
      ctx.lineTo(side * 148, -44);                   // tip leading (swept, raised)
      ctx.quadraticCurveTo(side * 156, -42, side * 154, -34);
      ctx.lineTo(side * 148, -26);                   // tip trailing
      ctx.lineTo(side * 12, 2);                      // root trailing
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(116,98,72,0.34)';        // trailing-edge shade
      ctx.beginPath();
      ctx.moveTo(side * 12, -6); ctx.lineTo(side * 148, -26);
      ctx.lineTo(side * 12, 2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = RED;                           // tip band following sweep
      ctx.beginPath();
      ctx.moveTo(side * 118, -40.6); ctx.lineTo(side * 148, -44);
      ctx.quadraticCurveTo(side * 156, -42, side * 154, -34);
      ctx.lineTo(side * 148, -26); ctx.lineTo(side * 120, -29.4);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(96,84,66,0.55)'; ctx.lineWidth = 1.1;
      ctx.beginPath();                               // flap/aileron hinge line
      ctx.moveTo(side * 20, -4); ctx.lineTo(side * 116, -28); ctx.stroke();
      for (const fx of [52, 86]) {                   // panel seams
        ctx.beginPath();
        ctx.moveTo(side * fx, -30 - fx * 0.095);
        ctx.lineTo(side * fx, -2 - fx * 0.19);
        ctx.stroke();
      }
    }
    // ---- long boat hull in plan-oblique: narrow bow far ahead, cabin,
    //      wing saddle, tapering rear fuselage to the tail cone
    const hullPath = () => {
      ctx.beginPath();
      ctx.moveTo(0, -104);                           // bow tip
      ctx.bezierCurveTo(11, -96, 17, -78, 19, -58);  // forebody
      ctx.bezierCurveTo(21, -38, 21, -16, 18, 6);    // cabin / saddle
      ctx.bezierCurveTo(15, 30, 10, 52, 5, 70);      // rear taper
      ctx.quadraticCurveTo(0, 76, -5, 70);
      ctx.bezierCurveTo(-10, 52, -15, 30, -18, 6);
      ctx.bezierCurveTo(-21, -16, -21, -38, -19, -58);
      ctx.bezierCurveTo(-17, -78, -11, -96, 0, -104);
      ctx.closePath();
    };
    const hull = ctx.createLinearGradient(-22, 0, 22, 0);
    hull.addColorStop(0, '#b7a37e'); hull.addColorStop(0.3, '#e9dcbc');
    hull.addColorStop(0.52, '#fbf5e4'); hull.addColorStop(0.78, '#e2d2ac');
    hull.addColorStop(1, '#9d8a64');
    ctx.fillStyle = hull; hullPath(); ctx.fill();
    // Red cheatlines converging with perspective along both flanks.
    for (const side of [-1, 1]) {
      ctx.fillStyle = RED;
      ctx.beginPath();
      ctx.moveTo(side * 13.5, -72);
      ctx.bezierCurveTo(side * 19.5, -40, side * 19, -8, side * 15.5, 22);
      ctx.bezierCurveTo(side * 12, 42, side * 8, 58, side * 4.6, 68);
      ctx.lineTo(side * 2.6, 66);
      ctx.bezierCurveTo(side * 6, 52, side * 10, 36, side * 13, 16);
      ctx.bezierCurveTo(side * 16.4, -10, side * 16.6, -42, side * 11, -70);
      ctx.closePath(); ctx.fill();
    }
    // Deck spine highlight + hull step shadow across the planing bottom.
    ctx.fillStyle = 'rgba(255,252,240,0.65)';
    ctx.beginPath();
    ctx.moveTo(-4.5, -92); ctx.quadraticCurveTo(0, -98, 4.5, -92);
    ctx.bezierCurveTo(6, -50, 5.5, 0, 3, 52);
    ctx.quadraticCurveTo(0, 58, -3, 52);
    ctx.bezierCurveTo(-5.5, 0, -6, -50, -4.5, -92);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(90,74,52,0.4)';
    ctx.fillRect(-16.5, 8, 33, 4.5);                 // the step
    // Metallic sun streak along the spine and wing roots.
    const streak = ctx.createLinearGradient(-8, -90, 8, 60);
    streak.addColorStop(0, 'rgba(255,236,196,0)');
    streak.addColorStop(0.45, 'rgba(255,240,210,0.75)');
    streak.addColorStop(1, 'rgba(255,236,196,0)');
    ctx.fillStyle = streak;
    ctx.beginPath();
    ctx.moveTo(-2.2, -94); ctx.lineTo(1.4, -94); ctx.lineTo(3.4, 54); ctx.lineTo(-0.6, 54);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,240,210,0.5)'; ctx.lineWidth = 2.4;
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(side * 16, -29); ctx.lineTo(side * 112, -41); ctx.stroke();
    }
    // Sunset rim light on the sunward flank + riveted panel lines, so
    // the metal reads as lit sheet, not flat colour.
    ctx.strokeStyle = 'rgba(255,170,96,0.85)'; ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-13, -76);
    ctx.bezierCurveTo(-19.5, -44, -19, -10, -15, 22);
    ctx.bezierCurveTo(-11.5, 42, -7.5, 58, -4.4, 68);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(96,84,66,0.45)'; ctx.lineWidth = 0.9;
    for (const py of [-52, -28, -2, 24, 46]) {
      const hw = 19 - Math.abs(py + 10) * 0.14;
      ctx.beginPath(); ctx.moveTo(-hw, py); ctx.quadraticCurveTo(0, py + 3.4, hw, py); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(90,76,56,0.55)';
    for (let i = 0; i < 9; i++) {
      const ry = -66 + i * 15, rx = 16.5 - i * 1.15;
      ctx.beginPath(); ctx.arc(-rx, ry, 1.05, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(rx, ry, 1.05, 0, 7); ctx.fill();
    }
    // Cockpit glass ahead of the wing, framed, with glint.
    const glass = ctx.createLinearGradient(-13, -84, 13, -58);
    glass.addColorStop(0, '#8fc0d8'); glass.addColorStop(0.5, '#33566c');
    glass.addColorStop(1, '#15242e');
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.moveTo(-12.5, -66);
    ctx.bezierCurveTo(-12, -80, -6, -88, 0, -88);
    ctx.bezierCurveTo(6, -88, 12, -80, 12.5, -66);
    ctx.quadraticCurveTo(0, -60, -12.5, -66);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(244,236,216,0.9)'; ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(0, -87.4); ctx.lineTo(0, -62);
    ctx.moveTo(-7.5, -83); ctx.lineTo(-6, -63.4);
    ctx.moveTo(7.5, -83); ctx.lineTo(6, -63.4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(224,246,255,0.6)';
    ctx.beginPath(); ctx.ellipse(-5.5, -79, 4.6, 7, 0.35, 0, 7); ctx.fill();
    // Cabin windows down both flanks, shrinking toward the tail.
    ctx.fillStyle = '#22384a';
    for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
      const wy = -48 + i * 15, wx = side * (17.6 - i * 1.1);
      ctx.beginPath(); ctx.roundRect(wx - 2.5, wy, 5, 6.4 - i * 0.5, 2); ctx.fill();
    }
    // ---- engines ahead of the leading edge: nacelle body trailing back
    //      over the wing, prop disc in front of the cowling
    for (const side of [-1, 1]) {
      const ex = side * 58;
      const nac = ctx.createLinearGradient(ex - 12, 0, ex + 12, 0);
      nac.addColorStop(0, IVORY_SH); nac.addColorStop(0.45, '#faf3e0');
      nac.addColorStop(1, '#a8946e');
      ctx.fillStyle = nac;
      ctx.beginPath();
      ctx.moveTo(ex, -62);
      ctx.bezierCurveTo(ex + 11, -58, ex + 12, -40, ex + 9, -22);
      ctx.bezierCurveTo(ex + 6, -10, ex - 6, -10, ex - 9, -22);
      ctx.bezierCurveTo(ex - 12, -40, ex - 11, -58, ex, -62);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = RED;                           // cowling ring
      ctx.beginPath(); ctx.ellipse(ex, -56, 10.6, 7.6, 0, 0, 7); ctx.fill();
      ctx.fillStyle = DARK;                          // intake + exhaust
      ctx.beginPath(); ctx.ellipse(ex, -57.5, 6.4, 4.2, 0, 0, 7); ctx.fill();
      ctx.fillRect(ex + side * 9, -30, 4.6, 9);
      const propR = 33, py = -60;
      const pg = ctx.createRadialGradient(ex, py, 3, ex, py, propR);
      pg.addColorStop(0, 'rgba(42,38,36,0.02)');
      pg.addColorStop(0.8, 'rgba(42,38,36,0.07)');
      pg.addColorStop(0.96, 'rgba(42,38,36,0.2)');
      pg.addColorStop(1, 'rgba(42,38,36,0)');
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.ellipse(ex, py, propR, propR * 0.92, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(36,32,30,0.6)'; ctx.lineWidth = 3.6; ctx.lineCap = 'round';
      for (let b = 0; b < 3; b++) {
        const pa = this.time * 44 + side * 1.3 + b * 2.094;
        ctx.beginPath(); ctx.moveTo(ex, py);
        ctx.lineTo(ex + Math.cos(pa) * propR * 0.95, py + Math.sin(pa) * propR * 0.88);
        ctx.stroke();
      }
      ctx.fillStyle = '#e8dcc0';                     // spinner
      ctx.beginPath(); ctx.ellipse(ex, py, 4.6, 5.6, 0, 0, 7); ctx.fill();
    }
    // ---- wing floats: long boat shapes aligned with the airflow,
    //      on paired struts with cross-bracing
    for (const side of [-1, 1]) {
      const fx = side * 102;
      ctx.strokeStyle = '#575046'; ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(side * 92, -30); ctx.lineTo(fx - 4, -6);
      ctx.moveTo(side * 112, -32); ctx.lineTo(fx + 4, -6);
      ctx.moveTo(side * 92, -30); ctx.lineTo(fx + 4, 16);
      ctx.moveTo(side * 112, -32); ctx.lineTo(fx - 4, 16);
      ctx.stroke();
      const fg = ctx.createLinearGradient(fx - 9, 0, fx + 9, 0);
      fg.addColorStop(0, RED_SH); fg.addColorStop(0.4, '#f6efdc');
      fg.addColorStop(0.62, RED); fg.addColorStop(1, RED_SH);
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(fx, -22);                           // pointed bow
      ctx.bezierCurveTo(fx + 8, -14, fx + 9, 2, fx + 6.5, 20);
      ctx.quadraticCurveTo(fx + 3, 32, fx, 34);      // tapered stern
      ctx.quadraticCurveTo(fx - 3, 32, fx - 6.5, 20);
      ctx.bezierCurveTo(fx - 9, 2, fx - 8, -14, fx, -22);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,252,240,0.55)';      // deck highlight
      ctx.beginPath(); ctx.ellipse(fx - 2, 2, 2.6, 20, 0, 0, 7); ctx.fill();
    }
    // ---- vertical fin rising from the rear fuselage toward the camera:
    //      tall, tapered, red with ivory flash and registration
    const fin = ctx.createLinearGradient(-9, 0, 11, 0);
    fin.addColorStop(0, RED_SH); fin.addColorStop(0.42, RED); fin.addColorStop(1, '#a93420');
    ctx.fillStyle = fin;
    ctx.beginPath();
    ctx.moveTo(-6.5, 68);
    ctx.bezierCurveTo(-7, 44, -5, 24, -2, 8);        // leading edge sweep
    ctx.quadraticCurveTo(2, 2, 6.5, 6);              // rounded top
    ctx.bezierCurveTo(8.5, 28, 8, 48, 7, 68);        // trailing edge / rudder
    ctx.quadraticCurveTo(0, 73, -6.5, 68);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(70,20,12,0.55)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(4.8, 10); ctx.bezierCurveTo(6.2, 30, 6, 48, 5, 66);
    ctx.stroke();                                    // rudder hinge
    ctx.fillStyle = IVORY;
    ctx.beginPath();
    ctx.moveTo(-4.8, 34); ctx.quadraticCurveTo(1, 31, 7, 33);
    ctx.lineTo(7.2, 41); ctx.quadraticCurveTo(1, 38.6, -4.4, 42);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff6e2';
    ctx.font = '800 8px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('FB-07', 1.6, 27);
    // Navigation lights at the wingtips.
    ctx.fillStyle = '#ff5a4a'; ctx.beginPath(); ctx.arc(-154, -35, 3.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#5aff8a'; ctx.beginPath(); ctx.arc(154, -35, 3.2, 0, 7); ctx.fill();
    if (p.scooping) {                                // hull + float spray
      for (const side of [-1, 1]) {
        ctx.strokeStyle = 'rgba(232,250,255,0.8)'; ctx.lineWidth = 2.6;
        for (let i = 0; i < 7; i++) {
          const ph = hash2(i, Math.floor(this.time * 11));
          ctx.beginPath();
          ctx.moveTo(side * 15, 26);
          ctx.quadraticCurveTo(side * (52 + ph * 36), 34 - ph * 16,
            side * (96 + ph * 52), 62 + ph * 14);
          ctx.stroke();
        }
      }
      ctx.fillStyle = 'rgba(238,252,255,0.92)';
      for (let i = 0; i < 16; i++) {
        const ox = (hash2(i, Math.floor(this.time * 10)) - 0.5) * 250;
        ctx.beginPath(); ctx.arc(ox, 52 + hash2(i, 3) * 26, 1.9 + hash2(i, 8) * 1.9, 0, 7);
        ctx.fill();
      }
    }
    if (state.parcels.length) {                      // drop doors open cue
      ctx.fillStyle = 'rgba(178,228,252,0.85)';
      ctx.beginPath(); ctx.ellipse(0, 30, 12, 7, 0, 0, 7); ctx.fill();
    }
    // Sunset wash: warm light rakes in from the west (left) across the
    // metal skin; the shaded side falls cool. Clipped to the wingspan
    // silhouette band so it tints the airframe, not the scenery.
    const sunWash = ctx.createLinearGradient(-170, -60, 170, 70);
    sunWash.addColorStop(0, 'rgba(255,166,88,0.30)');
    sunWash.addColorStop(0.45, 'rgba(255,190,120,0.08)');
    sunWash.addColorStop(1, 'rgba(70,90,140,0.16)');
    ctx.fillStyle = sunWash;
    hullPath(); ctx.fill();   // warm metal skin, hull only
    // Deep flank shade on the away side + a hard specular line along
    // the wing leading edges: depth and metal, not flat paint (v11).
    const flankShade = ctx.createLinearGradient(-22, 0, 22, 0);
    flankShade.addColorStop(0, 'rgba(255,190,120,0.10)');
    flankShade.addColorStop(0.55, 'rgba(60,50,40,0)');
    flankShade.addColorStop(1, 'rgba(46,40,34,0.34)');
    ctx.fillStyle = flankShade;
    hullPath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,244,218,0.75)'; ctx.lineWidth = 2;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 14, -31); ctx.lineTo(side * 146, -45); ctx.stroke();
      ctx.strokeStyle = 'rgba(120,100,74,0.65)'; ctx.lineWidth = 2.6;
      ctx.beginPath();   // wing thickness: shaded underside lip
      ctx.moveTo(side * 148, -26); ctx.lineTo(side * 14, 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,244,218,0.75)'; ctx.lineWidth = 2;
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
    // Numeric readout: speed, height above ground, vertical speed and
    // whether the scoop conditions are met right now.
    {
      const aglNow = Math.max(0, p.alt - terrainHeight(p.x, p.y));
      const overLake = lakeFactor(p.x, p.y) < 0.92;
      const spdOk = p.speed > 34 && p.speed < 78;
      const altOk = aglNow > 2 && aglNow < 26;
      const lvlOk = Math.abs(p.roll) < 0.32;
      const ready = overLake && spdOk && altOk && lvlOk && p.water < p.tankCap;
      const rx = 24, ry = H - 158;
      ctx.fillStyle = 'rgba(12,16,22,0.88)';
      ctx.beginPath(); ctx.roundRect(rx, ry, 252, 128, 10); ctx.fill();
      ctx.strokeStyle = ready ? '#5aff8a' : 'rgba(216,184,120,0.7)';
      ctx.lineWidth = ready ? 2.6 : 1.4; ctx.stroke();
      ctx.textAlign = 'left';
      const row = (label, val, y, ok) => {
        ctx.fillStyle = '#cbbd9d'; ctx.font = '700 12.5px system-ui, sans-serif';
        ctx.fillText(label, rx + 16, y);
        ctx.fillStyle = ok === undefined ? '#f3e8d2' : ok ? '#5aff8a' : '#ffb27a';
        ctx.font = '800 17px system-ui, sans-serif'; ctx.textAlign = 'right';
        ctx.fillText(val, rx + 236, y); ctx.textAlign = 'left';
      };
      row('SPD', `${Math.round(p.speed * 3.6)} km/h`, ry + 28, spdOk);
      row('AGL', `${Math.round(aglNow)} m`, ry + 54, altOk);
      row('V/S', `${p.vs >= 0 ? '+' : ''}${p.vs.toFixed(1)} m/s`, ry + 80);
      ctx.fillStyle = ready ? '#5aff8a' : p.scooping ? '#8fd0f2' : '#8a8272';
      ctx.font = '800 14.5px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(p.scooping ? 'SCOOPING' : ready ? 'SCOOP READY' :
        !overLake ? 'SCOOP: not over lake' : !altOk ? 'SCOOP: height 2-26 m' :
        !spdOk ? 'SCOOP: speed 122-281' : 'SCOOP: level wings', rx + 126, ry + 110);
    }
    // Propeller discs: translucent filled blur with a brighter rim and
    // faint blade ghosts sweeping inside, not bare transparent curves.
    for (const side of [-1, 1]) {
      const px = W / 2 + side * 330, py = H * 0.42, pr = 152;
      const pg = ctx.createRadialGradient(px, py, 8, px, py, pr);
      pg.addColorStop(0, 'rgba(34,32,32,0.03)');
      pg.addColorStop(0.72, 'rgba(34,32,32,0.10)');
      pg.addColorStop(0.94, 'rgba(34,32,32,0.22)');
      pg.addColorStop(1, 'rgba(34,32,32,0)');
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.ellipse(px, py, pr * 0.62, pr, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,226,180,0.13)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(px, py, pr * 0.62, pr, 0, 0, 7); ctx.stroke();
      ctx.strokeStyle = 'rgba(30,28,28,0.11)'; ctx.lineWidth = 8; ctx.lineCap = 'round';
      for (let b = 0; b < 3; b++) {
        const a = this.time * 31 + side + b * 2.094;
        ctx.beginPath(); ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a) * pr * 0.58, py + Math.sin(a) * pr * 0.94);
        ctx.stroke();
      }
    }
  }
}
