// Chuff Island Railway — pure simulation: the island, track building, stations, cargo, trains
// (path signalling with tile reservations) and the economy. No DOM or Three.js in this file.

export const W = 44, H = 32;
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N E S W (y grows southwards)
export const opp = (d) => (d + 2) & 3;
export const idx = (x, y) => y * W + x;
export const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
export const TER = { WATER: 0, SAND: 1, GRASS: 2, FOREST: 3, ROCK: 4 };
export const FEAT = { NONE: 0, HOUSE: 1, STREET: 2, FIELD: 3, BARN: 4, MILL: 5, PIT: 6, CRANE: 7, PIER: 8, SHED: 9, LIGHT: 10 };
export const KIND = { GROUND: 0, TRESTLE: 1, VIADUCT: 2, TUNNEL: 3 };
export const CARGO = ['pax', 'produce', 'stone', 'goods'];
export const CARGO_INFO = {
  pax: { name: 'Passengers', icon: '🧑', rate: 1.3 },
  produce: { name: 'Produce', icon: '🥕', rate: 3 },
  stone: { name: 'Stone', icon: '🪨', rate: 3.4 },
  goods: { name: 'Goods', icon: '📦', rate: 4 },
};
export const COST = { track: 15, forest: 10, switch: 5, trestle: 45, viaduct: 110, tunnel: 160, station: 200, signal: 50, coach: 150, wagon: 120 };
export const UPKEEP = { track: 1, trestle: 2, viaduct: 2, tunnel: 3, station: 12, signal: 1, car: 8 };
export const MODELS = {
  pip: { name: 'Pip', price: 1500, speed: 1.7, maxCars: 3, upkeep: 50, len: 0.62, desc: 'Nimble little tank engine. Loves branch lines.' },
  boulder: { name: 'Boulder', price: 2500, speed: 1.25, maxCars: 5, upkeep: 75, len: 0.98, desc: 'Strong tender engine for heavy freight.' },
  comet: { name: 'Comet', price: 4000, speed: 2.4, maxCars: 4, upkeep: 110, len: 0.92, desc: 'Speedy express engine for long passenger runs.' },
};
export const PIP_COLORS = { red: '#e8402f', blue: '#2f6fe0', yellow: '#f6c21c' };
export const MODEL_COLORS = { boulder: '#c8742f', comet: '#7b4fd6' };
export const CAP = { coach: 12, wagon: 10 };
export const CAR_LEN = 0.5, GAP = 0.06;
export const DAY = 75; // game seconds per day
export const RADIUS = 3; // station catchment (tiles, square)
export const MAX_WAIT = 150;
const ACC = 1.1, DEC = 2.2;
const STEP_CURVE = Math.PI / 4;

// ------------------------------------------------------------------ helpers
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const bits = (m) => [0, 1, 2, 3].filter((d) => m & (1 << d));
export const isStraight = (m) => m === 5 || m === 10;
const nb = (i, d) => {
  const x = (i % W) + DIRS[d][0], y = ((i / W) | 0) + DIRS[d][1];
  return inb(x, y) ? idx(x, y) : -1;
};
export const tileXY = (i) => [i % W, (i / W) | 0];
const cheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

// ------------------------------------------------------------------ the island
export const PLACES = {
  maplebury: { name: 'Maplebury', kind: 'town', x: 9, y: 17 },
  puffin: { name: 'Puffin Bay', kind: 'town', x: 32, y: 20 },
  farm: { name: 'Clover Farm', kind: 'farm', x: 9, y: 8, makes: 'produce', perDay: 36 },
  quarry: { name: 'Greystone Quarry', kind: 'quarry', x: 34, y: 5, makes: 'stone', perDay: 44 },
  harbour: { name: 'Gull Harbour', kind: 'harbour', x: 36, y: 25, makes: 'goods', perDay: 36 },
};
const START_LINE = { y: 17, x0: 11, x1: 16, platform: [13, 14] };

function riverDist(x, y) {
  const P = [[22.5, 0], [21.5, 5], [23.5, 9.5], [22.5, 14], [20.5, 18], [21.5, 22.5], [23.5, 26.5], [22.5, 32]];
  let best = Infinity;
  for (let k = 1; k < P.length; k++) {
    const [ax, ay] = P[k - 1], [bx, by] = P[k];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

export function createWorld(mode = 'story', opts = {}) {
  const N = W * H;
  const S = {
    v: 1, mode, seed: 7, money: mode === 'sandbox' ? 999999 : mode === 'free' ? 6000 : 4000,
    time: 0, speed: 1,
    ter: new Uint8Array(N), feat: new Uint8Array(N), owner: new Int8Array(N).fill(-1), river: new Uint8Array(N),
    trk: new Uint8Array(N), kind: new Uint8Array(N), sig: new Uint8Array(N), station: new Int16Array(N).fill(-1), res: new Int16Array(N),
    stations: [], towns: [], industries: [], trains: [], nextTrain: 1,
    stats: { delivered: { pax: 0, produce: 0, stone: 0, goods: 0 }, income: 0 },
    today: { income: 0, delivered: { pax: 0, produce: 0, stone: 0, goods: 0 } },
    history: [], loan: 0, goal: 0, goalBase: null, goalDay: 1, event: null,
    pipColor: opts.pipColor && PIP_COLORS[opts.pipColor] ? opts.pipColor : 'red',
    ver: { map: 1, track: 1, stations: 1 }, events: [], undo: [], catchVer: -1,
  };
  const R = rng(S.seed);
  // land: a wobbly ellipse
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const n = ((x + 0.5 - 22) / 20.5) ** 2 + ((y + 0.5 - 16) / 14.2) ** 2;
    const wob = 0.1 * Math.sin(x * 0.7 + 1.3) + 0.08 * Math.sin(y * 0.9 + x * 0.3) + 0.07 * Math.sin((x + y) * 0.5 + 2);
    const land = n < 0.93 + wob && x > 0 && y > 0 && x < W - 1 && y < H - 1;
    S.ter[idx(x, y)] = land ? TER.GRASS : TER.WATER;
  }
  // river
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    if (S.ter[i] !== TER.WATER && riverDist(x + 0.5, y + 0.5) < 1.05) { S.ter[i] = TER.WATER; S.river[i] = 1; }
  }
  // mountain ridge between Puffin Bay and the quarry, plus a little hill near the farm
  for (let x = 26; x < W; x++) {
    const top = 8 + Math.round(Math.sin(x * 0.9) * 0.7), bot = 11 + Math.round(Math.sin(x * 0.6 + 1) * 0.8);
    for (let y = top; y <= bot; y++) if (S.ter[idx(x, y)] === TER.GRASS) S.ter[idx(x, y)] = TER.ROCK;
  }
  for (const [x, y] of [[4, 12], [5, 12], [4, 13], [5, 13], [3, 13], [4, 14], [16, 24], [17, 24], [16, 25], [17, 25], [18, 25], [17, 26]]) {
    if (S.ter[idx(x, y)] === TER.GRASS) S.ter[idx(x, y)] = TER.ROCK;
  }
  // beaches along the sea (not the river)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    if (S.ter[i] !== TER.GRASS) continue;
    for (const [dx, dy] of DIRS) {
      const j = inb(x + dx, y + dy) ? idx(x + dx, y + dy) : -1;
      if (j < 0 || (S.ter[j] === TER.WATER && !S.river[j])) { S.ter[i] = TER.SAND; break; }
    }
  }
  const free = (x, y) => inb(x, y) && (S.ter[idx(x, y)] === TER.GRASS || S.ter[idx(x, y)] === TER.SAND) && !S.feat[idx(x, y)];
  const reserved = new Set();
  for (let x = START_LINE.x0; x <= START_LINE.x1; x++) reserved.add(idx(x, START_LINE.y));
  // towns: a cross of streets and houses around it
  for (const [key, P] of Object.entries(PLACES)) {
    if (P.kind !== 'town') continue;
    const town = { id: S.towns.length, key, name: P.name, x: P.x, y: P.y, supply: 0 };
    S.towns.push(town);
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = P.x + dx, y = P.y + dy, d = Math.hypot(dx, dy * 1.1);
      if (!free(x, y) || d > 3.4) continue;
      const i = idx(x, y);
      if (dx === 0 || dy === 0) { if (d <= 3) { S.feat[i] = FEAT.STREET; S.owner[i] = town.id; } continue; }
      if (reserved.has(i) || R() < 0.22) continue;
      S.feat[i] = FEAT.HOUSE; S.owner[i] = town.id;
    }
  }
  // industries
  const ind = (key, cells) => {
    const P = PLACES[key];
    const I = { id: S.industries.length, key, kind: P.kind, name: P.name, x: P.x, y: P.y, makes: P.makes, perDay: P.perDay, tiles: [] };
    for (const [dx, dy, f] of cells) {
      const x = P.x + dx, y = P.y + dy;
      if (!inb(x, y)) continue;
      const i = idx(x, y);
      if (f === FEAT.PIER) { S.ter[i] = TER.WATER; } else if (S.ter[i] === TER.WATER || S.ter[i] === TER.ROCK) S.ter[i] = TER.GRASS;
      S.feat[i] = f; S.owner[i] = 50 + I.id; I.tiles.push(i);
    }
    S.industries.push(I);
  };
  ind('farm', [[-2, -1, FEAT.FIELD], [-1, -1, FEAT.FIELD], [0, -1, FEAT.FIELD], [-2, 0, FEAT.FIELD], [-1, 0, FEAT.FIELD], [0, 0, FEAT.FIELD], [1, 0, FEAT.BARN], [-3, 1, FEAT.MILL], [-2, 1, FEAT.FIELD], [-1, 1, FEAT.FIELD]]);
  ind('quarry', [[-1, 0, FEAT.PIT], [0, 0, FEAT.PIT], [1, 0, FEAT.PIT], [0, -1, FEAT.PIT], [2, 0, FEAT.CRANE], [-1, -1, FEAT.SHED]]);
  ind('harbour', [[0, 0, FEAT.SHED], [1, 0, FEAT.CRANE], [-1, 0, FEAT.SHED], [0, 1, FEAT.PIER], [1, 1, FEAT.PIER], [0, 2, FEAT.PIER]]);
  // the lighthouse on the eastern tip
  for (let x = W - 2; x > 30; x--) if (S.ter[idx(x, 17)] !== TER.WATER) { S.feat[idx(x, 17)] = FEAT.LIGHT; break; }
  // woods
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    if (S.ter[i] !== TER.GRASS || S.feat[i] || reserved.has(i)) continue;
    const f = Math.sin(x * 0.45 + 2.1) * Math.cos(y * 0.52 + 0.7) + 0.35 * Math.sin(x * 1.3 + y * 0.7) + 0.2 * Math.sin(y * 1.7 - x * 0.4);
    let near = false;
    for (const P of Object.values(PLACES)) if (cheb(x, y, P.x, P.y) <= 4) near = true;
    if (f > 0.5 && !near && R() < 0.9) S.ter[i] = TER.FOREST;
  }
  // the first stretch of line at Maplebury, with Pip waiting at the platform
  const L = START_LINE;
  for (let x = L.x0; x <= L.x1; x++) {
    const i = idx(x, L.y);
    if (S.ter[i] === TER.FOREST) S.ter[i] = TER.GRASS;
    S.trk[i] = (x > L.x0 ? 8 : 0) | (x < L.x1 ? 2 : 0);
  }
  for (const x of L.platform) placeStation(S, idx(x, L.y), true);
  const first = addTrain(S, 'pip', S.station[idx(L.platform[0], L.y)], { free: true, color: S.pipColor, cars: ['coach', 'wagon'] });
  if (first.train) first.train.main = true;
  S.undo = [];
  S.goalBase = { ...S.stats.delivered };
  refreshCatchments(S);
  return S;
}

// ------------------------------------------------------------------ catchments
function stationAnchor(st) { return tileXY(st.tiles[0]); }
export function refreshCatchments(S) {
  const key = S.ver.map * 1000 + S.ver.stations;
  if (S.catchVer === key) return;
  S.catchVer = key;
  for (const st of S.stations) {
    if (!st) continue;
    const towns = new Set(), inds = new Set();
    let houses = 0;
    const seen = new Set();
    for (const ti of st.tiles) {
      const [tx, ty] = tileXY(ti);
      for (let y = ty - RADIUS; y <= ty + RADIUS; y++) for (let x = tx - RADIUS; x <= tx + RADIUS; x++) {
        if (!inb(x, y)) continue;
        const i = idx(x, y);
        if (seen.has(i)) continue;
        seen.add(i);
        if (S.feat[i] === FEAT.HOUSE) { houses++; towns.add(S.owner[i]); }
        if (S.feat[i] === FEAT.STREET) towns.add(S.owner[i]);
        if (S.owner[i] >= 50) inds.add(S.owner[i] - 50);
      }
    }
    st.houses = houses;
    st.towns = [...towns];
    st.inds = [...inds];
    st.harbour = st.inds.some((k) => S.industries[k].kind === 'harbour');
  }
}
export function accepts(st, c) {
  if (c === 'pax') return st.houses > 0;
  if (c === 'produce') return st.houses > 0 || st.harbour;
  return st.houses > 0;
}
export function makes(S, st) {
  const out = [];
  if (st.houses > 0) out.push('pax');
  for (const k of st.inds) out.push(S.industries[k].makes);
  return [...new Set(out)];
}
export function placeStations(S, key) {
  refreshCatchments(S);
  const P = PLACES[key];
  if (!P) return [];
  return S.stations.filter((st) => st && (P.kind === 'town' ? st.towns.includes(S.towns.findIndex((t) => t.key === key)) && st.houses > 0 : st.inds.includes(S.industries.findIndex((I) => I.key === key))));
}

// ------------------------------------------------------------------ track building
const kindCost = (k) => [COST.track, COST.trestle, COST.viaduct, COST.tunnel][k];
export function blockedReason(S, i) {
  const f = S.feat[i];
  if (f === FEAT.HOUSE) return 'Houses are in the way';
  if (f && f !== FEAT.STREET) return 'Buildings are in the way';
  return null;
}

// tiles: an ordered list of adjacent tile indices. bridge: KIND.TRESTLE or KIND.VIADUCT
export function planTrack(S, tiles, bridge = KIND.TRESTLE) {
  const plan = { tiles, add: new Map(), kind: new Map(), cost: 0, err: null, errAt: -1, newTiles: 0 };
  if (tiles.length < 2) { plan.err = 'Drag across tiles to lay track'; return plan; }
  for (let k = 1; k < tiles.length; k++) {
    const a = tiles[k - 1], b = tiles[k];
    let d = -1;
    for (let q = 0; q < 4; q++) if (nb(a, q) === b) d = q;
    if (d < 0) { plan.err = 'Track must join neighbouring tiles'; plan.errAt = b; return plan; }
    plan.add.set(a, (plan.add.get(a) || 0) | (1 << d));
    plan.add.set(b, (plan.add.get(b) || 0) | (1 << opp(d)));
  }
  let run = 0, runKind = -1;
  for (const i of tiles) {
    const t = S.ter[i];
    const k = t === TER.WATER ? bridge : t === TER.ROCK ? KIND.TUNNEL : KIND.GROUND;
    if (k === runKind && k !== KIND.GROUND) run++; else { run = 1; runKind = k; }
    if (k === KIND.TUNNEL && run > 9) { plan.err = 'Tunnels can be at most 9 tiles long'; plan.errAt = i; return plan; }
    if ((k === KIND.TRESTLE || k === KIND.VIADUCT) && run > 6) { plan.err = 'Bridges can span at most 6 tiles of water'; plan.errAt = i; return plan; }
  }
  for (const [i, add] of plan.add) {
    const why = blockedReason(S, i);
    if (why) { plan.err = why; plan.errAt = i; return plan; }
    const have = S.trk[i], m = have | add;
    const k = have ? S.kind[i] : S.ter[i] === TER.WATER ? bridge : S.ter[i] === TER.ROCK ? KIND.TUNNEL : KIND.GROUND;
    if (k !== KIND.GROUND && !isStraight(m) && bits(m).length > 1) {
      plan.err = k === KIND.TUNNEL ? 'Tunnels must run straight' : 'Bridges must run straight';
      plan.errAt = i; return plan;
    }
    if (S.station[i] >= 0 && m !== have) { plan.err = "Can't branch off a platform"; plan.errAt = i; return plan; }
    if (S.sig[i] && !isStraight(m) && m !== have) { plan.err = 'Remove the signal before branching here'; plan.errAt = i; return plan; }
    plan.kind.set(i, k);
    if (!have) { plan.cost += kindCost(k) + (S.ter[i] === TER.FOREST ? COST.forest : 0); plan.newTiles++; } else if (m !== have) plan.cost += COST.switch;
  }
  if (S.mode !== 'sandbox' && plan.cost > S.money) { plan.err = `Not enough money (need $${plan.cost})`; }
  return plan;
}

function snapshot(S, label) {
  S.undo.push({
    label, money: S.money, trk: S.trk.slice(), kind: S.kind.slice(), sig: S.sig.slice(), station: S.station.slice(), ter: S.ter.slice(),
    stations: JSON.stringify(S.stations), routes: S.trains.map((t) => t.route.slice()),
  });
  if (S.undo.length > 12) S.undo.shift();
}
export function undo(S) {
  const u = S.undo[S.undo.length - 1];
  if (!u) return { err: 'Nothing to undo' };
  for (let i = 0; i < W * H; i++) {
    const changed = u.trk[i] !== S.trk[i] || u.station[i] !== S.station[i];
    if (changed && S.res[i]) return { err: 'A train is using that track' };
  }
  S.undo.pop();
  S.money = u.money; S.trk = u.trk; S.kind = u.kind; S.sig = u.sig; S.station = u.station; S.ter = u.ter;
  S.stations = JSON.parse(u.stations);
  S.trains.forEach((t, k) => { if (u.routes[k]) t.route = u.routes[k]; if (t.next >= t.route.length) t.next = 0; });
  S.ver.track++; S.ver.stations++; S.ver.map++;
  return { err: null, label: u.label };
}

export function commitTrack(S, plan) {
  if (plan.err) return false;
  snapshot(S, 'track');
  for (const [i, add] of plan.add) {
    if (!S.trk[i]) S.kind[i] = plan.kind.get(i);
    S.trk[i] |= add;
    if (S.ter[i] === TER.FOREST) { S.ter[i] = TER.GRASS; S.ver.map++; }
  }
  if (S.mode !== 'sandbox') S.money -= plan.cost;
  S.ver.track++;
  return true;
}

function tileValue(S, i) {
  if (!S.trk[i]) return 0;
  return kindCost(S.kind[i]) + (S.station[i] >= 0 ? COST.station : 0) + (S.sig[i] ? COST.signal : 0);
}
export function planDemolish(S, tiles) {
  const plan = { tiles: [], refund: 0, err: null, errAt: -1 };
  for (const i of new Set(tiles)) {
    if (!S.trk[i]) continue;
    if (S.res[i]) { plan.err = 'A train is on this track'; plan.errAt = i; return plan; }
    plan.tiles.push(i);
    plan.refund += Math.round(tileValue(S, i) * 0.5);
  }
  if (!plan.tiles.length) plan.err = 'No track here';
  return plan;
}
export function commitDemolish(S, plan) {
  if (plan.err) return false;
  snapshot(S, 'demolish');
  for (const i of plan.tiles) {
    for (const d of bits(S.trk[i])) { const j = nb(i, d); if (j >= 0) S.trk[j] &= ~(1 << opp(d)); }
    S.trk[i] = 0; S.kind[i] = 0; S.sig[i] = 0;
    if (S.station[i] >= 0) removePlatform(S, i);
  }
  if (S.mode !== 'sandbox') S.money += plan.refund;
  S.ver.track++;
  return true;
}
function removePlatform(S, i) {
  const st = S.stations[S.station[i]];
  S.station[i] = -1;
  if (!st) return;
  st.tiles = st.tiles.filter((t) => t !== i);
  if (!st.tiles.length) {
    S.stations[st.id] = null;
    for (const t of S.trains) { t.route = t.route.filter((r) => r !== st.id); if (t.next >= t.route.length) t.next = 0; }
  }
  S.ver.stations++;
}

export function toggleSignal(S, i) {
  if (!S.trk[i]) return { err: 'Signals go on track' };
  if (S.sig[i]) {
    snapshot(S, 'signal');
    S.sig[i] = 0; if (S.mode !== 'sandbox') S.money += Math.round(COST.signal / 2); S.ver.track++;
    return { err: null, removed: true };
  }
  if (!isStraight(S.trk[i])) return { err: 'Signals need a straight piece of track' };
  if (S.station[i] >= 0) return { err: 'Platforms already act as stopping points' };
  if (S.kind[i] === KIND.TUNNEL) return { err: "Signals can't go inside tunnels" };
  if (S.mode !== 'sandbox' && S.money < COST.signal) return { err: `Not enough money (need $${COST.signal})` };
  snapshot(S, 'signal');
  S.sig[i] = 1; if (S.mode !== 'sandbox') S.money -= COST.signal; S.ver.track++;
  return { err: null };
}

function nameStation(S, i) {
  const [x, y] = tileXY(i);
  let best = null, bd = Infinity;
  for (const P of Object.values(PLACES)) {
    const d = Math.hypot(P.x - x, P.y - y);
    if (d < bd) { bd = d; best = P; }
  }
  let base = best && bd < 7 ? best.name : 'Halt';
  if (bd >= 7 && best) base = `${best.name} Road`;
  const used = new Set(S.stations.filter(Boolean).map((s) => s.name));
  if (!used.has(base)) return base;
  const side = best ? (Math.abs(x - best.x) > Math.abs(y - best.y) ? (x > best.x ? 'East' : 'West') : y > best.y ? 'South' : 'North') : '';
  if (side && !used.has(`${base} ${side}`)) return `${base} ${side}`;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}
export function placeStation(S, i, free = false) {
  if (!S.trk[i]) return { err: 'Stations go on track' };
  if (S.station[i] >= 0) return { err: 'There is already a platform here' };
  if (!isStraight(S.trk[i])) return { err: 'Platforms need a straight piece of track' };
  if (S.kind[i] !== KIND.GROUND) return { err: "Platforms can't go on bridges or in tunnels" };
  if (S.sig[i]) return { err: 'Remove the signal first' };
  if (!free && S.mode !== 'sandbox' && S.money < COST.station) return { err: `Not enough money (need $${COST.station})` };
  const axis = S.trk[i] === 5 ? [0, 2] : [1, 3];
  const joins = new Set();
  for (const d of axis) { const j = nb(i, d); if (j >= 0 && S.station[j] >= 0 && S.trk[j] === S.trk[i]) joins.add(S.station[j]); }
  const ids = [...joins];
  if (ids.length && ids.reduce((n, id) => n + S.stations[id].tiles.length, 0) >= 4) return { err: 'Platforms can be at most 4 tiles long' };
  if (!free) snapshot(S, 'station');
  let st;
  if (ids.length) {
    st = S.stations[ids[0]];
    for (const other of ids.slice(1)) {
      const o = S.stations[other];
      for (const t of o.tiles) { S.station[t] = st.id; st.tiles.push(t); }
      for (const k of CARGO) st.wait[k] += o.wait[k];
      S.stations[other] = null;
      for (const tr of S.trains) tr.route = tr.route.map((r) => (r === other ? st.id : r)).filter((r, k, a) => k === 0 || r !== a[k - 1]);
    }
    st.tiles.push(i);
  } else {
    st = { id: S.stations.length, name: nameStation(S, i), tiles: [i], wait: { pax: 0, produce: 0, stone: 0, goods: 0 }, houses: 0, towns: [], inds: [], harbour: false };
    S.stations.push(st);
  }
  S.station[i] = st.id;
  if (!free && S.mode !== 'sandbox') S.money -= COST.station;
  S.ver.stations++; S.ver.track++;
  refreshCatchments(S);
  return { err: null, station: st };
}
export function renameStation(S, id, name) {
  const st = S.stations[id];
  if (st && name.trim()) { st.name = name.trim().slice(0, 24); S.ver.stations++; }
}

// ------------------------------------------------------------------ path finding
function stepLen(a, b) { return a === opp(b) ? 1 : STEP_CURVE; }
class Heap {
  constructor() { this.a = []; }
  push(k, v) {
    const a = this.a; a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

// From tile `from` leaving through edge `exit`, find steps to a platform of station `goal`.
// Returns { steps: [{i, a, b, len}], cost } or null. Steps continue through the whole platform.
export function findPath(S, from, exit, goal, me = 0) {
  if (!(S.trk[from] & (1 << exit))) return null;
  const j0 = nb(from, exit);
  if (j0 < 0 || !(S.trk[j0] & (1 << opp(exit)))) return null;
  const N = W * H * 4;
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  const h = new Heap();
  const s0 = j0 * 4 + opp(exit);
  dist[s0] = 0; h.push(0, s0);
  let found = -1;
  while (h.size) {
    const [g, s] = h.pop();
    if (g > dist[s]) continue;
    const j = s >> 2, e = s & 3;
    if (S.station[j] === goal && S.trk[j] & (1 << opp(e))) { found = s; break; }
    for (const b of bits(S.trk[j])) {
      if (b === e) continue;
      const k = nb(j, b);
      if (k < 0 || !(S.trk[k] & (1 << opp(b)))) continue;
      let c = stepLen(e, b);
      if (S.kind[j] === KIND.TRESTLE) c += 0.6;
      if (S.res[j] && S.res[j] !== me) c += 10;
      const ns = k * 4 + opp(b), ng = g + c;
      if (ng < dist[ns]) { dist[ns] = ng; prev[ns] = s; h.push(ng, ns); }
    }
  }
  if (found < 0) return null;
  const chain = [];
  for (let s = found; s >= 0; s = prev[s]) chain.push(s);
  chain.reverse();
  const steps = [];
  for (let k = 0; k < chain.length - 1; k++) {
    const j = chain[k] >> 2, e = chain[k] & 3, nextTile = chain[k + 1] >> 2;
    let b = -1;
    for (let q = 0; q < 4; q++) if (nb(j, q) === nextTile) b = q;
    steps.push({ i: j, a: e, b, len: stepLen(e, b) });
  }
  // run along the platform to its far end
  let j = found >> 2, e = found & 3;
  for (;;) {
    const b = opp(e);
    steps.push({ i: j, a: e, b, len: 1 });
    const k = nb(j, b);
    if (k < 0 || S.station[k] !== goal || !(S.trk[k] & (1 << opp(b))) || !(S.trk[j] & (1 << b))) break;
    j = k; e = opp(b);
  }
  return { steps, cost: dist[found] };
}

// a chunk of the path that a train reserves in one go: up to and including the next signal
// tile (trains wait on the signal itself, clear of the junction behind it) or the platform
function takeChunk(S, path, goal) {
  const out = [];
  let stop = false;
  for (let k = 0; k < path.length; k++) {
    const st = path[k];
    out.push(st);
    if (S.sig[st.i]) break;
    if (S.station[st.i] === goal) {
      for (k++; k < path.length && S.station[path[k].i] === goal; k++) out.push(path[k]);
      stop = true;
      break;
    }
  }
  return { steps: out, stop };
}

// ------------------------------------------------------------------ trains
export const trainLen = (t) => MODELS[t.model].len + t.cars.length * (CAR_LEN + GAP);
const capOf = (t, kind) => t.cars.filter((c) => c === kind).length * CAP[kind];
const loadOf = (t, freight) => t.load.filter((l) => (l.c === 'pax') !== freight).reduce((n, l) => n + l.n, 0);
export const trainLoad = (t) => t.load.reduce((n, l) => n + l.n, 0);

function trainName(S, model) {
  const base = MODELS[model].name;
  const used = new Set(S.trains.map((t) => t.name));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

export function addTrain(S, model, stationId, opts = {}) {
  const M = MODELS[model];
  const st = S.stations[stationId];
  if (!M || !st) return { err: 'Pick a station' };
  if (!opts.free && S.mode !== 'sandbox' && S.money < M.price) return { err: `Not enough money (need $${M.price})` };
  const cars = (opts.cars || ['coach']).slice(0, M.maxCars);
  const L = M.len + cars.length * (CAR_LEN + GAP);
  const id = S.nextTrain;
  // try each platform end, heading out of the platform, building the body backwards along the track
  for (const end of st.tiles) {
    for (const d of bits(S.trk[end])) {
      const ahead = nb(end, d);
      if (ahead >= 0 && S.station[ahead] === stationId) continue;
      const steps = [{ i: end, a: opp(d), b: d, len: 1 }];
      let total = 1, ok = true;
      while (total < L + 0.05) {
        const first = steps[0];
        const k = nb(first.i, first.a);
        if (k < 0 || !(S.trk[k] & (1 << opp(first.a)))) { ok = false; break; }
        const bexit = opp(first.a);
        const ins = bits(S.trk[k]).filter((q) => q !== bexit);
        if (!ins.length) { ok = false; break; }
        const a = ins.includes(opp(bexit)) ? opp(bexit) : ins[0];
        const len = stepLen(a, bexit);
        steps.unshift({ i: k, a, b: bexit, len });
        total += len;
      }
      if (!ok || steps.some((s) => S.res[s.i])) continue;
      const t = {
        id, model, name: opts.name || trainName(S, model), color: model === 'pip' ? (opts.color || S.pipColor) : MODEL_COLORS[model],
        cars, wantCars: null, route: [], next: 0, steps, s: total, endS: total, v: 0,
        state: 'idle', timer: 0, stopHere: false, load: [], waitT: 0, blockedBy: 0, lost: false, proudT: 0,
        earned: 0, today: 0, trips: 0, dist: 0, main: false,
      };
      for (const s of steps) S.res[s.i] = id;
      S.trains.push(t);
      S.nextTrain++;
      if (!opts.free && S.mode !== 'sandbox') S.money -= M.price + cars.reduce((n, c) => n + COST[c], 0);
      return { err: null, train: t };
    }
  }
  return { err: 'No room at that platform (it needs a bit of free track behind it)' };
}

export function sellTrain(S, t) {
  for (const s of t.steps) if (S.res[s.i] === t.id) S.res[s.i] = 0;
  S.trains = S.trains.filter((x) => x !== t);
  if (S.mode !== 'sandbox') S.money += Math.round(MODELS[t.model].price * 0.5);
}

export function setRoute(S, t, route) {
  t.route = route.filter((r, k, a) => S.stations[r] && (k === 0 || r !== a[k - 1]));
  if (t.route.length > 1 && t.route[0] === t.route[t.route.length - 1]) t.route.pop();
  if (t.next >= t.route.length) t.next = 0;
  if (t.state === 'idle' && t.route.length >= 2) { t.state = 'load'; t.timer = 0.4; }
}

export function stationAt(S, t) {
  const head = t.steps[t.steps.length - 1];
  return t.v < 0.01 && t.endS - t.s < 0.05 ? S.station[head.i] : -1;
}

function reverseTrain(S, t) {
  const total = t.steps.reduce((n, s) => n + s.len, 0);
  const L = trainLen(t);
  t.steps = t.steps.slice().reverse().map((s) => ({ i: s.i, a: s.b, b: s.a, len: s.len }));
  t.s = total - t.s + L;
  t.endS = total;
  trim(S, t);
  // after trimming, the new head sits at the end of its step: re-reserve whatever is still held
  t.endS = t.steps.reduce((n, s) => n + s.len, 0);
  // the head is at distance s; drop any steps ahead of the head (the old tail end)
  let acc = 0;
  for (let k = 0; k < t.steps.length; k++) {
    acc += t.steps[k].len;
    if (acc >= t.s - 1e-6) {
      const drop = t.steps.splice(k + 1);
      for (const s of drop) if (!t.steps.some((q) => q.i === s.i) && S.res[s.i] === t.id) S.res[s.i] = 0;
      t.endS = acc;
      break;
    }
  }
  t.reversedT = 0.6;
}

function trim(S, t) {
  const L = trainLen(t);
  // Drop steps the whole train has left behind (re-measured after each drop).
  while (t.steps.length > 1 && t.s - L > t.steps[0].len + 1e-4) {
    const st = t.steps.shift();
    t.s -= st.len; t.endS -= st.len;
    if (!t.steps.some((q) => q.i === st.i) && S.res[st.i] === t.id) S.res[st.i] = 0;
  }
}

// the station the train is heading for
export function targetOf(t) { return t.route.length ? t.route[t.next % t.route.length] : -1; }

function tryExtend(S, t) {
  const goal = targetOf(t);
  if (goal < 0 || !S.stations[goal]) { t.lost = false; return false; }
  const head = t.steps[t.steps.length - 1];
  const path = findPath(S, head.i, head.b, goal, t.id);
  if (!path) { t.lost = true; return false; }
  t.lost = false;
  const chunk = takeChunk(S, path.steps, goal);
  for (const s of chunk.steps) if (S.res[s.i] && S.res[s.i] !== t.id) { t.blockedBy = S.res[s.i]; return false; }
  for (const s of chunk.steps) { S.res[s.i] = t.id; t.steps.push(s); t.endS += s.len; }
  t.stopHere = chunk.stop;
  t.blockedBy = 0;
  return true;
}

function depart(S, t) {
  if (t.route.length < 2) { t.state = 'idle'; return; }
  const here = stationAt(S, t);
  if (here >= 0 && targetOf(t) === here) t.next = (t.next + 1) % t.route.length;
  const goal = targetOf(t);
  const head = t.steps[t.steps.length - 1], tail = t.steps[0];
  const fwd = findPath(S, head.i, head.b, goal, t.id);
  const rev = findPath(S, tail.i, tail.a, goal, t.id);
  if (!fwd && !rev) { t.lost = true; t.state = 'load'; t.timer = 1.5; return; }
  if (!fwd || (rev && rev.cost + 3 < fwd.cost)) reverseTrain(S, t);
  t.state = 'run'; t.stopHere = false; t.waitT = 0;
  if (S.events) S.events.push({ type: 'whistle', train: t.id });
}

function arrive(S, t) {
  const sid = stationAt(S, t);
  const st = S.stations[sid];
  t.state = 'load';
  t.trips++;
  if (!st) { t.timer = 0.8; return; }
  refreshCatchments(S);
  const [sx, sy] = stationAnchor(st);
  let moved = 0, earned = 0;
  const day = S.time / DAY;
  const kept = [];
  for (const lot of t.load) {
    if (lot.from !== sid && accepts(st, lot.c) && S.stations[lot.from]) {
      const [fx, fy] = stationAnchor(S.stations[lot.from]);
      const dist = Math.max(1, Math.abs(fx - sx) + Math.abs(fy - sy));
      const late = Math.max(0, day - lot.t0 - 1);
      const pay = Math.max(2, Math.round(CARGO_INFO[lot.c].rate * lot.n * dist * Math.max(0.5, 1 - late * 0.25)));
      earned += pay; moved += lot.n;
      S.stats.delivered[lot.c] += lot.n; S.today.delivered[lot.c] += lot.n;
      if (lot.c !== 'pax') {
        const town = st.towns.length ? S.towns[st.towns[0]] : null;
        if (town) { town.supply += lot.n; growTown(S, town); }
      }
    } else kept.push(lot);
  }
  t.load = kept;
  if (earned) {
    S.money += earned; S.stats.income += earned; S.today.income += earned; t.earned += earned; t.today += earned; t.proudT = 2.5;
    S.events.push({ type: 'pay', station: sid, amount: earned, x: sx, y: sy, train: t.id });
  }
  if (t.wantCars) couple(S, t);
  // load what the rest of the route can take
  const want = new Set();
  for (const r of t.route) {
    const o = S.stations[r];
    if (!o || r === sid) continue;
    for (const c of CARGO) if (accepts(o, c)) want.add(c);
  }
  for (const c of CARGO) {
    if (!want.has(c)) continue;
    const room = c === 'pax' ? capOf(t, 'coach') - loadOf(t, false) : capOf(t, 'wagon') - loadOf(t, true);
    const n = Math.min(Math.floor(st.wait[c]), room);
    if (n <= 0) continue;
    st.wait[c] -= n; moved += n;
    const lot = t.load.find((l) => l.c === c && l.from === sid);
    if (lot) lot.n += n; else t.load.push({ c, n, from: sid, t0: day });
  }
  t.timer = Math.min(4.5, 1.4 + moved * 0.025);
  if (targetOf(t) === sid) t.next = (t.next + 1) % Math.max(1, t.route.length);
}

// swap in the wanted cars (only while standing at a platform)
function couple(S, t) {
  const want = t.wantCars;
  t.wantCars = null;
  const extra = want.length - t.cars.length;
  const cost = want.reduce((n, c) => n + COST[c], 0) - t.cars.reduce((n, c) => n + COST[c], 0);
  if (S.mode !== 'sandbox' && cost > 0 && S.money < cost) { S.events.push({ type: 'msg', text: `Not enough money for new cars (need $${cost})` }); return false; }
  if (extra > 0 && !extendBack(S, t, extra * (CAR_LEN + GAP))) {
    S.events.push({ type: 'msg', text: `${t.name} needs more free track behind the platform to add cars.` });
    return false;
  }
  if (S.mode !== 'sandbox') S.money -= cost > 0 ? cost : Math.round(cost * 0.5);
  t.cars = want;
  const pc = capOf(t, 'coach'), fc = capOf(t, 'wagon');
  let p = 0, f = 0;
  t.load = t.load.filter((l) => { if (l.c === 'pax') { p += l.n; return p <= pc; } f += l.n; return f <= fc; });
  trim(S, t);
  return true;
}
export function setCars(S, t, cars) {
  t.wantCars = cars.slice(0, MODELS[t.model].maxCars);
  if ((t.state === 'idle' || t.state === 'load') && stationAt(S, t) >= 0) return { now: couple(S, t) };
  return { now: false, later: true };
}
export function turnAround(S, t) {
  if (t.v > 0.02) return { err: 'Wait for the train to stop' };
  reverseTrain(S, t);
  t.stopHere = false; t.retryT = 0;
  return { err: null };
}

function extendBack(S, t, need) {
  const tail = t.s - trainLen(t);
  let room = tail;
  const add = [];
  let first = t.steps[0];
  while (room < need + 0.02) {
    const k = nb(first.i, first.a);
    if (k < 0 || !(S.trk[k] & (1 << opp(first.a)))) return false;
    const bexit = opp(first.a);
    const ins = bits(S.trk[k]).filter((q) => q !== bexit);
    if (!ins.length) return false;
    const a = ins.includes(opp(bexit)) ? opp(bexit) : ins[0];
    if (S.res[k] && S.res[k] !== t.id) return false;
    const st = { i: k, a, b: bexit, len: stepLen(a, bexit) };
    add.unshift(st); room += st.len; first = st;
  }
  for (const s of add) { S.res[s.i] = t.id; }
  const extra = add.reduce((n, s) => n + s.len, 0);
  t.steps = add.concat(t.steps);
  t.s += extra; t.endS += extra;
  return true;
}

function growTown(S, town) {
  while (town.supply >= 40) {
    town.supply -= 40;
    const cand = [];
    for (let y = town.y - 5; y <= town.y + 5; y++) for (let x = town.x - 5; x <= town.x + 5; x++) {
      if (!inb(x, y)) continue;
      const i = idx(x, y);
      if (S.feat[i] || S.trk[i] || (S.ter[i] !== TER.GRASS && S.ter[i] !== TER.SAND)) continue;
      const d = Math.hypot(x - town.x, y - town.y);
      if (d > 5.2) continue;
      let touch = false;
      for (let q = 0; q < 4; q++) { const j = nb(i, q); if (j >= 0 && S.owner[j] === town.id) touch = true; }
      if (touch) cand.push([d, i]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    if (!cand.length) return;
    const i = cand[0][1];
    S.feat[i] = FEAT.HOUSE; S.owner[i] = town.id; S.ver.map++;
    S.events.push({ type: 'grow', town: town.id, i });
  }
}

const speedLimit = (S, i) => (S.kind[i] === KIND.TRESTLE ? 0.55 : 1);
function headTile(t) {
  let acc = 0;
  for (const s of t.steps) { acc += s.len; if (acc >= t.s - 1e-6) return s; }
  return t.steps[t.steps.length - 1];
}

function updateTrain(S, t, dt) {
  if (t.proudT > 0) t.proudT -= dt;
  if (t.reversedT > 0) t.reversedT -= dt;
  if (t.state === 'idle') { t.v = 0; return; }
  if (t.state === 'load') {
    t.v = 0;
    t.timer -= dt;
    if (t.timer <= 0) depart(S, t);
    return;
  }
  const M = MODELS[t.model];
  const brake = (t.v * t.v) / (2 * DEC);
  if (t.retryT > 0) t.retryT -= dt;
  if (!t.stopHere && t.endS - t.s < brake + 0.7) {
    if (t.retryT > 0 || !tryExtend(S, t)) {
      if (!(t.retryT > 0)) t.retryT = 0.35;
      if (t.endS - t.s < 0.03) t.waitT += dt;
    } else t.waitT = 0;
  }
  const remain = t.endS - t.s;
  const vmax = M.speed * speedLimit(S, headTile(t).i) * (1 - 0.035 * t.cars.length) * (S.event && S.event.type === 'rain' ? 0.85 : 1);
  const vstop = Math.sqrt(2 * DEC * Math.max(0, remain - 0.01));
  const target = Math.min(vmax, vstop);
  if (t.v < target) t.v = Math.min(target, t.v + ACC * dt); else t.v = Math.max(target, t.v - DEC * 1.5 * dt);
  const mv = Math.min(t.v * dt, Math.max(0, remain));
  t.s += mv; t.dist += mv;
  if (remain - mv < 0.012 && t.v < 0.4) {
    t.s = t.endS;
    if (t.stopHere) { t.v = 0; t.stopHere = false; arrive(S, t); } else t.v = 0;
  }
  trim(S, t);
}

// position and heading at distance d along the train's steps
export function poseAt(t, d) {
  let acc = 0;
  const steps = t.steps;
  for (let k = 0; k < steps.length; k++) {
    const s = steps[k];
    if (d <= acc + s.len || k === steps.length - 1) return stepPose(s, Math.max(0, Math.min(s.len, d - acc)));
    acc += s.len;
  }
  return { x: 0, y: 0, hx: 1, hy: 0, i: 0 };
}
export function stepPose(s, u) {
  const cx = (s.i % W) + 0.5, cy = ((s.i / W) | 0) + 0.5;
  const A = DIRS[s.a], B = DIRS[s.b];
  if (s.a === opp(s.b)) {
    return { x: cx + A[0] * 0.5 + (B[0] - A[0]) * 0.5 * u, y: cy + A[1] * 0.5 + (B[1] - A[1]) * 0.5 * u, hx: B[0], hy: B[1], i: s.i };
  }
  const kx = cx + 0.5 * (A[0] + B[0]), ky = cy + 0.5 * (A[1] + B[1]);
  const t0 = Math.atan2(-B[1], -B[0]), t1 = Math.atan2(-A[1], -A[0]);
  let dl = t1 - t0;
  while (dl > Math.PI) dl -= Math.PI * 2;
  while (dl < -Math.PI) dl += Math.PI * 2;
  const th = t0 + dl * (u / STEP_CURVE), sg = Math.sign(dl);
  return { x: kx + 0.5 * Math.cos(th), y: ky + 0.5 * Math.sin(th), hx: -Math.sin(th) * sg, hy: Math.cos(th) * sg, i: s.i };
}
// centres of each vehicle: engine first
export function vehiclePoses(t) {
  const M = MODELS[t.model];
  const out = [];
  const half = (L) => L / 2;
  let d = t.s - half(M.len);
  const pose = (dd, L) => {
    const f = poseAt(t, dd + L * 0.42), b = poseAt(t, dd - L * 0.42);
    const hx = f.x - b.x, hy = f.y - b.y, l = Math.hypot(hx, hy) || 1;
    return { x: (f.x + b.x) / 2, y: (f.y + b.y) / 2, hx: hx / l, hy: hy / l, i: poseAt(t, dd).i };
  };
  out.push(pose(d, M.len));
  d -= half(M.len) + GAP + CAR_LEN / 2;
  for (let k = 0; k < t.cars.length; k++) { out.push(pose(d, CAR_LEN)); d -= CAR_LEN + GAP; }
  return out;
}

export function trainStatus(S, t) {
  if (t.route.length < 2) return t.route.length ? 'Needs a second stop on its route' : 'Waiting for a route';
  const goal = S.stations[targetOf(t)];
  if (t.lost) return `Can't find a way to ${goal ? goal.name : 'the next stop'}`;
  if (t.state === 'load') { const here = S.stations[stationAt(S, t)]; return here ? `Loading at ${here.name}` : 'Getting ready'; }
  if (t.waitT > 0.5 && t.blockedBy) {
    const o = S.trains.find((x) => x.id === t.blockedBy);
    return `Waiting for ${o ? o.name : 'another train'} to clear the line`;
  }
  return `Heading to ${goal ? goal.name : '…'}`;
}
export function trainMood(S, t) {
  if (t.proudT > 0) return 'proud';
  if (t.lost || t.waitT > 6) return 'worried';
  if (t.state === 'idle') return 'calm';
  return t.v > 0.2 ? 'happy' : 'calm';
}

// ------------------------------------------------------------------ economy
export function dailyCosts(S) {
  let track = 0, signals = 0, stations = 0, engines = 0, cars = 0;
  for (let i = 0; i < W * H; i++) {
    if (!S.trk[i]) continue;
    track += [UPKEEP.track, UPKEEP.trestle, UPKEEP.viaduct, UPKEEP.tunnel][S.kind[i]];
    if (S.sig[i]) signals += UPKEEP.signal;
  }
  for (const st of S.stations) if (st) stations += UPKEEP.station;
  for (const t of S.trains) { engines += MODELS[t.model].upkeep; cars += t.cars.length * UPKEEP.car; }
  const interest = Math.round(S.loan * 0.02);
  return { track, signals, stations, engines, cars, interest, total: track + signals + stations + engines + cars + interest };
}

export function takeLoan(S, amount = 5000) {
  if (S.loan + amount > 20000) return { err: 'The bank will lend at most $20,000' };
  S.loan += amount; S.money += amount;
  return { err: null };
}
export function repayLoan(S, amount = 5000) {
  const n = Math.min(amount, S.loan);
  if (n <= 0) return { err: 'No loan to repay' };
  if (S.money < n) return { err: 'Not enough money to repay' };
  S.loan -= n; S.money -= n;
  return { err: null };
}

function produce(S, dt) {
  refreshCatchments(S);
  const f = dt / DAY;
  const ev = S.event;
  for (const st of S.stations) {
    if (!st) continue;
    let boost = 1;
    if (ev && ev.type === 'festival' && st.towns.includes(ev.town)) boost = 2;
    if (st.houses) st.wait.pax = Math.min(MAX_WAIT, st.wait.pax + st.houses * 2.6 * f * boost);
  }
  for (const I of S.industries) {
    const servers = S.stations.filter((st) => st && st.inds.includes(I.id));
    if (!servers.length) continue;
    const boost = ev && ev.type === 'harvest' && I.kind === 'farm' ? 2 : 1;
    const each = (I.perDay * f * boost) / servers.length;
    for (const st of servers) st.wait[I.makes] = Math.min(MAX_WAIT, st.wait[I.makes] + each);
  }
}

function endOfDay(S, day) {
  const c = dailyCosts(S);
  if (S.mode !== 'sandbox') S.money -= c.total;
  const rep = { day, income: S.today.income, costs: c, profit: S.today.income - c.total, delivered: { ...S.today.delivered } };
  S.history.push(rep);
  if (S.history.length > 14) S.history.shift();
  S.today = { income: 0, delivered: { pax: 0, produce: 0, stone: 0, goods: 0 } };
  for (const t of S.trains) t.today = 0;
  S.events.push({ type: 'day', report: rep });
  // a little variety: festivals, bumper harvests and rainy days
  S.event = null;
  const r = rng(S.seed * 131 + day * 977)();
  if (day >= 2 && r < 0.12) S.event = { type: 'festival', town: day % 2, day: day + 1 };
  else if (day >= 2 && r < 0.22) S.event = { type: 'harvest', day: day + 1 };
  else if (day >= 2 && r < 0.32) S.event = { type: 'rain', day: day + 1 };
  if (S.event) S.events.push({ type: 'event', event: S.event });
}

// ------------------------------------------------------------------ story goals
export const GOALS = [
  {
    text: 'Lay track from Maplebury to Clover Farm and build a station beside the fields.',
    hint: 'Pick 🛤️ Track and drag from the end of the line towards the farm. Then pick 🚉 Station and tap a straight piece of track within 3 tiles of the fields.',
    reward: 600,
    check: (S) => {
      const a = placeStations(S, 'maplebury'), b = placeStations(S, 'farm');
      return a.some((x) => b.some((y) => connected(S, x.id, y.id))) ? 1 : 0;
    },
  },
  {
    text: 'Tap Pip and give it a route: Maplebury ⇄ Clover Farm.',
    hint: 'Tap the engine, press ➕ Add stop, then tap both stations on the map.',
    reward: 300,
    check: (S) => {
      const a = new Set(placeStations(S, 'maplebury').map((s) => s.id)), b = new Set(placeStations(S, 'farm').map((s) => s.id));
      return S.trains.some((t) => t.route.some((r) => a.has(r)) && t.route.some((r) => b.has(r))) ? 1 : 0;
    },
  },
  { text: 'Deliver 30 produce from Clover Farm to Maplebury.', hint: 'Wagons carry produce. Keep Pip running between the farm and town.', reward: 800, count: ['produce', 30] },
  { text: 'Bridge the river to Puffin Bay and carry 40 passengers.', hint: 'Drag track across the water. Choose 🪵 Trestle (cheap, slow) or 🧱 Viaduct (dear, full speed) first. Coaches carry passengers.', reward: 1000, count: ['pax', 40] },
  { text: 'Buy Boulder and haul 40 stone from Greystone Quarry.', hint: 'The ridge blocks the way: tunnel straight through the rock or go round by the river. Buy engines with 🚂 Trains.', reward: 1200, count: ['stone', 40] },
  { text: 'Deliver 30 goods from Gull Harbour to a town.', hint: 'Put a station beside the harbour sheds.', reward: 1200, count: ['goods', 30] },
  {
    text: 'Run 3 trains at once, sharing track with a passing loop and 🚦 signals.',
    hint: 'Split the line into two tracks for a few tiles, then rejoin it. Put a signal on each side of the loop so trains can wait for each other.',
    reward: 1000,
    check: (S) => {
      const running = S.trains.filter((t) => t.route.length >= 2).length;
      let sig = 0;
      for (let i = 0; i < W * H; i++) if (S.sig[i]) sig++;
      return Math.min(1, (Math.min(running, 3) + Math.min(sig, 2)) / 5);
    },
  },
  { text: 'Make $2,500 profit in a single day.', hint: 'Fill your trains: long routes and full wagons pay best.', reward: 2000, check: (S) => (S.history.some((h) => h.day >= S.goalDay && h.profit >= 2500) ? 1 : Math.max(0, Math.min(0.99, (S.history.length ? S.history[S.history.length - 1].profit : 0) / 2500))) },
];
export function goalProgress(S) {
  const G = GOALS[S.goal];
  if (!G) return 1;
  if (G.count) return Math.min(1, (S.stats.delivered[G.count[0]] - (S.goalBase?.[G.count[0]] || 0)) / G.count[1]);
  return G.check(S);
}
export function connected(S, a, b) {
  const A = S.stations[a];
  if (!A || !S.stations[b]) return false;
  const i = A.tiles[0];
  return bits(S.trk[i]).some((d) => findPath(S, i, d, b));
}
function checkGoal(S) {
  if (S.mode !== 'story' || !GOALS[S.goal]) return;
  if (goalProgress(S) >= 1) {
    const G = GOALS[S.goal];
    S.money += G.reward;
    S.events.push({ type: 'goal', index: S.goal, reward: G.reward });
    S.goal++;
    S.goalBase = { ...S.stats.delivered };
    S.goalDay = Math.floor(S.time / DAY) + 1;
  }
}

// ------------------------------------------------------------------ the main tick
export function simulate(S, dt) {
  const step = 1 / 30;
  let left = dt;
  while (left > 1e-6) {
    const h = Math.min(step, left);
    left -= h;
    const d0 = Math.floor(S.time / DAY);
    S.time += h;
    produce(S, h);
    for (const t of S.trains) updateTrain(S, t, h);
    const d1 = Math.floor(S.time / DAY);
    if (d1 > d0) endOfDay(S, d0 + 1);
  }
  S.goalT = (S.goalT || 0) - dt;
  if (S.goalT <= 0) { S.goalT = 0.4; checkGoal(S); }
}

// ------------------------------------------------------------------ saving
const enc = (a) => Array.from(a).join(',');
const dec = (s, T) => T.from(String(s).split(',').map(Number));
export function saveWorld(S) {
  return JSON.stringify({
    v: S.v, mode: S.mode, money: S.money, time: S.time, loan: S.loan, goal: S.goal, goalBase: S.goalBase, goalDay: S.goalDay, event: S.event,
    pipColor: S.pipColor, ter: enc(S.ter), feat: enc(S.feat), owner: enc(S.owner), trk: enc(S.trk), kind: enc(S.kind), sig: enc(S.sig),
    station: enc(S.station), res: enc(S.res), stations: S.stations, towns: S.towns, trains: S.trains, nextTrain: S.nextTrain,
    stats: S.stats, today: S.today, history: S.history,
  });
}
export function loadWorld(json) {
  const o = typeof json === 'string' ? JSON.parse(json) : json;
  if (!o || o.v !== 1) return null;
  const S = createWorld(o.mode, { pipColor: o.pipColor });
  Object.assign(S, {
    money: o.money, time: o.time, loan: o.loan || 0, goal: o.goal, goalBase: o.goalBase, goalDay: o.goalDay || 1, event: o.event,
    ter: dec(o.ter, Uint8Array), feat: dec(o.feat, Uint8Array), owner: dec(o.owner, Int8Array), trk: dec(o.trk, Uint8Array), kind: dec(o.kind, Uint8Array),
    sig: dec(o.sig, Uint8Array), station: dec(o.station, Int16Array), res: dec(o.res, Int16Array), stations: o.stations, towns: o.towns,
    trains: o.trains, nextTrain: o.nextTrain, stats: o.stats, today: o.today, history: o.history || [], undo: [], events: [],
  });
  S.ver = { map: 2, track: 2, stations: 2 };
  S.catchVer = -1;
  refreshCatchments(S);
  return S;
}
