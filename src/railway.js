// Chuff Island Railway — title screen, HUD, tools, panels, input and the game loop.
import { createRailWorld, engineSnapshot } from './railway-world.js';
import { createAudio } from './railway-audio.js';
import * as R from './railway-sim.js';

const { W, H, idx, tileXY, KIND, FEAT, CARGO, CARGO_INFO, COST, MODELS, PIP_COLORS, MODEL_COLORS, GOALS, DAY, RADIUS } = R;
const SAVE_KEY = 'chuff-island-save-v1', SET_KEY = 'chuff-island-settings';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US');
const COLOR_NAMES = { red: 'Red', blue: 'Blue', yellow: 'Yellow' };

// ------------------------------------------------------------------ settings and saves
let settings = { sound: true, hi: true, pipColor: 'red' };
try { settings = { ...settings, ...JSON.parse(localStorage.getItem(SET_KEY) || '{}') }; } catch { /* storage blocked */ }
if (!PIP_COLORS[settings.pipColor]) settings.pipColor = 'red';
const saveSettings = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch { /* storage blocked */ } };
function readSave() {
  try { const raw = localStorage.getItem(SAVE_KEY); return raw ? R.loadWorld(raw) : null; } catch { return null; }
}
let hasSave = false;
function persist() {
  if (!inGame) return;
  try { localStorage.setItem(SAVE_KEY, R.saveWorld(S)); hasSave = true; } catch { /* storage full or blocked */ }
}

// ------------------------------------------------------------------ setup
const audio = createAudio();
audio.setEnabled(settings.sound);
const world = createRailWorld($('stage'));
world.setQuality(settings.hi);
let S = readSave();
hasSave = !!S;
if (!S) S = R.createWorld('story', { pipColor: settings.pipColor });
let inGame = false;
const ui = { tool: 'look', bridge: KIND.TRESTLE, speed: 1, lastSpeed: 1, sel: null, selStation: null, panel: null, addStop: null, buyModel: null, follow: null };
const canvas = world.renderer.domElement;

const portraits = new Map();
function portrait(model, color) {
  const hex = model === 'pip' ? PIP_COLORS[color] || PIP_COLORS.red : MODEL_COLORS[model];
  const key = `${model}|${hex}`;
  if (!portraits.has(key)) { try { portraits.set(key, engineSnapshot(model, hex)); } catch { portraits.set(key, ''); } }
  return portraits.get(key);
}
const mainPip = () => S.trains.find((t) => t.main) || S.trains.find((t) => t.model === 'pip');

// ------------------------------------------------------------------ toasts and modals
function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('toasts').appendChild(el);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 3200);
}
let modalOpen = false;
function modal(html, actions = []) {
  const card = $('modalCard');
  card.innerHTML = html + (actions.length ? `<div class="acts">${actions.map((a, k) => `<button data-k="${k}" class="${a.cls || ''}">${a.label}</button>`).join('')}</div>` : '');
  $('modal').classList.remove('hidden');
  modalOpen = true;
  card.querySelectorAll('.acts button').forEach((b) => b.addEventListener('click', () => {
    audio.click();
    const a = actions[+b.dataset.k];
    closeModal();
    a.run?.();
  }));
}
function closeModal() { $('modal').classList.add('hidden'); modalOpen = false; }
$('modal').addEventListener('pointerdown', (e) => { if (e.target === $('modal')) closeModal(); });

const HELP = `<h2>How to play</h2>
<ul>
<li><b>🛤️ Track:</b> drag across tiles to lay track. Drawing into existing track makes a junction. Water needs a bridge: pick 🪵 Trestle (cheap, slow) or 🧱 Viaduct (dear, full speed). Rock is tunnelled automatically.</li>
<li><b>🚉 Station:</b> tap a straight piece of track. A station collects passengers from houses and cargo from farms, quarries and harbours within ${RADIUS} tiles.</li>
<li><b>Routes:</b> tap an engine, press ➕ Add stop and tap stations (on the map or their name tags). The engine runs round its stops and turns round at the ends.</li>
<li><b>Cars:</b> 🚃 coaches carry passengers, 📦 wagons carry produce, stone and goods. You get paid by distance when cargo reaches a stop that wants it.</li>
<li><b>🚦 Signals:</b> trains reserve track up to the next signal or platform. To let two trains share a line, add a passing loop (split the track and join it again) with a signal in each branch.</li>
<li><b>Money:</b> track, stations and engines cost a little upkeep every day. The 📒 accounts show income, costs and loans.</li>
<li><b>Camera:</b> drag with 👆 Look (or right-drag / two fingers with other tools) to move, wheel or pinch to zoom, ⟲ ⟳ or Q/E to rotate.</li>
<li><b>Keys:</b> 1–5 tools · Ctrl+Z undo · Space pause · T engines · B accounts · Esc cancel.</li>
</ul>`;

// ------------------------------------------------------------------ title screen
const swatches = [...document.querySelectorAll('#swatches button')];
function paintSwatches() {
  for (const b of swatches) b.setAttribute('aria-checked', String(b.dataset.color === settings.pipColor));
}
function setPipColor(c) {
  settings.pipColor = c; saveSettings();
  S.pipColor = c;
  const pip = mainPip();
  if (pip) pip.color = c;
  paintSwatches();
}
for (const b of swatches) b.addEventListener('click', () => { audio.unlock(); audio.click(); setPipColor(b.dataset.color); });
paintSwatches();
requestAnimationFrame(() => { for (const b of swatches) b.querySelector('img').src = portrait('pip', b.dataset.color); });

function refreshTitle() {
  $('mCont').classList.toggle('hidden', !hasSave);
  if (hasSave) $('mContInfo').textContent = `${{ story: 'Story', free: 'Free Play', sandbox: 'Sandbox' }[S.mode]} · Day ${Math.floor(S.time / DAY) + 1} · ${S.mode === 'sandbox' ? 'unlimited' : fmt(S.money)}`;
  $('mSound').textContent = settings.sound ? '🔊 Sound on' : '🔇 Sound off';
  $('mQuality').textContent = settings.hi ? '✨ High detail' : '⚡ Fast graphics';
  const pip = mainPip();
  if (pip) { const p = R.vehiclePoses(pip)[0]; world.focus(p.x, p.y, 3.4); }
}
function newGame(mode) {
  const go = () => {
    S = R.createWorld(mode, { pipColor: settings.pipColor });
    world.invalidate();
    startGame();
    if (mode === 'story') showGoal(true);
    else toast(mode === 'sandbox' ? 'Sandbox: money is unlimited. Build away!' : 'Free play: build a railway that pays its way.', 'good');
  };
  if (hasSave) modal('<h2>Start a new railway?</h2><p>This replaces your saved island.</p>', [{ label: 'Cancel' }, { label: 'Start fresh', cls: 'red', run: go }]);
  else go();
}
function startGame() {
  inGame = true;
  $('title').classList.add('hidden');
  $('hud').classList.remove('hidden');
  setSpeed(1);
  setTool('look');
  world.cam.yaw = world.cam.yawT = Math.PI / 4;
  world.focus(13, 14, 8);
  buildPlaceLabels();
  persist();
}
function quitToTitle() {
  persist();
  inGame = false;
  closePanel();
  $('hud').classList.add('hidden');
  $('title').classList.remove('hidden');
  refreshTitle();
}
$('mCont').addEventListener('click', () => { audio.unlock(); audio.click(); startGame(); });
$('mStory').addEventListener('click', () => { audio.unlock(); audio.click(); newGame('story'); });
$('mFree').addEventListener('click', () => { audio.unlock(); audio.click(); newGame('free'); });
$('mSand').addEventListener('click', () => { audio.unlock(); audio.click(); newGame('sandbox'); });
$('mSound').addEventListener('click', () => { settings.sound = !settings.sound; audio.setEnabled(settings.sound); saveSettings(); refreshTitle(); audio.unlock(); audio.click(); });
$('mQuality').addEventListener('click', () => { settings.hi = !settings.hi; world.setQuality(settings.hi); saveSettings(); refreshTitle(); });
$('mHelp').addEventListener('click', () => modal(HELP, [{ label: 'Got it', cls: 'go' }]));

// ------------------------------------------------------------------ HUD
function setSpeed(n) {
  if (n > 0) ui.lastSpeed = n;
  ui.speed = n;
  for (const b of document.querySelectorAll('#speed button')) b.classList.toggle('on', +b.dataset.sp === n);
}
for (const b of document.querySelectorAll('#speed button')) b.addEventListener('click', () => { audio.click(); setSpeed(+b.dataset.sp); });
$('rotL').addEventListener('click', () => world.rotate(-1));
$('rotR').addEventListener('click', () => world.rotate(1));
$('trainsBtn').addEventListener('click', () => togglePanel('trains'));
$('bookBtn').addEventListener('click', () => togglePanel('book'));
$('goalChip').addEventListener('click', () => showGoal(false));
$('menuBtn').addEventListener('click', openMenu);

function openMenu() {
  modal(`<h2>Paused</h2><p>${esc({ story: 'Story', free: 'Free Play', sandbox: 'Sandbox' }[S.mode])} · Day ${Math.floor(S.time / DAY) + 1}</p>`, [
    { label: '▶ Resume', cls: 'go' },
    { label: '❓ How to play', run: () => modal(HELP, [{ label: 'Back', cls: 'go', run: openMenu }]) },
    { label: settings.sound ? '🔇 Sound off' : '🔊 Sound on', run: () => { settings.sound = !settings.sound; audio.setEnabled(settings.sound); saveSettings(); openMenu(); } },
    { label: settings.hi ? '⚡ Fast graphics' : '✨ High detail', run: () => { settings.hi = !settings.hi; world.setQuality(settings.hi); saveSettings(); openMenu(); } },
    { label: '🏠 Save & leave', cls: 'red', run: quitToTitle },
  ]);
}

let hudT = 0;
function updateHud() {
  $('hMoney').textContent = S.mode === 'sandbox' ? '∞' : fmt(S.money);
  $('hMoney').className = S.money < 0 && S.mode !== 'sandbox' ? 'neg' : '';
  const day = Math.floor(S.time / DAY) + 1;
  $('hDay').textContent = `Day ${day}`;
  $('hDayBar').style.width = `${((S.time % DAY) / DAY) * 100}%`;
  const ev = S.event;
  $('hSun').textContent = !ev ? '🌤️' : ev.type === 'rain' ? '🌧️' : ev.type === 'festival' ? '🎉' : '🌾';
  const last = S.history[S.history.length - 1];
  $('hProfit').textContent = last ? fmt(last.profit) : '—';
  $('hProfit').className = last ? (last.profit < 0 ? 'neg' : 'pos') : '';
  $('hProfit').closest('.chip').classList.add('yday');
  const chip = $('goalChip');
  if (S.mode === 'story') {
    chip.classList.remove('hidden');
    const G = GOALS[S.goal];
    $('goalLabel').textContent = G ? `Goal ${S.goal + 1} of ${GOALS.length}` : 'Island complete!';
    $('goalText').textContent = G ? G.text : 'Keep growing your railway';
    $('goalBar').style.width = `${R.goalProgress(S) * 100}%`;
  } else chip.classList.add('hidden');
}

// ------------------------------------------------------------------ tools
const TIPS = {
  look: '', track: 'Drag across tiles to lay track', station: 'Tap a straight piece of track for a platform', signal: 'Tap a straight piece of track to add or remove a signal', remove: 'Drag over track to remove it (half the cost back)',
};
function setTool(t) {
  if (t === 'undo') {
    const r = R.undo(S);
    if (r.err) { toast(r.err, 'bad'); audio.error(); } else { toast(`Undid the last ${r.label}`); audio.remove(); }
    return;
  }
  ui.tool = t;
  if (t !== 'look') ui.addStop = null;
  for (const b of document.querySelectorAll('#tools button')) b.classList.toggle('on', b.dataset.tool === t);
  $('sub').classList.toggle('hidden', t !== 'track');
  world.setGhost([]);
  showTip(TIPS[t]);
  canvas.style.cursor = t === 'look' ? 'grab' : 'crosshair';
  updateBanner();
}
for (const b of document.querySelectorAll('#tools button')) b.addEventListener('click', () => { audio.click(); setTool(b.dataset.tool); });
for (const b of document.querySelectorAll('#sub button')) b.addEventListener('click', () => {
  audio.click();
  ui.bridge = +b.dataset.bridge;
  for (const o of document.querySelectorAll('#sub button')) o.classList.toggle('on', o === b);
});
function showTip(text, bad = false) {
  const el = $('tip');
  el.textContent = text || '';
  el.classList.toggle('hidden', !text);
  el.classList.toggle('bad', bad);
}

// ------------------------------------------------------------------ building
function trailAdd(trail, i) {
  const last = trail[trail.length - 1];
  if (last === undefined) { trail.push(i); return; }
  if (last === i) return;
  let [lx, ly] = tileXY(last);
  const [tx, ty] = tileXY(i);
  while (lx !== tx || ly !== ty) {
    if (Math.abs(tx - lx) >= Math.abs(ty - ly)) lx += Math.sign(tx - lx); else ly += Math.sign(ty - ly);
    const j = idx(lx, ly);
    // stepping back onto the previous tile undoes the last step
    if (trail.length >= 2 && trail[trail.length - 2] === j) trail.pop(); else trail.push(j);
  }
}
function previewTrack(trail) {
  if (trail.length < 2) { world.setGhost([{ tiles: trail, kind: 'ok' }]); showTip(TIPS.track); return null; }
  const plan = R.planTrack(S, trail, ui.bridge);
  const bad = plan.errAt >= 0 ? [plan.errAt] : [];
  world.setGhost([{ tiles: trail.filter((i) => !bad.includes(i)), kind: plan.err ? 'bad' : 'ok' }, { tiles: bad, kind: 'bad' }]);
  if (plan.err) showTip(plan.err, true);
  else {
    const n = { [KIND.TRESTLE]: 0, [KIND.VIADUCT]: 0, [KIND.TUNNEL]: 0 };
    for (const [i, k] of plan.kind) if (!S.trk[i] && k) n[k]++;
    const extra = [n[KIND.TRESTLE] && `🪵 ${n[KIND.TRESTLE]}`, n[KIND.VIADUCT] && `🧱 ${n[KIND.VIADUCT]}`, n[KIND.TUNNEL] && `⛰️ ${n[KIND.TUNNEL]}`].filter(Boolean).join(' ');
    showTip(`${S.mode === 'sandbox' ? 'Free' : fmt(plan.cost)} · ${plan.newTiles} new tile${plan.newTiles === 1 ? '' : 's'} ${extra}`);
  }
  return plan;
}
function rectTiles(a, b) {
  const out = [];
  if (!a || !b) return out;
  for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) out.push(idx(x, y));
  return out;
}
function previewRemove(a, b) {
  const tiles = rectTiles(a, b).filter((i) => S.trk[i]);
  const plan = R.planDemolish(S, tiles);
  world.setGhost([{ tiles: rectTiles(a, b), kind: 'area' }, { tiles, kind: 'bad' }]);
  showTip(plan.err ? plan.err : `Remove ${plan.tiles.length} tile${plan.tiles.length === 1 ? '' : 's'} · +${fmt(plan.refund)}`, !!plan.err && tiles.length > 0);
  return plan;
}
function stationHover(tile) {
  if (!tile) { world.setGhost([]); return; }
  const area = world.areaTiles(tile.i);
  let houses = 0;
  const inds = new Set();
  for (const i of area) { if (S.feat[i] === FEAT.HOUSE) houses++; if (S.owner[i] >= 50) inds.add(S.industries[S.owner[i] - 50].name); }
  const ok = S.trk[tile.i] && R.isStraight(S.trk[tile.i]) && S.kind[tile.i] === KIND.GROUND && S.station[tile.i] < 0;
  world.setGhost([{ tiles: area, kind: 'area' }, { tiles: [tile.i], kind: ok ? 'ok' : 'bad' }]);
  const serves = [houses && `🏠 ${houses} houses`, ...inds].filter(Boolean).join(' · ') || 'Nothing nearby';
  showTip(`${S.station[tile.i] >= 0 ? 'Already a platform' : `Station ${fmt(COST.station)}`} · ${serves}`, !ok);
}

function tapAt(cx, cy) {
  const tile = world.pickTile(cx, cy);
  if (ui.tool === 'look') {
    if (ui.addStop && tile && S.station[tile.i] >= 0) { addStop(S.station[tile.i]); return; }
    const t = world.pickTrain(S, cx, cy);
    if (t) { selectTrain(t.id); return; }
    if (tile && S.station[tile.i] >= 0) { selectStation(S.station[tile.i]); return; }
    if (!ui.addStop) closePanel();
    return;
  }
  if (!tile) return;
  if (ui.tool === 'station') {
    const r = R.placeStation(S, tile.i);
    if (r.err) { toast(r.err, 'bad'); audio.error(); return; }
    audio.build();
    toast(`🚉 ${r.station.name} station`, 'good');
    buildStationTags();
  } else if (ui.tool === 'signal') {
    const r = R.toggleSignal(S, tile.i);
    if (r.err) { toast(r.err, 'bad'); audio.error(); return; }
    audio.build();
  }
}

// ------------------------------------------------------------------ pointer input
const pts = new Map();
let gesture = null;
const dist2 = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
const mid2 = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (!inGame) return;
  canvas.setPointerCapture(e.pointerId);
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2) {
    world.setGhost([]);
    gesture = { type: 'pinch', d: dist2(), m: mid2() };
    return;
  }
  if (pts.size > 2) return;
  const tile = world.pickTile(e.clientX, e.clientY);
  const panBtn = e.button === 1 || e.button === 2;
  if (panBtn || ui.tool === 'look') gesture = { type: 'pan', x: e.clientX, y: e.clientY, moved: 0, tap: !panBtn };
  else if (ui.tool === 'track') { gesture = { type: 'track', trail: tile ? [tile.i] : [] }; previewTrack(gesture.trail); }
  else if (ui.tool === 'remove') { gesture = { type: 'remove', a: tile, b: tile }; previewRemove(tile, tile); }
  else gesture = { type: 'tap', x: e.clientX, y: e.clientY, moved: 0 };
  if (gesture.type === 'pan') canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', (e) => {
  if (!inGame) return;
  const p = pts.get(e.pointerId);
  if (!p) {
    if (ui.tool === 'station' && e.pointerType === 'mouse') stationHover(world.pickTile(e.clientX, e.clientY));
    return;
  }
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (!gesture) return;
  if (gesture.type === 'pinch' && pts.size >= 2) {
    const d = dist2(), m = mid2();
    world.pan(m.x - gesture.m.x, m.y - gesture.m.y);
    world.zoomBy(gesture.d / Math.max(1, d), m.x, m.y);
    gesture.d = d; gesture.m = m;
    return;
  }
  if (gesture.type === 'pan') { world.pan(dx, dy); gesture.moved += Math.abs(dx) + Math.abs(dy); return; }
  if (gesture.type === 'tap') {
    gesture.moved += Math.abs(dx) + Math.abs(dy);
    if (gesture.moved > 10) { gesture = { type: 'pan', moved: gesture.moved, tap: false }; }
    if (ui.tool === 'station') stationHover(world.pickTile(e.clientX, e.clientY));
    return;
  }
  const tile = world.pickTile(e.clientX, e.clientY);
  if (!tile) return;
  if (gesture.type === 'track') {
    const before = gesture.trail.length + ':' + gesture.trail[gesture.trail.length - 1];
    trailAdd(gesture.trail, tile.i);
    if (before !== gesture.trail.length + ':' + gesture.trail[gesture.trail.length - 1]) previewTrack(gesture.trail);
  } else if (gesture.type === 'remove' && (!gesture.b || gesture.b.i !== tile.i)) { gesture.b = tile; previewRemove(gesture.a, gesture.b); }
});
function endPointer(e) {
  if (!pts.has(e.pointerId)) return;
  pts.delete(e.pointerId);
  if (!gesture) return;
  const g = gesture;
  if (g.type === 'pinch') { if (pts.size < 2) gesture = null; return; }
  gesture = null;
  canvas.style.cursor = ui.tool === 'look' ? 'grab' : 'crosshair';
  if (e.type === 'pointercancel') { world.setGhost([]); return; }
  if (g.type === 'pan') { if (g.tap && g.moved < 8) tapAt(e.clientX, e.clientY); return; }
  if (g.type === 'tap') { tapAt(e.clientX, e.clientY); return; }
  if (g.type === 'track') {
    const plan = g.trail.length >= 2 ? R.planTrack(S, g.trail, ui.bridge) : null;
    world.setGhost([]);
    if (!plan) { showTip(TIPS.track); return; }
    if (plan.err) { toast(plan.err, 'bad'); audio.error(); showTip(TIPS.track); return; }
    R.commitTrack(S, plan);
    audio.build();
    showTip(`Built for ${S.mode === 'sandbox' ? 'free' : fmt(plan.cost)}`);
  } else if (g.type === 'remove') {
    const plan = R.planDemolish(S, rectTiles(g.a, g.b));
    world.setGhost([]);
    if (plan.err) { if (plan.err !== 'No track here') { toast(plan.err, 'bad'); audio.error(); } showTip(TIPS.remove); return; }
    R.commitDemolish(S, plan);
    audio.remove();
    buildStationTags();
    if (ui.panel === 'station' && !S.stations[ui.selStation]) closePanel();
    showTip(`Removed · +${fmt(plan.refund)}`);
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { if (!pts.size && ui.tool === 'station') world.setGhost([]); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); world.zoomBy(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY); }, { passive: false });
window.addEventListener('resize', () => world.resize());

// ------------------------------------------------------------------ keyboard
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea')) return;
  const k = e.key.toLowerCase();
  if (modalOpen) { if (k === 'escape') closeModal(); return; }
  if (!inGame) return;
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); setTool('undo'); return; }
  const tools = { 1: 'look', 2: 'track', 3: 'station', 4: 'signal', 5: 'remove' };
  if (tools[k]) { setTool(tools[k]); return; }
  if (k === ' ') { e.preventDefault(); setSpeed(ui.speed ? 0 : ui.lastSpeed || 1); return; }
  if (k === 'q') world.rotate(-1);
  else if (k === 'e') world.rotate(1);
  else if (k === 't') togglePanel('trains');
  else if (k === 'b') togglePanel('book');
  else if (k === '+' || k === '=') world.zoomBy(0.85);
  else if (k === '-' || k === '_') world.zoomBy(1.18);
  else if (k === 'escape') {
    if (ui.addStop) { ui.addStop = null; updateBanner(); } else if (ui.panel) closePanel(); else if (ui.tool !== 'look') setTool('look'); else openMenu();
  } else keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
function keyPan(dt) {
  const v = 520 * dt;
  let dx = 0, dy = 0;
  if (keys.has('w') || keys.has('arrowup')) dy += v;
  if (keys.has('s') || keys.has('arrowdown')) dy -= v;
  if (keys.has('a') || keys.has('arrowleft')) dx += v;
  if (keys.has('d') || keys.has('arrowright')) dx -= v;
  if (dx || dy) world.pan(dx, dy);
}

// ------------------------------------------------------------------ selection and panels
const panel = $('panel');
let panelHtml = '';
function selectTrain(id) { ui.sel = id; ui.selStation = null; ui.panel = 'train'; ui.buyModel = null; audio.click(); renderPanel(true); }
function selectStation(id) { ui.selStation = id; ui.panel = 'station'; ui.addStop = null; audio.click(); renderPanel(true); updateBanner(); }
function togglePanel(name) { audio.click(); ui.panel = ui.panel === name ? null : name; ui.buyModel = null; if (name !== 'train') ui.addStop = null; renderPanel(true); updateBanner(); }
function closePanel() { ui.panel = null; ui.sel = null; ui.selStation = null; ui.addStop = null; ui.buyModel = null; renderPanel(true); updateBanner(); }

function updateBanner() {
  const t = ui.addStop && S.trains.find((x) => x.id === ui.addStop);
  const el = $('banner');
  if (!t) { el.classList.add('hidden'); return; }
  el.innerHTML = `<span>Tap stations to add them to ${esc(t.name)}'s route</span><button id="bannerDone">Done</button>`;
  el.classList.remove('hidden');
  $('bannerDone').onclick = () => { ui.addStop = null; updateBanner(); renderPanel(true); };
}
function addStop(sid) {
  const t = S.trains.find((x) => x.id === ui.addStop);
  if (!t) return;
  if (t.route[t.route.length - 1] === sid) { toast('That station is already the last stop'); return; }
  R.setRoute(S, t, [...t.route, sid]);
  audio.click();
  toast(`➕ ${S.stations[sid].name} added to ${t.name}'s route`);
  renderPanel(true);
}

const carIcon = (c) => (c === 'coach' ? '🚃' : '📦');
const cargoChips = (obj) => CARGO.filter((c) => obj[c] >= 1).map((c) => `<span>${CARGO_INFO[c].icon} ${Math.floor(obj[c])}</span>`).join('') || '<span>Nothing yet</span>';
function trainPanel(t) {
  const M = MODELS[t.model];
  const load = { pax: 0, produce: 0, stone: 0, goods: 0 };
  for (const l of t.load) load[l.c] += l.n;
  const coaches = t.cars.filter((c) => c === 'coach').length, wagons = t.cars.length - coaches;
  const target = R.targetOf(t);
  const cars = t.wantCars || t.cars;
  const canAdd = cars.length < M.maxCars;
  const stops = t.route.map((sid, k) => {
    const st = S.stations[sid];
    return `<li class="${sid === target ? 'next' : ''}"><span>${esc(st ? st.name : '?')}</span>${sid === target ? '<em>next</em>' : ''}<button data-act="rmstop" data-k="${k}" aria-label="Remove stop">✕</button></li>`;
  }).join('');
  return `<button class="x" data-act="close" aria-label="Close">✕</button>
  <div class="head"><div class="portrait"><img alt="" src="${portrait(t.model, t.color)}" /></div>
    <div><h3>${esc(t.name)}</h3><p class="status">${esc(R.trainStatus(S, t))}</p></div></div>
  <h4>Carrying</h4><div class="cargo">${cargoChips(load)}</div>
  <p class="note">Room for ${coaches * R.CAP.coach} passengers and ${wagons * R.CAP.wagon} cargo · top speed ${M.speed.toFixed(1)}</p>
  <h4>Route</h4>
  ${stops ? `<ol class="stops">${stops}</ol>` : '<p class="note">No stops yet. Add at least two stations.</p>'}
  <div class="row" style="margin-top:6px"><button class="pbtn ${ui.addStop === t.id ? 'on' : ''}" data-act="addstop">➕ Add stop</button>${t.route.length ? '<button class="pbtn" data-act="clearroute">Clear</button>' : ''}</div>
  <h4>Cars</h4>
  <div class="cars"><span class="car eng">🚂</span>${cars.map((c) => `<span class="car">${carIcon(c)}</span>`).join('')}</div>
  <div class="row" style="margin-top:6px">
    <button class="pbtn" data-act="addcar" data-c="coach" ${canAdd ? '' : 'disabled'}>+ 🚃 ${fmt(COST.coach)}</button>
    <button class="pbtn" data-act="addcar" data-c="wagon" ${canAdd ? '' : 'disabled'}>+ 📦 ${fmt(COST.wagon)}</button>
    <button class="pbtn" data-act="rmcar" ${cars.length ? '' : 'disabled'}>− Car</button>
  </div>
  ${t.wantCars ? '<p class="note">Cars will be swapped at the next station.</p>' : `<p class="note">Up to ${M.maxCars} cars.</p>`}
  ${t.model === 'pip' ? `<h4>Paint</h4><div class="paints">${Object.entries(PIP_COLORS).map(([k, hex]) => `<button data-act="paint" data-color="${k}" class="${t.color === k ? 'on' : ''}" style="background:${hex}" aria-label="${COLOR_NAMES[k]}" title="${COLOR_NAMES[k]}"></button>`).join('')}</div>` : ''}
  <h4>Earnings</h4><div class="kv"><span>Today</span><b>${fmt(t.today)}</b><span>All time</span><b>${fmt(t.earned)}</b><span>Stops made</span><b>${t.trips}</b></div>
  <div class="row" style="margin-top:12px">
    <button class="pbtn" data-act="follow">🎥 ${world.cam.follow === t.id ? 'Following' : 'Follow'}</button>
    <button class="pbtn" data-act="turn">🔄 Turn round</button>
    <button class="pbtn red" data-act="sell">Sell +${fmt(M.price / 2)}</button>
  </div>`;
}
function stationPanel(st) {
  R.refreshCatchments(S);
  const serves = [st.houses && `🏠 ${st.houses} houses${st.towns.length ? ` in ${st.towns.map((k) => S.towns[k].name).join(' & ')}` : ''}`, ...st.inds.map((k) => `${{ farm: '🌾', quarry: '⛏️', harbour: '⚓' }[S.industries[k].kind]} ${S.industries[k].name}`)].filter(Boolean);
  const acc = CARGO.filter((c) => R.accepts(st, c)).map((c) => `${CARGO_INFO[c].icon} ${CARGO_INFO[c].name}`).join(' · ') || 'Nothing (no houses or harbour nearby)';
  const calling = S.trains.filter((t) => t.route.includes(st.id));
  return `<button class="x" data-act="close" aria-label="Close">✕</button>
  <h3>🚉 ${esc(st.name)}</h3>
  <p class="status">${st.tiles.length} tile platform</p>
  <h4>Serves</h4><p class="note">${serves.length ? serves.join('<br>') : 'Nothing nearby yet. Stations collect from 3 tiles around.'}</p>
  <h4>Waiting</h4><div class="cargo">${cargoChips(st.wait)}</div>
  <h4>Takes</h4><p class="note">${acc}</p>
  <h4>Engines calling</h4>
  ${calling.length ? `<div class="list">${calling.map((t) => `<button data-act="seltrain" data-id="${t.id}"><span class="em">🚂</span><span><b>${esc(t.name)}</b><small>${esc(R.trainStatus(S, t))}</small></span></button>`).join('')}</div>` : '<p class="note">None yet. Tap an engine and add this station to its route.</p>'}`;
}
function trainsPanel() {
  const list = S.trains.map((t) => `<button data-act="seltrain" data-id="${t.id}"><span class="portrait" style="width:42px;height:42px;border-radius:11px"><img alt="" src="${portrait(t.model, t.color)}" /></span><span><b>${esc(t.name)}</b><small>${esc(R.trainStatus(S, t))}</small></span><span class="price">${fmt(t.today)}</span></button>`).join('');
  const buy = Object.entries(MODELS).map(([k, M]) => {
    const cars = k === 'boulder' ? ['wagon', 'wagon'] : ['coach'];
    const price = M.price + cars.reduce((n, c) => n + COST[c], 0);
    const can = S.mode === 'sandbox' || S.money >= price;
    return `<button data-act="buy" data-m="${k}" ${can ? '' : 'disabled'}><span class="portrait" style="width:42px;height:42px;border-radius:11px"><img alt="" src="${portrait(k, settings.pipColor)}" /></span><span><b>${M.name}</b><small>${M.desc}</small></span><span class="price">${S.mode === 'sandbox' ? 'Free' : fmt(price)}</span></button>`;
  }).join('');
  const where = ui.buyModel ? `<h4>Where should ${MODELS[ui.buyModel].name} start?</h4><div class="list">${S.stations.filter(Boolean).map((st) => `<button data-act="buyat" data-id="${st.id}"><span class="em">🚉</span><span><b>${esc(st.name)}</b></span></button>`).join('')}</div><div class="row" style="margin-top:6px"><button class="pbtn" data-act="buycancel">Cancel</button></div>` : '';
  return `<button class="x" data-act="close" aria-label="Close">✕</button>
  <h3>🚂 Engines</h3>
  <div class="list" style="margin-top:10px">${list || '<p class="note">No engines yet.</p>'}</div>
  <h4>Buy an engine</h4>
  ${where || `<div class="list">${buy}</div>`}`;
}
function bookPanel() {
  const c = R.dailyCosts(S);
  const last = S.history[S.history.length - 1];
  const days = S.history.slice(-7);
  const max = Math.max(100, ...days.map((h) => Math.abs(h.profit)));
  const bars = days.map((h) => `<div><i class="${h.profit < 0 ? 'neg' : ''}" style="height:${Math.max(2, (Math.abs(h.profit) / max) * 70)}px" title="${fmt(h.profit)}"></i><small>D${h.day}</small></div>`).join('');
  const del = S.today.delivered;
  return `<button class="x" data-act="close" aria-label="Close">✕</button>
  <h3>📒 Accounts</h3>
  <h4>Today so far</h4>
  <div class="kv"><span>Income</span><b>${fmt(S.today.income)}</b>${CARGO.map((k) => `<span>${CARGO_INFO[k].icon} ${CARGO_INFO[k].name} delivered</span><b>${del[k]}</b>`).join('')}</div>
  <h4>Daily running costs</h4>
  <div class="kv"><span>Track (${'bridges & tunnels cost more'})</span><b>${fmt(c.track)}</b><span>Stations</span><b>${fmt(c.stations)}</b><span>Signals</span><b>${fmt(c.signals)}</b><span>Engines</span><b>${fmt(c.engines)}</b><span>Cars</span><b>${fmt(c.cars)}</b><span>Loan interest (2% a day)</span><b>${fmt(c.interest)}</b><span class="tot">Total each day</span><b class="tot">${fmt(c.total)}</b></div>
  ${last ? `<h4>Day ${last.day}</h4><div class="kv"><span>Income</span><b>${fmt(last.income)}</b><span>Costs</span><b>${fmt(-last.costs.total)}</b><span class="tot">Profit</span><b class="tot">${fmt(last.profit)}</b></div>` : ''}
  ${days.length ? `<h4>Profit by day</h4><div class="bars">${bars}</div>` : ''}
  ${S.mode === 'sandbox' ? '' : `<h4>Bank loan</h4><p class="note">Owed: <b>${fmt(S.loan)}</b>. Borrow in $5,000 steps, up to $20,000.</p>
  <div class="row" style="margin-top:6px"><button class="pbtn" data-act="loan">Borrow $5,000</button><button class="pbtn" data-act="repay" ${S.loan ? '' : 'disabled'}>Repay $5,000</button></div>`}`;
}
function renderPanel(force = false) {
  let html = '';
  if (ui.panel === 'train') { const t = S.trains.find((x) => x.id === ui.sel); if (t) html = trainPanel(t); else ui.panel = null; }
  else if (ui.panel === 'station') { const st = S.stations[ui.selStation]; if (st) html = stationPanel(st); else ui.panel = null; }
  else if (ui.panel === 'trains') html = trainsPanel();
  else if (ui.panel === 'book') html = bookPanel();
  panel.classList.toggle('hidden', !html);
  if (html !== panelHtml || force) { if (html !== panelHtml) { const top = panel.scrollTop; panel.innerHTML = html; panel.scrollTop = top; } panelHtml = html; }
}
panel.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  audio.click();
  const t = S.trains.find((x) => x.id === ui.sel);
  const act = b.dataset.act;
  if (act === 'close') { closePanel(); return; }
  if (act === 'seltrain') { selectTrain(+b.dataset.id); return; }
  if (act === 'buy') { ui.buyModel = b.dataset.m; renderPanel(true); return; }
  if (act === 'buycancel') { ui.buyModel = null; renderPanel(true); return; }
  if (act === 'buyat') {
    const m = ui.buyModel;
    const r = R.addTrain(S, m, +b.dataset.id, { cars: m === 'boulder' ? ['wagon', 'wagon'] : ['coach'], color: settings.pipColor });
    if (r.err) { toast(r.err, 'bad'); audio.error(); return; }
    audio.whistle();
    toast(`🚂 ${r.train.name} is ready at ${S.stations[+b.dataset.id].name}. Give it a route!`, 'good');
    selectTrain(r.train.id);
    ui.addStop = r.train.id; updateBanner(); renderPanel(true);
    return;
  }
  if (act === 'loan' || act === 'repay') {
    const r = act === 'loan' ? R.takeLoan(S) : R.repayLoan(S);
    if (r.err) { toast(r.err, 'bad'); audio.error(); } else audio.coin();
    renderPanel(true);
    return;
  }
  if (!t) return;
  if (act === 'addstop') { ui.addStop = ui.addStop === t.id ? null : t.id; if (ui.addStop && ui.tool !== 'look') setTool('look'); updateBanner(); renderPanel(true); }
  else if (act === 'rmstop') { const k = +b.dataset.k; R.setRoute(S, t, t.route.filter((_, j) => j !== k)); renderPanel(true); }
  else if (act === 'clearroute') { R.setRoute(S, t, []); renderPanel(true); }
  else if (act === 'addcar' || act === 'rmcar') {
    const cars = (t.wantCars || t.cars).slice();
    if (act === 'addcar') cars.push(b.dataset.c); else cars.pop();
    const r = R.setCars(S, t, cars);
    if (r.now) audio.build();
    renderPanel(true);
  } else if (act === 'paint') {
    t.color = b.dataset.color;
    if (t.main) { settings.pipColor = t.color; S.pipColor = t.color; saveSettings(); paintSwatches(); }
    renderPanel(true);
  } else if (act === 'follow') { world.follow(world.cam.follow === t.id ? null : t.id); renderPanel(true); }
  else if (act === 'turn') { const r = R.turnAround(S, t); if (r.err) { toast(r.err, 'bad'); audio.error(); } }
  else if (act === 'sell') {
    modal(`<h2>Sell ${esc(t.name)}?</h2><p>You get ${fmt(MODELS[t.model].price / 2)} back.</p>`, [{ label: 'Keep it' }, { label: 'Sell', cls: 'red', run: () => { R.sellTrain(S, t); closePanel(); toast(`${t.name} was sold`); } }]);
  }
});

function showGoal(intro) {
  if (S.mode !== 'story') return;
  const G = GOALS[S.goal];
  const list = GOALS.map((g, k) => `<li style="opacity:${k < S.goal ? 0.55 : 1}">${k < S.goal ? '✅' : k === S.goal ? '👉' : '⬜'} ${esc(g.text)}</li>`).join('');
  if (!G) { modal(`<h2>Island complete!</h2><p>Every goal is done. Keep building and see how much your railway can earn.</p><ul style="list-style:none;padding:0">${list}</ul>`, [{ label: 'Keep playing', cls: 'go' }]); return; }
  modal(`${intro ? `<p class="big">🚂</p><h2>Welcome to Chuff Island!</h2><p>${esc(mainPip()?.name || 'Pip')} is waiting at Maplebury, puffing steam and ready to work. Build a railway that links the island's towns, farm, quarry and harbour.</p>` : `<h2>Goal ${S.goal + 1} of ${GOALS.length}</h2>`}
    <p><b>${esc(G.text)}</b></p><p class="note">💡 ${esc(G.hint)}</p>
    <p class="note">Progress: ${Math.round(R.goalProgress(S) * 100)}% · Reward ${fmt(G.reward)}</p>
    ${intro ? '' : `<ul style="list-style:none;padding:0;font-size:14px">${list}</ul>`}`, [{ label: intro ? "Let's go!" : 'OK', cls: 'go' }]);
}

// ------------------------------------------------------------------ world labels
const labels = $('labels');
let stationTags = new Map(), placeTags = [], worryTags = new Map();
function buildPlaceLabels() {
  for (const el of placeTags) el.el.remove();
  placeTags = [];
  for (const P of Object.values(R.PLACES)) {
    const el = document.createElement('div');
    el.className = 'place3d';
    el.textContent = P.name;
    labels.appendChild(el);
    placeTags.push({ el, x: P.x + 0.5, y: P.y + (P.kind === 'town' ? -2.6 : -1.2), h: 1.2 });
  }
  buildStationTags();
}
function buildStationTags() {
  for (const [, t] of stationTags) t.el.remove();
  stationTags = new Map();
  for (const st of S.stations) {
    if (!st) continue;
    const el = document.createElement('div');
    el.className = 'tag3d';
    el.addEventListener('click', () => { if (ui.addStop) addStop(st.id); else selectStation(st.id); });
    labels.appendChild(el);
    stationTags.set(st.id, { el, st, txt: '' });
  }
}
function updateLabels() {
  if (!inGame) { labels.style.display = 'none'; return; }
  labels.style.display = '';
  const sel = S.trains.find((t) => t.id === ui.sel);
  for (const p of placeTags) {
    const q = world.project(p.x, p.y, p.h);
    p.el.style.transform = `translate(${q.x}px, ${q.y}px) translate(-50%, -50%)`;
    p.el.style.display = q.on && world.cam.zoom < 13 ? '' : 'none';
  }
  if ([...stationTags.keys()].some((id) => !S.stations[id]) || S.stations.filter(Boolean).length !== stationTags.size) buildStationTags();
  for (const [id, tag] of stationTags) {
    const st = S.stations[id];
    const [x, y] = tileXY(st.tiles[0]);
    let cx = 0, cy = 0;
    for (const i of st.tiles) { const [a, b] = tileXY(i); cx += a; cy += b; }
    const q = world.project(cx / st.tiles.length + 0.5, cy / st.tiles.length + 0.5, 0.95);
    tag.el.style.transform = `translate(${q.x}px, ${q.y}px) translate(-50%, -100%)`;
    tag.el.style.display = q.on ? '' : 'none';
    const waits = CARGO.filter((c) => st.wait[c] >= 1).map((c) => `${CARGO_INFO[c].icon}${Math.floor(st.wait[c])}`).join(' ');
    const txt = `${st.name}|${waits}`;
    if (txt !== tag.txt) { tag.txt = txt; tag.el.innerHTML = `<span>${esc(st.name)}</span>${waits ? `<span class="w">${waits}</span>` : ''}`; }
    tag.el.classList.toggle('sel', ui.panel === 'station' && ui.selStation === id);
    tag.el.classList.toggle('pick', !!ui.addStop);
    tag.el.classList.toggle('in-route', !!sel && sel.route.includes(id));
    void x; void y;
  }
  // a worried face over any engine that is stuck
  const seen = new Set();
  for (const t of S.trains) {
    if (R.trainMood(S, t) !== 'worried') continue;
    seen.add(t.id);
    let tag = worryTags.get(t.id);
    if (!tag) {
      const el = document.createElement('div');
      el.className = 'train3d'; el.textContent = '😟'; el.style.pointerEvents = 'auto'; el.style.cursor = 'pointer';
      el.title = `${t.name} needs help`;
      el.addEventListener('click', () => selectTrain(t.id));
      labels.appendChild(el);
      tag = { el };
      worryTags.set(t.id, tag);
    }
    const p = R.vehiclePoses(t)[0];
    const q = world.project(p.x, p.y, 1.0);
    tag.el.style.transform = `translate(${q.x}px, ${q.y}px) translate(-50%, -100%)`;
  }
  for (const [id, tag] of worryTags) if (!seen.has(id)) { tag.el.remove(); worryTags.delete(id); }
}
function popAt(x, y, text) {
  const q = world.project(x + 0.5, y + 0.5, 1.3);
  if (!q.on) return;
  const el = document.createElement('div');
  el.className = 'pop3d';
  el.textContent = text;
  el.style.left = `${q.x}px`; el.style.top = `${q.y}px`; el.style.transform = 'translate(-50%, -100%)';
  labels.appendChild(el);
  setTimeout(() => el.remove(), 1700);
}

// ------------------------------------------------------------------ sim events
function handleEvents() {
  if (!S.events.length) return;
  for (const ev of S.events.splice(0)) {
    if (!inGame) continue;
    if (ev.type === 'pay') { popAt(ev.x, ev.y, `+${fmt(ev.amount)}`); audio.coin(); }
    else if (ev.type === 'whistle') { if (ev.train === ui.sel || ev.train === world.cam.follow || Math.random() < 0.35) audio.whistle(); }
    else if (ev.type === 'day') {
      const r = ev.report;
      toast(`Day ${r.day} done · income ${fmt(r.income)} · costs ${fmt(r.costs.total)} · profit ${fmt(r.profit)}`, r.profit >= 0 ? 'good' : 'bad');
      persist();
    } else if (ev.type === 'event') {
      const e = ev.event;
      if (e.type === 'festival') toast(`🎉 Festival in ${S.towns[e.town].name} tomorrow: twice the passengers!`, 'good');
      else if (e.type === 'harvest') toast('🌾 Bumper harvest at Clover Farm: double produce tomorrow!', 'good');
      else if (e.type === 'rain') toast('🌧️ Rain tomorrow: trains run a little slower on wet rails.');
    } else if (ev.type === 'goal') {
      audio.fanfare();
      const next = GOALS[ev.index + 1];
      modal(`<p class="big">🎉</p><h2>Goal complete!</h2><p>${esc(GOALS[ev.index].text)}</p><p><b>+${fmt(ev.reward)}</b> reward</p>${next ? `<p><b>Next:</b> ${esc(next.text)}</p><p class="note">💡 ${esc(next.hint)}</p>` : '<p><b>You finished every goal. Chuff Island is proud of its railway!</b></p>'}`, [{ label: 'Keep going', cls: 'go' }]);
      persist();
    } else if (ev.type === 'grow') toast(`🏡 ${S.towns[ev.town].name} grew a new house!`, 'good');
    else if (ev.type === 'msg') toast(ev.text, 'bad');
  }
}

// chuff sounds follow the nearest moving engine
let chuffT = 0;
function chuffSound(dt) {
  if (!inGame || !ui.speed) return;
  let best = null, bd = Infinity;
  const cx = world.cam.tx + W / 2, cy = world.cam.tz + H / 2;
  for (const t of S.trains) {
    if (t.v < 0.15) continue;
    const p = R.vehiclePoses(t)[0];
    const d = Math.hypot(p.x - cx, p.y - cy) - (t.id === ui.sel ? 6 : 0);
    if (d < bd) { bd = d; best = t; }
  }
  if (!best) return;
  chuffT -= dt * ui.speed;
  if (chuffT <= 0) {
    chuffT = 0.32 / (best.v + 0.3);
    const level = Math.max(0, 1 - bd / 14) * Math.max(0.25, 1 - world.cam.zoom / 20);
    if (level > 0.05) audio.chuff(level * 2);
  }
}

// on the title screen the camera circles Pip, keeping it clear of the menu card
function titleCamera(dt) {
  const c = world.cam;
  c.yawT += dt * 0.12;
  const pip = mainPip();
  if (!pip) return;
  const p = R.vehiclePoses(pip)[0];
  const wide = c.vw > 760;
  const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw), fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
  const off = wide ? 0.24 * 2 * c.zoom * (c.vw / c.vh) : (0.24 * 2 * c.zoom) / Math.sin(c.pitch);
  c.tx = p.x - W / 2 - (wide ? rx * off : -fx * off);
  c.tz = p.y - H / 2 - (wide ? rz * off : -fz * off);
  c.zoom = c.zoomT = wide ? 2.6 : 2.4;
}

// ------------------------------------------------------------------ main loop
let lastT = performance.now(), saveT = 0, panelT = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  if (inGame && ui.speed > 0 && !modalOpen) R.simulate(S, dt * ui.speed);
  S.speed = inGame && !modalOpen ? ui.speed : 1;
  if (!inGame) titleCamera(dt);
  keyPan(dt);
  handleEvents();
  world.update(S, dt, { selected: ui.panel === 'train' ? ui.sel : null });
  updateLabels();
  chuffSound(dt);
  if (inGame) {
    hudT -= dt; panelT -= dt; saveT += dt;
    if (hudT <= 0) { hudT = 0.2; updateHud(); }
    if (panelT <= 0) { panelT = 0.3; renderPanel(); }
    if (saveT > 20) { saveT = 0; persist(); }
  }
  requestAnimationFrame(frame);
}
// handle for poking at the game from the browser console
window.chuff = { get S() { return S; }, world, R, ui };
window.addEventListener('pagehide', persist);
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });
refreshTitle();
requestAnimationFrame(frame);
