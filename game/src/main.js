// FIREBREAK main: game state, input, mission flow, scoring and career.
import { MISSIONS, FireGrid, ASSETS, terrainHeight, groundKind } from './world.js';
import { Aircraft, clamp } from './flight.js';
import { Renderer, W, H } from './render.js';
import { drawHud, drawMenu, drawBrief, drawDebrief } from './hud.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const renderer = new Renderer(ctx);

function loadCareer() {
  try {
    const raw = localStorage.getItem('firebreak-career-v1');
    if (raw) return JSON.parse(raw);
  } catch (e) { /* private mode */ }
  return { credits: 0, unlocked: 0, best: {}, upgrades: { tank: 0, engine: 0, armour: 0 }, damageCarry: 0 };
}
const state = {
  screen: 'menu', missions: MISSIONS, missionIndex: 0, mission: MISSIONS[0],
  priority: 'village', career: loadCareer(), view: 'chase', paused: false, muted: false,
  time: 0, timeLeft: 0, parcels: [], splashes: [], trace: [], message: '', messageUntil: 0,
  objective: '', groundBelow: 0, heatBelow: 0, aim: null, result: null,
  menuRects: [], briefRects: [], fire: null, plane: null, fireTimer: 0, traceTimer: 0,
  seed: 1234567, sortie: null, touchMode: false, touchRects: [], touchInput: {},
  dropSuppressUntil: 0,
};
function rand() { state.seed = (state.seed * 1103515245 + 12345) & 0x7fffffff; return state.seed / 0x7fffffff; }
function saveCareer() {
  try { localStorage.setItem('firebreak-career-v1', JSON.stringify(state.career)); } catch (e) { /* ignore */ }
}
function say(msg, secs = 3.4) { state.message = msg; state.messageUntil = state.time + secs; }

// ---- audio: engine hum and drop whoosh, generated, no files ---------------
let audio = null;
function ensureAudio() {
  if (audio || state.muted) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    const osc = ac.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 62;
    const gain = ac.createGain(); gain.gain.value = 0;
    const filter = ac.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420;
    osc.connect(filter).connect(gain).connect(ac.destination); osc.start();
    audio = { ac, osc, gain };
  } catch (e) { audio = null; }
}
function chime() {
  if (!audio) return;
  const { ac } = audio;
  for (const [freq, at] of [[880, 0], [1320, 0.14]]) {
    const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.12, ac.currentTime + at);
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + at + 0.42);
    o.connect(g).connect(ac.destination);
    o.start(ac.currentTime + at); o.stop(ac.currentTime + at + 0.45);
  }
}
function whoosh() {
  if (!audio) return;
  const { ac } = audio;
  const buf = ac.createBuffer(1, ac.sampleRate * 0.7, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900;
  const g = ac.createGain(); g.gain.value = 0.24;
  src.connect(f).connect(g).connect(ac.destination); src.start();
}

// ---- mission flow ----------------------------------------------------------
function briefMission(i) {
  state.missionIndex = i;
  state.mission = MISSIONS[i];
  state.fire = new FireGrid(state.mission, 11 + i * 7);
  state.screen = 'brief';
}
function startMission() {
  const m = state.mission;
  state.fire = new FireGrid(m, 11 + state.missionIndex * 7);
  state.plane = new Aircraft(m, state.career.upgrades);
  if (state.career.damageCarry > 0) {
    state.plane.damage.wing = state.career.damageCarry;
    state.plane.damage.gear = state.career.damageCarry * 0.7;
  }
  state.timeLeft = m.time;
  // Sortie history gates scoring: no takeoff, no success, no unlock.
  state.sortie = { tookOff: false, scooped: false, dropped: false,
    landedAfter: false, returned: false, maxAgl: 0 };
  state.dropSuppressUntil = performance.now() + 700;
  state.parcels = []; state.splashes = []; state.trace = [];
  state.fireTimer = 0; state.traceTimer = 0; state.paused = false;
  state.screen = 'play';
  updateObjective();
  say(state.touchMode ? 'Hold THR+ — tap ▲ at 150 km/h' : 'Throttle up with W — rotate at 150 km/h', 5);
  ensureAudio();
}
function updateObjective() {
  const p = state.plane;
  if (!p) { state.objective = ''; return; }
  const burning = state.fire.burningCount();
  if (p.crashed) state.objective = 'Aircraft down';
  else if (burning === 0) state.objective = 'Fire out — land at the strip to finish';
  else if (p.water >= 8) state.objective = 'Drop on the head of the fire (aim ring)';
  else if (p.onGround && p.speed < 5 && state.sortie && state.sortie.tookOff)
    state.objective = 'Landed — ENTER ends the sortie';
  else state.objective = 'Skim the lake to scoop, then climb to the front';
}
function finishMission(reason) {
  const p = state.plane, fire = state.fire;
  const assets = ASSETS.map(a => ({
    ...a, ...fire.assetState(a), priority: a.id === state.priority,
  }));
  let weighted = 0, totalW = 0;
  for (const a of assets) {
    const w = a.value * (a.priority ? 2 : 1);
    weighted += a.savedPct * w; totalW += w;
  }
  const assetScore = weighted / totalW;
  const burnedPenalty = clamp(fire.burnedHa / 26, 0, 34);
  const efficiency = fire.drops ? clamp(fire.extinguished / (fire.drops * 9), 0, 1) * 10 : 0;
  const landingBonus = p.landing ? p.landing.score / 100 * 8 : 0;
  let score = Math.round(clamp(assetScore * 0.78 + efficiency + landingBonus + 6 - burnedPenalty * 0.45, 0, 100));
  const sortie = state.sortie || { tookOff: false };
  // Asset survival alone must not reward doing nothing: the valley
  // starts intact, so an idle player previously scored 84 / A rank.
  if (!sortie.tookOff) score = Math.min(score, 8);
  else if (!sortie.dropped && fire.extinguished === 0) score = Math.min(score, 42);
  else if (fire.extinguished === 0) score = Math.min(score, 54);
  if (p.crashed) score = Math.min(score, 38);
  const rank = score >= 92 ? 'S — VALLEY LEGEND' : score >= 82 ? 'A — FIREBREAK ACE' :
    score >= 70 ? 'B — LINE HELD' : score >= 55 ? 'C — COSTLY SAVE' : 'D — THE VALLEY BURNS';
  const success = !p.crashed && sortie.tookOff && fire.extinguished > 0 && score >= 55;
  const credits = !sortie.tookOff ? 0 : success
    ? Math.round(score * 1.6 + assets.filter(a => a.savedPct > 85).length * 25)
    : Math.round(score * 0.5);
  state.result = {
    title: p.crashed ? 'AIRCRAFT DOWN' : !sortie.tookOff ? 'NO SORTIE FLOWN' :
      fire.burningCount() === 0 && fire.extinguished > 0 ? 'FIRE OUT — VALLEY SAVED' : 'SORTIE COMPLETE',
    subtitle: !sortie.tookOff ? 'The aircraft never left the strip. No credit, no unlock.' : reason,
    success,
    score, rank, credits,
    burnedHa: fire.burnedHa, protectedHa: fire.protectedHa(),
    drops: fire.drops, waterUsed: fire.waterUsed, extinguished: fire.extinguished,
    landing: p.landing, damage: p.damageTotal(), assets,
    advice: p.crashed ? 'Advice: respect the thermals — cross the front high, drop, and climb away.' :
      fire.drops === 0 ? 'Advice: scoop low and slow over the lake, then climb before the drop.' :
      efficiency < 4 ? 'Advice: drop lower and slower, upwind of the head — the aim ring shows drift.' :
      'Advice: wet lines ahead of the wind stop more fire than chasing flames.',
  };
  state.career.credits += credits;
  state.career.damageCarry = p.crashed ? 45 : Math.round(p.damageTotal() * 0.55);
  const prev = state.career.best[state.missionIndex];
  if (!prev || score > prev.score) state.career.best[state.missionIndex] = { score, rank };
  if (success && score >= 55 && state.missionIndex >= state.career.unlocked)
    state.career.unlocked = Math.min(MISSIONS.length - 1, state.missionIndex + 1);
  saveCareer();
  if (audio) audio.gain.gain.value = 0;   // no engine hum over the debrief
  state.screen = 'debrief';
}

// ---- input -----------------------------------------------------------------
const keys = {};
let mouseSteer = null;
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.repeat) return;   // holding P/C/M must not flip toggles repeatedly
  ensureAudio();
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (state.screen === 'menu') {
    if (e.code === 'Digit1') buyUpgrade('tank', 120);
    if (e.code === 'Digit2') buyUpgrade('engine', 120);
    if (e.code === 'Digit3') buyUpgrade('armour', 100);
    if (e.code === 'KeyR' && state.career.credits >= 60 && state.career.damageCarry > 0) {
      state.career.credits -= 60; state.career.damageCarry = 0; saveCareer();
    }
  } else if (state.screen === 'brief') {
    if (e.code === 'Enter') startMission();
    if (e.code === 'Escape') state.screen = 'menu';
  } else if (state.screen === 'play') {
    if (e.code === 'Space') dropWater();
    if (e.code === 'KeyC') state.view = state.view === 'chase' ? 'cockpit' : 'chase';
    if (e.code === 'KeyP') state.paused = !state.paused;
    if (e.code === 'KeyM') { state.muted = !state.muted; if (audio) audio.gain.gain.value = 0; }
    if (e.code === 'Enter' && state.plane.onGround && state.plane.speed < 6 &&
        state.sortie && state.sortie.tookOff && state.sortie.landedAfter)
      finishMission('You brought her home.');
    if (e.code === 'Escape') { state.screen = 'menu'; if (audio) audio.gain.gain.value = 0; }
  } else if (state.screen === 'debrief') {
    if (e.code === 'Enter' || e.code === 'Escape') state.screen = 'menu';
  }
});
addEventListener('keyup', e => { keys[e.code] = false; });
function buyUpgrade(kind, cost) {
  const up = state.career.upgrades;
  if (up[kind] >= 3 || state.career.credits < cost) return;
  state.career.credits -= cost; up[kind]++; saveCareer();
}
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  const t = e.touches ? e.touches[0] : e;
  return { x: (t.clientX - r.left) / r.width * W, y: (t.clientY - r.top) / r.height * H };
}
// Every active pointer is tracked by pointerId. Releasing one finger
// must never clear another finger's held button (v9 simultaneous-touch
// bug), and pointercancel is handled exactly like pointerup.
const activePointers = new Map();   // pointerId -> {button, press, steer}
function refreshTouchInput() {
  const held = {};
  for (const rec of activePointers.values())
    if (rec.button) held[rec.button] = true;
  state.touchInput = held;
}
canvas.addEventListener('pointerdown', e => {
  ensureAudio();
  if (e.pointerType === 'touch') state.touchMode = true;
  const pos = canvasPos(e);
  const rec = { button: null, press: null, steer: false };
  activePointers.set(e.pointerId, rec);
  if (state.screen === 'play' && state.touchMode) {
    const hit = state.touchRects.find(r => pos.x > r.x && pos.x < r.x + r.w && pos.y > r.y && pos.y < r.y + r.h);
    if (hit) {
      // Button presses are fully separate from the tap-to-drop gesture:
      // only DROP releases water, every other button must never do so.
      rec.button = hit.id;
      if (hit.id === 'drop') dropWater();
      else if (hit.id === 'view') state.view = state.view === 'chase' ? 'cockpit' : 'chase';
      else if (hit.id === 'pause') { state.paused = !state.paused; if (audio && state.paused) audio.gain.gain.value = 0; }
      else if (hit.id === 'end') {
        if (state.plane.onGround && state.plane.speed < 6 &&
            state.sortie && state.sortie.tookOff && state.sortie.landedAfter)
          finishMission('You brought her home.');
      }
      else if (hit.id === 'menu') { state.screen = 'menu'; state.paused = false; if (audio) audio.gain.gain.value = 0; }
      refreshTouchInput();
      return;
    }
  }
  if (state.screen === 'menu') {
    const hit = state.menuRects.find(r => pos.x > r.x && pos.x < r.x + r.w && pos.y > r.y && pos.y < r.y + r.h);
    if (hit) briefMission(hit.i);
  } else if (state.screen === 'brief') {
    const hit = state.briefRects.find(r => pos.x > r.x && pos.x < r.x + r.w && pos.y > r.y && pos.y < r.y + r.h);
    if (hit) { if (hit.id === '__fly') startMission(); else state.priority = hit.id; }
  } else if (state.screen === 'play') {
    // Only a press that BEGINS in play can become a drop click; the brief
    // screen's FLY click must not leak through and erase the takeoff hint.
    rec.steer = true; rec.press = { ...pos, t: performance.now() };
    mouseSteer = pos;
  } else if (state.screen === 'debrief') {
    state.screen = 'menu';
  }
});
canvas.addEventListener('pointermove', e => {
  const rec = activePointers.get(e.pointerId);
  if (rec && rec.steer) mouseSteer = canvasPos(e);
});
// A short click/tap (little movement) drops water, matching the SPACE /
// CLICK prompt; press-and-drag steers instead.
function releasePointer(e, cancelled) {
  const rec = activePointers.get(e.pointerId);
  if (!rec) return;
  activePointers.delete(e.pointerId);
  refreshTouchInput();   // other fingers keep holding their buttons
  if (!cancelled && rec.press && !rec.button && state.screen === 'play' &&
      performance.now() > state.dropSuppressUntil) {
    const pos = canvasPos(e);
    if (Math.hypot(pos.x - rec.press.x, pos.y - rec.press.y) < 9 &&
        performance.now() - rec.press.t < 450)
      dropWater();
  }
  if (rec.steer && ![...activePointers.values()].some(r => r.steer))
    mouseSteer = null;
}
addEventListener('pointerup', e => releasePointer(e, false));
addEventListener('pointercancel', e => releasePointer(e, true));

function dropWater() {
  if (state.screen !== 'play' || state.paused) return;
  const env = environment();
  const parcel = state.plane.releaseWater(env);
  if (parcel) {
    if (state.sortie) state.sortie.dropped = true;
    parcel.seed = Math.floor(rand() * 9999);
    state.parcels.push(parcel);
    whoosh();
  } else if (state.plane.water < 8) say('Tank empty — scoop the lake', 2.2);
}

// ---- simulation ------------------------------------------------------------
function environment() {
  const m = state.mission;
  const gust = 1 + Math.sin(state.time * 0.7) * 0.3 * m.gusts + Math.sin(state.time * 2.3) * 0.14 * m.gusts;
  return {
    windX: Math.sin(m.windDir) * m.wind * gust,
    windY: Math.cos(m.windDir) * m.wind * gust,
    turbulence: state.heatBelow * 1.6 + m.gusts * 0.24,
    gusts: m.gusts, heatBelow: state.heatBelow, time: state.time,
  };
}
function heatUnder(x, y) {
  let heat = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const idx = state.fire.idx(x + i * 100, y + j * 100);
    if (idx >= 0 && state.fire.cells[idx] === 1) heat += state.fire.heat[idx] * (i || j ? 0.35 : 1);
  }
  return clamp(heat, 0, 1.6);
}
function step(dt) {
  state.time += dt;
  if (state.screen !== 'play' || state.paused) return;
  const p = state.plane;
  state.timeLeft -= dt;
  const input = {
    pitch: (keys.ArrowUp || keys.KeyI ? 1 : 0) - (keys.ArrowDown || keys.KeyK ? 1 : 0),
    roll: (keys.ArrowRight || keys.KeyL ? 1 : 0) - (keys.ArrowLeft || keys.KeyJ ? 1 : 0),
    yaw: (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0),
    throttleDelta: (keys.KeyW || keys.ShiftLeft ? 1 : 0) - (keys.KeyS || keys.ControlLeft ? 1 : 0),
  };
  if (mouseSteer && !state.touchMode) {
    input.roll = clamp((mouseSteer.x - W / 2) / 300, -1, 1);
    input.pitch = clamp((H * 0.52 - mouseSteer.y) / 260, -1, 1);
  }
  const ti = state.touchInput;
  if (ti.left) input.roll = -1;
  if (ti.right) input.roll = 1;
  if (ti.up) input.pitch = 1;
  if (ti.down) input.pitch = -1;
  if (ti.throttleUp) input.throttleDelta = 1;
  if (ti.throttleDown) input.throttleDelta = -1;
  state.groundBelow = terrainHeight(p.x, p.y);
  state.heatBelow = heatUnder(p.x, p.y);
  const env = environment();
  const wasFull = p.water >= p.tankCap - 0.01;
  const wasGround = p.onGround;
  p.step(dt, input, env);
  if (state.sortie) {
    if (!p.onGround) state.sortie.tookOff = true;
    if (p.scooping) state.sortie.scooped = true;
    if (state.sortie.tookOff && !wasGround && p.onGround) {
      state.sortie.landedAfter = true;
      state.sortie.returned = true;
    }
    state.sortie.maxAgl = Math.max(state.sortie.maxAgl, p.alt - state.groundBelow);
  }
  if (!wasFull && p.water >= p.tankCap - 0.01) { say('TANK FULL — climb to the front', 2.8); chime(); }
  state.aim = p.water >= 8 && !p.onGround ? p.aimPoint(env) : null;
  // Falling water parcels.
  for (const w of state.parcels) {
    w.vz -= 9.8 * dt;
    w.vx += (env.windX - w.vx) * dt * 0.55;
    w.vy += (env.windY - w.vy) * dt * 0.55;
    w.x += w.vx * dt; w.y += w.vy * dt; w.alt += w.vz * dt;
    w.trail.push({ x: w.x, y: w.y, alt: w.alt });
    if (w.trail.length > 26) w.trail.shift();
    if (w.alt <= terrainHeight(w.x, w.y) + 4) {
      // Quality from the release instant (stored on the parcel), and the
      // debrief counts the actual units that left the tank.
      // Skill is rewarded, beginners are not shut out: the sweet spot
      // is a low, steady pass (~140 m, ~52 m/s); a high or fast drop
      // still weakens the front, it just cannot match a good pass.
      const quality = clamp(1.32 - Math.abs(w.releaseAgl - 140) / 430, 0.74, 1.28) *
        clamp(1.2 - Math.abs(w.releaseSpeed - 52) / 115, 0.74, 1.16);
      const killed = state.fire.dropWater(w.x, w.y, 162 + w.amount * 0.62,
        (w.amount / 55) * quality, w.amount);
      state.splashes.push({ x: w.x, y: w.y, t: state.time });
      const ld = state.fire.lastDrop || { cooled: 0 };
      say(killed > 2 ? `DIRECT HIT — ${killed} ha doused` : killed > 0 ? `Edge hit — ${killed} ha doused` :
        ld.cooled > 0 ? `Hit — front weakened (${ld.cooled} cells cooled), drop again` :
        'Missed the front — check the aim ring', 2.6);
      w.done = true;
    }
  }
  state.parcels = state.parcels.filter(w => !w.done);
  state.splashes = state.splashes.filter(s => state.time - s.t < 3.6);
  // Fire spreads twice a second.
  state.fireTimer += dt;
  while (state.fireTimer > 0.5) { state.fireTimer -= 0.5; state.fire.tick(rand); }
  state.traceTimer += dt;
  if (state.traceTimer > 0.8) {
    state.traceTimer = 0;
    state.trace.push({ alt: Math.max(0, p.alt - state.groundBelow), water: p.water });
    if (state.trace.length > 420) state.trace.shift();
  }
  if (audio && !state.muted) {
    audio.osc.frequency.value = 48 + p.throttle * 74 + p.speed * 0.22;
    audio.gain.gain.value = p.crashed ? 0 : 0.016 + p.throttle * 0.05;
  }
  updateObjective();
  if (p.crashed) finishMission(p.crashReason + '. The valley fights on without you.');
  else if (state.timeLeft <= 0) finishMission('Darkness grounded the fleet.');
  else if (state.fire.burningCount() === 0 && p.onGround && p.speed < 6 && state.timeLeft < state.mission.time - 30)
    finishMission('Every flame is out and you are home.');
}

// ---- frame -----------------------------------------------------------------
let last = performance.now();
function frame(now) {
  // Portrait phones get their own large-button layout, not a shrunk
  // landscape one: at 390 px wide the canvas scales to ~0.3, so a
  // 76 px button would be only ~23 px under the thumb.
  state.portrait = innerHeight > innerWidth;
  const dt = clamp((now - last) / 1000, 0.001, 0.05);
  last = now;
  if (audio && (state.screen !== 'play' || state.paused || state.muted))
    audio.gain.gain.value = 0;
  step(dt);
  if (state.screen === 'menu') drawMenu(ctx, state);
  else if (state.screen === 'brief') drawBrief(ctx, state);
  else if (state.screen === 'debrief') drawDebrief(ctx, state);
  else {
    renderer.drawScene(state);
    drawHud(ctx, state);
    if (state.paused) {
      ctx.fillStyle = 'rgba(10,14,18,0.55)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#ffe9bd'; ctx.font = '800 44px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(state.touchMode ? 'PAUSED — tap ❚❚ to resume' : 'PAUSED — P to resume', W / 2, H / 2);
    }
    if (state.plane.onGround && state.plane.speed < 4 && state.timeLeft > state.mission.time - 8) {
      // Portrait touch: the bottom band is thumb buttons, so the hint
      // sits in the clear strip under the top row instead of over them.
      const portraitTouch = state.touchMode && state.portrait;
      const hy = portraitTouch ? 214 : H - 238;
      ctx.fillStyle = 'rgba(14,18,24,0.78)';
      ctx.beginPath(); ctx.roundRect(W / 2 - 380, hy, 760, 54, 10); ctx.fill();
      ctx.fillStyle = '#ffe9bd'; ctx.font = '700 19px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(state.touchMode
        ? 'Hold THR+ for full throttle · tap ▲ at 150 km/h · VIEW cockpit · DROP releases water'
        : 'Hold W for full throttle · pull ↑ at 150 km/h · C cockpit · SPACE drop', W / 2, hy + 34);
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
