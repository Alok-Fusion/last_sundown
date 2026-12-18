import * as THREE from 'three';

// Kicked-up dust from hooves: a pooled particle system, cheap enough for the low preset.
export class HoofDust {
  constructor(scene, max = 400) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max).fill(99);
    this.life = new Float32Array(max).fill(1);
    this.size = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aAge', new THREE.BufferAttribute(new Float32Array(max), 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.geo = geo;
    this.uniforms = { uColor: { value: new THREE.Color(0.78, 0.6, 0.44) }, uScale: { value: 700 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aAge;
        attribute float aSize;
        uniform float uScale;
        varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float grow = 0.4 + aAge * 1.6;
          gl_PointSize = aSize * grow * uScale / max(-mv.z, 0.5);
          vA = aAge < 1.0 ? (1.0 - aAge) * smoothstep(0.0, 0.08, aAge) : 0.0;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.05, r) * vA * 0.6;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vz, strength = 1) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y + 0.05;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx + (Math.random() - 0.5) * 1.2;
    this.vel[i * 3 + 1] = 0.4 + Math.random() * 1.1 * strength;
    this.vel[i * 3 + 2] = vz + (Math.random() - 0.5) * 1.2;
    this.age[i] = 0;
    this.life[i] = 0.9 + Math.random() * 1.1;
    this.size[i] = (0.35 + Math.random() * 0.5) * (0.6 + strength * 0.6);
  }

  update(dt, sunColor, wind = 1) {
    const ages = this.geo.attributes.aAge.array;
    const wx = 0.4 * wind;
    const wz = 0.18 * wind;
    for (let i = 0; i < this.max; i++) {
      if (this.age[i] >= 99) continue;
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        this.age[i] = 99;
        ages[i] = 1;
        continue;
      }
      const k = Math.exp(-dt * 2.2); // air drag
      this.vel[i * 3] *= k;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - dt * 0.25;
      this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += (this.vel[i * 3] + wx) * dt; // drifts downwind
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += (this.vel[i * 3 + 2] + wz) * dt;
      ages[i] = t;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aAge.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    if (sunColor) this.uniforms.uColor.value.setRGB(0.55 + sunColor.r * 0.25, 0.42 + sunColor.g * 0.2, 0.32 + sunColor.b * 0.12);
  }
}
