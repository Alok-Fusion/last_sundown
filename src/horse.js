import * as THREE from 'three';
import { tube, profile, ellipsoid, paint, segDist } from './human.js';
import { GLSL_NOISE, mulberry32 } from './noise.js';
import { GAIT_SPEEDS } from './characters.js';

// A sculpted, skinned horse built entirely in Three.js (no model files).
// Same interface as the other horses: { root, saddleAnchor, animate(dt, speed, t, turnRate) }.

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const wrapOff = (d) => ((d + 1.5) % 1) - 0.5;

// ---------------------------------------------------------------- skeleton (rest pose, faces +Z)
const BONES = [
  // name, joint, parent, segment end
  ['root', V(0, 0, 0), null, V(0, 0, 0)],
  ['spine', V(0, 1.24, -0.12), 'root', V(0, 1.27, 0.46)],
  ['chest', V(0, 1.27, 0.46), 'spine', V(0, 1.3, 0.76)],
  ['pelvis', V(0, 1.25, -0.14), 'spine', V(0, 1.3, -0.95)],
  ['neck1', V(0, 1.42, 0.62), 'chest', V(0, 1.68, 0.88)],
  ['neck2', V(0, 1.68, 0.88), 'neck1', V(0, 1.95, 1.06)],
  ['head', V(0, 1.95, 1.06), 'neck2', V(0, 1.56, 1.42)],
  ['tail1', V(0, 1.36, -0.97), 'pelvis', V(0, 1.14, -1.1)],
  ['tail2', V(0, 1.14, -1.1), 'tail1', V(0, 0.55, -1.14)],
];
const LEGS = {};
for (const [s, k] of [[1, 'L'], [-1, 'R']]) {
  LEGS['f' + k] = [V(0.17 * s, 1.22, 0.58), V(0.17 * s, 0.93, 0.42), V(0.16 * s, 0.5, 0.46), V(0.16 * s, 0.17, 0.45), V(0.16 * s, 0.0, 0.5)];
  LEGS['h' + k] = [V(0.17 * s, 1.28, -0.6), V(0.19 * s, 0.92, -0.42), V(0.17 * s, 0.55, -0.74), V(0.16 * s, 0.17, -0.68), V(0.16 * s, 0.0, -0.62)];
  for (const front of [true, false]) {
    const p = LEGS[(front ? 'f' : 'h') + k];
    const pre = (front ? 'f' : 'h') + k;
    const parent = front ? 'chest' : 'pelvis';
    BONES.push(
      [pre + '1', p[0], parent, p[1]],
      [pre + '2', p[1], pre + '1', p[2]],
      [pre + '3', p[2], pre + '2', p[3]],
      [pre + '4', p[3], pre + '3', p[4]]
    );
  }
}
const IDX = Object.fromEntries(BONES.map((b, i) => [b[0], i]));

function skin(g, allowed) {
  const p = g.attributes.position;
  const si = new Uint16Array(p.count * 4);
  const sw = new Float32Array(p.count * 4);
  const v = V();
  const segs = allowed.map((n) => ({ i: IDX[n], a: BONES[IDX[n]][1], b: BONES[IDX[n]][3] }));
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k);
    const w = segs.map((s) => ({ i: s.i, w: 1 / Math.pow(segDist(v, s.a, s.b) + 0.02, 4) }));
    w.sort((x, y) => y.w - x.w);
    const top = w.slice(0, 2);
    const sum = top[0].w + (top[1]?.w || 0);
    top.forEach((x, j) => {
      si[k * 4 + j] = x.i;
      sw[k * 4 + j] = x.w / sum;
    });
  }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  return g;
}

// Short glossy coat: soft dapples and road dust on the lower legs.
function coatMaterial(color, vertexColors = true) {
  const m = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.68,
    sheen: 0.3,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color(color).multiplyScalar(1.6),
    vertexColors,
  });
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
        float dap = lsFbm(vRest.xz * 6.0 + vRest.y * 4.0);
        diffuseColor.rgb *= 0.95 + dap * 0.08;
        float dust = (1.0 - smoothstep(0.05, 0.4, vRest.y)) * 0.3;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.4, 0.3), dust * (0.6 + 0.4 * dap));
        float hairH = lsNoise(vec2(vRest.x * 30.0, vRest.y * 6.0 + vRest.z * 6.0));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
`);
  };
  return m;
}

export function buildSculptedHorse(opts = {}) {
  const wild = !!opts.wild; // deer: no tack, short tail, lighter legs, optional antlers
  const rr = mulberry32(opts.seed ?? 7);
  const coatColor = opts.color ?? 0x4a2412; // deep bay
  const mats = {
    coat: coatMaterial(coatColor),
    hair: new THREE.MeshPhysicalMaterial({ color: 0x120d0a, roughness: 0.55, sheen: 0.8, sheenRoughness: 0.35, sheenColor: new THREE.Color(0.35, 0.28, 0.22), side: THREE.DoubleSide }),
    hoof: new THREE.MeshStandardMaterial({ color: 0x2a2521, roughness: 0.55 }),
    eye: new THREE.MeshPhysicalMaterial({ color: 0x080504, roughness: 0.05, clearcoat: 1 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.5 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.55 }),
    blanket: new THREE.MeshStandardMaterial({ color: 0x7a3b2a, roughness: 0.95 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x9a8a6a, roughness: 0.3, metalness: 0.9 }),
  };

  const bones = BONES.map(([name]) => Object.assign(new THREE.Bone(), { name }));
  BONES.forEach(([, joint, parent], i) => {
    if (parent) {
      bones[i].position.copy(joint).sub(BONES[IDX[parent]][1]);
      bones[IDX[parent]].add(bones[i]);
    } else bones[i].position.copy(joint);
  });
  const B = Object.fromEntries(BONES.map(([n], i) => [n, bones[i]]));
  const skeleton = new THREE.Skeleton(bones);
  const root = new THREE.Group();
  root.add(bones[0]);
  root.updateMatrixWorld(true);

  const skinned = (geo, mat, allowed) => {
    const m = new THREE.SkinnedMesh(skin(geo, allowed), mat);
    m.bind(skeleton);
    m.castShadow = true;
    m.receiveShadow = true;
    m.boundingSphere = new THREE.Sphere(V(0, 1.1, 0), 2.6);
    root.add(m);
    return m;
  };
  // Bay colouring: black legs below the knee/hock, darker muzzle, optional white socks/blaze.
  const sock = rr() < 0.35;
  const blaze = rr() < 0.4;
  const colorize = (g) =>
    paint(g, (v) => {
      const leg = 1 - smooth(0.42, 0.62, v.y);
      let k = 1 - leg * (wild ? 0.25 : 0.85);
      if (sock && v.y < 0.24 && v.x < 0 && v.z > 0) k = 3.0; // white sock (front right)
      return [k, k, k];
    });

  // ---- Barrel: rump to breast, cross-section shaped (width, depth, belly line).
  const body = tube(
    [V(0, 1.29, -1.0), V(0, 1.27, -0.6), V(0, 1.22, -0.05), V(0, 1.26, 0.48), V(0, 1.3, 0.76)],
    profile([
      [0, 0.1, 0.12, 0.05],
      [0.07, 0.22, 0.29, 0.03],
      [0.2, 0.28, 0.36, 0.0],
      [0.45, 0.28, 0.37, -0.05],
      [0.66, 0.27, 0.37, -0.04],
      [0.86, 0.23, 0.36, 0.0],
      [1, 0.13, 0.25, 0.02],
    ]),
    { seg: 36, rings: 34, capStart: true, capEnd: true, ref: V(0, 1, 0) }
  );
  // Withers and spine ridge; flatter on top over the back.
  {
    const p = body.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const top = smooth(1.4, 1.62, y);
      const withers = Math.exp(-(((z - 0.42) / 0.16) ** 2)) * top * Math.exp(-((x / 0.12) ** 2));
      p.setY(i, y + withers * 0.06);
      // Shoulder and hip muscle bulges.
      const sh = Math.exp(-(((z - 0.45) / 0.18) ** 2 + ((y - 1.22) / 0.2) ** 2));
      const hip = Math.exp(-(((z + 0.62) / 0.22) ** 2 + ((y - 1.3) / 0.22) ** 2));
      p.setX(i, x * (1 + sh * 0.06 + hip * 0.07));
    }
    body.computeVertexNormals();
  }
  skinned(colorize(body), mats.coat, ['spine', 'chest', 'pelvis']);

  // ---- Neck: deep at the base, arched crest.
  const neck = tube(
    [V(0, 1.32, 0.5), V(0, 1.55, 0.78), V(0, 1.8, 0.97), V(0, 1.97, 1.07)],
    profile([
      [0, 0.17, 0.31, 0.04],
      [0.35, 0.13, 0.24, 0.03],
      [0.7, 0.1, 0.17, 0.01],
      [1, 0.085, 0.13, 0.0],
    ]),
    { seg: 26, rings: 22 }
  );
  skinned(colorize(neck), mats.coat, ['chest', 'neck1', 'neck2', 'head']);

  // ---- Head: poll to muzzle, wide jowls, tapering face, soft muzzle.
  const head = tube(
    [V(0, 2.0, 1.05), V(0, 1.9, 1.15), V(0, 1.72, 1.3), V(0, 1.56, 1.43)],
    profile([
      [0, 0.075, 0.1, -0.01],
      [0.2, 0.098, 0.15, -0.035],
      [0.45, 0.078, 0.1, -0.01],
      [0.8, 0.066, 0.082, -0.005],
      [1, 0.058, 0.07, -0.01],
    ]),
    { seg: 26, rings: 22, capStart: true, capEnd: true }
  );
  paint(head, (v) => {
    const muzzle = smooth(1.66, 1.56, v.y);
    let k = 1 - muzzle * 0.6;
    if (blaze && Math.abs(v.x) < 0.025 && v.y > 1.62 && v.y < 1.98) {
      const front = v.z - (1.05 + (2.0 - v.y) * 0.95);
      if (front > -0.06) k = 3.2;
    }
    return [k, k, k];
  });
  skinned(head, mats.coat, ['neck2', 'head']);

  // ---- Legs.
  for (const [k, s] of [['L', 1], ['R', -1]]) {
    for (const front of [true, false]) {
      const pre = (front ? 'f' : 'h') + k;
      const p = LEGS[pre];
      const top = p[0].clone().add(V(-s * 0.03, front ? 0.1 : 0.06, front ? 0.04 : 0.02));
      const hoofTop = p[4].clone().add(V(0, 0.085, -0.02));
      const keys = front
        ? [[0, 0.11, 0.17], [0.22, 0.09, 0.12], [0.4, 0.068, 0.085], [0.56, 0.05, 0.062], [0.62, 0.037, 0.046], [0.82, 0.037, 0.046], [0.88, 0.046, 0.054], [1, 0.037, 0.044]]
        : [[0, 0.15, 0.24], [0.25, 0.11, 0.17], [0.45, 0.068, 0.11], [0.58, 0.048, 0.075], [0.65, 0.037, 0.05], [0.83, 0.037, 0.046], [0.89, 0.046, 0.054], [1, 0.037, 0.044]];
      const leg = tube([top, p[1], p[2], p[3], hoofTop], profile(keys), { seg: 18, rings: 30 });
      skinned(colorize(leg), mats.coat, [front ? 'chest' : 'pelvis', pre + '1', pre + '2', pre + '3', pre + '4']);
      // Hoof: flared, angled.
      const hoof = new THREE.CylinderGeometry(0.042, 0.06, 0.09, 16);
      hoof.translate(p[4].x, 0.045, p[4].z - 0.01);
      hoof.deleteAttribute('uv');
      skinned(hoof, mats.hoof, [pre + '4']);
    }
  }

  // ---- Mane along the crest, forelock, and tail.
  const mane = tube(
    // Same line as the neck, pushed out to sit on the crest.
    [V(0, 1.32, 0.5), V(0, 1.55, 0.78), V(0, 1.8, 0.97), V(0, 1.97, 1.07)],
    profile([[0, 0.022, 0.05, -0.29], [0.35, 0.026, 0.06, -0.225], [0.7, 0.022, 0.05, -0.155], [1, 0.014, 0.035, -0.12]]),
    { seg: 10, rings: 20, capStart: true, capEnd: true }
  );
  // Let the mane fall to the right a little.
  {
    const p = mane.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) - 0.035 * smooth(1.5, 2.0, p.getY(i)));
    mane.computeVertexNormals();
  }
  if (!wild) {
    skinned(mane, mats.hair, ['neck1', 'neck2', 'head']);
    const forelock = tube([V(0, 2.03, 1.08), V(0, 1.97, 1.16), V(0.01, 1.9, 1.2)], (t) => ({ rx: 0.03 * (1 - t * 0.6), rz: 0.012 }), { seg: 8, rings: 6, capEnd: true });
    skinned(forelock, mats.hair, ['head']);
    const tail = tube(
      [V(0, 1.38, -0.98), V(0, 1.3, -1.1), V(0, 1.0, -1.17), V(0, 0.7, -1.16), V(0, 0.5, -1.12)],
      profile([[0, 0.05, 0.05], [0.2, 0.06, 0.06], [0.55, 0.085, 0.07], [0.9, 0.06, 0.05], [1, 0.02, 0.02]]),
      { seg: 14, rings: 22, capEnd: true }
    );
    skinned(tail, mats.hair, ['pelvis', 'tail1', 'tail2']);
  } else {
    // Short white-edged deer tail.
    const tail = tube([V(0, 1.4, -0.98), V(0, 1.32, -1.06), V(0, 1.2, -1.08)], () => ({ rx: 0.045, rz: 0.03 }), { seg: 8, rings: 6, capEnd: true });
    skinned(tail, new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.8 }), ['pelvis', 'tail1']);
  }

  // ---- Rigid details on bones.
  const attach = (boneName, mesh) => {
    mesh.position.sub(BONES[IDX[boneName]][1]);
    mesh.castShadow = true;
    B[boneName].add(mesh);
    return mesh;
  };
  for (const s of [1, -1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.13, 10), mats.coat);
    ear.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Array(ear.geometry.attributes.position.count * 3).fill(0.9), 3));
    ear.position.set(s * 0.055, 2.08, 1.04);
    ear.rotation.set(-0.25, 0, -s * 0.25);
    ear.scale.set(1, 1, 0.55);
    attach('head', ear);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 10), mats.eye);
    eye.position.set(s * 0.088, 1.92, 1.15);
    eye.scale.set(0.6, 1, 1.1);
    attach('head', eye);
    const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), mats.dark);
    nostril.position.set(s * 0.032, 1.6, 1.44);
    nostril.scale.set(0.7, 1.2, 0.6);
    attach('head', nostril);
  }
  let saddleAnchor = new THREE.Group();
  if (wild && opts.antlers) {
    // Branching antlers on the head bone.
    const horn = new THREE.MeshStandardMaterial({ color: 0x8a7a62, roughness: 0.7 });
    for (const s of [1, -1]) {
      const main = [V(s * 0.05, 2.06, 1.06), V(s * 0.16, 2.3, 1.0), V(s * 0.24, 2.5, 1.06), V(s * 0.22, 2.68, 1.18)];
      attach('head', new THREE.Mesh(tube(main, (t) => ({ rx: 0.018 * (1 - t * 0.6), rz: 0.018 * (1 - t * 0.6) }), { seg: 6, rings: 10, capEnd: true }), horn));
      for (const [t, up] of [[0.35, 0.2], [0.65, 0.18]]) {
        const b = main[1].clone().lerp(main[2], t);
        attach('head', new THREE.Mesh(tube([b, b.clone().add(V(s * 0.02, up, 0.08))], () => ({ rx: 0.012, rz: 0.012 }), { seg: 5, rings: 4, capEnd: true }), horn));
      }
    }
  }
  if (!wild) {
  // Bridle: noseband, browband, cheek straps, bit rings.
  const strap = (pts, r = 0.009) => attach('head', new THREE.Mesh(tube(pts, () => ({ rx: r, rz: r * 1.6 }), { seg: 6, rings: 12 }), mats.leather));
  const ring = (y, z, rx, rz) => {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      pts.push(V(Math.cos(a) * rx, y + Math.sin(a) * 0.0, z + Math.sin(a) * rz));
    }
    return pts;
  };
  strap(ring(1.68, 1.31, 0.075, 0.095));
  strap(ring(2.0, 1.06, 0.085, 0.07));
  for (const s of [1, -1]) {
    strap([V(s * 0.08, 2.0, 1.06), V(s * 0.09, 1.85, 1.16), V(s * 0.075, 1.68, 1.31), V(s * 0.065, 1.6, 1.39)]);
    const bit = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.004, 6, 14), mats.metal);
    bit.position.set(s * 0.068, 1.59, 1.39);
    bit.rotation.y = Math.PI / 2;
    attach('head', bit);
  }

  // Saddle on the back (rigid on the spine bone), reins to the horn.
  const saddle = new THREE.Group();
  const add = (mesh, x, y, z) => {
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    saddle.add(mesh);
    return mesh;
  };
  const pad = add(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.035, 0.62), mats.blanket), 0, 0.0, 0);
  pad.geometry.translate(0, 0, 0);
  const seat = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.3, 4, 14), mats.leather), 0, 0.05, -0.02);
  seat.rotation.x = Math.PI / 2;
  seat.scale.set(1, 1, 0.32);
  const cantle = add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 16, 1, false, -Math.PI / 2, Math.PI), mats.leather), 0, 0.1, -0.2);
  cantle.rotation.z = Math.PI / 2;
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.1, 10), mats.leather), 0, 0.14, 0.2);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), mats.leather), 0, 0.19, 0.2).scale.set(1, 0.5, 1);
  for (const s of [1, -1]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.44, 0.2), mats.leather), s * 0.32, -0.25, 0.0).rotation.z = s * 0.06;
    add(new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.013, 6, 14), mats.metal), s * 0.34, -0.5, 0.0);
    const cinch = add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.07), mats.leather), s * 0.27, -0.4, 0.12);
    cinch.rotation.z = s * -0.35;
  }
  saddle.position.set(0, 1.62, 0.05);
  B.spine.add(saddle);
  saddle.position.sub(BONES[IDX.spine][1]);
  saddleAnchor.position.set(0, 0.08, -0.03);
  saddle.add(saddleAnchor);
  // Reins: from the bit up to the saddle horn, sagging slightly.
  const reins = new THREE.Mesh(tube([V(0.07, 1.6, 1.39), V(0.11, 1.55, 1.0), V(0.06, 1.72, 0.45), V(-0.06, 1.72, 0.45), V(-0.11, 1.55, 1.0), V(-0.07, 1.6, 1.39)], () => ({ rx: 0.006, rz: 0.009 }), { seg: 5, rings: 40 }), mats.leather);
  const reinsSk = skinned(reins.geometry, mats.leather, ['chest', 'neck1', 'neck2', 'head']);
  reinsSk.castShadow = false;
  }
  if (opts.scale) root.scale.setScalar(opts.scale);

  // ---------------------------------------------------------------- gaits
  const GAITS = {
    stand: { offs: [0, 0, 0, 0], duty: 1, freq: 0, amp: 0, knee: 0, rock: 0, bob: 0 },
    walk: { offs: [0.25, 0.75, 0.0, 0.5], duty: 0.65, freq: 0.95, amp: 0.3, knee: 0.85, rock: 0.015, bob: 0.02 },
    trot: { offs: [0.0, 0.5, 0.5, 0.0], duty: 0.45, freq: 1.45, amp: 0.4, knee: 1.2, rock: 0.02, bob: 0.06 },
    canter: { offs: [0.6, 0.3, 0.3, 0.0], duty: 0.4, freq: 1.75, amp: 0.52, knee: 1.3, rock: 0.06, bob: 0.08 },
    gallop: { offs: [0.6, 0.5, 0.1, 0.0], duty: 0.3, freq: 2.25, amp: 0.66, knee: 1.45, rock: 0.08, bob: 0.1 },
  };
  const ORDER = ['stand', 'walk', 'trot', 'canter', 'gallop'];
  const legKeys = ['fL', 'fR', 'hL', 'hR'];
  let phase = 0;
  let lastLeg = [0, 0, 0, 0];
  let smoothOffs = [0, 0, 0, 0];
  const restSpine = B.spine.position.clone();

  function legPose(duty, amp, knee, p) {
    if (amp < 1e-4) return { swing: 0, flex: 0, load: 0 };
    if (p < duty) {
      const t = p / duty;
      return { swing: THREE.MathUtils.lerp(-amp, amp, t), flex: 0, load: Math.sin(t * Math.PI) };
    }
    const t = (p - duty) / Math.max(0.05, 1 - duty);
    return { swing: THREE.MathUtils.lerp(amp, -amp, 0.5 - 0.5 * Math.cos(t * Math.PI)), flex: Math.sin(t * Math.PI) * knee, load: 0 };
  }

  return {
    root,
    saddleAnchor,
    animate(dt, speed, t, turnRate = 0) {
      let i = 0;
      while (i < ORDER.length - 2 && speed > GAIT_SPEEDS[ORDER[i + 1]]) i++;
      const a = ORDER[i];
      const b = ORDER[i + 1];
      const rawW = THREE.MathUtils.clamp((speed - GAIT_SPEEDS[a]) / (GAIT_SPEEDS[b] - GAIT_SPEEDS[a]), 0, 1);
      const w = rawW * rawW * (3 - 2 * rawW);
      const gA = GAITS[a];
      const gB = GAITS[b];
      const freq = THREE.MathUtils.lerp(gA.freq || gB.freq, gB.freq, w);
      const ampScale = a === 'stand' ? w : 1;
      const duty = THREE.MathUtils.lerp(gA.duty, gB.duty, w);
      const amp = THREE.MathUtils.lerp(gA.amp, gB.amp, w) * ampScale;
      const knee = THREE.MathUtils.lerp(gA.knee, gB.knee, w) * ampScale;
      phase = (phase + dt * freq) % 1;

      const strikes = [];
      legKeys.forEach((key, li) => {
        const front = key[0] === 'f';
        const targetOff = a === 'stand' ? gB.offs[li] : gA.offs[li] + wrapOff(gB.offs[li] - gA.offs[li]) * w;
        smoothOffs[li] = dt > 0 ? (smoothOffs[li] + wrapOff(targetOff - smoothOffs[li]) * Math.min(1, dt * 8)) : targetOff;
        const p = (phase + smoothOffs[li] + 1) % 1;
        const pose = legPose(duty, amp, knee, p);
        const sw = pose.swing;
        const fl = pose.flex;
        const d = (bone, x) => (bone.rotation.x = THREE.MathUtils.damp(bone.rotation.x, x, 22, dt));
        if (front) {
          d(B[key + '1'], sw * 0.8);
          d(B[key + '2'], sw * 0.25 + fl * 0.25);
          d(B[key + '3'], fl * 1.0); // knee folds the cannon back
          d(B[key + '4'], -pose.load * 0.25 * ampScale + fl * 0.6);
        } else {
          d(B[key + '1'], sw * 0.75);
          d(B[key + '2'], fl * 0.45 + sw * 0.15); // stifle: hock lifts back
          d(B[key + '3'], -fl * 0.9); // hock: cannon swings forward
          d(B[key + '4'], -pose.load * 0.22 * ampScale + fl * 0.5);
        }
        if (freq > 0 && ampScale > 0.15 && lastLeg[li] - p > 0.5) {
          strikes.push(0.35 + (speed / 13) * 0.65);
        }
        lastLeg[li] = p;
      });

      const rock = THREE.MathUtils.lerp(gA.rock, gB.rock, w) * ampScale;
      const bob = THREE.MathUtils.lerp(gA.bob, gB.bob, w) * ampScale;
      const cyc = Math.sin(phase * Math.PI * 2);
      B.spine.position.set(restSpine.x, restSpine.y - Math.abs(cyc) * bob, restSpine.z);
      B.spine.rotation.x = cyc * rock;
      B.spine.rotation.z = THREE.MathUtils.damp(B.spine.rotation.z, -turnRate * 0.05 * Math.min(speed / 6, 1), 6, dt);
      B.pelvis.rotation.x = -cyc * rock * 0.6;

      // Neck nods with the stride, stretches at speed; idle head drop and ear-flick sway.
      const stretch = THREE.MathUtils.clamp(speed / 13, 0, 1);
      const idle = speed < 0.2 ? Math.sin(t * 0.35) * 0.06 : 0;
      B.neck1.rotation.x = stretch * 0.35 + Math.sin(phase * Math.PI * 4) * 0.05 * ampScale + idle;
      B.neck2.rotation.x = stretch * 0.15;
      B.head.rotation.x = -stretch * 0.25 + idle * 0.5;
      B.neck1.rotation.y = THREE.MathUtils.damp(B.neck1.rotation.y, turnRate * 0.12, 5, dt);
      B.tail1.rotation.x = -stretch * 0.6 + Math.sin(t * 1.3) * 0.05;
      B.tail1.rotation.y = Math.sin(t * 0.9) * 0.15 * (1 - stretch);
      B.tail2.rotation.x = -stretch * 0.3;

      return { strikes, phase, bounce: -Math.abs(cyc) * bob };
    },
  };
}
