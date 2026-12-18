import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, SETTLEMENTS, riverDist, RIVER_HALF, FARMS } from './terrain.js';
import { ROADS, BRIDGES, bridgeHeight } from './roads.js';
import { GLSL_NOISE } from './noise.js';
import { buildRider } from './characters.js';
import { buildSculptedHorse } from './horse.js';

// Dustwater: a one-street frontier town. Geometry is merged per material so the
// whole town costs a handful of draw calls.

function woodMaterial(color, plankWidth = 0.22) {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.88 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWN;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vWN = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWN;\n${GLSL_NOISE}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 an = abs(vWN);
         // Boards run vertically on walls, along X on flat surfaces.
         float across = an.y > 0.7 ? vWPos.z : (an.x > an.z ? vWPos.z : vWPos.x);
         float along = an.y > 0.7 ? vWPos.x : vWPos.y;
         float pc = across / ${plankWidth.toFixed(3)};
         // Fade plank detail once a plank is smaller than a few pixels (stops shimmering).
         float fw = fwidth(pc);
         float detail = 1.0 - smoothstep(0.12, 0.45, fw);
         float id = floor(pc);
         float f = fract(pc);
         float gw = 0.04 + fw;
         float gap = mix(0.9, smoothstep(0.0, gw, f) * smoothstep(1.0, 1.0 - gw, f), detail);
         float tone = mix(0.9, 0.74 + 0.32 * lsHash(vec2(id, 3.7)), detail);
         float grain = lsNoise(vec2(id * 7.0 + f * 3.0, along * 0.8)) * 0.18 * detail;
         float weather = lsFbm(vWPos.xz * 0.25 + vWPos.y * 0.15);
         diffuseColor.rgb *= tone * (0.86 + grain) * mix(0.5, 1.0, gap) * (0.88 + weather * 0.24);
         float wdH = (gap * 0.6 + grain) * detail;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         normal = lsBump(-vViewPosition, normal, wdH, 0.12 * (1.0 - smoothstep(10.0, 60.0, length(vViewPosition))));`
      );
  };
  return mat;
}

const V3 = (x, z) => new THREE.Vector3(x, 0, z);

// Merge a group's direct mesh children (except `keep`) into one mesh per material.
function mergeStatic(node, keep) {
  const buckets = new Map();
  for (const c of [...node.children]) {
    if (!c.isMesh || c === keep) continue;
    c.updateMatrix();
    let g = c.geometry.clone().applyMatrix4(c.matrix);
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.index) g = g.toNonIndexed();
    if (!buckets.has(c.material)) buckets.set(c.material, []);
    buckets.get(c.material).push(g);
    node.remove(c);
  }
  for (const [mat, list] of buckets) {
    const m = new THREE.Mesh(mergeGeometries(list), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    node.add(m);
  }
}

// Paint one sign into a canvas region (used to build a single atlas for every sign in the valley).
function paintSign(g, x0, y0, w, h, text, bg = '#2c1f14', fg = '#e9d9b6') {
  g.save();
  g.translate(x0, y0);
  g.beginPath();
  g.rect(0, 0, w, h);
  g.clip();
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < w / 2; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.15})`;
    g.fillRect(Math.random() * w, Math.random() * h, Math.random() * 30, 2 + Math.random() * 3);
  }
  g.fillStyle = fg;
  let size = Math.floor(h * 0.62);
  g.font = `bold ${size}px Georgia, serif`;
  while (g.measureText(text).width > w - 48 && size > 16) {
    size -= 2;
    g.font = `bold ${size}px Georgia, serif`;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 3);
  g.strokeStyle = fg;
  g.lineWidth = 5;
  g.strokeRect(8, 8, w - 16, h - 16);
  g.restore();
}

function signTexture(text, aspect = 4, bg = '#2c1f14', fg = '#e9d9b6') {
  const h = 128;
  const w = Math.round(h * aspect);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  // Faded, chipped paint.
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.15})`;
    g.fillRect(Math.random() * w, Math.random() * h, Math.random() * 30, 2 + Math.random() * 3);
  }
  g.fillStyle = fg;
  let size = Math.floor(h * 0.62);
  g.font = `bold ${size}px Georgia, serif`;
  // Shrink to fit inside the border.
  while (g.measureText(text).width > w - 60 && size > 20) {
    size -= 2;
    g.font = `bold ${size}px Georgia, serif`;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 4);
  g.strokeStyle = fg;
  g.lineWidth = 6;
  g.strokeRect(10, 10, w - 20, h - 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function posterTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 360;
  const g = c.getContext('2d');
  g.fillStyle = '#3b2a1c';
  g.fillRect(0, 0, 512, 360);
  const posters = [[30, 30], [190, 20], [350, 40], [60, 190], [250, 185]];
  for (const [x, y] of posters) {
    g.save();
    g.translate(x + 60, y + 75);
    g.rotate((Math.random() - 0.5) * 0.12);
    g.fillStyle = '#d9c7a0';
    g.fillRect(-60, -75, 120, 150);
    g.fillStyle = '#3a2a1a';
    g.font = 'bold 22px Georgia, serif';
    g.textAlign = 'center';
    g.fillText('WANTED', 0, -48);
    g.fillStyle = '#6b5a44';
    g.fillRect(-35, -38, 70, 60);
    g.fillStyle = '#3a2a1a';
    g.font = '13px Georgia, serif';
    g.fillText('DEAD OR ALIVE', 0, 42);
    g.font = 'bold 15px Georgia, serif';
    g.fillText(`$${50 + Math.floor(Math.random() * 20) * 10}`, 0, 62);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createTown(scene, quality = 'high') {
  const parts = { wall: [], paint: [], trim: [], roof: [], dark: [], glass: [] };
  const colliders = [];
  const fronts = {};
  const faces = {};
  const signs = [];
  const stations = [];
  const box = (bucket, w, h, d, m) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.applyMatrix4(m);
    g.deleteAttribute('uv');
    parts[bucket].push(g);
  };
  const pushGeo = (bucket, g, m) => {
    g.applyMatrix4(m);
    g.deleteAttribute('uv');
    parts[bucket].push(g);
  };
  const M = (x, y, z, ry = 0, rx = 0, rz = 0) =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));

  // Each building is laid out facing +Z in local space, then rotated to face the street.
  // Styles: 'falsefront' (default), 'gable', 'hipped', 'lshape', 'church', 'adobe'.
  function building({ x, z, face, W, D, H, F = 2, name, two = false, paint = false, style = 'falsefront', jail = false, porch = true }) {
    const wallB = paint ? 'paint' : 'wall';
    const base = new THREE.Matrix4().compose(
      new THREE.Vector3(x, heightAt(x, z), z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face),
      new THREE.Vector3(1, 1, 1)
    );
    const L = (lx, ly, lz, ry = 0, rx = 0, rz = 0) => base.clone().multiply(M(lx, ly, lz, ry, rx, rz));
    if (name) {
      fronts[name] = new THREE.Vector3(0, 0, 2.3).applyMatrix4(base);
      faces[name] = face;
    }
    // Footprint of the walls (porch stays walkable) for collision.
    const pts = [[-W / 2, -D], [W / 2, -D], [-W / 2, 0.2], [W / 2, 0.2]].map(([lx, lz]) => new THREE.Vector3(lx, 0, lz).applyMatrix4(base));
    colliders.push({
      minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)),
      minZ: Math.min(...pts.map((p) => p.z)), maxZ: Math.max(...pts.map((p) => p.z)),
    });
    box(wallB, W, H, D, L(0, H / 2, -D / 2));

    if (style === 'lshape') {
      const wingW = W * 0.52;
      const wingD = D * 0.65;
      box(wallB, wingW, H * 0.85, wingD, L(W * 0.5 + wingW * 0.45, (H * 0.85) / 2, -D * 0.65));
      box('roof', wingW + 0.5, 0.16, wingD + 0.5, L(W * 0.5 + wingW * 0.45, H * 0.85 + 0.2, -D * 0.65, 0, 0.08));
      const wPts = [
        [W * 0.5 + wingW * 0.45 - wingW / 2, -D * 0.65 - wingD / 2],
        [W * 0.5 + wingW * 0.45 + wingW / 2, -D * 0.65 - wingD / 2],
        [W * 0.5 + wingW * 0.45 - wingW / 2, -D * 0.65 + wingD / 2],
        [W * 0.5 + wingW * 0.45 + wingW / 2, -D * 0.65 + wingD / 2],
      ].map(([lx, lz]) => new THREE.Vector3(lx, 0, lz).applyMatrix4(base));
      colliders.push({
        minX: Math.min(...wPts.map((p) => p.x)), maxX: Math.max(...wPts.map((p) => p.x)),
        minZ: Math.min(...wPts.map((p) => p.z)), maxZ: Math.max(...wPts.map((p) => p.z)),
      });
    }

    if (style === 'gable' || style === 'church') {
      // Pitched A-frame roof + chimney.
      const roofH = style === 'church' ? 2.6 : 1.7;
      const slopeLen = Math.hypot(W * 0.54, roofH);
      const ang = Math.atan2(roofH, W * 0.5);
      box('roof', slopeLen, 0.16, D + 0.6, L(-W * 0.27, H + roofH * 0.48, -D / 2, 0, 0, ang));
      box('roof', slopeLen, 0.16, D + 0.6, L(W * 0.27, H + roofH * 0.48, -D / 2, 0, 0, -ang));
      // Gable end triangles approximated cleanly with stepped pediment.
      box(wallB, W * 0.72, roofH * 0.5, 0.24, L(0, H + roofH * 0.25, -0.05));
      box(wallB, W * 0.36, roofH * 0.45, 0.24, L(0, H + roofH * 0.65, -0.05));
      box('trim', 0.65, 1.8, 0.65, L(W * 0.28, H + roofH * 0.85, -D * 0.65)); // chimney
      if (style === 'church') {
        box(wallB, 2.0, 3.6, 2.0, L(0, H + roofH + 1.4, -1.6));
        const spire = new THREE.ConeGeometry(1.45, 3.2, 4);
        spire.rotateY(Math.PI / 4);
        pushGeo('roof', spire, L(0, H + roofH + 4.8, -1.6));
      }
    } else if (style === 'hipped') {
      const hip = new THREE.ConeGeometry(Math.max(W, D) * 0.76, 2.2, 4);
      hip.rotateY(Math.PI / 4);
      hip.scale(W / Math.max(W, D), 1, D / Math.max(W, D));
      pushGeo('roof', hip, L(0, H + 1.05, -D / 2));
    } else if (style === 'adobe') {
      // Stepped adobe parapet & projecting vigas (roof beams).
      box(wallB, W + 0.2, 0.7, 0.35, L(0, H + 0.35, -0.15));
      box(wallB, W * 0.6, 0.55, 0.35, L(0, H + 0.95, -0.15));
      box('roof', W - 0.3, 0.14, D - 0.3, L(0, H - 0.1, -D / 2));
      for (let i = -2; i <= 2; i++) {
        box('trim', 0.16, 0.16, 0.8, L(i * (W * 0.18), H - 0.35, 0.22));
      }
    } else {
      box(wallB, W + 0.3, H + F, 0.2, L(0, (H + F) / 2, 0.08)); // false front
      box('trim', W + 0.6, 0.18, 0.35, L(0, H + F, 0.1)); // cornice
      box('roof', W + 0.4, 0.14, D + 0.4, L(0, H + 0.35, -D / 2, 0, 0.08));
    }

    if (porch) {
      box('trim', W, 0.22, 2.6, L(0, 0.11, 1.3));
      box('roof', W + 0.2, 0.1, 2.9, L(0, 3.05, 1.4, 0, -0.12));
      const posts = Math.max(2, Math.round(W / 3.5) + 1);
      for (let i = 0; i < posts; i++) {
        const px = -W / 2 + 0.2 + (i * (W - 0.4)) / (posts - 1);
        box('trim', 0.16, 2.95, 0.16, L(px, 1.55, 2.6));
      }
      box('trim', W, 0.08, 0.08, L(0, 0.95, 2.6)); // rail
    }
    // Door and windows.
    box('dark', 1.3, 2.3, 0.1, L(0, 1.37, 0.2));
    for (const s of [-1, 1]) {
      box('glass', 1.1, 1.3, 0.08, L(s * W * 0.3, 1.6, 0.2));
      box('trim', 1.3, 0.1, 0.14, L(s * W * 0.3, 2.3, 0.22));
      box('trim', 1.3, 0.1, 0.14, L(s * W * 0.3, 0.9, 0.22));
      if (jail) {
        for (const bx of [-0.3, 0, 0.3]) box('dark', 0.05, 1.3, 0.12, L(s * W * 0.3 + bx, 1.6, 0.22));
      }
      if (two) {
        box('glass', 1.0, 1.2, 0.08, L(s * W * 0.25, H - 1.3, 0.2));
        box('trim', 1.2, 0.1, 0.14, L(s * W * 0.25, H - 0.65, 0.22));
      }
    }
    if (two) box('trim', W, 0.12, 1.2, L(0, 3.4, 0.6)); // balcony
    if (name) {
      const sw = Math.min(W - 0.6, name.length * 0.55 + 1.2);
      const signY = style === 'falsefront' || style === 'lshape' ? H + F * 0.5 : H + 0.4;
      signs.push({ name, sw, matrix: L(0, signY, 0.22) });
    }
  }

  const E = Math.PI / 2; // west-side buildings turn to face +X, towards the street
  const W = -Math.PI / 2; // east-side buildings face -X
  const S = 0; // faces +Z
  const N = Math.PI; // faces -Z
  // ---- Main Street, south to north (the original block sits around the Sheriff's office).
  building({ x: -12, z: -38, face: E, W: 10, D: 12, H: 5.5, name: 'GENERAL STORE', style: 'hipped' });
  building({ x: -12, z: -18, face: E, W: 13, D: 14, H: 7.2, F: 1.6, name: 'SALOON', two: true, style: 'lshape' });
  building({ x: -12, z: 2, face: E, W: 8, D: 10, H: 5, name: 'BANK', style: 'hipped', paint: true });
  building({ x: -12, z: 20, face: E, W: 11, D: 12, H: 7.6, F: 1.4, name: 'HOTEL', two: true, style: 'lshape' });
  building({ x: 12, z: -34, face: W, W: 9, D: 10, H: 5, name: 'SHERIFF', jail: true });
  stations.push({ town: 'Dustwater', label: 'Dustwater Sheriff HQ', hq: true, pos: new THREE.Vector3(10, heightAt(10, -34), -34) });
  building({ x: 12, z: -14, face: W, W: 13, D: 14, H: 5.6, name: 'LIVERY STABLE', style: 'gable' });
  building({ x: 12, z: 6, face: W, W: 7, D: 9, H: 4.6, name: 'UNDERTAKER', style: 'gable' });
  building({ x: 12, z: 24, face: W, W: 9, D: 11, H: 5, name: 'BLACKSMITH', style: 'gable' });
  // Residential houses & church on the outskirts of Dustwater (non-boxy varied angles/styles).
  building({ x: -34, z: -28, face: E + 0.15, W: 7.5, D: 8, H: 4.2, style: 'gable', paint: true });
  building({ x: -38, z: 4, face: S - 0.12, W: 8, D: 9, H: 4.5, style: 'gable' });
  building({ x: 35, z: -24, face: W - 0.18, W: 8, D: 8.5, H: 4.2, style: 'gable', paint: true });
  building({ x: 38, z: 12, face: W + 0.1, W: 9, D: 13, H: 5.4, style: 'church', paint: true, name: 'CHAPEL' });
  [
    [-12, -58, 9, 5.2, 'BARBER'], [-12, -77, 11, 6.8, 'BOARDING HOUSE', true], [-12, -97, 8, 5, 'ASSAY OFFICE'],
    [12, -54, 10, 5.4, 'JAIL'], [12, -74, 9, 5, 'DOCTOR'], [12, -95, 12, 6, 'FEED & SEED'],
    [-12, 80, 10, 5.4, 'GUNSMITH'], [-12, 100, 12, 7, 'CANTINA', true], [-12, 118, 8, 5, 'BATHS'],
    [12, 78, 9, 5.2, 'TELEGRAPH'], [12, 97, 11, 6.4, 'NEWSPAPER'], [12, 116, 9, 5, 'SADDLERY'],
  ].forEach(([x, z, w, h, name, two]) => building({ x, z, face: x < 0 ? E : W, W: w, D: 10 + (w % 3), H: h, name, two }));
  // ---- Cross Street (east-west at z = 50), both sides.
  [
    [-28, 'POST OFFICE', 9, 5.2], [-46, 'DRY GOODS', 11, 5.6], [-66, 'TAILOR', 8, 5], [-86, 'LAND OFFICE', 10, 6.2, true], [-106, 'BUTCHER', 8, 4.8],
    [28, 'COURTHOUSE', 13, 7.4, true, true], [48, 'BAKERY', 8, 4.8], [66, 'DENTIST', 8, 5.2], [86, 'MERCANTILE', 12, 6], [106, 'WAGON WORKS', 11, 5.2],
  ].forEach(([x, name, w, h, two, paint], i) => {
    const south = i % 2 === 0;
    building({ x, z: south ? 37 : 63, face: south ? S : N, W: w, D: 10, H: h, name, two, paint });
    // The opposite side of the street gets a plainer building.
    building({ x: x + 6, z: south ? 63 : 37, face: south ? N : S, W: w - 1, D: 9, H: h - 0.6, name: ['HARDWARE', 'LAUNDRY', 'BOOTS', 'CHANDLER', 'COOPER', 'PHOTOGRAPHER', 'MILLINER', 'HOTEL ANNEX', 'BANK ANNEX', 'STORAGE'][i] });
  });

  // ---- Town Hall at the south end of Main Street: two storeys, clock cupola, flagpole.
  {
    const cz = -124;
    const y = heightAt(0, cz);
    building({ x: 0, z: cz, face: S, W: 17, D: 14, H: 8.6, F: 1.2, name: 'TOWN HALL', two: true, paint: true });
    // Clock cupola on the roof.
    box('paint', 3.4, 2.6, 3.4, M(0, y + 11.6, cz - 5));
    const cap = new THREE.ConeGeometry(2.7, 2.2, 4);
    cap.rotateY(Math.PI / 4);
    cap.translate(0, y + 14.0, cz - 5);
    cap.deleteAttribute('uv');
    parts.roof.push(cap);
    const face = new THREE.CylinderGeometry(0.9, 0.9, 0.08, 24);
    face.rotateX(Math.PI / 2);
    face.translate(0, y + 11.7, cz - 3.25);
    face.deleteAttribute('uv');
    parts.glass.push(face);
    // Columns across the porch.
    for (const px of [-6, -2, 2, 6]) box('paint', 0.35, 3.0, 0.35, M(px, y + 1.6, cz + 2.4));
    // Flagpole with a flag.
    box('trim', 0.12, 11, 0.12, M(7.5, y + 5.5, cz + 4));
    box('dark', 0.02, 1.0, 1.6, M(7.5, y + 10.3, cz + 4.85));
  }

  // ---- Copper Pass: a mining camp on one north-south street + Marshal station & cabins.
  {
    const st = SETTLEMENTS[0];
    const names = [['MINERS SALOON', 12, 7, true, 'lshape'], ['ASSAY & SUPPLY', 10, 5.4, false, 'gable'], ['COMPANY STORE', 11, 5.6, false, 'falsefront'], ['BUNKHOUSE', 13, 5, false, 'gable']];
    const names2 = [['MARSHAL', 9, 5.0, false, 'falsefront', true], ['SMELTER OFFICE', 9, 5.2, false, 'gable'], ['MINE CLAIMS', 8, 5, false, 'falsefront'], ['POWDER SHED', 7, 4.2, false, 'gable']];
    [-28, -10, 8, 26].forEach((dz, i) => {
      const [n1, w1, h1, two, st1] = names[i];
      const [n2, w2, h2, , st2, jail] = names2[i];
      building({ x: st.x - 11, z: st.z + dz, face: E, W: w1, D: 10, H: h1, name: n1, two, style: st1 });
      building({ x: st.x + 11, z: st.z + dz, face: W, W: w2, D: 9, H: h2, name: n2, style: st2, jail: !!jail });
    });
    stations.push({ town: 'Copper Pass', label: 'Copper Pass Marshal', pos: new THREE.Vector3(st.x + 9, heightAt(st.x + 9, st.z - 28), st.z - 28) });
    building({ x: st.x - 28, z: st.z + 12, face: E + 0.25, W: 7, D: 7.5, H: 4.0, style: 'gable' });
    building({ x: st.x + 28, z: st.z - 6, face: W - 0.2, W: 7.5, D: 8, H: 4.1, style: 'gable', paint: true });
    // Mine entrance: timber frame into a dark hole, with ore carts on a short track.
    const mx = st.x;
    const mz = st.z - 52;
    const y = heightAt(mx, mz);
    box('dark', 4, 3.6, 2, M(mx, y + 1.8, mz));
    box('trim', 0.4, 4.2, 0.4, M(mx - 2.2, y + 2.1, mz + 1.1));
    box('trim', 0.4, 4.2, 0.4, M(mx + 2.2, y + 2.1, mz + 1.1));
    box('trim', 5.2, 0.45, 0.5, M(mx, y + 4.1, mz + 1.1));
    box('roof', 6, 0.2, 3, M(mx, y + 4.5, mz + 0.4, 0, 0.1));
    for (let i = 0; i < 9; i++) box('trim', 1.8, 0.08, 0.16, M(mx, y + 0.05, mz + 2 + i * 1.2)); // sleepers
    for (const sx of [-0.55, 0.55]) box('dark', 0.06, 0.08, 11, M(mx + sx, y + 0.12, mz + 6.8));
    for (const cz of [4.5, 8.5]) {
      box('dark', 1.3, 0.8, 1.7, M(mx, y + 0.75, mz + cz));
      box('roof', 1.1, 0.25, 1.5, M(mx, y + 1.2, mz + cz)); // ore heaped in the cart
    }
    colliders.push({ minX: mx - 2.4, maxX: mx + 2.4, minZ: mz - 1.2, maxZ: mz + 1.2 });
  }

  // ---- Hollow Rock: a ranch town on one east-west street + Marshal station & cottages.
  {
    const st = SETTLEMENTS[1];
    const south = [['HOLLOW ROCK SALOON', 13, 7.2, true, 'lshape'], ['RANCH SUPPLY', 11, 5.6, false, 'gable'], ['MARSHAL', 9, 5.2, false, 'falsefront', true], ['CATTLE BROKER', 10, 5.4, false, 'hipped'], ['FARRIER', 9, 4.8, false, 'gable']];
    const north = [['HOLLOW ROCK HOTEL', 12, 7.4, true, 'hipped'], ['GRAIN & FEED', 11, 5.2, false, 'gable'], ['DRY GOODS & NOTIONS', 12, 5.6, false, 'falsefront'], ['LIVERY', 12, 5.2, false, 'gable'], ['LAND & CATTLE CO', 10, 6, false, 'falsefront']];
    [-36, -18, 0, 18, 36].forEach((dx, i) => {
      const [n1, w1, h1, t1, s1, j1] = south[i];
      const [n2, w2, h2, t2, s2] = north[i];
      building({ x: st.x + dx, z: st.z - 11, face: 0, W: w1, D: 10, H: h1, name: n1, two: t1, style: s1, jail: !!j1 });
      building({ x: st.x + dx, z: st.z + 11, face: Math.PI, W: w2, D: 10, H: h2, name: n2, two: t2, style: s2 });
    });
    stations.push({ town: 'Hollow Rock', label: 'Hollow Rock Marshal', pos: new THREE.Vector3(st.x, heightAt(st.x, st.z - 9), st.z - 9) });
    building({ x: st.x - 16, z: st.z - 30, face: 0.15, W: 7.5, D: 8, H: 4.1, style: 'gable', paint: true });
    building({ x: st.x + 22, z: st.z + 30, face: Math.PI - 0.15, W: 8, D: 8.5, H: 4.3, style: 'gable' });
    // Water tower at the east end.
    const wx = st.x + 58;
    const wz = st.z + 4;
    const y = heightAt(wx, wz);
    for (const [lx, lz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) box('trim', 0.26, 8.5, 0.26, M(wx + lx, y + 4.25, wz + lz));
    const tank = new THREE.CylinderGeometry(2.4, 2.4, 3.4, 18);
    tank.translate(wx, y + 10.2, wz);
    tank.deleteAttribute('uv');
    parts.wall.push(tank);
    const lid = new THREE.ConeGeometry(2.7, 1.4, 18);
    lid.translate(wx, y + 12.6, wz);
    lid.deleteAttribute('uv');
    parts.roof.push(lid);
    colliders.push({ minX: wx - 2, maxX: wx + 2, minZ: wz - 2, maxZ: wz + 2 });
  }

  // ---- Redwood Crossing: timber & river trading town in the north-east.
  {
    const st = SETTLEMENTS[2];
    const south = [['REDWOOD TAVERN', 12, 6.8, true, 'lshape'], ['TIMBER CO', 11, 5.4, false, 'gable'], ['MARSHAL', 9, 5.0, false, 'falsefront', true]];
    const north = [['RIVER TRADING', 11, 5.6, false, 'hipped'], ['SAW & AXE', 10, 5.0, false, 'gable'], ['LODGE', 11, 6.4, true, 'gable']];
    [-22, 0, 22].forEach((dx, i) => {
      const [n1, w1, h1, t1, s1, j1] = south[i];
      const [n2, w2, h2, t2, s2] = north[i];
      building({ x: st.x + dx, z: st.z - 11, face: 0, W: w1, D: 10, H: h1, name: n1, two: t1, style: s1, jail: !!j1 });
      building({ x: st.x + dx, z: st.z + 11, face: Math.PI, W: w2, D: 10, H: h2, name: n2, two: t2, style: s2, paint: i === 2 });
    });
    stations.push({ town: 'Redwood Crossing', label: 'Redwood Marshal', pos: new THREE.Vector3(st.x + 22, heightAt(st.x + 22, st.z - 9), st.z - 9) });
    building({ x: st.x - 12, z: st.z + 28, face: Math.PI + 0.2, W: 7.5, D: 8, H: 4.1, style: 'gable' });
  }

  // ---- Mesa Wells: adobe canyon outpost in the south-west.
  {
    const st = SETTLEMENTS[3];
    const west = [['ADOBE CANTINA', 12, 6.2, false, 'adobe'], ['TRADING POST', 10, 5.2, false, 'adobe'], ['WELLS STABLE', 11, 5.0, false, 'gable']];
    const east = [['MARSHAL', 9, 5.0, false, 'adobe', true], ['MESA STORE', 10, 5.2, false, 'adobe'], ['CASA', 8.5, 4.4, false, 'adobe']];
    [-20, 0, 20].forEach((dz, i) => {
      const [n1, w1, h1, t1, s1] = west[i];
      const [n2, w2, h2, t2, s2, j2] = east[i];
      building({ x: st.x - 11, z: st.z + dz, face: E, W: w1, D: 10, H: h1, name: n1, two: t1, style: s1, paint: true });
      building({ x: st.x + 11, z: st.z + dz, face: W, W: w2, D: 9.5, H: h2, name: n2, two: t2, style: s2, paint: true, jail: !!j2 });
    });
    stations.push({ town: 'Mesa Wells', label: 'Mesa Wells Marshal', pos: new THREE.Vector3(st.x + 9, heightAt(st.x + 9, st.z - 20), st.z - 20) });
    building({ x: st.x - 27, z: st.z - 8, face: E - 0.15, W: 7.5, D: 8, H: 4.0, style: 'adobe', paint: true });
  }

  // ---- Bridges where roads cross rivers.
  for (const road of ROADS) {
    for (let i = 1; i < road.length - 1; i++) {
      const [x, z] = road[i];
      const [px, pz] = road[i - 1];
      if (!(riverDist(x, z) < 4 && riverDist(px, pz) >= 4)) continue;
      // Walk out both ways to the banks.
      let a = i;
      let b = i;
      while (a > 0 && riverDist(...road[a]) < RIVER_HALF + 7) a--;
      while (b < road.length - 1 && riverDist(...road[b]) < RIVER_HALF + 7) b++;
      const [ax, az] = road[a];
      const [bx, bz] = road[b];
      const cx = (ax + bx) / 2;
      const cz = (az + bz) / 2;
      const len = Math.hypot(bx - ax, bz - az) + 4;
      const dx = (bx - ax) / (len - 4);
      const dz = (bz - az) / (len - 4);
      const deckY = Math.max(heightAt(ax, az), heightAt(bx, bz)) + 0.35;
      const yaw = Math.atan2(dx, dz);
      BRIDGES.push({ x: cx, z: cz, dx, dz, half: len / 2, y: deckY });
      const base = new THREE.Matrix4().compose(new THREE.Vector3(cx, deckY, cz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
      const L = (lx, ly, lz) => base.clone().multiply(M(lx, ly, lz));
      box('trim', 5, 0.25, len, L(0, -0.12, 0)); // deck
      for (const sx of [-1.6, 1.6]) box('dark', 0.3, 0.45, len, L(sx, -0.45, 0)); // stringers
      const posts = Math.floor(len / 2.5);
      for (let k = 0; k <= posts; k++) {
        const lz = -len / 2 + (k * len) / posts;
        for (const sx of [-2.4, 2.4]) box('trim', 0.16, 1.1, 0.16, L(sx, 0.55, lz));
      }
      for (const sx of [-2.4, 2.4]) {
        box('trim', 0.1, 0.12, len, L(sx, 1.05, 0));
        box('trim', 0.08, 0.1, len, L(sx, 0.55, 0));
      }
      // Piers down into the river.
      for (const lz of [-len / 4, 0, len / 4]) {
        for (const sx of [-1.6, 1.6]) box('dark', 0.35, 4, 0.35, L(sx, -2.4, lz));
      }
    }
  }

  // ---- Water tower behind the east row.
  {
    const wx = 32;
    const wz = 88;
    const y = heightAt(wx, wz);
    for (const [lx, lz] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]]) {
      box('trim', 0.28, 9.5, 0.28, M(wx + lx, y + 4.75, wz + lz));
    }
    box('trim', 3.9, 0.15, 0.15, M(wx, y + 4.5, wz - 1.8));
    box('trim', 3.9, 0.15, 0.15, M(wx, y + 4.5, wz + 1.8));
    box('trim', 0.15, 0.15, 3.9, M(wx - 1.8, y + 4.5, wz));
    box('trim', 0.15, 0.15, 3.9, M(wx + 1.8, y + 4.5, wz));
    const tank = new THREE.CylinderGeometry(2.7, 2.7, 3.8, 20);
    tank.translate(wx, y + 11.4, wz);
    tank.deleteAttribute('uv');
    parts.wall.push(tank);
    const lid = new THREE.ConeGeometry(3.0, 1.6, 20);
    lid.translate(wx, y + 14.1, wz);
    lid.deleteAttribute('uv');
    parts.roof.push(lid);
    colliders.push({ minX: wx - 2.2, maxX: wx + 2.2, minZ: wz - 2.2, maxZ: wz + 2.2 });
  }

  // ---- Wagons parked along the streets.
  const wheels = [];
  for (const [wx, wz, ry] of [[-5.2, -48, 0], [5.4, 66, 0], [-40, 44.5, Math.PI / 2], [72, 55.5, Math.PI / 2]]) {
    const y = heightAt(wx, wz);
    const base = new THREE.Matrix4().compose(new THREE.Vector3(wx, y, wz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1));
    const L = (lx, ly, lz) => base.clone().multiply(M(lx, ly, lz));
    const wPts = [[-0.9, -1.75], [0.9, -1.75], [-0.9, 1.75], [0.9, 1.75]].map(([lx, lz]) => new THREE.Vector3(lx, 0, lz).applyMatrix4(base));
    colliders.push({
      minX: Math.min(...wPts.map((p) => p.x)), maxX: Math.max(...wPts.map((p) => p.x)),
      minZ: Math.min(...wPts.map((p) => p.z)), maxZ: Math.max(...wPts.map((p) => p.z)),
    });
    box('trim', 1.5, 0.12, 3.4, L(0, 0.95, 0));
    for (const sx of [-0.72, 0.72]) box('trim', 0.08, 0.5, 3.4, L(sx, 1.2, 0));
    for (const sz of [-1.68, 1.68]) box('trim', 1.5, 0.5, 0.08, L(0, 1.2, sz));
    box('trim', 0.1, 0.1, 2.4, L(0, 0.7, 2.8)); // tongue
    for (const [sx, sz, r] of [[-0.85, -1.1, 0.6], [0.85, -1.1, 0.6], [-0.85, 1.2, 0.45], [0.85, 1.2, 0.45]]) {
      const w = new THREE.TorusGeometry(r, 0.05, 6, 18);
      w.rotateY(Math.PI / 2);
      w.applyMatrix4(L(sx, r, sz));
      w.deleteAttribute('uv');
      wheels.push(w);
      for (let k = 0; k < 3; k++) {
        const sp = new THREE.BoxGeometry(0.04, r * 2, 0.04);
        sp.rotateX((k / 3) * Math.PI);
        sp.applyMatrix4(L(sx, r, sz));
        sp.deleteAttribute('uv');
        wheels.push(sp);
      }
    }
  }
  parts.dark.push(...wheels);

  // ---- Corral with rails, south-east of town.
  {
    const cx = 34;
    const cz = -66;
    const y = heightAt(cx, cz);
    for (let i = 0; i <= 8; i++) {
      for (const [px, pz] of [[cx - 10 + i * 2.5, cz - 8], [cx - 10 + i * 2.5, cz + 8]]) box('trim', 0.18, 1.6, 0.18, M(px, y + 0.8, pz));
    }
    for (let i = 0; i <= 6; i++) for (const px of [cx - 10, cx + 10]) box('trim', 0.18, 1.6, 0.18, M(px, y + 0.8, cz - 8 + i * 2.67));
    for (const ry of [0.55, 1.25]) {
      for (const pz of [cz - 8, cz + 8]) box('trim', 20, 0.12, 0.08, M(cx, y + ry, pz));
      for (const px of [cx - 10, cx + 10]) box('trim', 0.08, 0.12, 16, M(px, y + ry, cz));
    }
    // Corral fence colliders so player/horse cannot walk through rails.
    colliders.push({ minX: cx - 10.1, maxX: cx + 10.1, minZ: cz - 8.2, maxZ: cz - 7.8 });
    colliders.push({ minX: cx - 10.1, maxX: cx + 10.1, minZ: cz + 7.8, maxZ: cz + 8.2 });
    colliders.push({ minX: cx - 10.2, maxX: cx - 9.8, minZ: cz - 8.1, maxZ: cz + 8.1 });
    colliders.push({ minX: cx + 9.8, maxX: cx + 10.2, minZ: cz - 8.1, maxZ: cz + 8.1 });
  }

  // Barrels, troughs and hitching rails along the boardwalks.
  const barrel = [];
  for (const [bx, bz] of [[-6.4, -31], [-6.6, -30.2], [6.5, -27], [-6.5, 9], [6.6, 14], [6.3, 31], [-6.4, -64], [6.5, -82], [-6.5, 86], [6.4, 104], [-30, 43.6], [52, 56.4], [-80, 56.5], [90, 43.4]]) {
    const g = new THREE.CylinderGeometry(0.32, 0.29, 0.9, 12);
    g.translate(bx, heightAt(bx, bz) + 0.45, bz);
    g.deleteAttribute('uv');
    barrel.push(g);
    colliders.push({ minX: bx - 0.34, maxX: bx + 0.34, minZ: bz - 0.34, maxZ: bz + 0.34 });
  }
  for (const [hx, hz] of [[-5.5, -10], [5.5, -4], [-5.5, 12], [5.5, -60], [-5.5, 92], [5.5, 110]]) {
    const y = heightAt(hx, hz);
    box('trim', 0.14, 1.1, 0.14, M(hx, y + 0.55, hz - 1.3));
    box('trim', 0.14, 1.1, 0.14, M(hx, y + 0.55, hz + 1.3));
    box('trim', 0.1, 0.1, 2.8, M(hx, y + 1.05, hz));
    colliders.push({ minX: hx - 0.18, maxX: hx + 0.18, minZ: hz - 1.4, maxZ: hz + 1.4 });
  }
  box('trim', 0.7, 0.55, 2.2, M(5.6, heightAt(5.6, -8) + 0.28, -8)); // water trough
  colliders.push({ minX: 5.2, maxX: 6.0, minZ: -9.15, maxZ: -6.85 });
  parts.trim.push(...barrel);

  const mats = {
    wall: woodMaterial(0x8a7560),
    paint: woodMaterial(0xcdc4b0),
    trim: woodMaterial(0x6a5644, 0.14),
    roof: woodMaterial(0x4e4238, 0.3),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a1d14, roughness: 0.8 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0d0b0a, roughness: 0.08, metalness: 0.2, emissive: 0xff9a3c, emissiveIntensity: 0.15 }),
  };
  const group = new THREE.Group();
  for (const [k, list] of Object.entries(parts)) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g))), mats[k]);
    mesh.castShadow = k !== 'glass';
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Instanced street & porch lanterns across all 5 settlements (2 draw calls total).
  const lanternCoords = [
    [-6.6, -90], [6.6, -70], [-6.6, -42], [6.6, -18], [-6.6, 6], [6.6, 28], [-6.6, 72], [6.6, 98],
    [-42, 43.2], [-18, 56.8], [22, 43.2], [58, 56.8], [88, 43.2],
    [SETTLEMENTS[0].x - 6.0, SETTLEMENTS[0].z - 22], [SETTLEMENTS[0].x + 6.0, SETTLEMENTS[0].z + 8], [SETTLEMENTS[0].x - 6.0, SETTLEMENTS[0].z + 24],
    [SETTLEMENTS[1].x - 26, SETTLEMENTS[1].z - 5.2], [SETTLEMENTS[1].x + 4, SETTLEMENTS[1].z + 5.2], [SETTLEMENTS[1].x + 28, SETTLEMENTS[1].z - 5.2],
    [SETTLEMENTS[2].x - 16, SETTLEMENTS[2].z - 5.2], [SETTLEMENTS[2].x + 16, SETTLEMENTS[2].z + 5.2],
    [SETTLEMENTS[3].x - 6.0, SETTLEMENTS[3].z - 16], [SETTLEMENTS[3].x + 6.0, SETTLEMENTS[3].z + 14],
  ];
  const lanternMat = new THREE.MeshStandardMaterial({ color: 0xffe4b5, roughness: 0.2, emissive: 0xff9e3d, emissiveIntensity: 0.2 });
  const postGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.055, 0.075, 2.7, 6).translate(0, 1.35, 0),
    new THREE.BoxGeometry(0.45, 0.06, 0.06).translate(0.18, 2.65, 0),
    new THREE.CylinderGeometry(0.14, 0.1, 0.08, 6).translate(0.36, 2.52, 0),
  ]);
  const bulbGeo = new THREE.CylinderGeometry(0.085, 0.065, 0.22, 6).translate(0.36, 2.38, 0);
  const lanternPosts = new THREE.InstancedMesh(postGeo, mats.dark, lanternCoords.length);
  const lanternBulbs = new THREE.InstancedMesh(bulbGeo, lanternMat, lanternCoords.length);
  const _lm = new THREE.Matrix4();
  const _lq = new THREE.Quaternion();
  const _lp = new THREE.Vector3();
  const _ls = new THREE.Vector3(1, 1, 1);
  const _up = new THREE.Vector3(0, 1, 0);
  lanternCoords.forEach(([lx, lz], i) => {
    const yaw = lx < 0 || lz < 0 ? 0 : Math.PI;
    _lq.setFromAxisAngle(_up, yaw);
    _lm.compose(_lp.set(lx, heightAt(lx, lz), lz), _lq, _ls);
    lanternPosts.setMatrixAt(i, _lm);
    lanternBulbs.setMatrixAt(i, _lm);
  });
  lanternPosts.castShadow = quality !== 'low';
  lanternPosts.receiveShadow = true;
  group.add(lanternPosts, lanternBulbs);
  // Pack every sign into one atlas and one mesh.
  {
    const AW = 2048;
    const SH = 96;
    const rows = [];
    let x = 0;
    let row = 0;
    for (const sg of signs) {
      const w = Math.round(SH * (sg.sw / 0.9));
      if (x + w > AW) {
        x = 0;
        row++;
      }
      sg.px = [x, row * SH, w];
      x += w + 2;
    }
    const AH = THREE.MathUtils.ceilPowerOfTwo((row + 1) * SH);
    const c = document.createElement('canvas');
    c.width = AW;
    c.height = AH;
    const g = c.getContext('2d');
    const geos = [];
    for (const sg of signs) {
      const [px, py, w] = sg.px;
      paintSign(g, px, py, w, SH, sg.name);
      const pg = new THREE.PlaneGeometry(sg.sw, 0.9);
      const uv = pg.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (px + uv.getX(i) * w) / AW, 1 - (py + (1 - uv.getY(i)) * SH) / AH);
      }
      pg.applyMatrix4(sg.matrix);
      geos.push(pg);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const signMesh = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
    signMesh.receiveShadow = true;
    group.add(signMesh);
  }

  const mill = new THREE.Group();
  {
    const mx = -34;
    const mz = -86;
    const y = heightAt(mx, mz);
    const legMat = mats.trim;
    for (const [lx, lz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 11.5, 0.16), legMat);
      leg.position.set(lx * 0.6, 5.75, lz * 0.6);
      leg.rotation.set(lz * 0.045, 0, -lx * 0.045);
      leg.castShadow = true;
      mill.add(leg);
    }
    for (let h = 2; h < 11; h += 2.5) {
      const ring = new THREE.Mesh(new THREE.BoxGeometry(2.4 - h * 0.12, 0.1, 2.4 - h * 0.12), legMat);
      ring.position.y = h;
      mill.add(ring);
    }
    const rotor = new THREE.Group();
    rotor.position.set(0, 11.8, 0.7);
    const blades = [];
    for (let i = 0; i < 14; i++) {
      const b = new THREE.BoxGeometry(0.32, 1.9, 0.03);
      b.rotateY(0.35);
      b.translate(0, 1.3, 0);
      b.rotateZ((i / 14) * Math.PI * 2);
      b.deleteAttribute('uv');
      blades.push(b.toNonIndexed());
    }
    const bladeMesh = new THREE.Mesh(mergeGeometries(blades), mats.paint);
    bladeMesh.castShadow = true;
    rotor.add(bladeMesh);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.4, 10), mats.dark);
    hub.rotation.x = Math.PI / 2;
    rotor.add(hub);
    mill.add(rotor);
    const vane = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.1, 2.2), mats.paint);
    vane.position.set(0, 11.8, -1.6);
    mill.add(vane);
    mill.position.set(mx, y, mz);
    mergeStatic(mill, rotor);
    mill.userData.rotor = rotor;
    colliders.push({ minX: mx - 1.2, maxX: mx + 1.2, minZ: mz - 1.2, maxZ: mz + 1.2 });
  }
  group.add(mill);

  // Bounty board outside the sheriff's office, facing the street.
  const bx = 6.2;
  const bz = -27.5;
  const by = heightAt(bx, bz);
  const board = new THREE.Group();
  const postMat = mats.trim;
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.6, 0.14), postMat);
    post.position.set(0, 1.3, s * 1.15);
    post.castShadow = true;
    board.add(post);
  }
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.45, 2.2), postMat);
  panel.position.set(0, 1.7, 0);
  panel.castShadow = true;
  board.add(panel);
  const posters = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 1.32), new THREE.MeshStandardMaterial({ map: posterTexture(), roughness: 0.9 }));
  posters.rotation.y = -Math.PI / 2;
  posters.position.set(-0.05, 1.7, 0);
  board.add(posters);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.08, 2.5), mats.roof);
  cap.position.set(0, 2.5, 0);
  board.add(cap);
  board.position.set(bx, by, bz);
  group.add(board);

  // Townsfolk who stroll the boardwalks, pause, and wander on.
  const folk = [];
  const looks = [
    { coat: 0x2e2a28, shirt: 0xc9c0b0, hat: 0x1a1614, bandana: 0x3a3a3a },
    { coat: 0x5a3f2a, shirt: 0x7a8a9a, hat: 0x6b5a44, bandana: 0x2a4a6a },
    { coat: 0x40382e, shirt: 0xa08a62, hat: 0x3a2f24, bandana: 0x5a1a1a },
    { coat: 0x3a3a44, shirt: 0xd8d0c0, hat: 0x2a2a2a, bandana: 0x8a6a2a, longCoat: false },
    { coat: 0x5e4a36, shirt: 0x6a7a5a, hat: 0x8a7a5a, bandana: 0x2a2a4a, longCoat: false },
    { coat: 0x2a2420, shirt: 0xb0a080, hat: 0x5a4a3a, bandana: 0x6a1a1a },
  ];
  // Walkways across all 5 settlements.
  const cp = SETTLEMENTS[0];
  const hr = SETTLEMENTS[1];
  const rc = SETTLEMENTS[2];
  const mw = SETTLEMENTS[3];
  const lanes = [
    { a: V3(-7.4, -105), b: V3(-7.4, 122) },
    { a: V3(7.4, -105), b: V3(7.4, 122) },
    { a: V3(-118, 43.4), b: V3(118, 43.4) },
    { a: V3(-118, 56.6), b: V3(118, 56.6) },
    { a: V3(cp.x - 6.5, cp.z - 34), b: V3(cp.x - 6.5, cp.z + 32) },
    { a: V3(cp.x + 6.5, cp.z - 34), b: V3(cp.x + 6.5, cp.z + 32) },
    { a: V3(hr.x - 42, hr.z - 5.5), b: V3(hr.x + 42, hr.z - 5.5) },
    { a: V3(hr.x - 42, hr.z + 5.5), b: V3(hr.x + 42, hr.z + 5.5) },
    { a: V3(rc.x - 26, rc.z - 5.5), b: V3(rc.x + 26, rc.z - 5.5) },
    { a: V3(mw.x - 6.5, mw.z - 26), b: V3(mw.x - 6.5, mw.z + 26) },
  ];
  for (let i = 0; i < 20; i++) {
    const armed = i % 3 === 0;
    const r = buildRider({ ...looks[i % looks.length], seed: 100 + i });
    if (armed) r.setWeapon(i % 2 === 0 ? 'revolver' : 'rifle');
    const lane = i < 10 ? lanes[i % 4] : lanes[4 + ((i - 10) % 6)];
    const t = Math.random();
    const p = lane.a.clone().lerp(lane.b, t);
    r.root.position.set(p.x, heightAt(p.x, p.z) + 0.22, p.z);
    group.add(r.root);
    const f = {
      r, lane, t, target: Math.random(), wait: Math.random() * 4, yaw: 0, speed: 0,
      hp: armed ? 75 : 60, alive: true, isCivilian: true, armed, flee: 0, deadT: 0,
      pos: r.root.position, state: 'walk', combatT: 0, fireTimer: 1.4 + Math.random() * 1.5,
      muzzleWorld(out) { return this.r.muzzle.getWorldPosition(out); },
    };
    f.hitSpheres = () => {
      const p = f.r.root.position;
      return [
        { part: 'head', c: new THREE.Vector3(p.x, p.y + 1.74, p.z), r: 0.15 },
        { part: 'body', c: new THREE.Vector3(p.x, p.y + 1.3, p.z), r: 0.27 },
        { part: 'body', c: new THREE.Vector3(p.x, p.y + 0.96, p.z), r: 0.24 },
        { part: 'legs', c: new THREE.Vector3(p.x, p.y + 0.5, p.z), r: 0.2 },
      ];
    };
    f.hit = (part, dmg) => {
      if (!f.alive) return false;
      f.hp -= dmg;
      if (f.armed) {
        f.state = 'combat';
        f.combatT = 22;
        f.flee = 0;
      } else {
        f.flee = 12;
      }
      if (f.hp <= 0) {
        f.alive = false;
        f.state = 'dead';
        return true;
      }
      return false;
    };
    folk.push(f);
  }

  // Farm workers (daytime crop tending) who become armed night guards after dusk.
  const farmLooks = [
    { coat: 0x5c4732, shirt: 0xa89674, hat: 0xc2a86e, bandana: 0x6a2818, longCoat: false },
    { coat: 0x3b352c, shirt: 0x7a8568, hat: 0x9c8656, bandana: 0x2c3e50, longCoat: false },
  ];
  for (let fi = 0; fi < FARMS.length; fi++) {
    const fm = FARMS[fi];
    for (let wi = 0; wi < 2; wi++) {
      const r = buildRider({ ...farmLooks[(fi + wi) % farmLooks.length], seed: 400 + fi * 10 + wi });
      r.setWeapon('rifle');
      const dayLane = {
        a: V3(fm.x - fm.w * 0.28, fm.z - fm.d * 0.1 + wi * 4),
        b: V3(fm.x + fm.w * 0.32, fm.z - fm.d * 0.1 + wi * 4),
      };
      const nightLane = {
        a: V3(fm.x - fm.w * 0.44, fm.z + fm.d * (wi === 0 ? 0.56 : -0.56)),
        b: V3(fm.x + fm.w * 0.44, fm.z + fm.d * (wi === 0 ? 0.56 : -0.56)),
      };
      const t = Math.random();
      const p = dayLane.a.clone().lerp(dayLane.b, t);
      r.root.position.set(p.x, heightAt(p.x, p.z) + 0.02, p.z);
      group.add(r.root);
      const f = {
        r, lane: dayLane, dayLane, nightLane, isFarmer: true, farm: fm,
        t, target: Math.random(), wait: Math.random() * 3, yaw: 0, speed: 0,
        hp: 80, alive: true, isCivilian: true, armed: true, flee: 0, deadT: 0,
        pos: r.root.position, state: 'walk', combatT: 0, fireTimer: 1.3 + Math.random() * 1.4,
        muzzleWorld(out) { return this.r.muzzle.getWorldPosition(out); },
      };
      f.hitSpheres = () => {
        const p = f.r.root.position;
        return [
          { part: 'head', c: new THREE.Vector3(p.x, p.y + 1.74, p.z), r: 0.15 },
          { part: 'body', c: new THREE.Vector3(p.x, p.y + 1.3, p.z), r: 0.27 },
          { part: 'body', c: new THREE.Vector3(p.x, p.y + 0.96, p.z), r: 0.24 },
          { part: 'legs', c: new THREE.Vector3(p.x, p.y + 0.5, p.z), r: 0.2 },
        ];
      };
      f.hit = (part, dmg) => {
        if (!f.alive) return false;
        f.hp -= dmg;
        f.state = 'combat';
        f.combatT = 24;
        if (f.hp <= 0) {
          f.alive = false;
          f.state = 'dead';
          return true;
        }
        return false;
      };
      folk.push(f);
    }
  }

  // ---- Travelling NPC Riders & Horse-Drawn Wagons along the dirt roads.
  const travellers = [];
  const roadCount = ROADS.length;
  const wagonCount = quality === 'low' ? 2 : 4;
  const riderCount = quality === 'low' ? 3 : 5;
  const coatPalette = [0x4a2412, 0x1a1412, 0x6a2e14, 0x8a8680, 0xb08840];
  for (let i = 0; i < wagonCount; i++) {
    const wg = new THREE.Group();
    const h = buildSculptedHorse({ color: coatPalette[i % coatPalette.length], seed: 300 + i });
    h.root.position.set(0, 0, 2.3);
    wg.add(h.root);
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.75, 3.1), mats.trim);
    body.position.set(0, 1.15, -0.6);
    body.castShadow = true;
    wg.add(body);
    if (i % 2 === 0) {
      // Stagecoach / covered wagon canvas top.
      const hoop = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 3.0, 10, 1, false, 0, Math.PI), mats.paint);
      hoop.rotation.z = Math.PI / 2;
      hoop.rotation.y = Math.PI / 2;
      hoop.position.set(0, 1.52, -0.6);
      hoop.castShadow = true;
      wg.add(hoop);
    }
    const driver = buildRider({ ...looks[i % looks.length], seed: 400 + i });
    driver.sit();
    driver.root.position.set(0.35, 1.25, 0.6);
    wg.add(driver.root);
    const wMeshes = [];
    for (const [wx, wz, r] of [[-0.85, -1.6, 0.62], [0.85, -1.6, 0.62], [-0.85, 0.35, 0.48], [0.85, 0.35, 0.48]]) {
      const wm = new THREE.Mesh(new THREE.TorusGeometry(r, 0.055, 6, 16), mats.dark);
      wm.rotation.y = Math.PI / 2;
      wm.position.set(wx, r, wz);
      wm.castShadow = true;
      wg.add(wm);
      wMeshes.push({ wm, r });
    }
    group.add(wg);
    travellers.push({ kind: 'wagon', root: wg, horse: h, driver, wheels: wMeshes, roadIdx: i % roadCount, idx: Math.floor((i * 17) % ROADS[i % roadCount].length), dir: i % 2 === 0 ? 1 : -1, speed: 3.8 + (i % 3) * 0.6 });
  }
  for (let i = 0; i < riderCount; i++) {
    const h = buildSculptedHorse({ color: coatPalette[(i + 2) % coatPalette.length], seed: 500 + i });
    const r = buildRider({ ...looks[(i + 1) % looks.length], seed: 600 + i });
    h.saddleAnchor.add(r.root);
    r.root.position.set(0, 0.02, 0);
    group.add(h.root);
    const ri = (i + 1) % roadCount;
    travellers.push({ kind: 'rider', root: h.root, horse: h, rider: r, roadIdx: ri, idx: Math.floor((i * 23) % ROADS[ri].length), dir: i % 2 === 0 ? 1 : -1, speed: 4.8 + (i % 3) * 1.1 });
  }

  scene.add(group);
  group.updateMatrixWorld(true);
  const moving = new Set([mill, ...folk.map((f) => f.r.root), ...travellers.map((tr) => tr.root)]);
  for (const c of group.children) {
    if (moving.has(c)) continue;
    c.matrixAutoUpdate = false;
    c.matrixWorldAutoUpdate = false;
  }
  const folkDist2 = (quality === 'low' ? 55 : 80) ** 2;
  const folkShadow2 = (quality === 'low' ? 20 : 30) ** 2;
  const travDist2 = (quality === 'low' ? 95 : 150) ** 2;
  const _fp = new THREE.Vector3();
  const LINES = {
    clear: [
      'Hotter than a blacksmith’s anvil out here.',
      'Dustwater’s Sheriff keeps a sharp eye on newcomers.',
      'Heard Silas Crane’s boys were spotted near Red Butte.',
      'Stage from Hollow Rock is running late again.',
      'Careful riding north—wolves been howling in the pines.',
    ],
    storm: [
      'Best get under a porch before the sky cracks open!',
      'Thunder’s rolling off the mesas—bad night for riding.',
      'Rain turns the arroyo into a rushing torrent.',
    ],
    dusk: [
      'Lanterns are lit. Better stay off the trails after dark.',
      'Sundown’s when the outlaws come out of the canyons.',
    ],
    wanted: [
      'Whoa now—I know that face from the Sheriff’s poster!',
      'Dustwater HQ put a price on your head, stranger.',
    ],
  };
  let lastChatter = -10;
  return {
    board: new THREE.Vector3(bx - 1.2, by, bz),
    claimSpot: new THREE.Vector3(bx - 1.2, by, bz),
    spawn: new THREE.Vector3(1.5, heightAt(1.5, -8), -8),
    colliders,
    fronts,
    faces,
    stations,
    folk,
    travellers,
    randomLine(ctx = {}) {
      const pool = ctx.wanted ? LINES.wanted : ctx.storm > 0.45 ? LINES.storm : ctx.dusk > 0.55 ? LINES.dusk : LINES.clear;
      return pool[Math.floor(Math.random() * pool.length)];
    },
    nearbyChatter(pos, t, ctx = {}) {
      if (t - lastChatter < 11) return null;
      for (const f of folk) {
        if (!f.alive || f.flee > 0) continue;
        if (f.r.root.position.distanceTo(pos) < 4.5) {
          lastChatter = t;
          return this.randomLine(ctx);
        }
      }
      return null;
    },
    // Gunfire nearby sends unarmed folk running and provokes armed folk to shoot back.
    alarm(pos, radius = 60, provokeArmed = true) {
      for (const f of folk) {
        if (!f.alive) continue;
        const d = f.r.root.position.distanceTo(pos);
        if (d < radius) {
          if (provokeArmed && f.armed && d < 36) {
            f.state = 'combat';
            f.combatT = 20;
            f.flee = 0;
          } else if (f.state !== 'combat') {
            f.flee = 10 + Math.random() * 6;
          }
        }
      }
    },
    threaten(pos, aiming, dusk = 0) {
      for (const f of folk) {
        if (!f.alive || !f.armed || f.state === 'combat') continue;
        const d = f.r.root.position.distanceTo(pos);
        if ((aiming && d < 14) || (f.isFarmer && dusk >= 0.55 && d < 11)) {
          f.state = 'combat';
          f.combatT = 18;
        }
      }
    },
    update(dt, t, camPos, dusk = 0, storm = 0, combatCtx = null) {
      mill.userData.rotor.rotation.z -= dt * 1.8 * (this.wind ?? 1);
      const glow = Math.max(dusk, storm * 0.45);
      const flicker = 1 + Math.sin(t * 7.3) * 0.035;
      mats.glass.emissiveIntensity = (0.15 + glow * 1.85) * flicker;
      lanternMat.emissiveIntensity = (0.12 + glow * 2.5) * flicker;
      const stormy = storm > 0.45;
      // Update road traffic (wagons & mounted NPCs).
      for (const tr of travellers) {
        const road = ROADS[tr.roadIdx];
        const nextIdx = tr.idx + tr.dir;
        if (nextIdx < 0 || nextIdx >= road.length) {
          tr.dir *= -1;
          continue;
        }
        const [ax, az] = road[tr.idx];
        const [bx2, bz2] = road[nextIdx];
        const segLen = Math.max(0.1, Math.hypot(bx2 - ax, bz2 - az));
        tr.prog = (tr.prog || 0) + (tr.speed * dt) / segLen;
        if (tr.prog >= 1) {
          tr.prog -= 1;
          tr.idx = nextIdx;
        }
        const px = THREE.MathUtils.lerp(ax, bx2, tr.prog || 0);
        const pz = THREE.MathUtils.lerp(az, bz2, tr.prog || 0);
        const d2 = camPos ? (px - camPos.x) ** 2 + (pz - camPos.z) ** 2 : 0;
        tr.root.visible = d2 < travDist2;
        if (!tr.root.visible) continue;
        const yaw = Math.atan2(bx2 - ax, bz2 - az);
        const bh = bridgeHeight(px, pz);
        const py = Math.max(heightAt(px, pz), bh);
        tr.root.position.set(px, py, pz);
        tr.root.rotation.y = yaw;
        const hr = tr.horse.animate(dt, tr.speed, t, 0);
        if (tr.rider) tr.rider.animate(0, 0, true, t, hr.phase, hr.bounce * 0.4, false, 0);
        if (tr.wheels) {
          for (const w of tr.wheels) w.wm.rotation.x += (tr.speed * dt) / w.r;
        }
      }
      for (const f of folk) {
        const d2 = camPos ? f.r.root.position.distanceToSquared(camPos) : 0;
        const far = d2 > folkDist2;
        f.r.root.visible = !far;
        f.r.setShadows(d2 < folkShadow2);
        if (!f.alive) {
          f.deadT += dt;
          const k = Math.min(1, f.deadT / 0.45);
          f.r.root.rotation.x = -k * k * 1.5;
          f.r.root.position.y = heightAt(f.r.root.position.x, f.r.root.position.z) + 0.22 + k * 0.15;
          // The undertaker takes care of it a while later; a new face arrives.
          if (f.deadT > 90) {
            f.alive = true;
            f.hp = 60;
            f.state = 'walk';
            f.deadT = 0;
            f.r.root.rotation.x = 0;
            f.t = Math.random();
          }
          continue;
        }
        if (f.isFarmer) {
          f.lane = dusk >= 0.55 ? f.nightLane : f.dayLane;
        }
        if (f.state === 'combat' && combatCtx?.player) {
          f.combatT -= dt;
          const dx = combatCtx.player.x - f.r.root.position.x;
          const dz = combatCtx.player.z - f.r.root.position.z;
          const dist = Math.hypot(dx, dz);
          if (f.combatT <= 0 || dist > 55) {
            f.state = 'walk';
          } else {
            const wantYaw = Math.atan2(dx, dz);
            f.yaw += ((wantYaw - f.yaw + Math.PI * 3) % (Math.PI * 2) - Math.PI) * Math.min(1, dt * 6);
            f.speed = 0;
            f.fireTimer -= dt;
            if (f.fireTimer <= 0 && dist < 42) {
              f.fireTimer = 1.9 + Math.random() * 1.8;
              combatCtx.shoot(f, dist);
            }
            if (!far) {
              f.r.root.rotation.y = f.yaw;
              f.r.animate(dt, 0, false, t, 0, 0, true, 0);
            }
            continue;
          }
        }
        if (f.flee > 0) {
          f.flee -= dt;
          f.wait = 0;
          f.target = f.t < 0.5 ? 0 : 1;
        } else if (stormy && f.wait > 0.5) {
          f.wait = 0.2;
        }
        const len = f.lane.a.distanceTo(f.lane.b);
        if (f.wait > 0) {
          f.wait -= dt;
          f.speed = THREE.MathUtils.damp(f.speed, 0, 6, dt);
          if (f.wait <= 0) f.target = Math.random();
        } else {
          const dir = Math.sign(f.target - f.t);
          const wantSp = f.flee > 0 ? 4.6 : stormy ? 2.6 : 1.25;
          f.speed = THREE.MathUtils.damp(f.speed, wantSp, 4, dt);
          f.t += (dir * f.speed * dt) / len;
          if ((dir > 0 && f.t >= f.target) || (dir < 0 && f.t <= f.target)) f.wait = stormy ? 0.6 + Math.random() * 1.2 : 3 + Math.random() * 7;
          const wantYaw = Math.atan2((f.lane.b.x - f.lane.a.x) * dir, (f.lane.b.z - f.lane.a.z) * dir);
          f.yaw += ((wantYaw - f.yaw + Math.PI * 3) % (Math.PI * 2) - Math.PI) * Math.min(1, dt * 5);
        }
        if (far) continue;
        _fp.lerpVectors(f.lane.a, f.lane.b, f.t);
        f.r.root.position.set(_fp.x, heightAt(_fp.x, _fp.z) + 0.22, _fp.z);
        f.r.root.rotation.y = f.yaw;
        f.r.animate(dt, f.speed, false, t);
      }
    },
  };
}
