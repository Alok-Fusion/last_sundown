import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, GLSL_NOISE } from './noise.js';

// A procedurally sculpted, skinned frontier character, built entirely in Three.js.
// Every body part is a smooth tube or lathe shape in the rest pose; skin weights
// are computed automatically from distance to bone segments, so joints bend smoothly.
// API matches the old block rider: { root, head, muzzle, animate(), surrender(), sit() }.

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Rest-pose joint positions (metres, character faces +Z, left = +X).
const J = {
  hips: V(0, 0.98, 0),
  spine: V(0, 1.12, 0),
  chest: V(0, 1.3, 0),
  neck: V(0, 1.49, 0),
  head: V(0, 1.6, 0),
  headTop: V(0, 1.84, 0),
};
for (const [s, k] of [[1, 'L'], [-1, 'R']]) {
  J['sh' + k] = V(0.19 * s, 1.44, 0);
  J['el' + k] = V(0.235 * s, 1.165, -0.012);
  J['wr' + k] = V(0.25 * s, 0.925, 0.008);
  J['tip' + k] = V(0.255 * s, 0.8, 0.02);
  J['hip' + k] = V(0.095 * s, 0.96, 0);
  J['kn' + k] = V(0.1 * s, 0.53, 0.016);
  J['an' + k] = V(0.1 * s, 0.1, -0.008);
  J['toe' + k] = V(0.1 * s, 0.03, 0.17);
}

// Bone list: name, joint, parent, segment end (for skin weights).
const BONES = [
  ['root', V(0, 0, 0), null, V(0, 0, 0)],
  ['hips', J.hips, 'root', J.spine, V(0, 0.86, 0)],
  ['spine', J.spine, 'hips', J.chest],
  ['chest', J.chest, 'spine', J.neck],
  ['neck', J.neck, 'chest', J.head],
  ['head', J.head, 'neck', J.headTop],
];
for (const k of ['L', 'R']) {
  BONES.push(
    ['upperArm' + k, J['sh' + k], 'chest', J['el' + k]],
    ['foreArm' + k, J['el' + k], 'upperArm' + k, J['wr' + k]],
    ['hand' + k, J['wr' + k], 'foreArm' + k, J['tip' + k]],
    ['upLeg' + k, J['hip' + k], 'hips', J['kn' + k]],
    ['leg' + k, J['kn' + k], 'upLeg' + k, J['an' + k]],
    ['foot' + k, J['an' + k], 'leg' + k, J['toe' + k]]
  );
}
const BONE_INDEX = Object.fromEntries(BONES.map((b, i) => [b[0], i]));

// ---------------------------------------------------------------- geometry tools
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

// Smooth tube along a path. shape(t) -> { rx, rz, ox, oz } (half-widths and centre offset).
// arc: [start, end] angles to build an open shell (angle PI/2 is the front, +Z).
export function tube(points, shape, { seg = 20, rings = 24, capStart = false, capEnd = false, arc = null, ref = V(0, 0, 1) } = {}) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const pos = [];
  const idx = [];
  const open = !!arc;
  const n = open ? seg + 1 : seg;
  const centres = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const c = curve.getPoint(t);
    const T = curve.getTangent(t).normalize();
    let u = _a.crossVectors(T, ref);
    if (u.lengthSq() < 1e-4) u = _a.crossVectors(T, V(0, 1, 0));
    u = u.normalize().clone();
    const v = _b.crossVectors(u, T).normalize().clone();
    // Keep +u pointing to +X so shapes are predictable.
    if (u.x < 0 && Math.abs(u.x) > 0.5) u.negate();
    const sh = shape(t);
    const centre = c.clone().addScaledVector(u, sh.ox || 0).addScaledVector(v, sh.oz || 0);
    centres.push(centre);
    for (let j = 0; j < n; j++) {
      const a = open ? arc[0] + ((arc[1] - arc[0]) * j) / seg : (j / seg) * Math.PI * 2;
      const r = sh.fn ? sh.fn(a) : 1;
      const p = centre.clone().addScaledVector(u, Math.cos(a) * sh.rx * r).addScaledVector(v, Math.sin(a) * sh.rz * r);
      pos.push(p.x, p.y, p.z);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < (open ? seg : seg); j++) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      const c = (i + 1) * n + j;
      const d = (i + 1) * n + ((j + 1) % n);
      idx.push(a, c, b, b, c, d);
    }
  }
  const addCap = (ring, centre, flip) => {
    const ci = pos.length / 3;
    pos.push(centre.x, centre.y, centre.z);
    for (let j = 0; j < seg; j++) {
      const a = ring * n + j;
      const b = ring * n + ((j + 1) % n);
      if (flip) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  };
  if (!open && capStart) addCap(0, centres[0], true);
  if (!open && capEnd) addCap(rings, centres[rings], false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  fixWinding(g, centres[Math.floor(rings / 2)], Math.floor(rings / 2) * n);
  return g;
}

// Flip triangles if normals point inwards.
function fixWinding(g, centre, probe) {
  const p = V().fromBufferAttribute(g.attributes.position, probe);
  const nrm = V().fromBufferAttribute(g.attributes.normal, probe);
  if (nrm.dot(p.sub(centre)) < 0) {
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
    g.index.needsUpdate = true;
    g.computeVertexNormals();
  }
}

// Piecewise-smooth profile from keyframes [[t, rx, rz, oz]].
export function profile(keys) {
  return (t) => {
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
    const [t0, ax, az, ao = 0] = keys[i];
    const [t1, bx, bz, bo = 0] = keys[i + 1];
    const k = smooth(0, 1, (t - t0) / (t1 - t0));
    return { rx: ax + (bx - ax) * k, rz: az + (bz - az) * k, oz: ao + (bo - ao) * k };
  };
}

export function ellipsoid(c, sx, sy, sz, ws = 20, hs = 14, deform) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i) * sx;
    let y = p.getY(i) * sy;
    let z = p.getZ(i) * sz;
    if (deform) [x, y, z] = deform(x, y, z);
    p.setXYZ(i, x + c.x, y + c.y, z + c.z);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

export function segDist(p, a, b) {
  const ab = _a.subVectors(b, a);
  const t = THREE.MathUtils.clamp(_b.subVectors(p, a).dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
  return p.distanceTo(_b.copy(a).addScaledVector(ab, t));
}

// Skin weights from distance to allowed bone segments (top 2, inverse 4th power).
function skin(g, allowed) {
  const p = g.attributes.position;
  const si = new Uint16Array(p.count * 4);
  const sw = new Float32Array(p.count * 4);
  const v = V();
  const segs = allowed.map((name) => {
    const b = BONES[BONE_INDEX[name]];
    return { i: BONE_INDEX[name], a: b[4] || b[1], b: b[3] };
  });
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k);
    const w = segs.map((s) => ({ i: s.i, w: 1 / Math.pow(segDist(v, s.a, s.b) + 0.012, 4) }));
    w.sort((x, y) => y.w - x.w);
    const top = w.slice(0, 2);
    const sum = top.reduce((s, x) => s + x.w, 0);
    top.forEach((x, j) => {
      si[k * 4 + j] = x.i;
      sw[k * 4 + j] = x.w / sum;
    });
  }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  return g;
}

export function paint(g, fn) {
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  const v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = fn(v);
    c[i * 3] = k[0];
    c[i * 3 + 1] = k[1];
    c[i * 3 + 2] = k[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

const merge = (list) => mergeGeometries(list.map((g) => (g.index ? g : g)), false);

// ---------------------------------------------------------------- body parts
function buildHead(seed) {
  const rr = mulberry32(seed);
  const jaw = 0.85 + rr() * 0.25;
  const nose = 0.8 + rr() * 0.5;
  const g = new THREE.SphereGeometry(1, 44, 34);
  const p = g.attributes.position;
  const c = J.head.clone().add(V(0, 0.085, 0.014));
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    let X = x * 0.088;
    let Y = y * 0.113;
    let Z = z * (z > 0 ? 0.096 : 0.104);
    // Jaw narrows towards the chin; cheeks hollow slightly.
    const low = smooth(-0.05, -0.95, y);
    X *= 1 - low * 0.22 * jaw;
    Z *= 1 - low * 0.08;
    // Chin, nose, brow, eye sockets, cheekbones, ears.
    const front = smooth(0.35, 0.95, z);
    Z += 0.012 * jaw * Math.exp(-((x / 0.28) ** 2 + ((y + 0.82) / 0.16) ** 2)) * front;
    const noseB = Math.exp(-((x / 0.11) ** 2 + ((y + 0.12) / 0.24) ** 2)) * front;
    Z += 0.03 * nose * noseB * (0.6 + 0.4 * smooth(0.1, -0.3, y));
    Z += 0.009 * Math.exp(-(((y - 0.2) / 0.07) ** 2)) * front * (1 - Math.abs(x) * 0.7);
    for (const s of [-1, 1]) {
      Z -= 0.011 * Math.exp(-(((x - s * 0.36) / 0.13) ** 2 + ((y - 0.07) / 0.1) ** 2)) * front;
      X += s * 0.004 * Math.exp(-(((x - s * 0.62) / 0.2) ** 2 + ((y + 0.06) / 0.16) ** 2));
      const ear = Math.exp(-((y / 0.17) ** 2 + ((z + 0.05) / 0.14) ** 2)) * smooth(0.82, 0.98, x * s);
      X += s * 0.02 * ear;
    }
    // Lips.
    Z += 0.005 * Math.exp(-((x / 0.2) ** 2 + ((y + 0.5) / 0.06) ** 2)) * front;
    p.setXYZ(i, X + c.x, Y + c.y, Z + c.z);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  // Stubble on the jaw, faint flush on cheeks and lips.
  const beard = rr() < 0.5;
  paint(g, (v) => {
    const ly = (v.y - c.y) / 0.113;
    const lz = (v.z - c.z) / 0.1;
    const lx = (v.x - c.x) / 0.084;
    let k = [1, 1, 1];
    const jawZone = smooth(-0.15, -0.45, ly) * smooth(-0.6, -0.1, lz);
    const stub = jawZone * (beard ? 0.42 : 0.2);
    k = k.map((q) => q * (1 - stub));
    const lips = Math.exp(-((lx / 0.25) ** 2 + ((ly + 0.5) / 0.06) ** 2)) * smooth(0.5, 0.9, lz);
    k[0] *= 1 + lips * 0.1;
    k[1] *= 1 - lips * 0.12;
    k[2] *= 1 - lips * 0.1;
    // Shadowed eye sockets, darker brows, a little shade under the nose.
    for (const sx of [-1, 1]) {
      const sock = Math.exp(-(((lx - sx * 0.36) / 0.16) ** 2 + ((ly - 0.06) / 0.12) ** 2)) * smooth(0.4, 0.9, lz);
      k = k.map((q) => q * (1 - sock * 0.28));
      const brow = Math.exp(-(((lx - sx * 0.36) / 0.2) ** 2 + ((ly - 0.24) / 0.045) ** 2)) * smooth(0.5, 0.95, lz);
      k = k.map((q) => q * (1 - brow * 0.6));
    }
    const underNose = Math.exp(-((lx / 0.12) ** 2 + ((ly + 0.33) / 0.06) ** 2)) * smooth(0.6, 0.95, lz);
    k = k.map((q) => q * (1 - underNose * 0.25));
    // Hair under the hat: dark at the back and sides above the ears.
    const hair = smooth(0.05, 0.3, ly) * smooth(0.2, -0.4, lz);
    return k.map((q) => q * (1 - hair * 0.7));
  });
  return { g, centre: c };
}

function buildHand(side) {
  const s = side;
  const parts = [];
  const w = J['wr' + (s > 0 ? 'L' : 'R')];
  const palm = ellipsoid(V(w.x + s * 0.004, w.y - 0.045, w.z + 0.006), 0.017, 0.042, 0.035, 16, 12);
  parts.push(palm);
  for (let f = 0; f < 4; f++) {
    const z = w.z + 0.028 - f * 0.017;
    const len = [0.07, 0.078, 0.074, 0.06][f];
    const top = V(w.x + s * 0.004, w.y - 0.08, z);
    const pts = [top, top.clone().add(V(-s * 0.006, -len * 0.5, 0.004)), top.clone().add(V(-s * 0.016, -len, 0.006))];
    parts.push(tube(pts, () => ({ rx: 0.0085, rz: 0.0085 }), { seg: 7, rings: 5, capEnd: true }));
  }
  const tb = V(w.x - s * 0.006, w.y - 0.05, w.z + 0.034);
  parts.push(tube([tb, tb.clone().add(V(-s * 0.01, -0.025, 0.012)), tb.clone().add(V(-s * 0.016, -0.045, 0.014))], () => ({ rx: 0.0095, rz: 0.0095 }), { seg: 7, rings: 5, capEnd: true }));
  return merge(parts.map((g) => { g.deleteAttribute('uv'); return g; }));
}

function buildBoot(side) {
  const k = side > 0 ? 'L' : 'R';
  const x = J['an' + k].x;
  const shaft = tube([V(x, 0.37, -0.004), V(x, 0.2, -0.006), V(x, 0.085, -0.004)], profile([[0, 0.06, 0.062], [0.6, 0.053, 0.056], [1, 0.047, 0.05]]), { seg: 18, rings: 8 });
  // Pointed toe, raised heel.
  const foot = ellipsoid(V(x, 0.05, 0.05), 0.046, 0.042, 0.13, 20, 12, (X, Y, Z) => {
    const toe = smooth(0.0, 0.13, Z);
    X *= 1 - toe * 0.55;
    Y = Y * (1 - toe * 0.35) - toe * 0.008;
    if (Y < -0.03) Y = -0.03 - (Y + 0.03) * 0.1; // flat sole
    return [X, Y, Z];
  });
  const heel = new THREE.BoxGeometry(0.06, 0.045, 0.06);
  heel.translate(x, 0.0225, -0.05);
  heel.deleteAttribute('uv');
  return { shaft, foot: merge([foot, heel.toNonIndexed().index ? heel : heel]) };
}

function buildHat(seed) {
  const rr = mulberry32(seed);
  const brimW = 0.19 + rr() * 0.025;
  const crownH = 0.12 + rr() * 0.025;
  const pts = [
    [0.0, crownH], [0.05, crownH - 0.004], [0.085, crownH - 0.02], [0.098, crownH * 0.5], [0.104, 0.012], [0.11, 0.0],
    [brimW * 0.7, -0.004], [brimW - 0.01, -0.002], [brimW, 0.004], [brimW - 0.008, -0.01], [brimW * 0.7, -0.014], [0.106, -0.01], [0.1, -0.006],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 56);
  const p = g.attributes.position;
  const curl = 0.05 + rr() * 0.03;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i) * 1.12; // oval
    const r = Math.hypot(x, z);
    if (r > 0.11) y += curl * ((Math.abs(x) - 0.08) / 0.18) ** 2 * smooth(0.1, 0.2, Math.abs(x)) - 0.012 * smooth(0.1, 0.24, z); // sides curl up, front dips
    if (y > crownH * 0.6) {
      y -= 0.028 * Math.exp(-((x / 0.028) ** 2)) * smooth(crownH * 0.6, crownH, y); // centre crease
      if (z > 0.03) x *= 1 - 0.18 * smooth(0.03, 0.1, z) * smooth(crownH * 0.4, crownH, y); // front pinch
    }
    p.setXYZ(i, x, y, z);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const band = new THREE.CylinderGeometry(0.106, 0.11, 0.022, 40, 1, true);
  band.scale(1, 1, 1.12);
  band.translate(0, 0.014, 0);
  band.deleteAttribute('uv');
  return { hat: g, band };
}

function buildRevolver(steel, grip, brass) {
  const gun = new THREE.Group();
  const add = (geo, mat, x, y, z, rx = 0, ry = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    m.castShadow = true;
    gun.add(m);
  };
  // Tapered octagonal barrel, underlug ejector rod, and blade front sight.
  add(new THREE.CylinderGeometry(0.0075, 0.009, 0.2, 6), steel, 0, 0.014, 0.115, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.0042, 0.0042, 0.175, 6), steel, 0, 0.002, 0.105, Math.PI / 2);
  add(new THREE.BoxGeometry(0.003, 0.009, 0.012), steel, 0, 0.024, 0.205);
  // Fluted cylinder & top strap.
  add(new THREE.CylinderGeometry(0.02, 0.02, 0.046, 12), steel, 0, 0.006, 0.0, Math.PI / 2);
  add(new THREE.BoxGeometry(0.022, 0.007, 0.068), steel, 0, 0.026, -0.004);
  // Frame, hammer spur, and brass trigger guard.
  add(new THREE.BoxGeometry(0.02, 0.032, 0.056), steel, 0, 0.004, -0.038);
  add(new THREE.BoxGeometry(0.006, 0.018, 0.022), steel, 0, 0.024, -0.058, -0.65);
  add(new THREE.TorusGeometry(0.014, 0.0028, 5, 12, Math.PI * 1.1), brass, 0, -0.012, -0.02, 0, Math.PI / 2);
  add(new THREE.BoxGeometry(0.003, 0.012, 0.005), steel, 0, -0.012, -0.022, 0.3);
  // Contoured walnut grip + brass butt cap.
  add(new THREE.CylinderGeometry(0.013, 0.017, 0.082, 8), grip, 0, -0.042, -0.068, -0.45);
  add(new THREE.CylinderGeometry(0.0175, 0.0175, 0.008, 8), brass, 0, -0.078, -0.085, -0.45);
  mergeChildren(gun);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.014, 0.22);
  gun.add(muzzle);
  return { gun, muzzle };
}

// Merge a node's direct mesh children into one mesh per material (fewer draw calls).
// Non-mesh children (groups, muzzle markers) are kept as they are.
function mergeChildren(node) {
  const buckets = new Map();
  for (const c of [...node.children]) {
    if (!c.isMesh || c.isSkinnedMesh) continue;
    c.updateMatrix();
    let g = c.geometry.clone().applyMatrix4(c.matrix);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (g.index) g = g.toNonIndexed();
    if (!buckets.has(c.material)) buckets.set(c.material, []);
    buckets.get(c.material).push(g);
    node.remove(c);
  }
  for (const [mat, list] of buckets) {
    const m = new THREE.Mesh(list.length > 1 ? mergeGeometries(list) : list[0], mat);
    m.castShadow = true;
    m.receiveShadow = true;
    node.add(m);
  }
  return node;
}

// ---------------------------------------------------------------- materials
// Cloth: fine weave, wrinkles that follow the body, and dust that collects towards the hem.
// Coordinates come from the rest-pose position, so the pattern sticks to the cloth while it moves.
// Per-material values go through uniforms so every fabric shares one compiled shader.
function clothShader(shader, u) {
  Object.assign(shader.uniforms, u);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
varying vec3 vRest;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
vRest = position;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec3 vRest;
      uniform float uDust, uWrinkle, uWeave;
      ${GLSL_NOISE}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 cp = vec2(vRest.x * 1.7 + vRest.z * 1.3, vRest.y);
      float weave = 0.0; // fine weave aliases at game distances; left to sheen
      float folds = lsNoise(vec2(vRest.x * 9.0 + vRest.z * 7.0, vRest.y * 3.0));
      float wear = lsNoise(cp * 2.5);
      diffuseColor.rgb *= 1.0 - (folds - 0.5) * 0.07 * uWrinkle;
      diffuseColor.rgb *= 0.97 + wear * 0.06;
      float dust = (1.0 - smoothstep(0.2, 1.0, vRest.y)) * uDust * 0.55;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.5, 0.38), clamp(dust, 0.0, 0.6));
      float clothH = folds * uWrinkle;`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
`);
}

function fabric(color, sheenColor, rough = 0.85, { dust = 0.5, wrinkle = 0.6, weave = 0.08 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: rough, sheen: 0.8, sheenRoughness: 0.6, sheenColor: new THREE.Color(sheenColor ?? color).multiplyScalar(1.4) });
  const u = { uDust: { value: dust }, uWrinkle: { value: wrinkle }, uWeave: { value: weave } };
  m.onBeforeCompile = (shader) => clothShader(shader, u);
  return m;
}

// Skin: subtle mottling and warmth so faces don't read as plastic.
function skinMaterial(color) {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.62, sheen: 0.12, sheenRoughness: 0.6, sheenColor: new THREE.Color(0.8, 0.45, 0.35), vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vRest;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vRest = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vRest;
${GLSL_NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float mott = lsFbm(vRest.xy * 14.0 + vRest.z * 10.0);
        diffuseColor.rgb *= 0.96 + mott * 0.08;
        diffuseColor.r *= 1.0 + (lsNoise(vRest.xy * 9.0) - 0.5) * 0.05;
        float poreH = 0.0;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
`);
  };
  return m;
}

// ---------------------------------------------------------------- builder
export function buildHuman(opts = {}) {
  const seed = opts.seed ?? Math.floor(Math.random() * 1e6);
  const rr = mulberry32(seed);
  const c = {
    skin: [0xa06a50, 0x8f5e45, 0xb07858, 0x7a4c36, 0x965f44][Math.floor(rr() * 5)],
    shirt: 0x8a7a62,
    coat: 0x4a3324,
    pants: 0x3b3a36,
    hat: 0x2b241f,
    bandana: 0x7a1f1a,
    ...opts,
  };
  const mats = {
    skin: skinMaterial(c.skin),
    shirt: fabric(c.shirt, null, 0.85, { dust: 0.15, wrinkle: 0.18, weave: 0.1 }),
    coat: fabric(c.coat, null, 0.72, { dust: 0.75, wrinkle: 0.9, weave: 0.05 }),
    pants: fabric(c.pants, null, 0.85, { dust: 0.9, wrinkle: 0.7, weave: 0.12 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.48 }),
    felt: fabric(c.hat, null, 0.9, { dust: 0.0, wrinkle: 0.15, weave: 0.03 }),
    band: new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 0.6 }),
    bandana: fabric(c.bandana, null, 0.85, { dust: 0.1, wrinkle: 0.8, weave: 0.1 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.34, metalness: 0.88 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xa88642, roughness: 0.32, metalness: 0.86 }),
    grip: new THREE.MeshStandardMaterial({ color: 0x4c2b16, roughness: 0.55 }),
    eye: new THREE.MeshStandardMaterial({ color: 0xe8e2d8, roughness: 0.25 }),
    iris: new THREE.MeshStandardMaterial({ color: 0x2a1c12, roughness: 0.15 }),
    brow: new THREE.MeshStandardMaterial({ color: 0x2a1e16, roughness: 0.9 }),
  };
  mats.coat.side = THREE.DoubleSide;

  // Skeleton.
  const bones = BONES.map(([name]) => {
    const b = new THREE.Bone();
    b.name = name;
    return b;
  });
  BONES.forEach(([, joint, parent], i) => {
    if (parent) {
      const pj = BONES[BONE_INDEX[parent]][1];
      bones[i].position.copy(joint).sub(pj);
      bones[BONE_INDEX[parent]].add(bones[i]);
    } else bones[i].position.copy(joint);
  });
  const bone = (n) => bones[BONE_INDEX[n]];
  const skeleton = new THREE.Skeleton(bones);

  const root = new THREE.Group();
  root.add(bones[0]);
  root.updateMatrixWorld(true);
  const meshes = [];
  const skinned = (geo, mat, allowed) => {
    const m = new THREE.SkinnedMesh(skin(geo, allowed), mat);
    m.bind(skeleton);
    m.castShadow = true;
    m.receiveShadow = true;
    m.boundingSphere = new THREE.Sphere(V(0, 0.8, 0), 1.9);
    root.add(m);
    meshes.push(m);
    return m;
  };

  const build = opts.build ?? 0.92 + rr() * 0.16; // body width
  // Torso (shirt).
  const torso = tube(
    [V(0, 0.86, 0), V(0, 1.1, 0.004), V(0, 1.32, 0.008), V(0, 1.535, 0)],
    profile([
      [0, 0.15 * build, 0.108],
      [0.25, 0.138 * build, 0.1],
      [0.55, 0.158 * build, 0.118, 0.008],
      [0.8, 0.178 * build, 0.108],
      [0.92, 0.15 * build, 0.085],
      [1, 0.066, 0.064],
    ]),
    { seg: 28, rings: 26, capStart: true, capEnd: true }
  );
  skinned(torso, mats.shirt, ['hips', 'spine', 'chest', 'neck']);

  // Neck + head.
  const neck = tube([V(0, 1.46, -0.004), V(0, 1.54, 0.0), V(0, 1.62, 0.01)], () => ({ rx: 0.054, rz: 0.056 }), { seg: 16, rings: 6 });
  paint(neck, () => [1, 1, 1]);
  skinned(neck, mats.skin, ['chest', 'neck', 'head']);
  const head = buildHead(seed);
  skinned(head.g, mats.skin, ['head']);

  // Arms (coat sleeves) and hands.
  for (const [s, k] of [[1, 'L'], [-1, 'R']]) {
    const arm = tube(
      [J['sh' + k].clone().add(V(-s * 0.02, 0.02, 0)), J['sh' + k], J['el' + k], J['wr' + k].clone().add(V(0, 0.015, 0))],
      profile([
        [0, 0.05, 0.05],
        [0.12, 0.062, 0.06],
        [0.45, 0.05, 0.052],
        [0.6, 0.046, 0.048],
        [0.8, 0.047, 0.047],
        [0.97, 0.043, 0.042],
        [1, 0.046, 0.045],
      ]),
      { seg: 18, rings: 22, capStart: true }
    );
    skinned(arm, mats.coat, ['chest', 'upperArm' + k, 'foreArm' + k]);
    const hand = paint(buildHand(s), () => [1, 1, 1]);
    skinned(hand, mats.skin, ['foreArm' + k, 'hand' + k]);

    // Legs (trousers) and boots.
    const leg = tube(
      [J['hip' + k].clone().add(V(0, 0.06, 0)), J['hip' + k], J['kn' + k], J['an' + k].clone().add(V(0, 0.12, 0))],
      profile([
        [0, 0.09, 0.09],
        [0.15, 0.088, 0.09],
        [0.5, 0.068, 0.072],
        [0.62, 0.058, 0.064],
        [0.8, 0.06, 0.064],
        [1, 0.054, 0.056],
      ]),
      { seg: 18, rings: 22 }
    );
    skinned(leg, mats.pants, ['hips', 'upLeg' + k, 'leg' + k]);
    const boot = buildBoot(s);
    skinned(boot.shaft, mats.leather, ['leg' + k]);
    skinned(boot.foot, mats.leather, ['foot' + k]);
  }

  // Duster coat: an open-fronted shell that swings with the legs.
  const coatLen = opts.longCoat === false ? 0.82 : 0.44;
  const coat = tube(
    [V(0, 1.47, -0.004), V(0, 1.2, 0.004), V(0, 0.95, 0.004), V(0, coatLen, -0.01)],
    profile([
      [0, 0.205 * build, 0.105],
      [0.08, 0.2 * build, 0.128],
      [0.32, 0.17 * build, 0.128],
      [0.5, 0.172 * build, 0.135],
      [1, 0.215 * build, 0.165],
    ]),
    { seg: 34, rings: 28, arc: [Math.PI / 2 + 0.34, Math.PI / 2 + Math.PI * 2 - 0.34] }
  );
  skinned(coat, mats.coat, ['chest', 'spine', 'hips', 'upLegL', 'upLegR']);

  // Rigid attachments on bones (positions relative to the bone's joint).
  const attach = (boneName, mesh, at) => {
    mesh.position.sub(BONES[BONE_INDEX[boneName]][1]).add(at || V());
    mesh.castShadow = true;
    bone(boneName).add(mesh);
    return mesh;
  };

  // Eyes, brows, moustache.
  const hc = head.centre;
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0115, 12, 10), mats.eye);
    eye.position.set(hc.x + s * 0.032, hc.y + 0.006, hc.z + 0.082);
    attach('head', eye);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0062, 10, 8), mats.iris);
    iris.position.set(hc.x + s * 0.032, hc.y + 0.006, hc.z + 0.0925);
    attach('head', iris);
    const brow = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.026, 2, 6), mats.brow);
    brow.rotation.z = Math.PI / 2 + s * 0.12;
    brow.position.set(hc.x + s * 0.032, hc.y + 0.026, hc.z + 0.092);
    attach('head', brow);
  }
  if (rr() < 0.6) {
    const m = tube([V(-0.028, hc.y - 0.042, hc.z + 0.085), V(0, hc.y - 0.034, hc.z + 0.097), V(0.028, hc.y - 0.042, hc.z + 0.085)], (t) => ({ rx: 0.006 * (1 - Math.abs(t - 0.5)), rz: 0.006 * (1 - Math.abs(t - 0.5)) }), { seg: 8, rings: 10 });
    attach('head', new THREE.Mesh(m, mats.brow));
  }

  // Hat.
  const hat = buildHat(seed);
  const hatMesh = new THREE.Mesh(hat.hat, mats.felt);
  const bandMesh = new THREE.Mesh(hat.band, mats.band);
  const hatGroup = new THREE.Group();
  hatGroup.add(hatMesh, bandMesh);
  hatGroup.position.set(hc.x, hc.y + 0.064, hc.z - 0.008);
  hatGroup.rotation.x = 0.06;
  hatMesh.castShadow = bandMesh.castShadow = true;
  attach('head', hatGroup);

  // Bandana around the neck.
  const bandana = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.02, 8, 22), mats.bandana);
  bandana.rotation.x = Math.PI / 2 - 0.15;
  bandana.position.set(0, 1.5, 0.01);
  bandana.scale.set(1, 1.15, 1);
  attach('chest', bandana);
  const knot = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.07, 3), mats.bandana);
  knot.rotation.set(Math.PI + 0.25, 0, 0);
  knot.position.set(0, 1.455, 0.065);
  knot.scale.set(1, 1, 0.3);
  attach('chest', knot);

  // Gun belt with holster on the right hip.
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.155 * build, 0.016, 6, 32), mats.leather);
  belt.rotation.x = Math.PI / 2 + 0.08;
  belt.scale.set(1, 0.74, 1);
  belt.position.set(0, 0.93, 0);
  attach('hips', belt);
  const holster = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.17, 0.08), mats.leather);
  holster.position.set(-0.17 * build, 0.84, 0.02);
  holster.rotation.z = 0.08;
  attach('hips', holster);
  const holstered = buildRevolver(mats.steel, mats.grip, mats.brass);
  holstered.gun.rotation.set(Math.PI / 2 + 0.25, 0, 0);
  holstered.gun.position.set(-0.17 * build, 0.9, 0.04);
  attach('hips', holstered.gun);

  // Drawn guns in the right hand (barrel along the hand's -Y).
  const drawn = buildRevolver(mats.steel, mats.grip, mats.brass);
  drawn.gun.rotation.set(Math.PI / 2, 0, 0);
  drawn.gun.position.copy(J.wrR).add(V(0.004, -0.07, 0.03));
  drawn.gun.visible = false;
  attach('handR', drawn.gun);
  const longGun = (kind) => {
    const g = new THREE.Group();
    const wood = mats.grip;
    const add = (geo, mat, x, y, z, rx = 0, ry = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      m.castShadow = true;
      g.add(m);
    };
    if (kind === 'rifle' || kind === 'sharps') {
      const isSharps = kind === 'sharps';
      // Winchester carbine or long-barrelled Sharps Buffalo Rifle with brass telescopic scope.
      add(new THREE.CylinderGeometry(0.0085, 0.011, isSharps ? 0.84 : 0.66, 6), mats.steel, 0, 0.022, isSharps ? 0.44 : 0.36, Math.PI / 2);
      if (!isSharps) add(new THREE.CylinderGeometry(0.007, 0.007, 0.58, 6), mats.steel, 0, 0.003, 0.33, Math.PI / 2);
      add(new THREE.BoxGeometry(0.003, 0.01, 0.014), mats.brass, 0, 0.032, isSharps ? 0.84 : 0.66); // front sight
      add(new THREE.BoxGeometry(0.01, 0.008, 0.02), mats.steel, 0, 0.032, 0.14); // rear sight
      if (isSharps) {
        add(new THREE.CylinderGeometry(0.011, 0.011, 0.36, 8), mats.brass, 0, 0.05, 0.14, Math.PI / 2); // brass scope
        add(new THREE.BoxGeometry(0.008, 0.016, 0.016), mats.steel, 0, 0.038, 0.03);
        add(new THREE.BoxGeometry(0.008, 0.016, 0.016), mats.steel, 0, 0.038, 0.24);
      }
      add(new THREE.BoxGeometry(0.032, 0.048, 0.16), isSharps ? mats.steel : mats.brass, 0, 0.005, -0.02); // receiver
      add(new THREE.BoxGeometry(0.006, 0.02, 0.024), mats.steel, 0, 0.028, -0.09, -0.6); // hammer
      add(new THREE.CylinderGeometry(0.016, 0.018, isSharps ? 0.36 : 0.3, 8), wood, 0, -0.002, isSharps ? 0.24 : 0.21, Math.PI / 2);
      add(new THREE.BoxGeometry(0.034, 0.036, 0.016), mats.brass, 0, 0.008, 0.35);
      add(new THREE.BoxGeometry(0.032, 0.034, 0.014), mats.brass, 0, 0.01, isSharps ? 0.72 : 0.56);
      add(new THREE.TorusGeometry(0.032, 0.0045, 5, 14, Math.PI * 1.15), mats.steel, 0, -0.032, -0.01, 0, Math.PI / 2);
    } else {
      // Side-by-side double-barrel coach gun: twin barrels, center rib, brass bead, exposed hammers, break lever.
      for (const sx of [-0.013, 0.013]) add(new THREE.CylinderGeometry(0.0115, 0.0125, 0.56, 8), mats.steel, sx, 0.02, 0.31, Math.PI / 2);
      add(new THREE.BoxGeometry(0.008, 0.006, 0.55), mats.steel, 0, 0.03, 0.31); // center rib
      add(new THREE.SphereGeometry(0.0035, 6, 5), mats.brass, 0, 0.035, 0.57); // bead sight
      add(new THREE.BoxGeometry(0.048, 0.046, 0.13), mats.steel, 0, 0.006, -0.02); // breech
      for (const sx of [-0.012, 0.012]) add(new THREE.BoxGeometry(0.006, 0.02, 0.024), mats.steel, sx, 0.03, -0.075, -0.55); // twin hammers
      add(new THREE.BoxGeometry(0.01, 0.008, 0.04), mats.steel, 0, 0.032, -0.05); // top break lever
      add(new THREE.BoxGeometry(0.042, 0.032, 0.24), wood, 0, -0.006, 0.17); // beavertail forend
      add(new THREE.TorusGeometry(0.016, 0.003, 4, 10, Math.PI), mats.brass, 0, -0.022, -0.04, 0, Math.PI / 2); // trigger guard
    }
    // Contoured walnut buttstock + brass buttplate.
    add(new THREE.BoxGeometry(0.034, 0.055, 0.12), wood, 0, -0.016, -0.14, 0.25);
    add(new THREE.BoxGeometry(0.036, 0.095, 0.24), wood, 0, -0.042, -0.28, 0.12);
    add(new THREE.BoxGeometry(0.037, 0.098, 0.012), mats.brass, 0, -0.055, -0.4, 0.12);
    mergeChildren(g);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.022, kind === 'sharps' ? 0.87 : kind === 'rifle' ? 0.69 : 0.6);
    g.add(muzzle);
    g.rotation.set(Math.PI / 2, 0, 0);
    g.position.copy(J.wrR).add(V(0.004, -0.07, 0.03));
    g.visible = false;
    attach('handR', g);
    return { gun: g, muzzle };
  };
  const guns = opts.longGuns ? { revolver: drawn, rifle: longGun('rifle'), shotgun: longGun('shotgun'), sharps: longGun('sharps') } : { revolver: drawn };
  let weapon = 'revolver';

  mergeChildren(bone('head'));
  mergeChildren(bone('chest'));
  mergeChildren(bone('hips'));
  for (const g of [hatGroup]) mergeChildren(g);

  // ---------------------------------------------------------------- animation
  const B = Object.fromEntries(BONES.map(([n]) => [n, bone(n)]));
  // Shadow casting can be switched off for far-away people.
  const shadowMeshes = [];
  root.traverse((o) => o.isMesh && shadowMeshes.push(o));
  let shadowOn = true;
  const legs = { L: { hip: B.upLegL, knee: B.legL, foot: B.footL }, R: { hip: B.upLegR, knee: B.legR, foot: B.footR } };
  const arms = { L: { sh: B.upperArmL, elbow: B.foreArmL, hand: B.handL }, R: { sh: B.upperArmR, elbow: B.foreArmR, hand: B.handR } };
  const restHips = B.hips.position.clone();
  const scale = opts.height ?? 0.96 + rr() * 0.08;
  root.scale.setScalar(scale);
  let phase = rr() * 2;

  function applyAim(aim, aimPitch, recoil = 0, reloading = false) {
    for (const [k, g] of Object.entries(guns)) g.gun.visible = (aim || reloading) && k === weapon;
    holstered.gun.visible = !((aim || reloading) && weapon === 'revolver');
    if (reloading) {
      arms.R.sh.rotation.set(-0.85, 0, -0.35);
      arms.R.elbow.rotation.set(-0.9, 0.45, 0);
      arms.L.sh.rotation.set(-0.8, 0, 0.45);
      arms.L.elbow.rotation.set(-0.95, -0.3, 0);
      return;
    }
    if (!aim) return;
    arms.R.sh.rotation.set(-Math.PI / 2 - aimPitch - recoil * 0.16, 0, -0.18);
    arms.R.elbow.rotation.set(-recoil * 0.12, 0, 0);
    arms.R.hand.rotation.set(-recoil * 0.08, 0, 0);
    B.chest.rotation.y = -0.15;
    B.neck.rotation.y = 0.08;
    if (weapon !== 'revolver') {
      // Long guns: the left hand supports the forestock.
      arms.L.sh.rotation.set(-Math.PI / 2 - aimPitch - recoil * 0.12 + 0.12, 0, 0.62);
      arms.L.elbow.rotation.set(-0.35, 0, 0);
      B.chest.rotation.y = -0.32;
    }
  }

  function resetUpper() {
    B.chest.rotation.set(0, 0, 0);
    B.spine.rotation.set(0, 0, 0);
    B.neck.rotation.set(0, 0, 0);
    B.head.rotation.set(0, 0, 0);
    for (const k of ['L', 'R']) arms[k].hand.rotation.set(0, 0, 0);
  }

  return {
    root,
    head: B.head,
    get muzzle() {
      return guns[weapon].muzzle;
    },
    setWeapon(id) {
      if (guns[id]) weapon = id;
    },
    setShadows(on) {
      if (on === shadowOn) return;
      shadowOn = on;
      for (const m of shadowMeshes) m.castShadow = on;
    },
    meshes,
    animate(dt, speed, mounted, t, ridePhase = 0, rideBounce = 0, aim = false, aimPitch = 0, recoil = 0, reloading = false) {
      resetUpper();
      const breathe = Math.sin(t * 1.7 + seed) * 0.012;
      B.chest.rotation.x = breathe;
      if (mounted) {
        B.hips.position.set(0, rideBounce, 0);
        B.hips.rotation.set(0.1 + Math.sin(ridePhase * Math.PI * 2) * 0.035, 0, 0);
        B.spine.rotation.x = -0.06;
        for (const [k, s] of [['L', 1], ['R', -1]]) {
          legs[k].hip.rotation.set(-1.3, 0, s * 0.45);
          legs[k].knee.rotation.set(1.5, 0, 0);
          legs[k].foot.rotation.set(-0.25, 0, 0);
          arms[k].sh.rotation.set(-0.62, 0, s * 0.1);
          arms[k].elbow.rotation.set(-0.85, 0, 0);
        }
        applyAim(aim, aimPitch, recoil, reloading);
        return;
      }
      const run = THREE.MathUtils.clamp((speed - 1.8) / 3.0, 0, 1);
      const prevFloor = Math.floor(phase);
      phase += dt * (speed > 0.05 ? 1.35 + speed * 0.78 : 0);
      const stepped = !mounted && speed > 0.25 && Math.floor(phase) !== prevFloor;
      const moveK = THREE.MathUtils.clamp(speed / 1.4, 0, 1);
      const amp = moveK * (0.46 + run * 0.42);
      const pRad = phase * Math.PI;
      const sn = Math.sin(pRad);
      const cs = Math.cos(pRad);
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        const legPh = k === 'L' ? pRad : pRad + Math.PI;
        const sw = Math.sin(legPh);
        // Knee bends sharply during push-off & mid-swing, extends before heel strike, softens on weight acceptance.
        const swingBend = Math.pow(Math.max(0, Math.sin(legPh - 0.85)), 1.25) * (0.95 + run * 0.95);
        const stanceBend = Math.max(0, Math.sin(legPh + 0.55)) * (0.14 + run * 0.16);
        const kneeAngle = (swingBend + stanceBend) * moveK + 0.06;
        const ankleAngle = (Math.sin(legPh - 0.5) * 0.22 - swingBend * 0.28) * moveK;

        legs[k].hip.rotation.set(-sw * amp - run * 0.1, s * 0.03, s * 0.03);
        legs[k].knee.rotation.set(kneeAngle, 0, 0);
        legs[k].foot.rotation.set(ankleAngle, 0, 0);

        // Relaxed natural arm swing with elbow bend and subtle shoulder twist.
        const armSw = Math.sin(legPh + Math.PI) * amp * (0.68 + run * 0.28);
        arms[k].sh.rotation.set(armSw + breathe, -armSw * 0.12 * s, s * (0.08 + run * 0.06));
        arms[k].elbow.rotation.set(-0.28 - run * 0.85 - Math.max(0, -armSw) * 0.45 * moveK, 0, -s * 0.06);
      }
      // Natural pelvis bounce, lateral weight shift, hip drop, and counter-rotating spine.
      const bounce = (Math.abs(cs) - 0.45) * moveK * (0.035 + run * 0.055);
      B.hips.position.set(restHips.x + sn * moveK * 0.024, restHips.y + bounce, restHips.z);
      B.hips.rotation.set(run * 0.08, sn * moveK * (0.09 + run * 0.06), -sn * moveK * 0.045);
      B.spine.rotation.set(run * 0.18 + moveK * 0.04, -sn * moveK * (0.12 + run * 0.08), sn * moveK * 0.035);
      B.chest.rotation.set(breathe + run * 0.06, -sn * moveK * 0.05, 0);
      B.head.rotation.set(-run * 0.16, sn * moveK * 0.06, 0);
      applyAim(aim, aimPitch, recoil, reloading);
      return { stepped, phase };
    },
    surrender() {
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        arms[k].sh.rotation.set(-Math.PI + 0.25, 0, s * 0.35);
        arms[k].elbow.rotation.set(-0.6, 0, 0);
      }
      for (const g of Object.values(guns)) g.gun.visible = false;
      holstered.gun.visible = false;
    },
    sit() {
      B.hips.position.set(0, 0.44, -0.05);
      B.hips.rotation.set(0.05, 0, 0);
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        legs[k].hip.rotation.set(-1.45, 0, s * 0.22);
        legs[k].knee.rotation.set(1.65, 0, 0);
        legs[k].foot.rotation.set(-0.15, 0, 0);
        arms[k].sh.rotation.set(-0.55, 0, s * 0.12);
        arms[k].elbow.rotation.set(-1.0, 0, 0);
      }
      B.spine.rotation.x = 0.15;
    },
  };
}
