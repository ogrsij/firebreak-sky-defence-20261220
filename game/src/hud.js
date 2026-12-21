// FIREBREAK instruments and screens: gauges, fire map, mission brief with
// defence priorities, and the graded debrief.
import { W, H } from './render.js';
import { ASSETS, CELL, GRID, LAKE, RUNWAY, WORLD, terrainHeight, groundKind, hash2 } from './world.js';
import { clamp, compass } from './flight.js';

const INK = '#f3e8d2', GOLD = '#d8b878', PANEL = 'rgba(14,18,24,0.78)';
const RED = '#e86a4a', BLUE = '#8fd0f2', GREEN = '#8fd49a';

function panel(ctx, x, y, w, h, r = 10) {
  ctx.fillStyle = PANEL;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
  ctx.strokeStyle = 'rgba(216,184,120,0.55)'; ctx.lineWidth = 1.4; ctx.stroke();
}
function text(ctx, s, x, y, size = 15, col = INK, align = 'left', weight = 600) {
  ctx.fillStyle = col; ctx.textAlign = align;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.fillText(s, x, y);
}
function gauge(ctx, x, y, r, frac, label, value, col) {
  ctx.fillStyle = '#141a20';
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(216,184,120,0.8)'; ctx.lineWidth = 2; ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + i / 10 * Math.PI * 1.5;
    ctx.strokeStyle = 'rgba(243,232,210,0.75)'; ctx.lineWidth = i % 5 ? 1 : 2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * (r - 7), y + Math.sin(a) * (r - 7));
    ctx.lineTo(x + Math.cos(a) * (r - 2), y + Math.sin(a) * (r - 2));
    ctx.stroke();
  }
  const a = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = col; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * (r - 11), y + Math.sin(a) * (r - 11)); ctx.stroke();
  ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill();
  text(ctx, label, x, y + r - 13, 10, '#cbbd9d', 'center', 700);
  text(ctx, value, x, y + r + 17, 14, INK, 'center', 700);
}

export function drawHud(ctx, state) {
  const p = state.plane, m = state.mission;
  const agl = Math.max(0, Math.round(p.alt - state.groundBelow));
  // Top-left mission strip.
  panel(ctx, 18, 16, 348, 86);
  text(ctx, `FIREBREAK · ${m.name}`, 34, 42, 17, GOLD, 'left', 800);
  text(ctx, state.objective, 34, 66, 13.5, INK);
  const mins = Math.max(0, Math.floor(state.timeLeft / 60));
  const secs = Math.max(0, Math.floor(state.timeLeft % 60));
  text(ctx, `TIME ${mins}:${String(secs).padStart(2, '0')}`, 34, 90, 13,
    state.timeLeft < 60 ? RED : '#cbbd9d', 'left', 700);
  text(ctx, `BURNING ${state.fire.burningCount()} ha`, 176, 90, 13, RED, 'left', 700);
  // Compass tape.
  const comp = compass(p.heading);
  panel(ctx, W / 2 - 190, 16, 380, 46);
  // Fixed 15-degree scale scrolling under the lubber line: cardinal and
  // intercardinal labels are always on the tape, never rounded away.
  const headDeg = ((p.heading * 180 / Math.PI) % 360 + 360) % 360;
  for (let deg = Math.floor((headDeg - 62) / 15) * 15; deg <= headDeg + 62; deg += 15) {
    const norm = ((deg % 360) + 360) % 360;
    const x = W / 2 + (deg - headDeg) * 3;
    if (x < W / 2 - 182 || x > W / 2 + 182) continue;
    const label = norm % 90 === 0 ? 'NESW'[norm / 90]
      : norm % 45 === 0 ? ['NE', 'SE', 'SW', 'NW'][(norm - 45) / 90] : '';
    if (label) text(ctx, label, x, 44, 15, norm % 90 === 0 ? GOLD : INK, 'center', 800);
    else { ctx.fillStyle = '#8a7f68'; ctx.fillRect(x - 1, 38, 2, 8); }
  }
  ctx.fillStyle = GOLD;
  ctx.beginPath(); ctx.moveTo(W / 2 - 8, 20); ctx.lineTo(W / 2 + 8, 20); ctx.lineTo(W / 2, 32); ctx.closePath(); ctx.fill();
  text(ctx, `${comp.name} ${comp.deg}°`, W / 2, 58, 11, GOLD, 'center', 700);
  // Wind readout.
  const windComp = compass(m.windDir);
  panel(ctx, W - 238, 16, 220, 62);
  text(ctx, `WIND ${windComp.name} ${m.wind} m/s`, W - 128, 42, 15, BLUE, 'center', 800);
  text(ctx, 'fire runs downwind', W - 128, 64, 11.5, '#cbbd9d', 'center');
  const cockpit = state.view === 'cockpit';
  const portraitTouch = state.touchMode && state.portrait;
  // Gauges bottom-left (chase view; cockpit has panel dials). In
  // portrait the bottom band belongs to thumb-sized buttons, so the
  // instrument panels give way to one compact strip under the mission.
  if (portraitTouch) {
    // Two short lines inside the panel: one long line overflowed the
    // frame and ran under the MENU button (v10 portrait check).
    panel(ctx, 18, 112, 348, 86);
    text(ctx, `SPD ${Math.round(p.speed * 3.6)} km/h   AGL ${agl} m`, 34, 146, 20, INK, 'left', 800);
    text(ctx, `WATER ${Math.round(p.water / p.tankCap * 100)}%   DMG ${p.damageTotal()}%`,
      34, 180, 20, p.scooping ? BLUE : INK, 'left', 800);
  }
  if (!cockpit && !portraitTouch) { panel(ctx, 18, H - 150, 386, 132);
  gauge(ctx, 84, H - 92, 42, p.speed * 3.6 / 300, 'SPD km/h', String(Math.round(p.speed * 3.6)), INK);
  gauge(ctx, 190, H - 92, 42, agl / 900, 'ALT m', String(agl), GOLD);
  gauge(ctx, 296, H - 92, 42, clamp((p.vs + 12) / 24, 0, 1), 'V/S m/s', p.vs.toFixed(1),
    p.vs < -6 ? RED : GREEN); }
  // Tank, fuel, damage bottom-right.
  if (!portraitTouch) { panel(ctx, W - 330, H - 150, 312, 132);
  bar(ctx, W - 306, H - 122, 264, 20, p.water / p.tankCap, BLUE,
    `WATER ${Math.round(p.water / p.tankCap * 100)}%`);
  bar(ctx, W - 306, H - 92, 264, 16, p.fuel / 100, p.fuel < 22 ? RED : GOLD,
    `FUEL ${Math.round(p.fuel)}%`);
  const dmg = p.damageTotal();
  bar(ctx, W - 306, H - 64, 264, 16, dmg / 100, dmg > 45 ? RED : '#c9a86a',
    `DAMAGE ${dmg}%  E${Math.round(p.damage.engine)} W${Math.round(p.damage.wing)} G${Math.round(p.damage.gear)} T${Math.round(p.damage.tail)}`);
  text(ctx, p.scooping ? 'SCOOPING — hold her level' :
    p.water >= 8 ? (state.touchMode ? 'DROP button — release water' : 'SPACE / CLICK — drop water')
      : 'Skim the lake low to scoop',
    W - 174, H - 28, 13, p.scooping ? BLUE : '#cbbd9d', 'center', 700); }
  // Centre warnings, kept clear of the aircraft.
  let wy = 118;
  const warn = (s, col) => {
    ctx.font = '800 19px system-ui, sans-serif';
    const w = ctx.measureText(s).width + 34;
    panel(ctx, W / 2 - w / 2, wy - 24, w, 34);
    text(ctx, s, W / 2, wy, 19, col, 'center', 800);
    wy += 42;
  };
  if (p.stalled) warn('STALL — nose down, add power', RED);
  if (state.heatBelow > 0.4 && agl < 130) warn('THERMAL — climb out of the smoke', '#ffb27a');
  if (p.fuel < 18 && !p.onGround) warn('LOW FUEL — land at the strip', RED);
  if (state.message && state.time < state.messageUntil) warn(state.message, GOLD);
  drawFireMap(ctx, state, W - 238, 92, 220, 220);
  // Touch controls appear only after a real touch, so PC play and the
  // submission screenshots stay clean.
  state.touchRects = [];
  if (state.touchMode) {
    // Layout keeps every button clear of the HUD panels: throttle and
    // the steering cross sit in the left margin between the mission
    // strip (ends y=102) and the gauges (start y=570); the right stack
    // starts below the fire map (ends y=312) and stops above the tank
    // panel (starts y=570). Gaps between neighbours are >= 8 px.
    const btn = (id, x, y, label, w = 76, h = 52, fs = 17) => {
      panel(ctx, x, y, w, h, 12);
      text(ctx, label, x + w / 2, y + h / 2 + fs * 0.36, fs, INK, 'center', 800);
      state.touchRects.push({ id, x, y, w, h });
    };
    if (portraitTouch) {
      // Thumb-sized in real pixels: 170x118 canvas px at the ~0.3
      // portrait scale is roughly 52x36 px on a 390 px phone, with
      // 34 px labels reading at ~10 px. Bottom band is button-only.
      btn('menu', 386, 112, 'MENU', 170, 86, 30);
      btn('pause', 572, 112, '❚❚', 120, 86, 30);
      btn('view', 708, 112, 'VIEW', 170, 86, 30);
      btn('throttleUp', 16, 392, 'THR+', 190, 118, 36);
      btn('throttleDown', 16, 526, 'THR-', 190, 118, 36);
      btn('up', 500, 392, '▲', 170, 118, 40);
      btn('left', 314, 526, '◀', 170, 118, 40);
      btn('down', 500, 526, '▼', 170, 118, 40);
      btn('right', 686, 526, '▶', 170, 118, 40);
      btn('drop', 1040, 392, 'DROP', 224, 252, 44);
    } else {
      btn('throttleUp', 16, 118, 'THR+');
      btn('throttleDown', 16, 178, 'THR-');
      btn('up', 100, 318, '▲');
      btn('left', 16, 378, '◀');
      btn('right', 184, 378, '▶');
      btn('down', 100, 438, '▼');
      btn('menu', W - 100, 320, 'MENU');
      btn('pause', W - 100, 380, '❚❚');
      btn('view', W - 100, 440, 'VIEW');
      btn('drop', W - 100, 500, 'DROP');
    }
    // After a real landing the END button finishes the mission, so touch
    // players never need the Enter key.
    if (p.onGround && p.speed < 6 && state.sortie && state.sortie.tookOff && state.sortie.landedAfter)
      // Portrait: sit in the clear band above the thumb buttons, never
      // over them; landscape keeps the centred spot above the gauges.
      btn('end', W / 2 - 150, portraitTouch ? 282 : H - 240, 'END MISSION',
        portraitTouch ? 300 : 220, portraitTouch ? 84 : 52, portraitTouch ? 32 : 17);
  }
}
function bar(ctx, x, y, w, h, frac, col, label) {
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 5); ctx.fill();
  ctx.fillStyle = col;
  if (frac > 0.01) { ctx.beginPath(); ctx.roundRect(x, y, w * clamp(frac, 0, 1), h, 5); ctx.fill(); }
  ctx.font = '800 11.5px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.strokeStyle = 'rgba(8,12,16,0.92)'; ctx.lineWidth = 3.4; ctx.lineJoin = 'round';
  ctx.strokeText(label, x + w / 2, y + h - 4.5);
  ctx.fillStyle = '#ffffff'; ctx.fillText(label, x + w / 2, y + h - 4.5);
}

export function drawFireMap(ctx, state, x, y, w, h, big = false) {
  panel(ctx, x, y, w, h, 10);
  const sx = v => x + 8 + v / WORLD * (w - 16);
  const sy = v => y + h - 8 - v / WORLD * (h - 16);
  // Terrain base: forest variation, high ground paler, contour hints.
  const tiles = big ? 56 : 36;
  const tw = (w - 16) / tiles, th2 = (h - 16) / tiles;
  for (let j = 0; j < tiles; j++) for (let i = 0; i < tiles; i++) {
    const wx = (i + 0.5) / tiles * WORLD, wy = (j + 0.5) / tiles * WORLD;
    const kind = groundKind(wx, wy);
    const hh = terrainHeight(wx, wy);
    let col;
    if (kind === 'water') col = '#2e6f9e';
    else if (kind === 'runway') col = '#6e6a62';
    else if (kind === 'rock') col = '#7d7468';
    else if (kind === 'alpine') col = hh > 620 ? '#c8d2d8' : '#8a9a8c';
    else if (kind === 'settled') col = '#9a8a5e';
    else col = ['#2c5236', '#335c3a', '#2a4c34', '#3a6440'][Math.floor(hash2(i, j) * 4)];
    ctx.fillStyle = col;
    ctx.fillRect(x + 8 + i * tw, y + h - 8 - (j + 1) * th2, tw + 0.6, th2 + 0.6);
    if (big && kind !== 'water' && Math.floor(hh / 140) !== Math.floor(terrainHeight(wx + 90, wy) / 140)) {
      ctx.fillStyle = 'rgba(240,230,200,0.16)';
      ctx.fillRect(x + 8 + i * tw, y + h - 8 - (j + 1) * th2, tw, 1.2);
    }
  }
  ctx.strokeStyle = 'rgba(190,228,250,0.55)'; ctx.lineWidth = 1.4;  // shoreline
  ctx.beginPath();
  ctx.ellipse(sx(LAKE.x), sy(LAKE.y), LAKE.rx / WORLD * (w - 16), LAKE.ry / WORLD * (h - 16), 0, 0, 7);
  ctx.stroke();
  const cw = (w - 16) / GRID, ch = (h - 16) / GRID;
  for (let gy = 0; gy < GRID; gy++) for (let gx = 0; gx < GRID; gx++) {
    const c = state.fire.cells[gy * GRID + gx];
    if (c === 0 || c === 4) continue;
    ctx.fillStyle = c === 1 ? (hash2(gx, gy) > 0.5 ? '#f06423' : '#ffb03a') : c === 2 ? '#16120f' : '#2e7d96';
    ctx.fillRect(x + 8 + gx * cw, y + h - 8 - (gy + 1) * ch, Math.max(1.4, cw), Math.max(1.4, ch));
  }
  for (const a of ASSETS) {
    ctx.fillStyle = '#ffe9bd';
    ctx.beginPath(); ctx.arc(sx(a.x), sy(a.y), big ? 5 : 3.4, 0, 7); ctx.fill();
    if (big) {
      ctx.font = '600 13px system-ui, sans-serif';
      const tw3 = ctx.measureText(a.name).width;
      const lx = Math.min(sx(a.x) + 9, x + w - tw3 - 14);
      ctx.fillStyle = 'rgba(10,16,22,0.66)';
      ctx.fillRect(lx - 4, sy(a.y) - 10, tw3 + 8, 19);
      text(ctx, a.name, lx, sy(a.y) + 4, 13, INK);
    }
  }
  ctx.save();                                                    // runway
  ctx.translate(sx(RUNWAY.x), sy(RUNWAY.y)); ctx.rotate(-RUNWAY.heading);
  ctx.fillStyle = '#d8d2c2'; ctx.fillRect(-2, -16, 4, 32);
  ctx.restore();
  const p = state.plane;                                         // aircraft
  if (p) { ctx.save();
  ctx.translate(sx(p.x), sy(p.y));
  // Halo + dark outline so the marker stays readable over runway/assets.
  ctx.fillStyle = 'rgba(255,217,138,0.35)';
  ctx.beginPath(); ctx.arc(0, 0, 13, 0, 7); ctx.fill();
  ctx.rotate(p.heading);
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#141a20'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6.5, 7); ctx.lineTo(0, 3.4); ctx.lineTo(-6.5, 7);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore(); }
  // Wind arrow.
  const wx = x + w - 34, wy = y + 34;
  ctx.fillStyle = 'rgba(10,16,22,0.72)';
  ctx.beginPath(); ctx.arc(wx, wy, 21, 0, 7); ctx.fill();
  const wd = state.mission.windDir;
  const tipX = wx + Math.sin(wd) * 14, tipY = wy - Math.cos(wd) * 14;
  ctx.strokeStyle = BLUE; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(wx - Math.sin(wd) * 12, wy + Math.cos(wd) * 12);
  ctx.lineTo(tipX, tipY); ctx.stroke();
  ctx.fillStyle = BLUE;
  ctx.beginPath();
  ctx.moveTo(tipX + Math.sin(wd) * 6, tipY - Math.cos(wd) * 6);
  ctx.lineTo(tipX + Math.cos(wd) * 6.4, tipY + Math.sin(wd) * 6.4);
  ctx.lineTo(tipX - Math.cos(wd) * 6.4, tipY - Math.sin(wd) * 6.4);
  ctx.closePath(); ctx.fill();
  text(ctx, 'WIND', wx, wy + 34, 9.5, BLUE, 'center', 800);
  if (!big) text(ctx, 'FIRE MAP', x + 16, y + 24, 11, GOLD, 'left', 800);
  if (big) {
    const items = [['#f06423', 'burning'], ['#16120f', 'burned'], ['#2e7d96', 'soaked'], ['#2e6f9e', 'lake']];
    let lx = x + 16;
    ctx.fillStyle = 'rgba(10,16,22,0.72)';
    ctx.fillRect(x + 10, y + h - 36, 352, 26);
    for (const [col, lab] of items) {
      ctx.fillStyle = col; ctx.fillRect(lx, y + h - 29, 13, 13);
      text(ctx, lab, lx + 18, y + h - 18, 12, INK);
      lx += 18 + ctx.measureText(lab).width + 22;
    }
  }
}

export function drawMenu(ctx, state) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2c3e5a'); g.addColorStop(0.55, '#7a5a52'); g.addColorStop(1, '#1d2a24');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // Ridge silhouettes and a fire glow on the horizon.
  for (const [base, col, amp] of [[470, '#3a4a44', 120], [540, '#27362e', 90], [620, '#18241e', 60]]) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 64) ctx.lineTo(x, base - Math.abs(Math.sin(x * 0.011 + base)) * amp);
    ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  }
  const glow = ctx.createRadialGradient(920, 520, 10, 920, 520, 340);
  glow.addColorStop(0, 'rgba(255,140,60,0.85)'); glow.addColorStop(1, 'rgba(255,120,50,0)');
  ctx.fillStyle = glow; ctx.fillRect(560, 180, 720, 540);
  text(ctx, 'FIREBREAK', W / 2, 138, 92, '#ffe9bd', 'center', 900);
  text(ctx, 'THE SKY IS OUR LAST LINE OF DEFENCE', W / 2, 178, 21, GOLD, 'center', 700);
  text(ctx, 'Scoop the lake. Read the wind. Drown the front before it takes the valley.',
    W / 2, 214, 16.5, INK, 'center');
  state.menuRects = [];
  state.missions.forEach((m, i) => {
    const x = 120 + (i % 3) * 360, y = 258 + Math.floor(i / 3) * 150;
    const locked = i > state.career.unlocked;
    panel(ctx, x, y, 320, 128);
    text(ctx, `${i + 1}. ${m.name}`, x + 20, y + 38, 21, locked ? '#8a8272' : GOLD, 'left', 800);
    text(ctx, locked ? 'Locked — finish the previous sortie' : m.sub, x + 20, y + 66, 13, INK);
    const best = state.career.best[i];
    text(ctx, best ? `Best ${best.score} · ${best.rank}` : `Wind ${m.wind} m/s · ${Math.round(m.time / 60)} min`,
      x + 20, y + 98, 13, '#cbbd9d');
    if (!locked) state.menuRects.push({ x, y, w: 320, h: 128, i });
  });
  text(ctx, `Credits ${state.career.credits} · Upgrades: tank ${state.career.upgrades.tank} · engine ${state.career.upgrades.engine} · armour ${state.career.upgrades.armour}  (keys 1/2/3 buy, R repair)`,
    W / 2, 604, 14.5, INK, 'center');
  text(ctx, state.touchMode
    ? 'THR+ / THR- throttle · ◀ ▶ ▲ ▼ steer · DROP release · VIEW camera · ❚❚ pause'
    : 'W/S throttle · arrows or mouse steer · SPACE / CLICK drop · C camera · P pause · M mute',
    W / 2, 638, 14.5, '#cbbd9d', 'center');
  text(ctx, state.touchMode ? 'Tap a mission to brief it' : 'Click a mission to brief it',
    W / 2, 676, 15, GOLD, 'center', 700);
}

export function drawBrief(ctx, state) {
  ctx.fillStyle = '#1a222b'; ctx.fillRect(0, 0, W, H);
  const m = state.mission;
  text(ctx, m.name.toUpperCase(), 70, 84, 44, '#ffe9bd', 'left', 900);
  text(ctx, m.brief, 70, 122, 18, INK);
  text(ctx, `Wind ${compass(m.windDir).name} ${m.wind} m/s · ${Math.round(m.time / 60)} minutes · fuel ${m.fuel}%`,
    70, 156, 15.5, BLUE);
  drawFireMap(ctx, state, 70, 190, 470, 470, true);
  text(ctx, 'CHOOSE YOUR DEFENCE PRIORITY', 610, 226, 19, GOLD, 'left', 800);
  text(ctx, 'The priority asset counts double in your grade.', 610, 254, 14.5, '#cbbd9d');
  state.briefRects = [];
  ASSETS.forEach((a, i) => {
    const y = 274 + i * 84;
    const chosen = state.priority === a.id;
    panel(ctx, 610, y, 560, 70);
    if (chosen) { ctx.strokeStyle = GOLD; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(610, y, 560, 70, 10); ctx.stroke(); }
    text(ctx, a.name, 636, y + 34, 20, chosen ? GOLD : INK, 'left', 800);
    text(ctx, a.kind === 'village' ? 'Homes and the clinic' : a.kind === 'depot' ? 'The valley fuel supply' :
      a.kind === 'mill' ? 'Jobs and the schoolhouse' : 'A century of pine',
      636, y + 60, 13.5, '#cbbd9d');
    text(ctx, `value ${a.value}`, 1144, y + 44, 15, BLUE, 'right', 700);
    state.briefRects.push({ x: 610, y, w: 560, h: 70, id: a.id });
  });
  panel(ctx, 610, 660 - 44, 560, 44);
  text(ctx, state.touchMode ? 'TAP HERE — take off' : 'ENTER / CLICK HERE — take off',
    890, 660 - 15, 17, GREEN, 'center', 800);
  state.briefRects.push({ x: 610, y: 616, w: 560, h: 44, id: '__fly' });
  text(ctx, state.touchMode ? 'MENU button in flight returns here' : 'ESC back', 70, 692, 13, '#8a8272');
}

export function drawDebrief(ctx, state) {
  const r = state.result;
  ctx.fillStyle = '#161d25'; ctx.fillRect(0, 0, W, H);
  text(ctx, r.title, 70, 88, 46, r.success ? '#ffe9bd' : RED, 'left', 900);
  text(ctx, r.subtitle, 70, 128, 17.5, INK);
  panel(ctx, 70, 160, 520, 300);
  const rows = [
    ['Mission score', `${r.score} / 100`],
    ['Rank', r.rank],
    ['Burned', `${r.burnedHa} ha`],
    ['Still green / soaked', `${r.protectedHa} ha`],
    ['Water dropped', `${r.drops} loads · ${Math.round(r.waterUsed)} units`],
    ['Cells extinguished', String(r.extinguished)],
    ['Landing', r.landing ? `${r.landing.score}/100 · sink ${r.landing.sink.toFixed(1)} m/s · ${r.landing.centre} m off centre` : '—'],
    ['Aircraft damage', `${r.damage}%`],
    ['Credits earned', `+${r.credits}`],
  ];
  rows.forEach(([k, v], i) => {
    text(ctx, k, 96, 202 + i * 29, 15, '#cbbd9d');
    text(ctx, v, 564, 202 + i * 29, 15, INK, 'right', 700);
  });
  text(ctx, 'ASSETS', 640, 186, 16, GOLD, 'left', 800);
  r.assets.forEach((a, i) => {
    const y = 222 + i * 62;
    text(ctx, a.name + (a.priority ? '  ★ priority' : ''), 640, y, 16, INK, 'left', 700);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath(); ctx.roundRect(640, y + 10, 500, 16, 5); ctx.fill();
    ctx.fillStyle = a.savedPct > 80 ? GREEN : a.savedPct > 50 ? GOLD : RED;
    ctx.beginPath(); ctx.roundRect(640, y + 10, 500 * a.savedPct / 100, 16, 5); ctx.fill();
    text(ctx, `${a.savedPct}% saved`, 1140, y, 14, INK, 'right', 700);
  });
  // Flight recorder: altitude and water over time.
  panel(ctx, 70, 486, 1070, 150);
  text(ctx, 'FLIGHT RECORDER — altitude (gold) · tank (blue)', 96, 516, 13.5, GOLD, 'left', 700);
  const trace = state.trace;
  if (trace.length > 2) {
    const plot = (get, max, col) => {
      ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.beginPath();
      trace.forEach((t, i) => {
        const x = 96 + i / (trace.length - 1) * 1018;
        const y = 616 - clamp(get(t) / max, 0, 1) * 78;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
      ctx.stroke();
    };
    plot(t => t.alt, 1100, GOLD);
    plot(t => t.water, 140, BLUE);
    text(ctx, `max alt ${Math.round(Math.max(...trace.map(t => t.alt)))} m`, 1114, 516, 12.5, '#cbbd9d', 'right');
  }
  text(ctx, r.advice, 70, 676, 15.5, BLUE);
  text(ctx, state.touchMode ? 'Tap — back to missions' : 'ENTER — back to missions',
    W - 70, 676, 15, GOLD, 'right', 700);
}
