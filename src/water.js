import * as THREE from 'three';
import { arroyoCenter, waterLevel, RIVER_HALF, southCenter, waterLevelSouth, SOUTH_END } from './terrain.js';
import { GLSL_NOISE } from './noise.js';

// The river: a ribbon of water following the channel, with flowing ripples,
// sky reflections from the environment map, depth colour and foam at the banks.
export function createRiver(scene, quality = 'high', which = 'main') {
  const step = quality === 'high' ? 3 : 5;
  const across = 10;
  const half = RIVER_HALF + 3.5;
  const pos = [];
  const uv = [];
  const idx = [];
  let rows = 0;
  let along = 0;
  let prev = null;
  const south = which === 'south';
  for (let s = -990; s <= (south ? SOUTH_END + 12 : 990); s += step) {
    // Main river is a function of z; the south river a function of x.
    const cx = south ? s : arroyoCenter(s);
    const z = south ? southCenter(s) : s;
    const y = south ? waterLevelSouth(s) : waterLevel(s);
    const dx = south ? 2 : arroyoCenter(s + 1) - arroyoCenter(s - 1);
    const dz = south ? southCenter(s + 1) - southCenter(s - 1) : 2;
    const len = Math.hypot(dx, dz);
    const nx = dz / len;
    const nz = -dx / len;
    if (prev) along += Math.hypot(cx - prev[0], z - prev[1]);
    prev = [cx, z];
    for (let j = 0; j <= across; j++) {
      const t = j / across * 2 - 1;
      pos.push(cx + nx * t * half, y, z + nz * t * half);
      uv.push(t, along);
    }
    if (rows > 0) {
      const a = (rows - 1) * (across + 1);
      const b = rows * (across + 1);
      for (let j = 0; j < across; j++) idx.push(a + j, b + j, a + j + 1, a + j + 1, b + j, b + j + 1);
    }
    rows++;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const uniforms = { uTime: { value: 0 }, uRain: { value: 0 }, uFlow: { value: 1.2 } };
  const mat = new THREE.MeshStandardMaterial({
    color: 0x2c3d36,
    roughness: 0.06,
    metalness: 0.0,
    transparent: true,
    opacity: 0.9,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vRiv;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
vRiv = uv;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vRiv;
uniform float uTime, uRain, uFlow;
${GLSL_NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float edgeT = abs(vRiv.x);
        // Shallow, sandy edges; deep green-brown middle.
        vec3 deep = vec3(0.07, 0.12, 0.1);
        vec3 shallow = vec3(0.28, 0.27, 0.2);
        diffuseColor.rgb = mix(deep, shallow, smoothstep(0.35, 0.95, edgeT));
        vec2 fp = vec2(vRiv.x * 6.0, vRiv.y * 0.35 - uTime * uFlow);
        float foam = smoothstep(0.82, 1.0, edgeT) * smoothstep(0.45, 0.75, lsNoise(fp * 3.0 + lsNoise(fp) * 2.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.73, 0.68), foam * 0.6);
        diffuseColor.a = mix(0.92, 0.55, smoothstep(0.7, 1.0, edgeT));
        // Ripples: two noise layers moving downstream at different speeds, plus rain rings.
        vec2 rp = vec2(vRiv.x * 4.0, vRiv.y * 0.25);
        mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
        float rip = lsFbm(rot * (rp * 2.2) + vec2(0.0, -uTime * uFlow * 0.9)) * 0.6
                  + lsFbm(rot * rot * (rp * 5.0) + vec2(uTime * 0.15, -uTime * uFlow * 1.6)) * 0.4;
        rip += uRain * lsNoise(vRiv * vec2(30.0, 3.0) + uTime * 4.0) * 0.8;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = lsBump(-vViewPosition, normal, rip, 0.3 * (1.0 - smoothstep(30.0, 200.0, length(vViewPosition))));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = 0.05 + uRain * 0.15 + foam * 0.5;`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'river';
  mesh.renderOrder = 1;
  scene.add(mesh);
  return {
    mesh,
    update(t, rain) {
      uniforms.uTime.value = t;
      uniforms.uRain.value = rain;
    },
  };
}
