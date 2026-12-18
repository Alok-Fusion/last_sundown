import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, slopeAt, mesaMask, arroyoCenter, townDist, riverDist, RIVER_HALF, forestMask, FARMS } from './terrain.js';
import { roadDist } from './roads.js';
import { mulberry32, createNoise2D, GLSL_NOISE } from './noise.js';
import { loadSet, meanVec, GLSL_TRIPLANAR, onSetUpdate } from './textures.js';

const rand = mulberry32(2024);
const patchNoise = createNoise2D(77);
const r = (a, b) => a + (b - a) * rand();

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0);
export const windU = { uTime: { value: 0 }, uWind: { value: 1 }, uSnow: { value: 0 }, uAutumn: { value: 0 } };
let vegColliders = [];

export const inTown = (x, z, pad = 0) => townDist(x, z) < 4 + pad;

function onValleyFloor(x, z, maxSlope = 0.35) {
  if (inTown(x, z)) return false;
  if (riverDist(x, z) < RIVER_HALF + 2) return false;
  if (roadDist(x, z) < 4) return false;
  if (mesaMask(x, z) > 0.02) return false;
  if (Math.hypot(x, z) > 700) return false;
  return slopeAt(x, z) < maxSlope;
}

// ---------------------------------------------------------------- grass
function makeTuftGeometry() {
  const positions = [];
  const colors = [];
  const normals = [];
  const indices = [];
  const blades = 5;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + r(-0.5, 0.5);
    const dir = new THREE.Vector2(Math.cos(ang), Math.sin(ang));
    const perp = new THREE.Vector2(-dir.y, dir.x);
    const h = r(0.32, 0.78);
    const lean = r(0.12, 0.42);
    const w = r(0.012, 0.022);
    const r0 = r(0.0, 0.05);
    const base = positions.length / 3;
    const levels = [0, 0.4, 0.75];
    for (const t of levels) {
      const out = r0 + lean * h * Math.pow(t, 1.6);
      const cx = dir.x * out;
      const cz = dir.y * out;
      const ww = w * (1 - t * 0.85);
      positions.push(cx + perp.x * ww, h * t, cz + perp.y * ww);
      positions.push(cx - perp.x * ww, h * t, cz - perp.y * ww);
      const shade = 0.6 + 0.4 * t;
      colors.push(shade, shade, shade, shade, shade, shade);
      normals.push(0, 1, 0, 0, 1, 0);
    }
    const tipOut = r0 + lean * h;
    positions.push(dir.x * tipOut, h, dir.y * tipOut);
    colors.push(1, 1, 1);
    normals.push(0, 1, 0);
    for (let l = 0; l < 2; l++) {
      const a = base + l * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    indices.push(base + 4, base + 5, base + 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  return g;
}

function createGrass(count) {
  const geo = makeTuftGeometry();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const uniforms = {
    uTime: { value: 0 },
    uPush: { value: new THREE.Vector3(0, -999, 0) },
    uPush2: { value: new THREE.Vector3(0, -999, 0) },
    uWind: windU.uWind,
    uSnow: windU.uSnow,
    uAutumn: windU.uAutumn,
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         uniform vec3 uPush;
         uniform vec3 uPush2;
         uniform float uWind, uSnow, uAutumn;`
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
         #ifdef USE_INSTANCING_COLOR
         vColor = mix(vColor, vec3(0.66, 0.44, 0.16), uAutumn * 0.72);
         vColor = mix(vColor, vec3(0.84, 0.88, 0.92), uSnow * 0.65);
         #endif`
      )
      .replace(
        '#include <project_vertex>',
        `vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
         float hgt = position.y;
         vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
         float gust = sin(uTime * 0.6 + root.x * 0.02 + root.z * 0.013) * 0.5 + 0.5;
         float sway = sin(uTime * 2.1 + root.x * 0.35 + root.z * 0.21) * (0.35 + gust * 0.65)
                    + sin(uTime * 4.3 + root.x * 0.9) * 0.15;
         vec2 windDir = normalize(vec2(1.0, 0.45));
         wp.xz += windDir * (sway * 0.22 + gust * 0.12) * hgt * hgt * 2.0 * uWind;
         // Bend away from the rider and the horse.
         vec2 dp = wp.xz - uPush.xz;
         float pd = length(dp);
         wp.xz += normalize(dp + 1e-4) * (1.0 - smoothstep(0.2, 1.4, pd)) * hgt * 0.7;
         vec2 dp2 = wp.xz - uPush2.xz;
         float pd2 = length(dp2);
         wp.xz += normalize(dp2 + 1e-4) * (1.0 - smoothstep(0.3, 2.0, pd2)) * hgt * 0.8;
         wp.y -= (1.0 - smoothstep(0.2, 1.2, min(pd, pd2))) * hgt * 0.3;
         vec4 mvPosition = viewMatrix * wp;
         gl_Position = projectionMatrix * mvPosition;`
      );
  };

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const col = new THREE.Color();
  let placed = 0;
  let guard = 0;
  while (placed < count && guard < count * 20) {
    guard++;
    // Denser near spawn, sparser far out.
    const rad = Math.pow(rand(), 0.7) * 480;
    const ang = rand() * Math.PI * 2;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    const patch = patchNoise(x * 0.03, z * 0.03) * 0.6 + patchNoise(x * 0.11, z * 0.11) * 0.4;
    const nearFarm = FARMS.some((fm) => Math.abs(x - fm.x) < fm.w * 1.1 && Math.abs(z - fm.z) < fm.d * 1.1);
    const lushHere = riverDist(x, z) < 44 || forestMask(x, z) > 0.3 || nearFarm;
    if (!lushHere && patch < -0.05 + rand() * 0.25) continue;
    if (!onValleyFloor(x, z, 0.45)) continue;
    if (Math.abs(x - arroyoCenter(z)) < 7) continue;
    const y = heightAt(x, z);
    const sc = r(0.7, 1.35) * (0.8 + Math.max(0, patch) * 0.6);
    _q.setFromAxisAngle(_up, rand() * Math.PI * 2);
    _m.compose(_p.set(x, y - 0.03, z), _q, _s.set(sc, sc * r(0.8, 1.2), sc));
    mesh.setMatrixAt(placed, _m);
    const dry = rand();
    col.setRGB(0.66 + dry * 0.18, 0.55 + dry * 0.1, 0.3 + dry * 0.08);
    const lush = Math.max(1 - Math.min(1, Math.max(0, (riverDist(x, z) - 12) / 30)), forestMask(x, z), nearFarm ? 0.9 : 0);
    if (rand() < 0.24 + lush * 0.72) col.setRGB(0.28 + dry * 0.1, 0.44 + dry * 0.1, 0.16); // greener tufts
    mesh.setColorAt(placed, col);
    placed++;
  }
  mesh.count = placed;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

// ---------------------------------------------------------------- rocks
let rockUniforms = null;
const ROCK_SHADER = (shader) => {
  if (!rockUniforms) {
    const t = loadSet('cliff_side');
    rockUniforms = { tCliffD: { value: t.d }, tCliffN: { value: t.n }, uCliffMean: { value: meanVec('cliff_side') } };
    onSetUpdate('cliff_side', (s) => {
      rockUniforms.tCliffD.value = s.d;
      rockUniforms.tCliffN.value = s.n;
    });
  }
  Object.assign(shader.uniforms, rockUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n varying vec3 vWPos;\n varying vec3 vWNrm;`)
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vec4 lsW = vec4(transformed, 1.0);
       #ifdef USE_INSTANCING
         lsW = instanceMatrix * lsW;
       #endif
       vWPos = (modelMatrix * lsW).xyz;
       mat3 lsNM = mat3(modelMatrix);
       #ifdef USE_INSTANCING
         lsNM = lsNM * mat3(instanceMatrix);
       #endif
       vWNrm = normalize(lsNM * objectNormal);`
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n varying vec3 vWPos;\n varying vec3 vWNrm;\n uniform sampler2D tCliffD, tCliffN;\n uniform vec3 uCliffMean;\n ${GLSL_NOISE}\n ${GLSL_TRIPLANAR}`)
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       vec2 rp = vWPos.xz + vWPos.y * 0.7;
       float band = vWPos.y * 2.2 + lsFbm(vWPos.xz * 0.4) * 2.0;
       float st = 0.5 + 0.5 * sin(band);
       vec3 rc = mix(vec3(0.58, 0.31, 0.19), vec3(0.74, 0.55, 0.40), smoothstep(0.4, 0.9, st));
       rc *= 0.8 + 0.35 * lsNoise(rp * 3.0);
       rc = mix(rc, vec3(0.42, 0.40, 0.33), smoothstep(0.6, 0.8, lsNoise(rp * 1.3)) * 0.35); // lichen
       vec3 rwn = normalize(vWNrm);
       vec3 rtw = lsTriWeights(rwn);
       float rkFade = 1.0 - smoothstep(30.0, 160.0, length(vViewPosition));
       vec3 ctex = lsTriColor(tCliffD, vWPos, rtw, 0.45) / uCliffMean;
       diffuseColor.rgb *= rc * mix(vec3(1.0), clamp(ctex, 0.0, 2.5), rkFade);
       vec3 rkN = normalize(mix(rwn, lsTriNormal(tCliffN, vWPos, rwn, rtw, 0.45), rkFade));`
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
       normal = normalize((viewMatrix * vec4(rkN, 0.0)).xyz);`
    );
};

function makeRockGeometry(seed) {
  const rr = mulberry32(seed);
  let g = new THREE.IcosahedronGeometry(1, 2);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g);
  const waves = [];
  for (let i = 0; i < 9; i++) {
    const k = new THREE.Vector3(rr() - 0.5, rr() - 0.5, rr() - 0.5).normalize().multiplyScalar(1 + rr() * 4.5);
    waves.push({ k, ph: rr() * 6.28, a: 0.22 / (1 + i * 0.55) });
  }
  const flat = 0.45 + rr() * 0.35;
  const stretch = 0.8 + rr() * 0.6;
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let d = 1;
    for (const w of waves) d += w.a * Math.sin(v.dot(w.k) + w.ph);
    // Flat-ish fractured planes for a sandstone-chunk look.
    d = Math.min(d, 1.05 - Math.abs(v.x) * 0.15);
    v.multiplyScalar(d);
    v.y *= flat;
    v.x *= stretch;
    if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.5; // flatter underside
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function createRocks() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
  mat.onBeforeCompile = ROCK_SHADER;
  const variants = [11, 23, 37, 59].map(makeRockGeometry);
  const per = [[], [], [], []];

  // Boulders at the foot of mesas.
  for (let i = 0; i < 5000 && per.flat().length < 500; i++) {
    const x = r(-750, 750);
    const z = r(-750, 750);
    const mm = mesaMask(x, z);
    const near = mm > 0.0 && mm < 0.35;
    if (!near && rand() > 0.12) continue;
    const sl = slopeAt(x, z);
    if (sl > 0.9) continue;
    const big = near ? r(1.2, 4.5) : r(0.5, 1.6);
    per[i % 4].push({ x, z, s: big });
  }
  // Scattered stones on the valley floor.
  for (let i = 0; i < 3500; i++) {
    const rad = Math.pow(rand(), 0.8) * 500;
    const a = rand() * 6.283;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (!onValleyFloor(x, z, 0.5)) continue;
    if (rand() < 0.55) continue;
    per[i % 4].push({ x, z, s: Math.pow(rand(), 2.5) * 0.7 + 0.08 });
  }

  variants.forEach((geo, vi) => {
    const list = per[vi];
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => {
      const y = heightAt(it.x, it.z);
      _e.set(r(-0.25, 0.25), rand() * 6.283, r(-0.25, 0.25));
      _q.setFromEuler(_e);
      const sy = it.s * r(0.7, 1.2);
      _m.compose(_p.set(it.x, y - sy * 0.38 - it.s * slopeAt(it.x, it.z) * 0.5, it.z), _q, _s.set(it.s, sy, it.s * r(0.8, 1.2)));
      mesh.setMatrixAt(i, _m);
      if (it.s >= 0.85) vegColliders.push({ x: it.x, z: it.z, r: it.s * 0.85 });
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  });
  return group;
}

// ---------------------------------------------------------------- shrubs
function makeShrubGeometry(seed) {
  const rr = mulberry32(seed);
  const parts = [];
  const n = 7 + Math.floor(rr() * 6);
  for (let i = 0; i < n; i++) {
    let g = new THREE.IcosahedronGeometry(0.16 + rr() * 0.22, 0);
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    g = mergeVertices(g);
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      pos.setXYZ(k, pos.getX(k) * (0.8 + rr() * 0.5), pos.getY(k) * (0.7 + rr() * 0.5), pos.getZ(k) * (0.8 + rr() * 0.5));
    }
    const a = rr() * 6.283;
    const d = rr() * 0.4;
    g.translate(Math.cos(a) * d, 0.12 + rr() * 0.35, Math.sin(a) * d);
    g.computeVertexNormals();
    const shade = 0.75 + rr() * 0.35;
    const colors = new Float32Array(pos.count * 3).fill(shade);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  }
  // Woody stems.
  for (let i = 0; i < 5; i++) {
    const g = new THREE.CylinderGeometry(0.008, 0.02, 0.45, 4);
    g.translate(0, 0.22, 0);
    g.rotateZ((rr() - 0.5) * 1.1);
    g.rotateY(rr() * 6.283);
    g.deleteAttribute('uv');
    const colors = new Float32Array(g.attributes.position.count * 3).fill(0.35);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g.index ? g.toNonIndexed() : g);
  }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

function createShrubs(count) {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x7d8160, roughness: 0.9, vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windU);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n uniform float uTime, uWind;\n varying vec3 vWPos;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 lsW = instanceMatrix * vec4(transformed, 1.0);
         vec3 lsRoot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
         float shSway = (sin(uTime * 1.9 + lsRoot.x * 0.25 + lsRoot.z * 0.19) + 0.35 * sin(uTime * 3.7 + lsRoot.z * 0.4)) * max(0.0, transformed.y) * 0.045 * uWind;
         transformed.xz += normalize(vec2(1.0, 0.45)) * shSway;
         vWPos = (modelMatrix * lsW).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n varying vec3 vWPos;\n ${GLSL_NOISE}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float lf = lsNoise(vWPos.xz * 6.0 + vWPos.y * 7.0);
         diffuseColor.rgb *= 0.75 + 0.4 * lf;
         float shH = lf;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         normal = lsBump(-vViewPosition, normal, shH, 0.08 * (1.0 - smoothstep(5.0, 30.0, length(vViewPosition))));`
      );
  };
  const variants = [3, 5, 8].map(makeShrubGeometry);
  const col = new THREE.Color();
  variants.forEach((geo) => {
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    let placed = 0;
    for (let i = 0; i < count * 6 && placed < count; i++) {
      const rad = Math.pow(rand(), 0.6) * 690;
      const a = rand() * 6.283;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      if (!onValleyFloor(x, z, 0.4)) continue;
      if (Math.hypot(x, z) < 6) continue;
      const sc = r(0.6, 1.8);
      _q.setFromAxisAngle(_up, rand() * 6.283);
      _m.compose(_p.set(x, heightAt(x, z) - 0.05, z), _q, _s.set(sc, sc * r(0.6, 1.1), sc));
      mesh.setMatrixAt(placed, _m);
      const t = rand();
      col.setRGB(0.55 + t * 0.2, 0.58 + t * 0.12, 0.42 + t * 0.06);
      mesh.setColorAt(placed, col);
      placed++;
    }
    mesh.count = placed;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  });
  return group;
}

// ---------------------------------------------------------------- saguaro cacti
function ribbedCylinder(radius, height, ribs = 11) {
  const g = new THREE.CylinderGeometry(radius, radius * 1.04, height, ribs * 2, 3, true);
  const pos = g.attributes.position;
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const rib = Math.cos(a * ribs);
    const f = 1 + 0.07 * rib;
    pos.setX(i, x * f);
    pos.setZ(i, z * f);
    const c = 0.72 + 0.28 * (rib * 0.5 + 0.5);
    colors.push(c, c, c);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  g.translate(0, height / 2, 0);
  return g;
}

function ribbedCap(radius, ribs = 11) {
  const g = new THREE.SphereGeometry(radius, ribs * 2, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = g.attributes.position;
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const rib = Math.cos(a * ribs);
    const f = 1 + 0.07 * rib;
    pos.setX(i, x * f);
    pos.setZ(i, z * f);
    const c = 0.72 + 0.28 * (rib * 0.5 + 0.5);
    colors.push(c, c, c);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

function makeSaguaro(seed) {
  const rr = mulberry32(seed);
  const parts = [];
  const H = 1; // unit height; scaled per instance
  const R = 0.06;
  parts.push(ribbedCylinder(R, H));
  parts.push(ribbedCap(R).translate(0, H, 0));
  const arms = Math.floor(rr() * 3);
  for (let i = 0; i < arms; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const ay = 0.4 + rr() * 0.25;
    const ar = R * 0.75;
    const out = 0.14 + rr() * 0.06;
    const up = 0.2 + rr() * 0.25;
    const rot = rr() * 6.283;
    const elbow = ribbedCylinder(ar, out);
    elbow.rotateZ(-side * Math.PI / 2);
    elbow.translate(0, ay, 0);
    const knee = new THREE.SphereGeometry(ar * 1.02, 16, 6);
    knee.setAttribute('color', new THREE.Float32BufferAttribute(new Array(knee.attributes.position.count * 3).fill(0.86), 3));
    knee.translate(side * out, ay, 0);
    const upper = ribbedCylinder(ar, up);
    upper.translate(side * out, ay, 0);
    const cap = ribbedCap(ar).translate(side * out, ay + up, 0);
    for (const g of [elbow, knee, upper, cap]) {
      g.rotateY(rot);
      parts.push(g);
    }
  }
  return mergeGeometries(parts.map((p) => {
    const q = p.index ? p.toNonIndexed() : p;
    if (q.attributes.uv) q.deleteAttribute('uv');
    return q;
  }));
}

function createCacti() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x5b6b3e, roughness: 0.68, vertexColors: true });
  const variants = [1, 2, 3, 4].map((s) => makeSaguaro(s * 97));
  variants.forEach((geo) => {
    const list = [];
    for (let i = 0; i < 600 && list.length < 45; i++) {
      const rad = 30 + rand() * 520;
      const a = rand() * 6.283;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      if (!onValleyFloor(x, z, 0.25)) continue;
      list.push([x, z]);
    }
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, z], i) => {
      const h = r(4, 10);
      _e.set(r(-0.04, 0.04), rand() * 6.283, r(-0.04, 0.04));
      _q.setFromEuler(_e);
      _m.compose(_p.set(x, heightAt(x, z) - 0.15, z), _q, _s.set(h, h, h));
      mesh.setMatrixAt(i, _m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  });
  return group;
}

// ---------------------------------------------------------------- dead trees
function branch(parts, rr, start, dir, len, rad, depth) {
  const end = start.clone().addScaledVector(dir, len);
  const g = new THREE.CylinderGeometry(rad * 0.65, rad, len, 5, 2);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(_up, dir);
  g.applyQuaternion(q);
  g.translate(start.x, start.y, start.z);
  // Gnarl: small wobble.
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, pos.getX(i) + Math.sin(pos.getY(i) * 7 + depth) * rad * 0.25);
  }
  g.deleteAttribute('uv');
  parts.push(g.toNonIndexed());
  if (depth <= 0 || rad < 0.012) return;
  const kids = 2 + Math.floor(rr() * 2);
  for (let i = 0; i < kids; i++) {
    const nd = dir.clone()
      .add(new THREE.Vector3(rr() - 0.5, rr() * 0.4, rr() - 0.5).multiplyScalar(1.3))
      .normalize();
    branch(parts, rr, end, nd, len * (0.6 + rr() * 0.2), rad * 0.62, depth - 1);
  }
}

function createDeadTrees() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x6e645a, roughness: 0.95 });
  mat.onBeforeCompile = ROCK_SHADER_WOOD;
  [5, 9].forEach((seed) => {
    const rr = mulberry32(seed);
    const parts = [];
    branch(parts, rr, new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0.05, 1, 0).normalize(), 1.6, 0.16, 4);
    const geo = mergeGeometries(parts);
    geo.computeVertexNormals();
    const list = [];
    for (let i = 0; i < 400 && list.length < 22; i++) {
      const rad = 40 + rand() * 480;
      const a = rand() * 6.283;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      if (!onValleyFloor(x, z, 0.3)) continue;
      list.push([x, z]);
    }
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, z], i) => {
      const s = r(1.2, 2.2);
      _q.setFromAxisAngle(_up, rand() * 6.283);
      _m.compose(_p.set(x, heightAt(x, z), z), _q, _s.set(s, s, s));
      mesh.setMatrixAt(i, _m);
      vegColliders.push({ x, z, r: 0.35 * s });
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  });
  return group;
}

function ROCK_SHADER_WOOD(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n varying vec3 vLPos;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n vLPos = position;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n varying vec3 vLPos;\n ${GLSL_NOISE}`)
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       float grain = lsNoise(vec2(atan(vLPos.z, vLPos.x) * 6.0, vLPos.y * 40.0));
       diffuseColor.rgb *= 0.7 + 0.45 * grain;
       float wdH = grain;`
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
       normal = lsBump(-vViewPosition, normal, wdH, 0.2);`
    );
}

// ---------------------------------------------------------------- forests
function colorGeo(g, fn) {
  g.deleteAttribute('uv');
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = fn(p.getX(i), p.getY(i), p.getZ(i));
    c[i * 3] = k[0];
    c[i * 3 + 1] = k[1];
    c[i * 3 + 2] = k[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g.index ? g.toNonIndexed() : g;
}

function jitter(g, rr, amt) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, p.getX(i) + (rr() - 0.5) * amt, p.getY(i) + (rr() - 0.5) * amt * 0.6, p.getZ(i) + (rr() - 0.5) * amt);
  }
  return g;
}

// Soft canopy lighting: foliage normals point out from the crown, not along facets.
function crownNormals(g, cx, cy, cz, squash = 0.6) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - cx, (p.getY(i) - cy) * squash + 0.35, p.getZ(i) - cz).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

// ---- Foliage textures drawn on a canvas: a pine branch and a cluster of broad leaves.
function canvasTex(draw, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const pineTex = () =>
  canvasTex((g, S) => {
    const rr = mulberry32(5);
    // Twig up the middle; needles splay out along it, denser and shorter at the tip.
    g.strokeStyle = '#3a2a1c';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(S / 2, S);
    g.lineTo(S / 2, S * 0.06);
    g.stroke();
    for (let i = 0; i < 900; i++) {
      const t = rr();
      const y = S * (1 - t * 0.94);
      const side = rr() < 0.5 ? -1 : 1;
      const len = S * (0.12 + 0.3 * (1 - t) * rr() + 0.08);
      const ang = side * (0.55 + rr() * 0.7) - 0.25;
      const x2 = S / 2 + Math.sin(ang) * len;
      const y2 = y - Math.cos(ang) * len * 0.6;
      const l = 16 + rr() * 22;
      g.strokeStyle = `hsl(${95 + rr() * 30}, ${30 + rr() * 20}%, ${l}%)`;
      g.lineWidth = 1.2 + rr() * 1.4;
      g.beginPath();
      g.moveTo(S / 2 + (rr() - 0.5) * 4, y);
      g.lineTo(x2, y2);
      g.stroke();
    }
  });

const leafTex = () =>
  canvasTex((g, S) => {
    const rr = mulberry32(9);
    g.strokeStyle = '#4a3a2a';
    g.lineWidth = 3;
    for (let b = 0; b < 5; b++) {
      g.beginPath();
      g.moveTo(S / 2, S);
      g.quadraticCurveTo(S / 2 + (rr() - 0.5) * S * 0.6, S * 0.5, S * (0.15 + rr() * 0.7), S * (0.1 + rr() * 0.3));
      g.stroke();
    }
    for (let i = 0; i < 260; i++) {
      const x = S * (0.1 + rr() * 0.8);
      const y = S * (0.06 + rr() * 0.75);
      const r = S * (0.03 + rr() * 0.035);
      g.save();
      g.translate(x, y);
      g.rotate(rr() * Math.PI * 2);
      g.fillStyle = `hsl(${70 + rr() * 30}, ${35 + rr() * 25}%, ${20 + rr() * 22}%)`;
      g.beginPath();
      g.ellipse(0, 0, r, r * 0.62, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  });

// One leaf card: a quad from base along dir, width along side. uv v runs along the branch.
function card(out, base, dir, side, len, wid, tint) {
  const p0 = base.clone().addScaledVector(side, -wid / 2);
  const p1 = base.clone().addScaledVector(side, wid / 2);
  const p2 = p1.clone().addScaledVector(dir, len);
  const p3 = p0.clone().addScaledVector(dir, len);
  for (const p of [p0, p1, p2, p0, p2, p3]) out.pos.push(p.x, p.y, p.z);
  out.uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  for (let i = 0; i < 6; i++) out.col.push(...tint);
}

function cardGeometry(out, crown) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(out.pos.length).fill(0), 3));
  crownNormals(g, crown[0], crown[1], crown[2], crown[3]);
  return g;
}

// Ponderosa-style pine, ~13 m: trunk + tiers of drooping needle cards.
function makePine(seed) {
  const rr = mulberry32(seed);
  const trunk = new THREE.CylinderGeometry(0.1, 0.26, 13, 7, 4);
  trunk.translate(0, 6.5, 0);
  jitter(trunk, rr, 0.04);
  trunk.computeVertexNormals();
  const out = { pos: [], uv: [], col: [] };
  const tiers = 11;
  for (let i = 0; i < tiers; i++) {
    const y = 3.4 + i * 0.88;
    const r = 2.8 * Math.pow(1 - i / (tiers + 0.6), 0.85) * (0.85 + rr() * 0.3);
    const boughs = Math.max(4, Math.round(8 - i * 0.4));
    for (let b = 0; b < boughs; b++) {
      const a = (b / boughs) * Math.PI * 2 + rr() * 0.7 + i * 1.3;
      const droop = 0.2 + rr() * 0.25;
      const dir = new THREE.Vector3(Math.cos(a), -droop, Math.sin(a)).normalize();
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      const up = new THREE.Vector3().crossVectors(side, dir).normalize();
      const base = new THREE.Vector3(Math.cos(a) * 0.1, y + rr() * 0.3, Math.sin(a) * 0.1);
      const tint = [0.75 + rr() * 0.35, 0.8 + rr() * 0.3, 0.75 + rr() * 0.3];
      card(out, base, dir, side, r, r * 0.75, tint); // flat spray
      card(out, base, dir, up, r, r * 0.55, tint); // upright spray, so it reads from the side
    }
  }
  // Leader at the top.
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    card(out, new THREE.Vector3(0, 3.4 + tiers * 0.88 - 0.6, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), 2.0, 1.1, [1, 1, 1]);
  }
  return { trunk: colorGeo(trunk, (x, y) => [0.27 + Math.sin(y * 7) * 0.02, 0.17, 0.11]), leaves: cardGeometry(out, [0, 8.2, 0, 0.35]) };
}

function makePineFar() {
  const cone = new THREE.ConeGeometry(2.4, 11, 8, 1);
  cone.translate(0, 8, 0);
  const trunk = new THREE.CylinderGeometry(0.2, 0.3, 3, 5);
  trunk.translate(0, 1.5, 0);
  return mergeGeometries([crownNormals(colorGeo(cone, () => [0.08, 0.13, 0.07]), 0, 7, 0, 0.35), colorGeo(trunk, () => [0.27, 0.17, 0.11])]);
}

// Cottonwood: forked trunk, branches, and a rounded crown of leaf-cluster cards.
function makeCottonwood(seed) {
  const rr = mulberry32(seed);
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.28, 0.5, 6, 8, 3);
  trunk.translate(0, 3, 0);
  parts.push(colorGeo(trunk, () => [0.38, 0.33, 0.28]));
  for (let i = 0; i < 4; i++) {
    const b = new THREE.CylinderGeometry(0.08, 0.22, 4.5, 6);
    b.translate(0, 2.2, 0);
    b.rotateZ(0.45 + rr() * 0.35);
    b.rotateY((i / 4) * Math.PI * 2 + rr());
    b.translate(0, 5, 0);
    parts.push(colorGeo(b, () => [0.36, 0.31, 0.26]));
  }
  const out = { pos: [], uv: [], col: [] };
  for (let i = 0; i < 70; i++) {
    // Points on a squashed sphere make the crown.
    const u = rr() * Math.PI * 2;
    const v = Math.acos(rr() * 1.6 - 0.6);
    const c = new THREE.Vector3(Math.sin(v) * Math.cos(u) * 3.6, 9 + Math.cos(v) * 2.6, Math.sin(v) * Math.sin(u) * 3.6);
    const dir = new THREE.Vector3(rr() - 0.5, rr() * 0.8, rr() - 0.5).normalize();
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(rr() - 0.5, 1, rr() - 0.5)).normalize();
    const size = 1.8 + rr() * 1.2;
    const base = c.clone().addScaledVector(dir, -size / 2);
    const s2 = 0.75 + rr() * 0.4;
    card(out, base, dir, side, size, size, [s2, s2 * (0.95 + rr() * 0.1), s2]);
  }
  return { trunk: mergeGeometries(parts), leaves: cardGeometry(out, [0, 9, 0, 0.7]) };
}

function makeCottonwoodFar() {
  const crown = new THREE.IcosahedronGeometry(3.6, 0);
  crown.scale(1, 0.8, 1);
  crown.translate(0, 8.5, 0);
  const trunk = new THREE.CylinderGeometry(0.3, 0.45, 6, 5);
  trunk.translate(0, 3, 0);
  return mergeGeometries([crownNormals(colorGeo(crown, () => [0.13, 0.18, 0.07]), 0, 8.5, 0, 0.7), colorGeo(trunk, () => [0.36, 0.31, 0.26])]);
}

function treeMaterial(map) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  if (map) {
    m.map = map;
    m.alphaTest = 0.45;
    m.alphaToCoverage = true;
    m.side = THREE.DoubleSide;
  }
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windU);
    if (map) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      normal = normalize(vNormal);`);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime, uWind;`)
      .replace('#include <project_vertex>', `vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
float hgt = max(0.0, position.y - 2.0);
float sway = (sin(uTime * 1.1 + root.x * 0.07 + root.z * 0.05) + 0.4 * sin(uTime * 2.9 + root.z * 0.3)) * hgt * hgt * 0.0016 * uWind;
wp.xz += normalize(vec2(1.0, 0.45)) * sway;
vec4 mvPosition = viewMatrix * wp;
gl_Position = projectionMatrix * mvPosition;`);
  };
  return m;
}

function createForest(quality) {
  const hi = quality === 'high';
  const low = quality === 'low';
  const mat = treeMaterial();
  const pines = [];
  const cottons = [];
  // Pines in the forest patches.
  const maxPines = hi ? 3200 : low ? 1200 : 2000;
  for (let i = 0; i < 60000 && pines.length < maxPines; i++) {
    const x = r(-640, 640);
    const z = r(-640, 640);
    const f = forestMask(x, z);
    if (f < 0.15 || rand() > f) continue;
    if (riverDist(x, z) < RIVER_HALF + 4 || slopeAt(x, z) > 0.45 || roadDist(x, z) < 7 || inTown(x, z, 10)) continue;
    pines.push([x, z, r(0.65, 1.3)]);
    vegColliders.push({ x, z, r: 0.48 });
  }
  // Cottonwoods line the river.
  const maxCottons = hi ? 700 : low ? 280 : 450;
  for (let i = 0; i < 20000 && cottons.length < maxCottons; i++) {
    const z = r(-640, 640);
    const side = rand() < 0.5 ? -1 : 1;
    const x = arroyoCenter(z) + side * (RIVER_HALF + 4 + Math.pow(rand(), 1.6) * 34);
    if (inTown(x, z, 10) || mesaMask(x, z) > 0.05 || slopeAt(x, z) > 0.5 || roadDist(x, z) < 7) continue;
    cottons.push([x, z, r(0.7, 1.25)]);
    vegColliders.push({ x, z, r: 0.55 });
  }
  const group = new THREE.Group();
  const leafMats = { pine: treeMaterial(pineTex()), cotton: treeMaterial(leafTex()) };
  const depthMat = (mapMat) => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mapMat.map, alphaTest: 0.45 });
  const build = (geo, list, m, cast, depth) => {
    const mesh = new THREE.InstancedMesh(geo, m, list.length);
    list.forEach(([x, z, sc], i) => {
      _q.setFromAxisAngle(_up, ((x * 7.13 + z * 3.7) % 6.283));
      _m.compose(_p.set(x, heightAt(x, z) - 0.2, z), _q, _s.set(sc, sc * (0.9 + ((x * 13.1) % 0.2)), sc));
      mesh.setMatrixAt(i, _m);
    });
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    if (depth) mesh.customDepthMaterial = depth;
    return mesh;
  };
  const nearD = hi ? 230 : low ? 115 : 170;
  const farD = hi ? 950 : low ? 500 : 750;
  const nearCell = low ? 180 : 150;
  const farCell = low ? 160 : 110;
  const leafShadow = !low;
  const pineDepth = leafShadow ? depthMat(leafMats.pine) : null;
  const cottonDepth = leafShadow ? depthMat(leafMats.cotton) : null;
  [11, 23, 37].forEach((seed, vi) => {
    const t = makePine(seed);
    const list = pines.filter((_, i) => i % 3 === vi);
    group.add(chunkify(build(t.trunk, list, mat, !low), nearCell, nearD));
    group.add(chunkify(build(t.leaves, list, leafMats.pine, leafShadow, pineDepth), nearCell, nearD));
  });
  group.add(chunkify(build(makePineFar(), pines, mat, false), farCell, farD, nearD));
  [5, 9].forEach((seed, vi) => {
    const t = makeCottonwood(seed);
    const list = cottons.filter((_, i) => i % 2 === vi);
    group.add(chunkify(build(t.trunk, list, mat, !low), nearCell, nearD));
    group.add(chunkify(build(t.leaves, list, leafMats.cotton, leafShadow, cottonDepth), nearCell, nearD));
  });
  group.add(chunkify(build(makeCottonwoodFar(), cottons, mat, false), farCell, farD, nearD));
  return group;
}

// ---------------------------------------------------------------- dust in the light
function createDust(count = 1400) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = r(-30, 30);
    pos[i * 3 + 1] = r(0, 12);
    pos[i * 3 + 2] = r(-30, 30);
    seed[i] = rand();
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const uniforms = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 0.7, 0.4) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCam;
      uniform vec3 uSun;
      attribute float seed;
      varying float vA;
      void main() {
        vec3 p = position;
        p.x += uTime * (0.6 + seed * 0.5) + sin(uTime * 0.7 + seed * 30.0) * 0.6;
        p.y += sin(uTime * 0.5 + seed * 12.0) * 0.5;
        p.z += uTime * 0.25 + cos(uTime * 0.6 + seed * 20.0) * 0.6;
        // Wrap a 60m box around the camera.
        vec3 rel = mod(p - uCam + 30.0, 60.0) - 30.0;
        rel.y = mod(p.y - uCam.y + 4.0, 14.0) - 4.0;
        vec3 wp = uCam + rel;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = (0.4 + seed * 0.8) * 90.0 / max(d, 0.5);
        vec3 viewDir = normalize(wp - uCam);
        float forward = pow(max(dot(viewDir, uSun), 0.0), 6.0); // glows when backlit
        vA = (0.05 + forward * 0.9) * smoothstep(0.5, 3.0, d) * (1.0 - smoothstep(18.0, 30.0, d));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunColor;
      varying float vA;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, r);
        gl_FragColor = vec4(uSunColor * a * vA, 1.0);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return { mesh: pts, uniforms };
}

// ---------------------------------------------------------------- chunking
// Splits one big InstancedMesh into spatial cells so the GPU only draws cells
// that are on screen and within range.
const chunks = [];
function chunkify(mesh, cell, maxDist, minDist = 0) {
  const group = new THREE.Group();
  const buckets = new Map();
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    const cx = Math.floor(m.elements[12] / cell);
    const cz = Math.floor(m.elements[14] / cell);
    const key = cx + ',' + cz;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { x: (cx + 0.5) * cell, z: (cz + 0.5) * cell, items: [] }));
    b.items.push(i);
  }
  for (const b of buckets.values()) {
    const im = new THREE.InstancedMesh(mesh.geometry, mesh.material, b.items.length);
    b.items.forEach((src, j) => {
      mesh.getMatrixAt(src, m);
      im.setMatrixAt(j, m);
      if (mesh.instanceColor) {
        mesh.getColorAt(src, c);
        im.setColorAt(j, c);
      }
    });
    im.castShadow = mesh.castShadow;
    im.receiveShadow = mesh.receiveShadow;
    if (mesh.customDepthMaterial) im.customDepthMaterial = mesh.customDepthMaterial;
    im.computeBoundingSphere();
    im.geometry.boundingSphere || im.geometry.computeBoundingSphere();
    im.userData.cx = b.x;
    im.userData.cz = b.z;
    im.userData.maxDist = maxDist + cell * 0.71;
    im.userData.minDist = minDist; // far stand-ins only take over beyond this (no close-range overlap)
    chunks.push(im);
    group.add(im);
  }
  return group;
}

function chunkGroup(group, cell, maxDist, minDist = 0) {
  const out = new THREE.Group();
  for (const child of [...group.children]) out.add(chunkify(child, cell, maxDist, minDist));
  return out;
}

function createFarms(quality) {
  const group = new THREE.Group();
  const low = quality === 'low';
  const woodParts = [];
  const roofParts = [];
  const soilParts = [];
  const cropTransforms = [];

  for (const fm of FARMS) {
    const hw = fm.w * 0.5;
    const hd = fm.d * 0.5;
    // Perimeter split-rail fence (leave south-center 4.5m gate open).
    for (let x = -hw; x <= hw; x += 2.6) {
      for (const sz of [-hd, hd]) {
        if (sz === hd && Math.abs(x) < 2.2) continue;
        const px = fm.x + x;
        const pz = fm.z + sz;
        const py = heightAt(px, pz);
        woodParts.push(new THREE.BoxGeometry(0.14, 1.15, 0.14).translate(px, py + 0.55, pz));
        if (x + 2.6 <= hw && !(sz === hd && Math.abs(x + 1.3) < 2.2)) {
          const py2 = heightAt(px + 1.3, pz);
          woodParts.push(new THREE.BoxGeometry(2.6, 0.09, 0.07).translate(px + 1.3, py2 + 0.48, pz));
          woodParts.push(new THREE.BoxGeometry(2.6, 0.09, 0.07).translate(px + 1.3, py2 + 0.92, pz));
        }
      }
    }
    for (let z = -hd + 2.6; z < hd; z += 2.6) {
      for (const sx of [-hw, hw]) {
        const px = fm.x + sx;
        const pz = fm.z + z;
        const py = heightAt(px, pz);
        woodParts.push(new THREE.BoxGeometry(0.14, 1.15, 0.14).translate(px, py + 0.55, pz));
        const py2 = heightAt(px, pz + 1.3);
        woodParts.push(new THREE.BoxGeometry(0.07, 0.09, 2.6).translate(px, py2 + 0.48, pz + 1.3));
        woodParts.push(new THREE.BoxGeometry(0.07, 0.09, 2.6).translate(px, py2 + 0.92, pz + 1.3));
      }
    }
    // Fence colliders (leave gate gap on +Z side).
    for (const [cx, cz, r] of [
      ...Array.from({ length: Math.ceil(fm.w / 2.2) }, (_, i) => [fm.x - hw + i * 2.2, fm.z - hd, 0.55]),
      ...Array.from({ length: Math.ceil(fm.w / 2.2) }, (_, i) => [fm.x - hw + i * 2.2, fm.z + hd, 0.55]).filter(([x]) => Math.abs(x - fm.x) >= 2.1),
      ...Array.from({ length: Math.ceil(fm.d / 2.2) }, (_, i) => [fm.x - hw, fm.z - hd + i * 2.2, 0.55]),
      ...Array.from({ length: Math.ceil(fm.d / 2.2) }, (_, i) => [fm.x + hw, fm.z - hd + i * 2.2, 0.55]),
    ]) vegColliders.push({ x: cx, z: cz, r });

    // Small wooden farm barn/shed on the north-west corner.
    const bx = fm.x - hw + 3.2;
    const bz = fm.z - hd + 3.0;
    const by = heightAt(bx, bz);
    woodParts.push(new THREE.BoxGeometry(4.4, 2.9, 3.6).translate(bx, by + 1.45, bz));
    roofParts.push(new THREE.BoxGeometry(4.9, 0.22, 4.1).rotateZ(0.18).translate(bx, by + 3.05, bz));
    vegColliders.push({ x: bx, z: bz, r: 2.5 });

    // Tilled soil rows and crop stalks inside the plot.
    const step = low ? 2.2 : 1.5;
    for (let rz = -hd + 6.5; rz <= hd - 2.8; rz += 2.2) {
      const sy = heightAt(fm.x + 1.5, fm.z + rz);
      soilParts.push(new THREE.BoxGeometry(fm.w - 6.5, 0.14, 0.85).translate(fm.x + 1.5, sy + 0.05, fm.z + rz));
      for (let rx = -hw + 5.2; rx <= hw - 2.4; rx += step) {
        const px = fm.x + rx + (rand() - 0.5) * 0.25;
        const pz = fm.z + rz + (rand() - 0.5) * 0.2;
        cropTransforms.push({ x: px, y: heightAt(px, pz), z: pz, s: r(0.75, 1.25), rot: rand() * 6.28 });
      }
    }
  }

  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b533b, roughness: 0.92 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x48382c, roughness: 0.9 });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x3b2c1e, roughness: 0.98 });
  if (woodParts.length) {
    const m = new THREE.Mesh(mergeGeometries(woodParts), woodMat);
    m.castShadow = !low; m.receiveShadow = true; group.add(m);
  }
  if (roofParts.length) {
    const m = new THREE.Mesh(mergeGeometries(roofParts), roofMat);
    m.castShadow = !low; m.receiveShadow = true; group.add(m);
  }
  if (soilParts.length) {
    const m = new THREE.Mesh(mergeGeometries(soilParts), soilMat);
    m.receiveShadow = true; group.add(m);
  }
  if (cropTransforms.length) {
    const stalk = mergeGeometries([
      new THREE.CylinderGeometry(0.03, 0.05, 1.25, 5).translate(0, 0.62, 0),
      new THREE.ConeGeometry(0.14, 0.45, 5).translate(0, 1.22, 0),
    ]);
    const cropMat = new THREE.MeshStandardMaterial({ color: 0x6f8f34, roughness: 0.85 });
    cropMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, windU);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime, uWind;`)
        .replace('#include <project_vertex>', `vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
float h = max(0.0, position.y);
wp.x += sin(uTime * 1.9 + wp.z * 0.4) * h * h * 0.035 * uWind;
vec4 mvPosition = viewMatrix * wp;
gl_Position = projectionMatrix * mvPosition;`);
    };
    const im = new THREE.InstancedMesh(stalk, cropMat, cropTransforms.length);
    const col = new THREE.Color();
    cropTransforms.forEach((c, i) => {
      _q.setFromAxisAngle(_up, c.rot);
      _m.compose(_p.set(c.x, c.y, c.z), _q, _s.set(c.s, c.s, c.s));
      im.setMatrixAt(i, _m);
      col.setRGB(0.38 + rand() * 0.18, 0.52 + rand() * 0.14, 0.15 + rand() * 0.08);
      im.setColorAt(i, col);
    });
    im.receiveShadow = true;
    group.add(im);
  }
  return group;
}

export function createVegetation(scene, quality = 'high') {
  vegColliders = [];
  const hi = quality === 'high';
  const low = quality === 'low';
  const grass = createGrass(hi ? 42000 : low ? 12000 : 24000);
  scene.add(chunkify(grass.mesh, low ? 90 : 60, hi ? 190 : low ? 90 : 140));
  // Small props skip shadow casting on low/med presets (big saving on integrated GPUs).
  const noShadow = (g) => { g.traverse((o) => (o.castShadow = false)); return g; };
  scene.add(chunkGroup(noShadow(createRocks()), low ? 200 : 150, hi ? 550 : low ? 220 : 360));
  scene.add(chunkGroup(noShadow(createShrubs(hi ? 2200 : low ? 900 : 1600)), low ? 160 : 120, hi ? 340 : low ? 160 : 260));
  scene.add(chunkGroup(low ? noShadow(createCacti()) : createCacti(), low ? 320 : 260, hi ? 900 : low ? 360 : 650));
  scene.add(chunkGroup(low ? noShadow(createDeadTrees()) : createDeadTrees(), low ? 320 : 260, hi ? 900 : low ? 360 : 650));
  scene.add(createForest(quality));
  scene.add(createFarms(quality));
  // Vegetation never moves: skip its per-frame matrix updates.
  for (const c of scene.children) {
    if (c.isGroup && !c.userData.dynamic) {
      c.updateMatrixWorld(true);
      c.traverse((o) => { o.matrixAutoUpdate = false; });
      c.matrixWorldAutoUpdate = false;
    }
  }
  const dust = createDust(hi ? 1400 : low ? 600 : 1000);
  scene.add(dust.mesh);

  return {
    colliders: vegColliders,
    update(time, riderPos, horsePos, camPos, sunDir, sunColor) {
      for (const c of chunks) {
        const dx = c.userData.cx - camPos.x;
        const dz = c.userData.cz - camPos.z;
        const d2 = dx * dx + dz * dz;
        c.visible = d2 < c.userData.maxDist * c.userData.maxDist && d2 >= c.userData.minDist * c.userData.minDist;
      }
      windU.uTime.value = time;
      grass.uniforms.uTime.value = time;
      grass.uniforms.uPush.value.copy(riderPos);
      grass.uniforms.uPush2.value.copy(horsePos);
      dust.uniforms.uTime.value = time;
      dust.uniforms.uCam.value.copy(camPos);
      dust.uniforms.uSun.value.copy(sunDir);
      dust.uniforms.uSunColor.value.copy(sunColor);
    },
  };
}
