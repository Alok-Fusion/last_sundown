import * as THREE from 'three';
import { createNoise2D, smoothstep, GLSL_NOISE } from './noise.js';
import { loadSet, meanVec, GLSL_TRIPLANAR } from './textures.js';
import { roadDist } from './roads.js';

export const WORLD_SIZE = 2000;
const SEGMENTS = { high: 640, med: 360, low: 256 };

export const FARMS = [
  { name: 'Riverbend Farm', x: -64, z: -38, w: 28, d: 24 },
  { name: 'Halvorsen Ranch', x: 86, z: 162, w: 30, d: 26 },
  { name: 'Meadow Creek Farm', x: -95, z: 118, w: 26, d: 22 },
];

const n1 = createNoise2D(7);
const n2 = createNoise2D(19);
const n3 = createNoise2D(43);
const n4 = createNoise2D(101);
const n5 = createNoise2D(211);

function fbm(noise, x, z, octaves) {
  let v = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    v += a * noise(x * f, z * f);
    f *= 2.02;
    a *= 0.5;
  }
  return v;
}

function ridged(noise, x, z, octaves) {
  let v = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    const r = 1 - Math.abs(noise(x * f, z * f));
    v += a * r * r;
    f *= 2.07;
    a *= 0.5;
  }
  return v;
}

// The river winds through the valley, south to north.
export function arroyoCenter(z) {
  return 150 * Math.sin(z * 0.0042 + 0.6) + 40 * Math.sin(z * 0.011) + 115;
}
export const RIVER_HALF = 9;
// South river runs west to east and joins the main river near x = 160.
export const SOUTH_END = 165;
export function southCenter(x) {
  return 470 + 45 * Math.sin(x * 0.006 + 1) + 18 * Math.sin(x * 0.017);
}
export const riverDist = (x, z) => {
  const main = Math.abs(x - arroyoCenter(z));
  const south = x < SOUTH_END ? Math.abs(z - southCenter(x)) : Infinity;
  return Math.min(main, south);
};

function valleyBase(x, z) {
  return fbm(n1, x * 0.0024, z * 0.0024, 4) * 9;
}
// Water surface height along the river.
export function waterLevel(z) {
  return valleyBase(arroyoCenter(z), z) - 1.0;
}
export function waterLevelSouth(x) {
  return valleyBase(x, southCenter(x)) - 1.0;
}

// Settlements. Dustwater is a cross: Main Street north-south, Cross Street east-west at z = 50.
// Copper Pass, Hollow Rock, Redwood Crossing, and Mesa Wells are outlying towns.
export const SETTLEMENTS = [
  { name: 'Copper Pass', x: -311, z: -311, along: 'z', half: 48 },
  { name: 'Hollow Rock', x: 440, z: 0, along: 'x', half: 52 },
  { name: 'Redwood Crossing', x: 210, z: -360, along: 'x', half: 44 },
  { name: 'Mesa Wells', x: -420, z: 260, along: 'z', half: 44 },
];
export function townDist(x, z) {
  const a = Math.max(Math.abs(x) - 30, Math.abs(z) - 125, 0);
  const b = Math.max(Math.abs(z - 50) - 30, Math.abs(x) - 125, 0);
  let d = Math.min(a, b);
  for (const s of SETTLEMENTS) {
    const dx = Math.abs(x - s.x);
    const dz = Math.abs(z - s.z);
    const e = s.along === 'z' ? Math.max(dx - 26, dz - s.half, 0) : Math.max(dz - 26, dx - s.half, 0);
    if (e < d) d = e;
  }
  return d;
}

// Forest: patches of pine woodland on the valley floor, away from town and cliffs.
export function forestMask(x, z) {
  const f = fbm(n5, x * 0.0021 + 5.3, z * 0.0021 - 3.1, 3);
  const dist = Math.hypot(x, z);
  return smoothstep(0.1, 0.26, f) * (1 - mesaMask(x, z)) * smoothstep(70, 150, townDist(x, z)) * (1 - smoothstep(560, 640, dist));
}

// Mesa mask: 0 on the valley floor, 1 on top of a mesa. Exposed so props can avoid cliffs.
export function mesaMask(x, z) {
  const dist = Math.hypot(x, z);
  const clear = smoothstep(150, 320, dist);
  const m = fbm(n2, x * 0.0017 + 31.7, z * 0.0017 - 12.3, 3);
  return smoothstep(0.14, 0.2, m) * clear;
}

export function heightAt(x, z) {
  const dist = Math.hypot(x, z);

  // Rolling valley floor + small bumps.
  const base = valleyBase(x, z);
  const rd = roadDist(x, z);
  const road = 1 - smoothstep(3, 9, rd);
  let h = base + fbm(n3, x * 0.021, z * 0.021, 3) * 0.9 * (1 - road * 0.9);
  const d = riverDist(x, z);
  // Rivers and roads cut passes through mesas and mountains.
  const corridor = Math.max(1 - smoothstep(16, 52, d), 1 - smoothstep(12, 46, rd));

  // Mesas and buttes: steep sandstone with benches (stepped ledges) and a scree skirt.
  const m = fbm(n2, x * 0.0017 + 31.7, z * 0.0017 - 12.3, 3);
  const clear = smoothstep(150, 320, dist);
  const raw = smoothstep(0.14, 0.2, m);
  const steps = 3;
  const s = raw * steps;
  const terraced = (Math.floor(s) + smoothstep(0.55, 1.0, s - Math.floor(s))) / steps;
  const mesaH = 58 + fbm(n4, x * 0.004, z * 0.004, 2) * 22;
  h += clear * (terraced * 0.82 + raw * 0.18) * mesaH * (1 - corridor);
  h += clear * smoothstep(0.08, 0.15, m) * 5 * (1 - corridor); // talus slope at the base

  // Far mountain ring so the horizon is never empty.
  const ring = smoothstep(620, 960, dist);
  h += ring * (40 + ridged(n4, x * 0.0016, z * 0.0016, 4) * 95 + fbm(n1, x * 0.004, z * 0.004, 3) * 25) * (1 - corridor);

  // River channel: banks ease down to a bed 1.6 m below the water.
  const channel = 1 - smoothstep(RIVER_HALF - 3, RIVER_HALF + 7, d);
  const bed = base - 2.6 * Math.max(0, 1 - (d / (RIVER_HALF + 5)) ** 2);
  h = h * (1 - channel) + bed * channel;

  // Flat ground for the town of Dustwater.
  const town = 1 - smoothstep(0, 45, townDist(x, z));
  h = h * (1 - town * 0.97);

  return h;
}

export function slopeAt(x, z) {
  const e = 1.5;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e); // rise over run
}

export function createTerrain(quality = 'high') {
  const seg = SEGMENTS[quality] ?? SEGMENTS.high;
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const bio = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
    bio[i * 3] = 1 - smoothstep(RIVER_HALF, 42, riverDist(x, z));
    bio[i * 3 + 1] = forestMask(x, z);
    bio[i * 3 + 2] = 1 - smoothstep(2.5, 6.5, roadDist(x, z));
  }
  geo.setAttribute('aBio', new THREE.BufferAttribute(bio, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0.0,
  });
  material.defines = quality === 'low' ? { LS_OCT: 2 } : quality === 'med' ? { LS_OCT: 3 } : { LS_HQ: 1 };
  const sand = loadSet('sand_03');
  const rockT = loadSet('red_sandstone_wall');
  const mud = loadSet('mud_cracked_dry_03');
  const texUniforms = {
    tSandD: { value: sand.d }, tSandN: { value: sand.n }, tSandR: { value: sand.r },
    tRockD: { value: rockT.d }, tRockN: { value: rockT.n }, tRockR: { value: rockT.r },
    tMudD: { value: mud.d }, tMudN: { value: mud.n },
    uSandMean: { value: meanVec('sand_03') },
    uRockMean: { value: meanVec('red_sandstone_wall') },
    uMudMean: { value: meanVec('mud_cracked_dry_03') },
    uWet: { value: 0 },
    uRain: { value: 0 },
    uRainT: { value: 0 },
    uStorm: { value: 0 },
    uSnow: { value: 0 },
    uAutumn: { value: 0 },
    uSpring: { value: 0 },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, texUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vWPos;
         varying vec3 vWNorm;
         attribute vec3 aBio;
         varying vec3 vBio;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vBio = aBio;
         vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vWNorm = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vWPos;
         varying vec3 vWNorm;
         uniform sampler2D tSandD, tSandN, tSandR, tRockD, tRockN, tRockR, tMudD, tMudN;
         uniform vec3 uSandMean, uRockMean, uMudMean;
         uniform float uWet, uRain, uRainT, uStorm, uSnow, uAutumn, uSpring;
         varying vec3 vBio;
         ${GLSL_NOISE}
         ${GLSL_TRIPLANAR}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 wn = normalize(vWNorm);
        float slope = 1.0 - wn.y;
        vec2 xz = vWPos.xz;
        float camDist = length(vViewPosition);

        // Ground: sun-bleached sand, darker packed dirt, scattered pale grit.
        float large = lsFbm(xz * 0.012);
        float mid = lsFbm(xz * 0.11);
        float fine = lsNoise(xz * 2.3);
        vec3 sand = vec3(0.72, 0.5, 0.31);
        vec3 dirt = vec3(0.55, 0.36, 0.22);
        vec3 pale = vec3(0.80, 0.68, 0.52);
        vec3 dryGrass = vec3(0.58, 0.50, 0.32);
        vec3 ground = mix(sand, dirt, smoothstep(0.35, 0.7, large));
        ground = mix(ground, pale, smoothstep(0.62, 0.8, mid) * 0.5);
        ground = mix(ground, dryGrass, smoothstep(0.5, 0.75, lsFbm(xz * 0.035 + 9.0)) * 0.45);
        ground *= 0.88 + 0.22 * fine;

        // Sandstone cliffs with horizontal strata, warped so they don't look ruled.
        float warp = lsFbm(xz * 0.02) * 9.0 + lsFbm(xz * 0.09) * 2.5 + lsFbm(xz * 0.4) * 0.6;
        float band = vWPos.y * 0.75 + warp + sin(vWPos.y * 0.21) * 2.0;
        float strata = 0.5 + 0.5 * sin(band);
        float strata2 = 0.5 + 0.5 * sin(band * 3.7 + 1.3);
        vec3 redRock = vec3(0.60, 0.29, 0.17);
        vec3 creamRock = vec3(0.78, 0.55, 0.38);
        vec3 darkRock = vec3(0.38, 0.20, 0.13);
        vec3 rock = mix(redRock, creamRock, smoothstep(0.55, 0.95, strata));
        rock = mix(rock, darkRock, smoothstep(0.75, 1.0, strata2) * 0.55);
        rock *= 0.85 + 0.25 * lsNoise(xz * 0.7 + vWPos.y * 0.5);
        // Desert varnish: dark streaks running down cliff faces.
        #ifdef LS_HQ
        float varnish = smoothstep(0.55, 0.85, lsNoise(vec2(xz.x * 0.35 + xz.y * 0.35, vWPos.y * 0.03)));
        rock = mix(rock, rock * 0.55, varnish * 0.5);
        #endif

        float rockMask = smoothstep(0.22, 0.42, slope + (mid - 0.5) * 0.15);
        rock = mix(rock, vec3(0.42, 0.26, 0.19), smoothstep(40.0, 160.0, vWPos.y) * 0.6);

        // ---- Photoscanned detail (Poly Haven), recoloured by the procedural layer above.
        float texFade = 1.0 - smoothstep(70.0, 320.0, camDist);
        vec2 gUV = vec2(vWPos.x, -vWPos.z) / 3.2;
        vec3 sandTex = texture2D(tSandD, gUV).rgb;
        vec3 sandNrm = texture2D(tSandN, gUV).rgb;
        float sandRough = texture2D(tSandR, gUV).g;
        #ifdef LS_HQ
          // Second rotated, larger sample blended by noise hides tiling.
          vec2 gUV2 = mat2(0.8, -0.6, 0.6, 0.8) * gUV * 0.43 + 0.37;
          float tileMix = smoothstep(0.3, 0.7, lsNoise(xz * 0.04));
          sandTex = mix(sandTex, texture2D(tSandD, gUV2).rgb, tileMix);
          sandNrm = mix(sandNrm, texture2D(tSandN, gUV2).rgb, tileMix);
        #endif
        ground *= mix(vec3(1.0), clamp(sandTex / uSandMean, 0.0, 2.5), texFade);
        vec3 groundN = lsGroundNormal(sandNrm, wn);

        vec3 triW = lsTriWeights(wn);
        vec3 rockN = wn;
        float rockRough = 0.9;
        if (rockMask > 0.01) {
          float rs = 1.0 / 6.0;
          vec3 rockTex = lsTriColor(tRockD, vWPos, triW, rs);
          rock *= mix(vec3(1.0), clamp(rockTex / uRockMean, 0.0, 2.5), texFade);
          #ifdef LS_HQ
          rockN = lsTriNormal(tRockN, vWPos, wn, triW, rs);
          rockRough = lsTriRough(tRockR, vWPos, triW, rs);
          #endif
        }

        // Riverbanks and valley pastures turn lush green; forests get a floor of needles and grass.
        float bank = smoothstep(0.0, 0.7, vBio.x) * (1.0 - rockMask);
        float pasture = smoothstep(0.55, 0.78, lsFbm(xz * 0.012 + 4.2)) * (1.0 - rockMask) * (1.0 - smoothstep(0.18, 0.35, slope));
        float greenMix = clamp(max(bank * 0.92, pasture * 0.65), 0.0, 1.0);
        float forest = vBio.y * (1.0 - rockMask);
        vec3 meadow = mix(vec3(0.26, 0.39, 0.15), vec3(0.38, 0.44, 0.2), lsFbm(xz * 0.08));
        meadow = mix(meadow, vec3(0.24, 0.44, 0.14), uSpring * 0.45);
        meadow = mix(meadow, vec3(0.56, 0.38, 0.16), uAutumn * 0.72);
        ground = mix(ground, meadow * (0.85 + 0.25 * fine), greenMix * 0.88);
        vec3 needles = mix(vec3(0.3, 0.22, 0.14), vec3(0.32, 0.34, 0.18), smoothstep(0.4, 0.7, lsFbm(xz * 0.15)));
        needles = mix(needles, vec3(0.48, 0.3, 0.14), uAutumn * 0.55);
        ground = mix(ground, needles * (0.85 + 0.3 * fine), forest * 0.9);
        float roadM = vBio.z * (1.0 - rockMask);
        // Packed, wheel-worn dirt: darker and browner than the sand, with gravel speckle.
        vec3 dirtRoad = mix(vec3(0.34, 0.25, 0.17), vec3(0.44, 0.33, 0.23), lsNoise(xz * 0.9)) * (0.82 + 0.3 * lsNoise(xz * 6.0));
        dirtRoad *= 0.9 + 0.2 * step(0.82, lsNoise(xz * 11.0));
        ground = mix(ground, dirtRoad, smoothstep(0.1, 0.55, roadM));
        vec3 albedo = mix(ground, rock, rockMask);

        // Wash bed: cracked dry mud.
        float washMask = smoothstep(0.72, 0.9, vBio.x) * 0.85 * (1.0 - rockMask); // river bed
        vec2 mUV = vec2(vWPos.x, -vWPos.z) / 2.6;
        vec3 mudTex = texture2D(tMudD, mUV).rgb / uMudMean;
        albedo = mix(albedo, vec3(0.5, 0.42, 0.34) * mix(vec3(1.0), clamp(mudTex, 0.0, 2.0), texFade), washMask);
        groundN = normalize(mix(groundN, lsGroundNormal(texture2D(tMudN, mUV).rgb, wn), washMask));

        // Wet mud at the water's edge.
        float edge = smoothstep(0.62, 0.8, vBio.x) * (1.0 - rockMask);
        albedo = mix(albedo, vec3(0.2, 0.17, 0.13), edge * 0.75);
        // Rain darkens everything.
        albedo *= 1.0 - uWet * 0.38;
        // Winter snow dusting on gentle slopes & mesa tops.
        float snowMask = smoothstep(0.12, 0.85, uSnow) * (1.0 - smoothstep(0.28, 0.56, slope)) * (0.55 + 0.45 * lsFbm(xz * 0.06));
        albedo = mix(albedo, vec3(0.86, 0.89, 0.93), snowMask * 0.88);
        diffuseColor.rgb = albedo;
        vec3 lsWorldN = normalize(mix(wn, mix(groundN, rockN, rockMask), texFade));
        float lsRough = mix(mix(0.75 + sandRough * 0.25, rockRough, rockMask), 0.95, 1.0 - texFade);
        lsRough = mix(lsRough, 0.3, max(uWet * 0.75, edge * 0.6));
        // Puddles: after enough rain, water pools in flat, low patches and mirrors the sky.
        float pud = smoothstep(0.62, 0.68, lsFbm(xz * 0.11 + 3.1) + lsNoise(xz * 0.6) * 0.08)
                  * (1.0 - smoothstep(0.02, 0.09, slope)) * (1.0 - rockMask)
                  * smoothstep(0.45, 0.9, uWet) * (1.0 - smoothstep(0.55, 0.75, vBio.x)) * (1.0 - smoothstep(60.0, 140.0, camDist));
        float edgeSoft = smoothstep(0.0, 0.35, pud);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.15 + vec3(0.01, 0.012, 0.014), edgeSoft);
        vec2 rq = xz * 5.0;
        float r0 = lsNoise(rq + uRainT * 2.3);
        float rx = lsNoise(rq + vec2(0.06, 0.0) + uRainT * 2.3);
        float rz = lsNoise(rq + vec2(0.0, 0.06) + uRainT * 2.3);
        vec3 pudN = normalize(vec3((r0 - rx) * 1.6 * uRain, 1.0, (r0 - rz) * 1.6 * uRain));
        lsWorldN = normalize(mix(lsWorldN, pudN, edgeSoft));
        lsRough = mix(lsRough, 0.08 + uStorm * 0.12, edgeSoft);
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         normal = normalize((viewMatrix * vec4(lsWorldN, 0.0)).xyz);`
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
         // Storm skies are grey: desaturate and dim what the puddles reflect.
         float pg = dot(iblIrradiance, vec3(0.333));
         iblIrradiance = mix(iblIrradiance, vec3(pg) * 0.7, uStorm * 0.85);
         float rg = dot(radiance, vec3(0.333));
         radiance = mix(radiance, vec3(rg) * mix(1.0, 0.45, uStorm), uStorm);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = lsRough;`
      );
  };

  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'terrain';
  mesh.userData.uniforms = texUniforms;
  return mesh;
}
