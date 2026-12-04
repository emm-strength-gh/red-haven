// Chuff Island Railway — the Three.js diorama: island terrain, track, bridges, tunnels, towns,
// industries and the steam engines with their cartoon faces. Static parts are rebuilt from the
// sim when its version counters change; trains, smoke and little animations update every frame.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  W, H, DIRS, TER, FEAT, KIND, idx, inb, tileXY, bits, isStraight, stepPose, vehiclePoses, trainMood, MODELS, PIP_COLORS, MODEL_COLORS, RADIUS,
} from './railway-sim.js';

const col = (h) => new THREE.Color(h);
const UP = [0, 1, 0];
const wx = (px) => px - W / 2, wz = (py) => py - H / 2;
const PAL = {
  grass: col('#8fd35f'), grass2: col('#86cc58'), forest: col('#6fb94c'), sand: col('#f2dca0'), cliff: col('#b98a5c'), cliffSand: col('#d8b77d'),
  street: col('#cfc8bb'), field: col('#f0c94a'), field2: col('#d9ad32'), pit: col('#a39b91'), pit2: col('#8d857c'),
  sea: col('#3db4ea'), shallow: col('#79d3f2'), river: col('#55c3ee'),
  rock: col('#a29a8f'), rock2: col('#b9b1a6'), moss: col('#7fae4f'), peak: col('#d8d3ca'),
  bed: col('#c7b391'), sleeper: col('#8a5b3a'), rail: col('#7b828e'), railTop: col('#c9ced6'),
  wood: col('#8b5a33'), woodDark: col('#6b4226'), stone: col('#cfc4b0'), stoneDark: col('#a89c88'), platform: col('#e9dfcb'), edge: col('#f7d44a'),
  canopy: col('#d9503f'), roofSlate: col('#5f6b7a'), white: col('#ffffff'), cream: col('#fff1d6'), charcoal: col('#2d2a33'), brass: col('#e3b54a'),
  mouth: col('#1e1c22'), glass: col('#2c3546'), trunk: col('#8a5a35'),
};
const WALLS = ['#fff3dc', '#ffe1c2', '#f6f1e7', '#fde9a9', '#e8f2ff', '#ffd9d2'].map(col);
const ROOFS = ['#d9503f', '#5f6b7a', '#a65d3f', '#3f7fbf', '#7a4f9a', '#d9503f'].map(col);

// ------------------------------------------------------------------ geometry helpers
class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, k) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.p.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) { this.n.push(nx, ny, nz); this.c.push(k.r, k.g, k.b); }
  }
  // a quad facing along w (flipped if needed)
  quad(a, b, c, d, k, w = UP) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * w[0] + ny * w[1] + nz * w[2] < 0) { this.tri(a, c, b, k); this.tri(a, d, c, k); } else { this.tri(a, b, c, k); this.tri(a, c, d, k); }
  }
  // box with its long axis along (dx, dz)
  box(cx, cz, dx, dz, hl, hw, y0, y1, k) {
    const P = (u, l, y) => [cx + dx * u - dz * l, y, cz + dz * u + dx * l];
    const a = P(-hl, -hw, y1), b = P(hl, -hw, y1), c = P(hl, hw, y1), d = P(-hl, hw, y1);
    const a0 = P(-hl, -hw, y0), b0 = P(hl, -hw, y0), c0 = P(hl, hw, y0), d0 = P(-hl, hw, y0);
    this.quad(a, b, c, d, k, UP);
    this.quad(a, b, b0, a0, k, [dz, 0, -dx]);
    this.quad(d, c, c0, d0, k, [-dz, 0, dx]);
    this.quad(b, c, c0, b0, k, [dx, 0, dz]);
    this.quad(a, d, d0, a0, k, [-dx, 0, -dz]);
  }
  // a raised strip following path points {x,z,hx,hz}, between side offsets l0..l1
  ribbon(pts, l0, l1, y0, y1, k, sides = true) {
    const S = (p, l, y) => [p.x - p.hz * l, y, p.z + p.hx * l];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      this.quad(S(p, l0, y1), S(p, l1, y1), S(q, l1, y1), S(q, l0, y1), k, UP);
      if (!sides) continue;
      this.quad(S(p, l0, y1), S(q, l0, y1), S(q, l0, y0), S(p, l0, y0), k, [p.hz, 0, -p.hx]);
      this.quad(S(p, l1, y1), S(q, l1, y1), S(q, l1, y0), S(p, l1, y0), k, [-p.hz, 0, p.hx]);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

// merges coloured primitives (boxes, cylinders, …) into one geometry
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
class Kit {
  constructor() { this.parts = []; }
  add(geo, k, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
    return this.addM(geo, k, _m);
  }
  addM(geo, k, m) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal') g.deleteAttribute(n);
    g.applyMatrix4(m);
    const c = new Float32Array(g.attributes.position.count * 3);
    const kk = k.isColor ? k : col(k);
    for (let i = 0; i < c.length; i += 3) { c[i] = kk.r; c[i + 1] = kk.g; c[i + 2] = kk.b; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.parts.push(g);
    return this;
  }
  // place a part in a local frame given by origin (ox, oz), yaw and offsets along/side
  build() {
    if (!this.parts.length) return new THREE.BufferGeometry();
    const g = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return g;
  }
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = (n = 10) => new THREE.CylinderGeometry(1, 1, 1, n);
const CYL8 = CYL(8), CYL12 = CYL(12), CYL16 = CYL(16);
const CONE = new THREE.ConeGeometry(1, 1, 7);
const CONE4 = new THREE.ConeGeometry(1, 1, 4);
const BALL = new THREE.IcosahedronGeometry(1, 0);
const SPHERE = new THREE.SphereGeometry(1, 10, 8);
// a gable roof: unit prism along x, ridge on top, base at y = 0
const ROOF = (() => {
  const v = [];
  const T = [[-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0]], B = T.map(([, y, z]) => [0.5, y, z]);
  const tri = (a, b, c) => v.push(...a, ...b, ...c);
  tri(T[0], T[1], T[2]); tri(B[0], B[2], B[1]);
  tri(T[1], B[1], B[2]); tri(T[1], B[2], T[2]);
  tri(T[0], T[2], B[2]); tri(T[0], B[2], B[0]);
  tri(T[0], B[0], B[1]); tri(T[0], B[1], T[1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
})();
const BLADE = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const hash = (x, y, s = 0) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };

// world-space frame for a tile: helper to add a part at tile-local (u along, l side) with heading (hx, hz)
function framed(kit, geo, k, cx, cz, hx, hz, u, l, y, sx, sy, sz, rx = 0, rz = 0) {
  const yaw = Math.atan2(-hz, hx);
  kit.add(geo, k, cx + hx * u - hz * l, y, cz + hz * u + hx * l, rx, yaw, rz, sx, sy, sz);
}

// ------------------------------------------------------------------ the face
function drawFace(ctx, f) {
  const c = ctx, R = 64;
  c.clearRect(0, 0, 128, 128);
  c.fillStyle = f.plate; c.beginPath(); c.arc(R, R, 63, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(0,0,0,0.06)'; c.beginPath(); c.arc(R, R + 6, 58, 0.1 * Math.PI, 0.9 * Math.PI); c.fill();
  // cheeks
  c.fillStyle = 'rgba(255,120,130,0.45)';
  c.beginPath(); c.ellipse(30, 82, 11, 8, 0, 0, Math.PI * 2); c.ellipse(98, 82, 11, 8, 0, 0, Math.PI * 2); c.fill();
  const eyes = [[45, 52], [83, 52]];
  const mood = f.mood;
  for (const [ex, ey] of eyes) {
    const side = ex < R ? -1 : 1;
    if (f.blink || mood === 'sleepy') {
      c.strokeStyle = '#2a2230'; c.lineWidth = 4; c.lineCap = 'round';
      c.beginPath(); c.arc(ex, ey + 2, 11, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    } else {
      c.fillStyle = '#ffffff'; c.strokeStyle = '#2a2230'; c.lineWidth = 3;
      c.beginPath(); c.ellipse(ex, ey, 14, mood === 'proud' ? 15 : 17, 0, 0, Math.PI * 2); c.fill(); c.stroke();
      const px = ex + f.look * 5, py = ey + (mood === 'worried' ? -3 : 2);
      c.fillStyle = f.iris; c.beginPath(); c.arc(px, py, 8.5, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#1b1822'; c.beginPath(); c.arc(px, py, 5, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#ffffff'; c.beginPath(); c.arc(px - 3, py - 3.5, 2.8, 0, Math.PI * 2); c.fill();
      if (f.lashes) {
        c.strokeStyle = '#2a2230'; c.lineWidth = 2.5;
        for (let k = 0; k < 3; k++) { const a = -Math.PI / 2 + side * (0.35 + k * 0.32); c.beginPath(); c.moveTo(ex + Math.cos(a) * 14, ey + Math.sin(a) * 17); c.lineTo(ex + Math.cos(a) * 20, ey + Math.sin(a) * 23); c.stroke(); }
      }
    }
    // eyebrows
    c.strokeStyle = f.brow; c.lineCap = 'round'; c.lineWidth = f.bushy ? 7 : 4.5;
    const lift = mood === 'proud' ? -6 : mood === 'worried' ? -2 : 0;
    const tilt = mood === 'worried' ? -side * 5 : mood === 'happy' ? side * 1 : 0;
    c.beginPath(); c.moveTo(ex - 11, ey - 24 + lift - tilt); c.quadraticCurveTo(ex, ey - 30 + lift, ex + 11, ey - 24 + lift + tilt); c.stroke();
  }
  // nose
  c.fillStyle = 'rgba(0,0,0,0.12)'; c.beginPath(); c.ellipse(R, 72, 5, 4, 0, 0, Math.PI * 2); c.fill();
  if (f.mustache) {
    c.fillStyle = '#5a3a22';
    c.beginPath(); c.moveTo(R, 80);
    c.bezierCurveTo(R - 10, 74, R - 26, 76, R - 30, 86); c.bezierCurveTo(R - 20, 84, R - 12, 88, R, 84);
    c.bezierCurveTo(R + 12, 88, R + 20, 84, R + 30, 86); c.bezierCurveTo(R + 26, 76, R + 10, 74, R, 80); c.fill();
  }
  // mouth
  c.strokeStyle = '#3a2430'; c.lineWidth = 4; c.lineCap = 'round';
  const my = f.mustache ? 96 : 92;
  if (mood === 'proud') {
    c.fillStyle = '#7a2633'; c.beginPath(); c.moveTo(44, my - 6); c.quadraticCurveTo(R, my + 26, 84, my - 6); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#ff8a8a'; c.beginPath(); c.ellipse(R, my + 7, 9, 5, 0, 0, Math.PI * 2); c.fill();
  } else if (mood === 'worried') {
    c.beginPath(); c.moveTo(48, my + 2); c.quadraticCurveTo(54, my - 4, R, my + 1); c.quadraticCurveTo(74, my + 6, 80, my); c.stroke();
    c.fillStyle = '#9fdcff'; c.beginPath(); c.moveTo(106, 30); c.quadraticCurveTo(113, 42, 106, 46); c.quadraticCurveTo(99, 42, 106, 30); c.fill();
  } else if (mood === 'happy') {
    c.beginPath(); c.arc(R, my - 14, 18, 0.22 * Math.PI, 0.78 * Math.PI); c.stroke();
  } else {
    c.beginPath(); c.arc(R, my - 8, 11, 0.25 * Math.PI, 0.75 * Math.PI); c.stroke();
  }
}

const FACE_STYLE = {
  pip: { plate: '#f6e7d3', iris: '#3b7bd8', brow: '#4a3328', bushy: false, mustache: false, lashes: false },
  boulder: { plate: '#efdcc4', iris: '#5a8f3a', brow: '#4a3020', bushy: true, mustache: true, lashes: false },
  comet: { plate: '#f8ebe0', iris: '#a05ad8', brow: '#3a2a40', bushy: false, mustache: false, lashes: true },
};
function makeFace(model) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const f = { ...FACE_STYLE[model], mood: 'calm', blink: false, look: 0, key: '' };
  return { canvas, ctx, tex, f, nextBlink: 1 + Math.random() * 3, blinkT: 0, lookT: 2, lookTo: 0 };
}
function refreshFace(face, mood, dt) {
  face.nextBlink -= dt;
  if (face.blinkT > 0) face.blinkT -= dt;
  if (face.nextBlink <= 0) { face.blinkT = 0.13; face.nextBlink = 2.5 + Math.random() * 3.5; }
  face.lookT -= dt;
  if (face.lookT <= 0) { face.lookTo = [-1, 0, 0, 1][Math.floor(Math.random() * 4)]; face.lookT = 1.5 + Math.random() * 3; }
  const f = face.f;
  f.mood = mood; f.blink = face.blinkT > 0; f.look = face.lookTo;
  const key = `${f.mood}|${f.blink}|${f.look}`;
  if (key !== f.key) { f.key = key; drawFace(face.ctx, f); face.tex.needsUpdate = true; }
}

// ------------------------------------------------------------------ engines and cars
const shade = (hex, k) => { const c = col(hex); const h = {}; c.getHSL(h); c.setHSL(h.h, h.s, Math.max(0, Math.min(1, h.l * k))); return c; };

function buildEngine(model, hex) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const body = col(hex), dark = shade(hex, 0.62), trim = PAL.brass, ch = PAL.charcoal;
  const K = new Kit();
  const cfg = model === 'boulder'
    ? { front: 0.49, cabBack: 0.02, cabFront: 0.2, boilR: 0.135, wheels: [0.05, 0.22, 0.38], wr: 0.088, tender: [-0.47, -0.02], funnelH: 0.13 }
    : model === 'comet'
      ? { front: 0.46, cabBack: 0.0, cabFront: 0.18, boilR: 0.13, wheels: [0.08, 0.28], wr: 0.105, tender: [-0.44, -0.03], funnelH: 0.07 }
      : { front: 0.31, cabBack: -0.31, cabFront: -0.09, boilR: 0.12, wheels: [-0.19, 0, 0.19], wr: 0.075, tender: null, funnelH: 0.15 };
  const F = cfg.front, R = cfg.boilR, cy = 0.31;
  // running board and buffer beams
  const bx0 = cfg.tender ? cfg.cabBack - 0.02 : cfg.cabBack;
  K.add(BOX, ch, (F + bx0) / 2, 0.14, 0, 0, 0, 0, F - bx0, 0.05, 0.4);
  K.add(BOX, dark, F - 0.005, 0.135, 0, 0, 0, 0, 0.03, 0.08, 0.42);
  for (const z of [-0.13, 0.13]) K.add(CYL8, trim, F + 0.03, 0.135, z, 0, 0, Math.PI / 2, 0.025, 0.05, 0.025);
  // cowcatcher
  K.add(CONE4, ch, F + 0.045, 0.075, 0, 0, 0, -Math.PI / 2, 0.055, 0.09, 0.19);
  K.add(BOX, trim, F + 0.03, 0.06, 0, 0, 0, 0, 0.02, 0.02, 0.3);
  // boiler / saddle tank
  const b0 = cfg.cabFront, b1 = F - 0.07;
  K.add(CYL16, body, (b0 + b1) / 2, cy, 0, 0, 0, Math.PI / 2, R, b1 - b0, R);
  if (model === 'pip') K.add(CYL16, body, (b0 + b1) / 2 - 0.01, cy + 0.025, 0, 0, 0, Math.PI / 2, R + 0.035, b1 - b0 - 0.08, (R + 0.035) * 1.12);
  for (const x of [b0 + 0.04, b1 - 0.05]) K.add(CYL16, trim, x, cy + (model === 'pip' ? 0.02 : 0), 0, 0, 0, Math.PI / 2, R + (model === 'pip' ? 0.04 : 0.006), 0.018, R + (model === 'pip' ? 0.05 : 0.006));
  // smokebox and the ring around the face
  const sb = model === 'comet' ? body : dark;
  K.add(CYL16, sb, F - 0.035, cy, 0, 0, 0, Math.PI / 2, R + 0.012, 0.07, R + 0.012);
  K.add(CYL16, trim, F - 0.002, cy, 0, 0, 0, Math.PI / 2, R + 0.018, 0.012, R + 0.018);
  if (model === 'comet') K.add(SPHERE, body, b1 - 0.02, cy, 0, 0, 0, 0, 0.03, R, R);
  // funnel, dome, bell
  const fx = F - 0.06;
  K.add(CYL8, ch, fx, cy + R + cfg.funnelH / 2, 0, 0, 0, 0, 0.034, cfg.funnelH, 0.034);
  K.add(new THREE.CylinderGeometry(1, 0.7, 1, 10), trim, fx, cy + R + cfg.funnelH + 0.012, 0, 0, 0, 0, 0.05, 0.035, 0.05);
  const domeX = (b0 + b1) / 2 + 0.02;
  K.add(SPHERE, trim, domeX, cy + R + (model === 'pip' ? 0.05 : 0.01), 0, 0, 0, 0, 0.045, 0.05, 0.045);
  K.add(CONE, trim, domeX - 0.09, cy + R + (model === 'pip' ? 0.06 : 0.03), 0, 0, 0, 0, 0.022, 0.05, 0.022);
  // cab
  const c0 = cfg.cabBack, c1 = cfg.cabFront, cabTop = 0.5;
  K.add(BOX, body, (c0 + c1) / 2, (0.16 + cabTop) / 2, 0, 0, 0, 0, c1 - c0, cabTop - 0.16, 0.4);
  K.add(BOX, ch, (c0 + c1) / 2, cabTop + 0.02, 0, 0, 0, 0, c1 - c0 + 0.05, 0.035, 0.44);
  K.add(BOX, trim, (c0 + c1) / 2, 0.205, 0, 0, 0, 0, c1 - c0 + 0.004, 0.018, 0.404);
  for (const z of [-0.09, 0.09]) K.add(CYL12, PAL.glass, c1 + 0.002, 0.4, z, 0, 0, Math.PI / 2, 0.042, 0.006, 0.042);
  for (const s of [-1, 1]) {
    K.add(BOX, PAL.glass, (c0 + c1) / 2 + 0.01, 0.4, s * 0.201, 0, 0, 0, (c1 - c0) * 0.55, 0.11, 0.004);
    K.add(BOX, trim, (c0 + c1) / 2, 0.28, s * 0.202, 0, 0, 0, (c1 - c0) * 0.6, 0.045, 0.004);
  }
  // tender with coal
  if (cfg.tender) {
    const [t0, t1] = cfg.tender;
    K.add(BOX, ch, (t0 + t1) / 2, 0.14, 0, 0, 0, 0, t1 - t0, 0.05, 0.38);
    K.add(BOX, body, (t0 + t1) / 2, 0.27, 0, 0, 0, 0, t1 - t0 - 0.02, 0.22, 0.38);
    K.add(BOX, trim, (t0 + t1) / 2, 0.37, 0, 0, 0, 0, t1 - t0, 0.02, 0.385);
    K.add(BALL, '#26232b', (t0 + t1) / 2, 0.39, 0, 0, 0.4, 0, (t1 - t0) * 0.42, 0.06, 0.16);
    for (const x of [t0 + 0.08, t1 - 0.08]) for (const s of [-1, 1]) K.add(CYL12, ch, x, 0.07, s * 0.17, Math.PI / 2, 0, 0, 0.06, 0.04, 0.06);
  }
  const mesh = new THREE.Mesh(K.build(), mat);
  mesh.castShadow = true;
  g.add(mesh);
  // driving wheels (spin) and coupling rods
  const wheelGeo = (() => {
    const k = new Kit();
    k.add(CYL12, '#26232b', 0, 0, 0, Math.PI / 2, 0, 0, 1, 0.45, 1);
    k.add(CYL8, trim, 0, 0, 0.24, Math.PI / 2, 0, 0, 0.42, 0.06, 0.42);
    k.add(BOX, '#d7dbe2', 0.5, 0, 0.27, 0, 0, 0, 0.36, 0.14, 0.04);
    return k.build();
  })();
  const wheels = [];
  for (const x of cfg.wheels) for (const s of [-1, 1]) {
    const w = new THREE.Mesh(wheelGeo, mat);
    w.position.set(x, cfg.wr + 0.01, s * 0.175);
    w.scale.set(cfg.wr, cfg.wr, s * cfg.wr * 0.18 / 0.45 * 2.2);
    g.add(w);
    wheels.push(w);
  }
  const rods = [];
  const rodGeo = new THREE.BoxGeometry(1, 1, 1);
  const rodMat = new THREE.MeshLambertMaterial({ color: '#cfd3da' });
  for (const s of [-1, 1]) {
    const r = new THREE.Mesh(rodGeo, rodMat);
    r.scale.set(cfg.wheels[cfg.wheels.length - 1] - cfg.wheels[0] + 0.03, 0.012, 0.01);
    r.position.set((cfg.wheels[0] + cfg.wheels[cfg.wheels.length - 1]) / 2, cfg.wr, s * 0.215);
    g.add(r);
    rods.push(r);
  }
  // the face on the smokebox door
  const face = makeFace(model);
  const fm = new THREE.Mesh(new THREE.CircleGeometry(R - 0.004, 28), new THREE.MeshLambertMaterial({ map: face.tex }));
  fm.position.set(F + 0.008, cy, 0);
  fm.rotation.y = Math.PI / 2;
  g.add(fm);
  drawFace(face.ctx, face.f); face.tex.needsUpdate = true;
  const funnel = new THREE.Object3D();
  funnel.position.set(fx, cy + R + cfg.funnelH + 0.03, 0);
  g.add(funnel);
  return { group: g, wheels, rods, wr: cfg.wr, face, funnel, mats: [mat, rodMat, fm.material], geos: [mesh.geometry, wheelGeo, rodGeo, fm.geometry] };
}

function buildCoach(hex) {
  const K = new Kit();
  const body = col(hex), cream = PAL.cream;
  K.add(BOX, PAL.charcoal, 0, 0.13, 0, 0, 0, 0, 0.48, 0.04, 0.34);
  K.add(BOX, body, 0, 0.21, 0, 0, 0, 0, 0.47, 0.12, 0.38);
  K.add(BOX, cream, 0, 0.34, 0, 0, 0, 0, 0.47, 0.14, 0.38);
  K.add(CYL12, '#8d96a3', 0, 0.39, 0, 0, 0, Math.PI / 2, 0.205, 0.49, 0.1);
  for (let k = -1.5; k <= 1.5; k++) for (const s of [-1, 1]) K.add(BOX, PAL.glass, k * 0.105, 0.345, s * 0.191, 0, 0, 0, 0.07, 0.075, 0.004);
  for (const s of [-1, 1]) K.add(BOX, PAL.brass, 0, 0.275, s * 0.192, 0, 0, 0, 0.47, 0.012, 0.004);
  for (const x of [-0.16, 0.16]) for (const s of [-1, 1]) K.add(CYL12, '#26232b', x, 0.065, s * 0.15, Math.PI / 2, 0, 0, 0.055, 0.04, 0.055);
  return K.build();
}
function buildWagon() {
  const K = new Kit();
  const wood = PAL.wood, dark = PAL.woodDark;
  K.add(BOX, PAL.charcoal, 0, 0.13, 0, 0, 0, 0, 0.48, 0.04, 0.34);
  K.add(BOX, dark, 0, 0.165, 0, 0, 0, 0, 0.46, 0.03, 0.36);
  for (const s of [-1, 1]) K.add(BOX, wood, 0, 0.24, s * 0.17, 0, 0, 0, 0.46, 0.13, 0.025);
  for (const s of [-1, 1]) K.add(BOX, wood, s * 0.218, 0.24, 0, 0, 0, 0, 0.025, 0.13, 0.36);
  for (const x of [-0.12, 0.12]) for (const s of [-1, 1]) K.add(BOX, PAL.charcoal, x, 0.24, s * 0.184, 0, 0, 0, 0.02, 0.14, 0.006);
  for (const x of [-0.16, 0.16]) for (const s of [-1, 1]) K.add(CYL12, '#26232b', x, 0.065, s * 0.15, Math.PI / 2, 0, 0, 0.055, 0.04, 0.055);
  return K.build();
}
function buildCargo(kind) {
  const K = new Kit();
  if (kind === 'produce') {
    K.add(BALL, '#6fbf3f', 0, 0.25, 0, 0, 0, 0, 0.2, 0.08, 0.15);
    for (let k = 0; k < 6; k++) K.add(SPHERE, k % 2 ? '#ff8a2a' : '#e8483a', -0.15 + k * 0.06, 0.3 + (k % 3) * 0.01, (k % 2 ? -0.06 : 0.06), 0, 0, 0, 0.04, 0.04, 0.04);
  } else if (kind === 'stone') {
    for (let k = 0; k < 7; k++) K.add(BALL, k % 2 ? '#9a9389' : '#b8b1a7', -0.15 + (k % 4) * 0.1, 0.26 + (k > 3 ? 0.05 : 0), k % 2 ? -0.07 : 0.07, k, k * 2, 0, 0.065, 0.055, 0.065);
  } else {
    for (let k = 0; k < 4; k++) K.add(BOX, k % 2 ? '#c99a5b' : '#e0b273', -0.11 + (k % 2) * 0.2, 0.27 + (k > 1 ? 0.11 : 0), k > 1 ? 0 : 0.0, 0, k * 0.2, 0, 0.15, 0.1, 0.24);
  }
  return K.build();
}

// ------------------------------------------------------------------ the world
export function createRailWorld(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 300);
  scene.add(new THREE.HemisphereLight('#e8f6ff', '#7a8a5a', 1.25));
  const sun = new THREE.DirectionalLight('#fff3dc', 1.9);
  sun.position.set(-18, 30, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -30; sc.right = 30; sc.top = 24; sc.bottom = -24; sc.near = 1; sc.far = 90;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
  scene.add(sun);
  scene.add(sun.target);

  const staticMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const groups = { terrain: new THREE.Group(), track: new THREE.Group(), decor: new THREE.Group(), trains: new THREE.Group(), fx: new THREE.Group(), ghost: new THREE.Group() };
  for (const gr of Object.values(groups)) scene.add(gr);

  // water: a large sea plane plus per-tile shallows
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshLambertMaterial({ color: PAL.sea }));
  sea.rotation.x = -Math.PI / 2; sea.position.y = -0.3; sea.receiveShadow = true;
  scene.add(sea);

  const built = { map: -1, track: -1, stations: -1 };
  let animated = { mill: null, boat: null, lamp: null, signals: [] };
  const trainViews = new Map();
  const cam = { tx: wx(13), tz: wz(15), yaw: Math.PI / 4, yawT: Math.PI / 4, zoom: 8, zoomT: 8, pitch: 0.66, follow: null, vw: 1, vh: 1 };

  // ---------------- terrain
  function rockDepth(S) {
    const d = new Int16Array(W * H).fill(0);
    const q = [];
    for (let i = 0; i < W * H; i++) if (S.ter[i] === TER.ROCK) { const [x, y] = tileXY(i); for (const [dx, dy] of DIRS) { const j = inb(x + dx, y + dy) ? idx(x + dx, y + dy) : -1; if (j < 0 || S.ter[j] !== TER.ROCK) { d[i] = 1; q.push(i); break; } } }
    while (q.length) {
      const i = q.shift(); const [x, y] = tileXY(i);
      for (const [dx, dy] of DIRS) { if (!inb(x + dx, y + dy)) continue; const j = idx(x + dx, y + dy); if (S.ter[j] === TER.ROCK && !d[j]) { d[j] = d[i] + 1; q.push(j); } }
    }
    return d;
  }
  function cornerH(S, depth, cx, cy) {
    let rock = 0, md = 99;
    for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
      const x = cx + dx, y = cy + dy;
      if (inb(x, y) && S.ter[idx(x, y)] === TER.ROCK) { rock++; md = Math.min(md, depth[idx(x, y)]); }
    }
    if (rock === 4) return 0.45 + 0.42 * md + 0.4 * hash(cx, cy);
    return rock === 3 ? 0.3 : rock ? 0.1 : 0;
  }
  function buildTerrain(S) {
    clear(groups.terrain);
    const G = new Geo();
    const depth = rockDepth(S);
    const isWater = (x, y) => !inb(x, y) || S.ter[idx(x, y)] === TER.WATER;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = idx(x, y), t = S.ter[i], f = S.feat[i];
      const x0 = wx(x), x1 = x0 + 1, z0 = wz(y), z1 = z0 + 1;
      if (t === TER.WATER) {
        // shallow tint near land (the deep sea plane sits underneath)
        let near = false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (inb(x + dx, y + dy) && S.ter[idx(x + dx, y + dy)] !== TER.WATER) near = true;
        if (S.river[i] || near) {
          const k = S.river[i] ? PAL.river : PAL.shallow;
          G.quad([x0, -0.24, z0], [x1, -0.24, z0], [x1, -0.24, z1], [x0, -0.24, z1], k);
        }
        continue;
      }
      if (t === TER.ROCK) {
        const h00 = cornerH(S, depth, x, y), h10 = cornerH(S, depth, x + 1, y), h11 = cornerH(S, depth, x + 1, y + 1), h01 = cornerH(S, depth, x, y + 1);
        const hc = (h00 + h10 + h11 + h01) / 4 + (depth[i] > 1 ? 0.15 + 0.3 * hash(x, y, 3) : 0.3 + 0.25 * hash(x, y, 3));
        const C = [x0 + 0.5, hc, z0 + 0.5];
        const P = [[x0, h00, z0], [x1, h10, z0], [x1, h11, z1], [x0, h01, z1]];
        for (let k = 0; k < 4; k++) {
          const a = P[k], b = P[(k + 1) % 4];
          const hh = (a[1] + b[1] + C[1]) / 3;
          const kc = hh < 0.3 ? PAL.moss : hh < 0.95 ? ((x + y + k) % 2 ? PAL.rock : PAL.rock2) : hh < 1.5 ? PAL.rock2 : PAL.peak;
          G.tri(a, C, b, kc);
        }
        // skirts down to the ground where the hill meets open land
        for (let d = 0; d < 4; d++) {
          const [dx, dy] = DIRS[d];
          if (inb(x + dx, y + dy) && S.ter[idx(x + dx, y + dy)] === TER.ROCK) continue;
          const a = P[d], b = P[(d + 1) % 4];
          const bottom = isWater(x + dx, y + dy) ? -0.7 : 0;
          G.quad([a[0], a[1], a[2]], [b[0], b[1], b[2]], [b[0], bottom, b[2]], [a[0], bottom, a[2]], PAL.rock, [dx, 0, dy]);
        }
        continue;
      }
      let k = t === TER.SAND ? PAL.sand : t === TER.FOREST ? PAL.forest : (x + y) % 2 ? PAL.grass : PAL.grass2;
      if (f === FEAT.STREET) k = PAL.street;
      if (f === FEAT.PIT || f === FEAT.CRANE && S.industries.some((I) => I.kind === 'quarry' && I.tiles.includes(i))) k = (x + y) % 2 ? PAL.pit : PAL.pit2;
      if (f === FEAT.FIELD) {
        for (let s = 0; s < 4; s++) G.quad([x0, 0.01, z0 + s / 4], [x1, 0.01, z0 + s / 4], [x1, 0.01, z0 + (s + 1) / 4], [x0, 0.01, z0 + (s + 1) / 4], s % 2 ? PAL.field : PAL.field2);
      } else G.quad([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1], k);
      // cliffs along the water
      const cliffK = t === TER.SAND ? PAL.cliffSand : PAL.cliff;
      const edges = [[[x0, z0], [x1, z0]], [[x1, z0], [x1, z1]], [[x1, z1], [x0, z1]], [[x0, z1], [x0, z0]]];
      for (let d = 0; d < 4; d++) {
        const [dx, dy] = DIRS[d];
        if (!isWater(x + dx, y + dy)) continue;
        const [[ax, az], [bx, bz]] = edges[d];
        G.quad([ax, 0, az], [bx, 0, bz], [bx, -0.75, bz], [ax, -0.75, az], cliffK, [dx, 0, dy]);
      }
    }
    const m = new THREE.Mesh(G.build(), staticMat);
    m.receiveShadow = true;
    groups.terrain.add(m);
  }

  // ---------------- houses, industries, trees
  function buildDecor(S) {
    clear(groups.decor);
    const K = new Kit();
    animated.mill = null; animated.boat = null; animated.lamp = null;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = idx(x, y), f = S.feat[i];
      const cx = wx(x + 0.5), cz = wz(y + 0.5);
      const r = hash(x, y);
      if (f === FEAT.HOUSE) {
        // face the nearest street or track
        let face = 2;
        for (let d = 0; d < 4; d++) { const [dx, dy] = DIRS[d]; if (inb(x + dx, y + dy) && (S.feat[idx(x + dx, y + dy)] === FEAT.STREET || S.trk[idx(x + dx, y + dy)])) { face = d; break; } }
        const yaw = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][face], cs = Math.cos(yaw), sn = Math.sin(yaw);
        const hp = (geo, k, lx, ly, lz, sx, sy, sz) => K.add(geo, k, cx + lx * cs + lz * sn, ly, cz - lx * sn + lz * cs, 0, yaw, 0, sx, sy, sz);
        const wall = WALLS[Math.floor(r * WALLS.length)], roof = ROOFS[Math.floor(hash(x, y, 1) * ROOFS.length)];
        const hgt = 0.3 + hash(x, y, 2) * 0.16, w = 0.5 + r * 0.12;
        hp(BOX, wall, 0, hgt / 2, 0, w, hgt, 0.48);
        hp(ROOF, roof, 0, hgt, 0, w + 0.08, 0.24, 0.6);
        hp(BOX, '#b5a596', w * 0.25, hgt + 0.18, -0.08, 0.07, 0.18, 0.07);
        hp(BOX, PAL.woodDark, 0, 0.09, 0.241, 0.1, 0.18, 0.01);
        for (const sd of [-1, 1]) hp(BOX, PAL.glass, sd * w * 0.3, hgt * 0.62, 0.241, 0.09, 0.09, 0.01);
      } else if (f === FEAT.BARN) {
        K.add(BOX, '#c8453a', cx, 0.24, cz, 0, 0, 0, 0.7, 0.48, 0.6);
        K.add(ROOF, '#5f4a3a', cx, 0.48, cz, 0, 0, 0, 0.76, 0.3, 0.68);
        K.add(BOX, '#ffffff', cx, 0.17, cz + 0.301, 0, 0, 0, 0.26, 0.32, 0.01);
        K.add(BOX, '#c8453a', cx, 0.17, cz + 0.305, 0, 0, Math.PI / 4, 0.03, 0.4, 0.01);
      } else if (f === FEAT.MILL) {
        K.add(new THREE.CylinderGeometry(0.16, 0.26, 0.9, 8), '#f4ede0', cx, 0.45, cz);
        K.add(CONE, '#7a4f3a', cx, 1.0, cz, 0, 0, 0, 0.22, 0.25, 0.22);
        const sails = new THREE.Group();
        const sk = new Kit();
        for (let k = 0; k < 4; k++) sk.add(BLADE, k % 2 ? '#fff8ea' : '#e9dcc4', 0, 0, 0, 0, 0, k * Math.PI / 2, 0.1, 0.42, 0.012);
        sk.add(SPHERE, '#7a4f3a', 0, 0, 0, 0, 0, 0, 0.04, 0.04, 0.04);
        const sm = new THREE.Mesh(sk.build(), staticMat);
        sails.add(sm);
        sails.position.set(cx + 0.2, 0.85, cz);
        sails.rotation.y = Math.PI / 2;
        groups.decor.add(sails);
        animated.mill = sm;
      } else if (f === FEAT.PIT) {
        for (let k = 0; k < 3; k++) K.add(BALL, k % 2 ? '#9a9389' : '#b8b1a7', cx + (hash(x, y, k) - 0.5) * 0.6, 0.08, cz + (hash(x, y, k + 5) - 0.5) * 0.6, k, k, 0, 0.12, 0.1, 0.12);
      } else if (f === FEAT.CRANE) {
        const harbour = S.industries.some((I) => I.kind === 'harbour' && I.tiles.includes(i));
        const k = harbour ? '#f2b630' : PAL.wood;
        K.add(BOX, k, cx, 0.45, cz, 0, 0, 0, 0.08, 0.9, 0.08);
        K.add(BOX, k, cx + 0.2, 0.88, cz, 0, 0, 0, 0.6, 0.06, 0.06);
        K.add(BOX, '#555', cx + 0.45, 0.68, cz, 0, 0, 0, 0.01, 0.36, 0.01);
        K.add(BOX, harbour ? '#c84a3a' : '#5a5a5a', cx + 0.45, 0.48, cz, 0, 0, 0, 0.12, 0.1, 0.12);
        K.add(BOX, '#6b6b6b', cx, 0.04, cz, 0, 0, 0, 0.3, 0.08, 0.3);
      } else if (f === FEAT.SHED) {
        K.add(BOX, '#d8d2c4', cx, 0.22, cz, 0, 0, 0, 0.78, 0.44, 0.7);
        K.add(ROOF, '#6f7f8f', cx, 0.44, cz, 0, 0, 0, 0.82, 0.2, 0.76);
        K.add(BOX, '#7a5a3a', cx, 0.16, cz + 0.351, 0, 0, 0, 0.3, 0.3, 0.01);
        for (let k = 0; k < 2; k++) K.add(BOX, '#c99a5b', cx - 0.25 + k * 0.5, 0.07, cz + 0.45, 0, k, 0, 0.14, 0.14, 0.14);
      } else if (f === FEAT.PIER) {
        K.add(BOX, PAL.stone, cx, -0.06, cz, 0, 0, 0, 1, 0.12, 0.8);
        for (const sx of [-0.4, 0.4]) for (const sz of [-0.3, 0.3]) K.add(CYL8, PAL.woodDark, cx + sx, -0.4, cz + sz, 0, 0, 0, 0.05, 0.6, 0.05);
      } else if (f === FEAT.LIGHT) {
        for (let k = 0; k < 4; k++) K.add(new THREE.CylinderGeometry(0.15 - k * 0.012, 0.165 - k * 0.012, 0.25, 10), k % 2 ? '#d9443a' : '#ffffff', cx, 0.125 + k * 0.25, cz);
        K.add(CYL8, '#333', cx, 1.06, cz, 0, 0, 0, 0.14, 0.04, 0.14);
        K.add(CONE, '#d9443a', cx, 1.32, cz, 0, 0, 0, 0.15, 0.14, 0.15);
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.18, 8), new THREE.MeshBasicMaterial({ color: '#fff3a0' }));
        lamp.position.set(cx, 1.16, cz);
        groups.decor.add(lamp);
        animated.lamp = lamp;
      }
    }
    // a little boat by the harbour pier
    const hb = S.industries.find((I) => I.kind === 'harbour');
    if (hb) {
      const bk = new Kit();
      bk.add(BOX, '#c8453a', 0, 0, 0, 0, 0, 0, 0.7, 0.16, 0.3);
      bk.add(CONE4, '#c8453a', 0.42, 0, 0, 0, Math.PI / 4, -Math.PI / 2, 0.15, 0.2, 0.15);
      bk.add(BOX, '#ffffff', -0.1, 0.16, 0, 0, 0, 0, 0.26, 0.18, 0.22);
      bk.add(BOX, '#2f3a4a', -0.1, 0.2, 0, 0, 0, 0, 0.27, 0.05, 0.23);
      bk.add(CYL8, PAL.woodDark, 0.15, 0.35, 0, 0, 0, 0, 0.015, 0.55, 0.015);
      const boat = new THREE.Mesh(bk.build(), staticMat);
      boat.position.set(wx(hb.x + 2.4), -0.22, wz(hb.y + 2.2));
      boat.castShadow = true;
      groups.decor.add(boat);
      animated.boat = boat;
    }
    const m = new THREE.Mesh(K.build(), staticMat);
    m.castShadow = true; m.receiveShadow = true;
    groups.decor.add(m);
    // trees on forest tiles, plus sheep in the farm meadow
    const pine = new Kit(); pine.add(CYL8, PAL.trunk, 0, 0.08, 0, 0, 0, 0, 0.04, 0.16, 0.04); pine.add(CONE, '#3f8f4a', 0, 0.33, 0, 0, 0, 0, 0.2, 0.36, 0.2); pine.add(CONE, '#4fa554', 0, 0.52, 0, 0, 0, 0, 0.14, 0.28, 0.14);
    const round = new Kit(); round.add(CYL8, PAL.trunk, 0, 0.1, 0, 0, 0, 0, 0.045, 0.2, 0.045); round.add(BALL, '#6cc04a', 0, 0.36, 0, 0, 0, 0, 0.22, 0.2, 0.22); round.add(BALL, '#82d05a', 0.05, 0.46, 0.03, 0, 0, 0, 0.14, 0.12, 0.14);
    const pineGeo = pine.build(), roundGeo = round.build();
    const spots = { p: [], r: [] };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (S.ter[i] !== TER.FOREST || S.trk[i]) continue;
      for (let k = 0; k < 3; k++) {
        const px = wx(x) + 0.2 + hash(x, y, k) * 0.6, pz = wz(y) + 0.2 + hash(x, y, k + 9) * 0.6, s = 0.75 + hash(x, y, k + 3) * 0.55;
        (hash(x, y, k + 7) < 0.55 ? spots.p : spots.r).push([px, pz, s, hash(x, y, k + 11) * 6]);
      }
    }
    for (const [key, geo] of [['p', pineGeo], ['r', roundGeo]]) {
      const list = spots[key];
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo, staticMat, list.length);
      list.forEach(([px, pz, s, ry], n) => { _m.compose(_v.set(px, 0, pz), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(s, s, s)); im.setMatrixAt(n, _m); });
      im.castShadow = true;
      groups.decor.add(im);
    }
  }

  // ---------------- track, bridges, tunnels, stations and signals
  function segPts(i, a, b) {
    const s = { i, a, b, len: a === (b + 2) % 4 ? 1 : Math.PI / 4 };
    const n = s.len === 1 ? 1 : 8;
    const out = [];
    for (let k = 0; k <= n; k++) { const p = stepPose(s, (s.len * k) / n); out.push({ x: wx(p.x), z: wz(p.y), hx: p.hx, hz: p.hy }); }
    return out;
  }
  function deadEnd(i, d) {
    const [x, y] = tileXY(i);
    const cx = wx(x + 0.5), cz = wz(y + 0.5), [dx, dy] = DIRS[d];
    return [{ x: cx + dx * 0.5, z: cz + dy * 0.5, hx: -dx, hz: -dy }, { x: cx - dx * 0.05, z: cz - dy * 0.05, hx: -dx, hz: -dy }];
  }
  function buildTrack(S) {
    clear(groups.track);
    animated.signals = [];
    const G = new Geo(), K = new Kit();
    for (let i = 0; i < W * H; i++) {
      const m = S.trk[i];
      if (!m) continue;
      const kind = S.kind[i];
      const [x, y] = tileXY(i);
      const cx = wx(x + 0.5), cz = wz(y + 0.5);
      if (kind === KIND.TUNNEL) {
        // portals where the tunnel meets open ground
        for (const d of bits(m)) {
          const [dx, dy] = DIRS[d];
          const j = inb(x + dx, y + dy) ? idx(x + dx, y + dy) : -1;
          if (j >= 0 && S.kind[j] === KIND.TUNNEL && S.trk[j]) continue;
          const ex = cx + dx * 0.5, ez = cz + dy * 0.5, hx = -dx, hz = -dy;
          framed(K, BOX, PAL.stoneDark, ex, ez, hx, hz, 0.06, 0, 0.42, 0.14, 0.84, 0.96);
          framed(K, BOX, '#15141a', ex, ez, hx, hz, -0.005, 0, 0.27, 0.02, 0.54, 0.56);
          framed(K, CYL12, '#15141a', ex, ez, hx, hz, -0.005, 0, 0.54, 0.28, 0.02, 0.28, 0, Math.PI / 2);
          framed(K, BOX, PAL.stone, ex, ez, hx, hz, 0.02, 0, 0.86, 0.16, 0.08, 1.02);
          framed(K, BOX, PAL.stone, ex, ez, hx, hz, 0.0, 0, 0.84, 0.15, 0.12, 0.12);
        }
        continue;
      }
      const pairs = [];
      const bs = bits(m);
      if (bs.length === 1) pairs.push(deadEnd(i, bs[0]));
      for (let p = 0; p < bs.length; p++) for (let q = p + 1; q < bs.length; q++) pairs.push(segPts(i, bs[p], bs[q]));
      const deck = kind === KIND.TRESTLE || kind === KIND.VIADUCT;
      const y0 = deck ? 0.06 : 0.0;
      for (const pts of pairs) {
        if (!deck && S.feat[i] !== FEAT.STREET) G.ribbon(pts, -0.31, 0.31, 0, 0.035, PAL.bed);
        // sleepers
        let acc = 0;
        for (let k = 1; k < pts.length; k++) {
          const p = pts[k - 1], q = pts[k];
          const seg = Math.hypot(q.x - p.x, q.z - p.z);
          for (let s = (0.1 - acc % 0.2 + 0.2) % 0.2; s < seg; s += 0.2) {
            const t = s / seg;
            const hx = p.hx + (q.hx - p.hx) * t, hz = p.hz + (q.hz - p.hz) * t, l = Math.hypot(hx, hz) || 1;
            G.box(p.x + (q.x - p.x) * t, p.z + (q.z - p.z) * t, hx / l, hz / l, 0.04, 0.24, y0 + 0.03, y0 + 0.06, PAL.sleeper);
          }
          acc += seg;
        }
        for (const l of [-0.15, 0.15]) {
          G.ribbon(pts, l - 0.02, l + 0.02, y0 + 0.06, y0 + 0.1, PAL.rail);
          G.ribbon(pts, l - 0.012, l + 0.012, y0 + 0.1, y0 + 0.104, PAL.railTop, false);
        }
      }
      if (bs.length === 1) {
        const [dx, dy] = DIRS[bs[0]];
        framed(K, BOX, '#d9443a', cx - dx * 0.08, cz - dy * 0.08, -dx, -dy, 0, 0, 0.14, 0.06, 0.12, 0.42);
        for (const s of [-0.14, 0.14]) framed(K, CYL8, PAL.brass, cx - dx * 0.04, cz - dy * 0.04, -dx, -dy, 0, s, 0.16, 0.025, 0.05, 0.025, 0, Math.PI / 2);
      }
      if (deck) {
        const along = isStraight(m) ? (m === 5 ? [0, 1] : [1, 0]) : [1, 0];
        const [hx, hz] = along;
        if (kind === KIND.TRESTLE) {
          framed(K, BOX, PAL.wood, cx, cz, hx, hz, 0, 0, 0.04, 1.0, 0.06, 0.62);
          for (const u of [-0.25, 0.25]) {
            for (const l of [-0.26, 0.26]) framed(K, BOX, PAL.woodDark, cx, cz, hx, hz, u, l * 1.1, -0.35, 0.06, 0.78, 0.06, l * 0.25, 0);
            framed(K, BOX, PAL.wood, cx, cz, hx, hz, u, 0, -0.1, 0.05, 0.05, 0.68);
            framed(K, BOX, PAL.wood, cx, cz, hx, hz, u, 0, -0.32, 0.04, 0.6, 0.04, 0.85, 0);
            framed(K, BOX, PAL.wood, cx, cz, hx, hz, u, 0, -0.32, 0.04, 0.6, 0.04, -0.85, 0);
          }
          for (const l of [-0.33, 0.33]) framed(K, BOX, PAL.woodDark, cx, cz, hx, hz, 0, l, 0.12, 1.0, 0.03, 0.03);
        } else {
          framed(K, BOX, PAL.stone, cx, cz, hx, hz, 0, 0, -0.02, 1.0, 0.16, 0.72);
          for (const l of [-0.36, 0.36]) framed(K, BOX, PAL.stoneDark, cx, cz, hx, hz, 0, l, 0.12, 1.0, 0.12, 0.06);
          for (const u of [-0.5, 0.5]) framed(K, BOX, PAL.stone, cx, cz, hx, hz, u, 0, -0.45, 0.2, 0.8, 0.66);
          for (let k = 0; k < 7; k++) {
            const a = Math.PI * (k + 0.5) / 7;
            const u = -Math.cos(a) * 0.4, yy = -0.42 + Math.sin(a) * 0.3;
            framed(K, BOX, PAL.stoneDark, cx, cz, hx, hz, u, 0, yy, 0.2, 0.08, 0.64, 0, a - Math.PI / 2);
          }
        }
      }
      if (S.sig[i]) {
        const [hx, hz] = m === 5 ? [0, 1] : [1, 0];
        framed(K, CYL8, '#e8e8e8', cx, cz, hx, hz, 0, 0.36, 0.3, 0.02, 0.6, 0.02);
        framed(K, BOX, '#2b2f36', cx, cz, hx, hz, 0, 0.36, 0.62, 0.1, 0.16, 0.1);
        const lamp = new THREE.Mesh(SPHERE, new THREE.MeshBasicMaterial({ color: '#3be05a' }));
        lamp.scale.setScalar(0.04);
        lamp.position.set(cx - hz * 0.36 + hx * 0, 0.64, cz + hx * 0.36);
        const lamp2 = lamp.clone(); lamp2.material = lamp.material;
        lamp.position.x += hx * 0.052; lamp.position.z += hz * 0.052;
        lamp2.position.x -= hx * 0.052; lamp2.position.z -= hz * 0.052;
        groups.track.add(lamp, lamp2);
        animated.signals.push({ i, mat: lamp.material });
      }
    }
    // platforms, canopies and a station house for each station
    for (const st of S.stations) {
      if (!st) continue;
      const first = st.tiles[0];
      const m = S.trk[first];
      const [hx, hz] = m === 5 ? [0, 1] : [1, 0];
      const [fx, fy] = tileXY(first);
      // put the platform on the side away from other track
      const sideTile = (s) => { const x = fx + (m === 5 ? -s : 0), y = fy + (m === 5 ? 0 : s); return inb(x, y) ? idx(x, y) : -1; };
      const pTile = sideTile(1), nTile = sideTile(-1);
      const side = pTile >= 0 && !S.trk[pTile] && S.ter[pTile] !== TER.WATER ? 1 : nTile >= 0 && !S.trk[nTile] ? -1 : 1;
      const xs = st.tiles.map((t) => tileXY(t));
      const mid = Math.floor(st.tiles.length / 2);
      st.tiles.forEach((t, k) => {
        const [x, y] = tileXY(t);
        const cx = wx(x + 0.5), cz = wz(y + 0.5);
        framed(K, BOX, PAL.platform, cx, cz, hx, hz, 0, side * 0.41, 0.07, 1.0, 0.14, 0.2);
        framed(K, BOX, PAL.edge, cx, cz, hx, hz, 0, side * 0.32, 0.141, 1.0, 0.006, 0.03);
        if (k === mid) {
          for (const u of [-0.32, 0.32]) framed(K, CYL8, PAL.white, cx, cz, hx, hz, u, side * 0.44, 0.3, 0.015, 0.34, 0.015);
          framed(K, BOX, PAL.canopy, cx, cz, hx, hz, 0, side * 0.42, 0.48, 0.86, 0.03, 0.3, side * 0.18);
        }
      });
      // station house just behind the platform
      const [x, y] = xs[0];
      const cx = wx(x + 0.5), cz = wz(y + 0.5);
      framed(K, BOX, '#f3e6cf', cx, cz, hx, hz, 0, side * 0.62, 0.2, 0.5, 0.4, 0.3);
      framed(K, ROOF, '#5f6b7a', cx, cz, hx, hz, 0, side * 0.62, 0.4, 0.58, 0.16, 0.36);
      framed(K, BOX, '#3f7fbf', cx, cz, hx, hz, 0, side * 0.465, 0.3, 0.3, 0.07, 0.01);
    }
    const tm = new THREE.Mesh(G.build(), staticMat);
    tm.receiveShadow = true; tm.castShadow = false;
    groups.track.add(tm);
    const pm = new THREE.Mesh(K.build(), staticMat);
    pm.castShadow = true; pm.receiveShadow = true;
    groups.track.add(pm);
  }

  // ---------------- trains
  const coachGeos = new Map(), wagonGeo = buildWagon(), cargoGeos = { produce: buildCargo('produce'), stone: buildCargo('stone'), goods: buildCargo('goods') };
  const carMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  function coachGeo(hex) { if (!coachGeos.has(hex)) coachGeos.set(hex, buildCoach(hex)); return coachGeos.get(hex); }
  function trainHex(t) { return t.model === 'pip' ? PIP_COLORS[t.color] || PIP_COLORS.red : MODEL_COLORS[t.model]; }
  function makeTrainView(t) {
    const hex = trainHex(t);
    const eng = buildEngine(t.model, hex);
    const root = new THREE.Group();
    root.add(eng.group);
    const cars = t.cars.map((c) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(c === 'coach' ? coachGeo(hex) : wagonGeo, carMat);
      body.castShadow = true;
      g.add(body);
      const cargo = {};
      if (c === 'wagon') for (const [k, geo] of Object.entries(cargoGeos)) { const cm = new THREE.Mesh(geo, carMat); cm.visible = false; g.add(cm); cargo[k] = cm; }
      root.add(g);
      return { kind: c, g, cargo };
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 32), new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.visible = false;
    root.add(ring);
    groups.trains.add(root);
    return { root, eng, cars, ring, key: `${t.model}|${t.color}|${t.cars.join(',')}`, chuff: 0, rot: 0 };
  }
  function dropTrainView(v) {
    groups.trains.remove(v.root);
    for (const m of v.eng.mats) m.dispose();
    for (const g of v.eng.geos) g.dispose();
    v.eng.face.tex.dispose();
    v.ring.geometry.dispose(); v.ring.material.dispose();
  }

  // ---------------- smoke
  const PUFFS = 220;
  const puffMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: true, opacity: 0.88, depthWrite: false }), PUFFS);
  puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  puffMesh.frustumCulled = false;
  groups.fx.add(puffMesh);
  const puffs = Array.from({ length: PUFFS }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0 }));
  let puffNext = 0;
  function puff(p, big = 1) {
    const q = puffs[puffNext]; puffNext = (puffNext + 1) % PUFFS;
    q.x = p.x; q.y = p.y; q.z = p.z; q.vx = (Math.random() - 0.5) * 0.12; q.vz = (Math.random() - 0.5) * 0.12; q.vy = 0.45 + Math.random() * 0.25;
    q.life = q.max = 1.4 + Math.random() * 0.8; q.s = (0.05 + Math.random() * 0.03) * big;
  }
  function updatePuffs(dt) {
    for (let n = 0; n < PUFFS; n++) {
      const q = puffs[n];
      if (q.life > 0) {
        q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; q.vy *= 1 - dt * 0.6;
        const t = 1 - q.life / q.max;
        const s = q.s * (1 + t * 2.4) * (t > 0.75 ? (1 - t) / 0.25 : 1);
        _m.compose(_v.set(q.x, q.y, q.z), _q.identity(), _s.set(s, s, s));
      } else _m.makeScale(0, 0, 0);
      puffMesh.setMatrixAt(n, _m);
    }
    puffMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------------- ghost previews and highlights
  const ghostMat = { ok: new THREE.MeshBasicMaterial({ color: '#58e07a', transparent: true, opacity: 0.45, depthWrite: false }), bad: new THREE.MeshBasicMaterial({ color: '#ff5a5a', transparent: true, opacity: 0.5, depthWrite: false }), area: new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.22, depthWrite: false }), hover: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false }) };
  const tileGeo = new THREE.PlaneGeometry(0.96, 0.96).rotateX(-Math.PI / 2);
  function setGhost(list) {
    clear(groups.ghost, false);
    for (const { tiles, kind } of list) {
      if (!tiles.length) continue;
      const im = new THREE.InstancedMesh(tileGeo, ghostMat[kind] || ghostMat.ok, tiles.length);
      tiles.forEach((i, n) => { const [x, y] = tileXY(i); _m.makeTranslation(wx(x + 0.5), kind === 'area' ? 0.02 : 0.16, wz(y + 0.5)); im.setMatrixAt(n, _m); });
      im.renderOrder = 5;
      groups.ghost.add(im);
    }
  }

  function clear(group, dispose = true) {
    for (const c of [...group.children]) {
      group.remove(c);
      if (!dispose) { if (c.isInstancedMesh) c.dispose(); continue; }
      c.traverse?.((o) => {
        if (o.geometry && o.geometry !== SPHERE && o.geometry !== tileGeo) o.geometry.dispose();
        if (o.material && o.material !== staticMat && !o.material.shared) o.material.dispose();
      });
    }
  }

  // ---------------- camera
  function resize() {
    const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
    cam.vw = w; cam.vh = h;
    renderer.setSize(w, h, false);
  }
  function applyCamera() {
    const a = cam.vw / cam.vh;
    camera.left = -cam.zoom * a; camera.right = cam.zoom * a; camera.top = cam.zoom; camera.bottom = -cam.zoom;
    camera.updateProjectionMatrix();
    const d = 60;
    camera.position.set(cam.tx + Math.sin(cam.yaw) * Math.cos(cam.pitch) * d, Math.sin(cam.pitch) * d, cam.tz + Math.cos(cam.yaw) * Math.cos(cam.pitch) * d);
    camera.lookAt(cam.tx, 0, cam.tz);
    sun.position.set(cam.tx - 18, 30, cam.tz + 14);
    sun.target.position.set(cam.tx, 0, cam.tz);
  }
  const clampT = () => { cam.tx = Math.max(-W / 2 - 2, Math.min(W / 2 + 2, cam.tx)); cam.tz = Math.max(-H / 2 - 2, Math.min(H / 2 + 2, cam.tz)); };
  function pan(dx, dy) {
    const upp = (2 * cam.zoom) / cam.vh;
    const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw), fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
    const k = 1 / Math.sin(cam.pitch);
    cam.tx += -rx * dx * upp + fx * dy * upp * k;
    cam.tz += -rz * dx * upp + fz * dy * upp * k;
    cam.follow = null;
    clampT();
  }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  function ground(cx, cy) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(plane, hit) ? { x: hit.x + W / 2, y: hit.z + H / 2 } : null;
  }
  function zoomBy(f, cx, cy) {
    const before = cx != null ? ground(cx, cy) : null;
    cam.zoom = cam.zoomT = Math.max(3, Math.min(20, cam.zoom * f));
    applyCamera();
    if (before) { const after = ground(cx, cy); if (after) { cam.tx += before.x - after.x; cam.tz += before.y - after.y; clampT(); } }
  }
  function rotate(dir) { cam.yawT += (dir * Math.PI) / 2; }
  function focus(px, py, zoom) { cam.tx = wx(px); cam.tz = wz(py); if (zoom) cam.zoom = cam.zoomT = zoom; cam.follow = null; }
  function pickTile(cx, cy) {
    const g = ground(cx, cy);
    if (!g) return null;
    const x = Math.floor(g.x), y = Math.floor(g.y);
    return inb(x, y) ? { x, y, i: idx(x, y), px: g.x, py: g.y } : null;
  }
  function pickTrain(S, cx, cy) {
    const g = ground(cx, cy);
    if (!g) return null;
    let best = null, bd = 0.55 * Math.max(1, cam.zoom / 8);
    for (const t of S.trains) for (const p of vehiclePoses(t)) {
      const d = Math.hypot(p.x - g.x, p.y - g.y);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }
  const _p = new THREE.Vector3();
  function project(px, py, h = 0) {
    _p.set(wx(px), h, wz(py)).project(camera);
    return { x: (_p.x * 0.5 + 0.5) * cam.vw, y: (-_p.y * 0.5 + 0.5) * cam.vh, on: Math.abs(_p.x) < 1.2 && Math.abs(_p.y) < 1.2 };
  }

  // ---------------- per-frame update
  let clock = 0;
  function update(S, dt, opts = {}) {
    clock += dt;
    const mk = S.ver.map, tk = S.ver.track, sk = S.ver.stations;
    if (mk !== built.map) { buildTerrain(S); built.map = mk; }
    if (mk !== built.dmap || tk !== built.dtrack) { buildDecor(S); built.dmap = mk; built.dtrack = tk; }
    if (tk !== built.track || sk !== built.stations) { buildTrack(S); built.track = tk; built.stations = sk; }
    // trains
    const seen = new Set();
    for (const t of S.trains) {
      seen.add(t.id);
      let v = trainViews.get(t.id);
      const key = `${t.model}|${t.color}|${t.cars.join(',')}`;
      if (v && v.key !== key) { dropTrainView(v); v = null; }
      if (!v) { v = makeTrainView(t); trainViews.set(t.id, v); }
      const poses = vehiclePoses(t);
      const place = (obj, p) => {
        const k = S.kind[p.i];
        obj.position.set(wx(p.x), k === KIND.TRESTLE || k === KIND.VIADUCT ? 0.15 : 0.09, wz(p.y));
        obj.rotation.y = Math.atan2(-p.hy, p.hx);
        obj.visible = S.kind[p.i] !== KIND.TUNNEL || !S.trk[p.i];
      };
      place(v.eng.group, poses[0]);
      v.cars.forEach((c, k) => { if (poses[k + 1]) place(c.g, poses[k + 1]); });
      v.ring.visible = opts.selected === t.id;
      if (v.ring.visible) { v.ring.position.set(wx(poses[0].x), 0.13, wz(poses[0].y)); v.ring.rotation.z = clock; }
      // wheels and rods
      v.rot += (t.v * dt * (S.speed || 1)) / v.eng.wr;
      for (const w of v.eng.wheels) w.rotation.z = -v.rot;
      for (const r of v.eng.rods) { r.position.y = v.eng.wr + Math.sin(-v.rot) * v.eng.wr * 0.5; r.position.x = (v.eng.wheels[0].position.x + v.eng.wheels[v.eng.wheels.length - 2].position.x) / 2 + Math.cos(-v.rot) * v.eng.wr * 0.5; }
      // wagon cargo
      const freight = t.load.filter((l) => l.c !== 'pax');
      let wagonIdx = 0;
      for (const c of v.cars) {
        if (c.kind !== 'wagon') continue;
        const lot = freight[wagonIdx % Math.max(1, freight.length)];
        const filled = freight.reduce((n, l) => n + l.n, 0) > wagonIdx * 10;
        for (const [k, m] of Object.entries(c.cargo)) m.visible = filled && lot && lot.c === k;
        wagonIdx++;
      }
      // face
      refreshFace(v.eng.face, trainMood(S, t), dt);
      // smoke: chuffs speed up with the train
      if (v.eng.group.visible) {
        v.chuff -= dt * (S.speed || 1);
        if (v.chuff <= 0) {
          v.eng.funnel.getWorldPosition(_p);
          puff(_p, t.v > 0.2 ? 1 : 0.7);
          v.chuff = t.v > 0.2 ? 0.55 / (t.v + 0.4) : 0.9;
        }
      }
    }
    for (const [id, v] of trainViews) if (!seen.has(id)) { dropTrainView(v); trainViews.delete(id); }
    // signals show red while their block is occupied
    for (const s of animated.signals) s.mat.color.set(S.res[s.i] ? '#ff4a3a' : '#3be05a');
    if (animated.mill) animated.mill.rotation.z += dt * 1.2;
    if (animated.boat) { animated.boat.position.y = -0.22 + Math.sin(clock * 1.6) * 0.025; animated.boat.rotation.z = Math.sin(clock * 1.1) * 0.05; }
    if (animated.lamp) animated.lamp.material.color.set(Math.sin(clock * 2) > 0 ? '#fff3a0' : '#c9a848');
    updatePuffs(dt);
    // camera easing / following
    if (cam.follow) {
      const t = S.trains.find((x) => x.id === cam.follow);
      if (t) { const p = vehiclePoses(t)[0]; cam.tx += (wx(p.x) - cam.tx) * Math.min(1, dt * 4); cam.tz += (wz(p.y) - cam.tz) * Math.min(1, dt * 4); } else cam.follow = null;
    }
    cam.yaw += (cam.yawT - cam.yaw) * Math.min(1, dt * 8);
    applyCamera();
    renderer.render(scene, camera);
  }

  function setQuality(hi) {
    renderer.setPixelRatio(Math.min(hi ? 2 : 1, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = hi;
    sun.castShadow = hi;
    resize();
  }
  function invalidate() { built.map = -1; built.track = -1; built.stations = -1; built.dmap = -1; built.dtrack = -1; for (const [, v] of trainViews) dropTrainView(v); trainViews.clear(); }

  resize();
  return {
    renderer, camera, cam, update, resize, pan, zoomBy, rotate, focus, pickTile, pickTrain, project, setGhost, setQuality, invalidate,
    follow: (id) => { cam.follow = id; },
    areaTiles: (i) => { const [x, y] = tileXY(i); const out = []; for (let yy = y - RADIUS; yy <= y + RADIUS; yy++) for (let xx = x - RADIUS; xx <= x + RADIUS; xx++) if (inb(xx, yy)) out.push(idx(xx, yy)); return out; },
  };
}

// a standalone engine portrait for menus (renders Pip in the chosen colour into a canvas)
export function engineSnapshot(model, hex, size = 220) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setSize(size, size, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#99a', 1.5));
  const l = new THREE.DirectionalLight('#fff', 1.6); l.position.set(2, 3, 2); scene.add(l);
  const e = buildEngine(model, hex);
  refreshFace(e.face, 'happy', 0);
  e.face.f.look = 0; e.face.f.key = ''; drawFace(e.face.ctx, { ...e.face.f, mood: 'happy', blink: false, look: 0 }); e.face.tex.needsUpdate = true;
  scene.add(e.group);
  e.group.rotation.y = -0.65;
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 10);
  cam.position.set(0.95, 0.62, 0.95); cam.lookAt(0.02, 0.27, 0);
  r.render(scene, cam);
  const url = r.domElement.toDataURL('image/png');
  for (const m of e.mats) m.dispose();
  for (const g of e.geos) g.dispose();
  e.face.tex.dispose();
  r.dispose();
  r.forceContextLoss();
  return url;
}
