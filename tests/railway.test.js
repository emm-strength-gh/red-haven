import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorld, planTrack, commitTrack, placeStation, toggleSignal, addTrain, setRoute, simulate, idx, TER, KIND, FEAT,
  vehiclePoses, saveWorld, loadWorld, planDemolish, commitDemolish, undo, findPath, PIP_COLORS, placeStations, rng, W, H,
} from '../src/railway-sim.js';

// a straight run of tiles between two points (horizontal or vertical)
function run(x0, y0, x1, y1) {
  const out = [];
  const dx = Math.sign(x1 - x0), dy = Math.sign(y1 - y0);
  for (let x = x0, y = y0; ; x += dx, y += dy) { out.push(idx(x, y)); if (x === x1 && y === y1) break; }
  return out;
}
const path = (...legs) => legs.flatMap((l, k) => (k ? run(...l).slice(1) : run(...l)));
function build(S, tiles, bridge) {
  const p = planTrack(S, tiles, bridge);
  assert.equal(p.err, null, p.err);
  assert.ok(commitTrack(S, p));
  return p;
}
// Maplebury -> up the east side -> Clover Farm, with a platform beside the fields
function farmLine(S) {
  build(S, path([16, 17, 16, 10], [16, 10, 11, 10]));
  assert.equal(placeStation(S, idx(12, 10)).err, null);
  assert.equal(placeStation(S, idx(13, 10)).err, null);
}

test('the island has towns, industries and a red Pip waiting at Maplebury', () => {
  const S = createWorld('story');
  assert.equal(S.towns.length, 2);
  assert.deepEqual(S.industries.map((I) => I.kind), ['farm', 'quarry', 'harbour']);
  assert.equal(S.trains.length, 1);
  const pip = S.trains[0];
  assert.equal(pip.model, 'pip');
  assert.equal(pip.color, 'red');
  assert.ok(pip.main);
  assert.equal(S.stations[0].name, 'Maplebury');
  assert.ok(S.stations[0].houses > 0);
  // the river splits the island in two
  let river = 0;
  for (let i = 0; i < W * H; i++) river += S.river[i];
  assert.ok(river > 40);
});

test('Pip can start blue or yellow, and only the three engine colours are allowed', () => {
  assert.deepEqual(Object.keys(PIP_COLORS), ['red', 'blue', 'yellow']);
  assert.equal(createWorld('story', { pipColor: 'blue' }).trains[0].color, 'blue');
  assert.equal(createWorld('free', { pipColor: 'yellow' }).trains[0].color, 'yellow');
  assert.equal(createWorld('story', { pipColor: 'green' }).trains[0].color, 'red');
});

test('track rules: houses block, water needs a straight bridge, rock needs a tunnel', () => {
  const S = createWorld('story');
  const house = [...S.feat].findIndex((f) => f === FEAT.HOUSE);
  const hx = house % W, hy = (house / W) | 0;
  assert.match(planTrack(S, [idx(hx - 1, hy), house]).err || planTrack(S, [house, idx(hx + 1, hy)]).err, /Houses/);
  // straight across the river at row 14 (river is at x 21..22)
  const bridge = planTrack(S, run(18, 14, 25, 14), KIND.VIADUCT);
  assert.equal(bridge.err, null);
  const water = run(18, 14, 25, 14).filter((i) => S.ter[i] === TER.WATER);
  assert.ok(water.length >= 1);
  for (const i of water) assert.equal(bridge.kind.get(i), KIND.VIADUCT);
  // turning on a bridge tile is refused
  const w = water[0], wx = w % W, wy = (w / W) | 0;
  assert.match(planTrack(S, [idx(wx - 1, wy), w, idx(wx, wy - 1)]).err, /straight/);
  // the ridge north of Puffin Bay is rock: a straight dig makes a tunnel
  const tun = planTrack(S, run(30, 12, 30, 7));
  assert.equal(tun.err, null);
  assert.ok([...tun.kind.values()].includes(KIND.TUNNEL));
});

test('Pip hauls produce from Clover Farm to Maplebury and earns money', () => {
  const S = createWorld('story');
  farmLine(S);
  const [town] = placeStations(S, 'maplebury'), [farm] = placeStations(S, 'farm');
  assert.ok(town && farm);
  const pip = S.trains[0];
  setRoute(S, pip, [town.id, farm.id]);
  const before = S.money;
  for (let k = 0; k < 75 * 3 * 10; k++) simulate(S, 0.1);
  assert.ok(S.stats.delivered.produce >= 40, `delivered ${S.stats.delivered.produce}`);
  assert.ok(pip.trips >= 8);
  assert.ok(S.money > before);
  assert.ok(S.goal >= 3, 'the first story goals are complete');
});

test('uneven frame times never tear a train off its track', () => {
  const S = createWorld('story');
  farmLine(S);
  const [town] = placeStations(S, 'maplebury'), [farm] = placeStations(S, 'farm');
  const pip = S.trains[0];
  setRoute(S, pip, [town.id, farm.id]);
  const rand = rng(7);
  for (let k = 0; k < 6000; k++) {
    simulate(S, 0.064 * (0.5 + rand()));
    const total = pip.steps.reduce((n, st) => n + st.len, 0);
    assert.ok(pip.s >= -0.01, `s went negative (${pip.s}) at tick ${k}`);
    assert.ok(Math.abs(pip.endS - total) < 0.01, `endS ${pip.endS} != path length ${total} at tick ${k}`);
    assert.ok(pip.s <= pip.endS + 0.01, `ran past the end at tick ${k}`);
  }
  assert.ok(pip.trips >= 20, `trips ${pip.trips}`);
});

test('two trains share a passing loop with signals without touching', () => {
  const S = createWorld('free');
  farmLine(S);
  // loop east of the line between y=15 and y=12
  build(S, path([16, 15, 17, 15], [17, 15, 17, 12], [17, 12, 16, 12]));
  for (const [x, y] of [[16, 14], [16, 13], [17, 14], [17, 13]]) assert.equal(toggleSignal(S, idx(x, y)).err, null);
  const [town] = placeStations(S, 'maplebury'), [farm] = placeStations(S, 'farm');
  const a = S.trains[0];
  const b = addTrain(S, 'pip', farm.id, { cars: ['wagon'] }).train;
  assert.ok(b);
  setRoute(S, a, [town.id, farm.id]);
  setRoute(S, b, [farm.id, town.id]);
  let closest = Infinity;
  for (let k = 0; k < 75 * 3 * 20; k++) {
    simulate(S, 0.05);
    const pa = vehiclePoses(a), pb = vehiclePoses(b);
    for (const p of pa) for (const q of pb) closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y));
    // no tile is held by two trains
    for (const s of a.steps) assert.notEqual(S.res[s.i], 0);
  }
  assert.ok(closest > 0.45, `trains came within ${closest.toFixed(2)} tiles`);
  assert.ok(a.trips >= 6 && b.trips >= 6, `trips ${a.trips} / ${b.trips}`);
});

test('demolish refuses track under a train; undo restores the last build', () => {
  const S = createWorld('story');
  const pip = S.trains[0];
  assert.match(planDemolish(S, [pip.steps[0].i]).err, /train/);
  const money = S.money;
  build(S, run(16, 17, 16, 14));
  assert.ok(S.money < money);
  assert.equal(undo(S).err, null);
  assert.equal(S.money, money);
  assert.equal(S.trk[idx(16, 15)], 0);
  // demolishing free track refunds half
  build(S, run(16, 17, 16, 14));
  const m2 = S.money;
  const d = planDemolish(S, [idx(16, 14), idx(16, 15)]);
  assert.equal(d.err, null);
  commitDemolish(S, d);
  assert.ok(S.money > m2);
  assert.equal(S.trk[idx(16, 15)], 0);
  assert.ok(!(S.trk[idx(16, 16)] & 1), 'the neighbour loses its connection');
});

test('saving and loading keeps the railway running', () => {
  const S = createWorld('story', { pipColor: 'yellow' });
  farmLine(S);
  const [town] = placeStations(S, 'maplebury'), [farm] = placeStations(S, 'farm');
  setRoute(S, S.trains[0], [town.id, farm.id]);
  for (let k = 0; k < 300; k++) simulate(S, 0.1);
  const T = loadWorld(saveWorld(S));
  assert.ok(T);
  assert.equal(T.money, S.money);
  assert.equal(T.trains[0].color, 'yellow');
  assert.deepEqual([...T.trk], [...S.trk]);
  assert.ok(findPath(T, idx(13, 17), 1, farm.id));
  const trips = T.trains[0].trips;
  for (let k = 0; k < 600; k++) simulate(T, 0.1);
  assert.ok(T.trains[0].trips > trips);
});
