import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { smoothstep } from './noise.js';

const SHADOW_SIZE = { low: 512, med: 1024, high: 2048 };

// Physically based sky + sun + image-based lighting rebuilt from that sky,
// so ambient light always matches the time of day.
export class Environment {
  constructor(renderer, scene, quality = 'high') {
    this.renderer = renderer;
    this.scene = scene;
    this.elevation = 7; // degrees above horizon: golden hour
    this.azimuth = 200;
    this.sunDir = new THREE.Vector3();
    this.dirty = true;
    this.envTimer = 0;
    this.dusk = 0.25;

    this.sky = new Sky();
    this.sky.scale.setScalar(10000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 5.5;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.8;
    u.cloudCoverage.value = 0.32;
    u.cloudDensity.value = 0.35;
    u.cloudScale.value = 0.00018;
    u.cloudSpeed.value = 0.000012;
    scene.add(this.sky);

    // A separate scene holding only the sky, rendered into the PMREM env map.
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(10000);
    this.envSky.material.uniforms = this.sky.material.uniforms; // shared
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const sm = SHADOW_SIZE[quality] ?? 2048;
    this.sun.shadow.mapSize.set(sm, sm);
    const s = this.sun.shadow.camera;
    s.left = -60;
    s.right = 60;
    s.top = 60;
    s.bottom = -60;
    s.near = 1;
    s.far = 1200;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.6;
    this.sun.shadow.radius = 2.5;
    scene.add(this.sun);
    scene.add(this.sun.target);

    // Faint bounce from the warm ground into shadowed sides.
    this.bounce = new THREE.HemisphereLight(0x9fb4d0, 0x8a5a3a, 0.25);
    scene.add(this.bounce);

    this.fog = new THREE.FogExp2(0xd9a27a, 0.0011);
    scene.fog = this.fog;

    this.update(new THREE.Vector3(), 0);
  }

  setElevation(deg) {
    this.elevation = THREE.MathUtils.clamp(deg, -4, 70);
    this.dirty = true;
  }

  setQuality(quality) {
    const sm = SHADOW_SIZE[quality] ?? 2048;
    if (this.sun.shadow.mapSize.x === sm) return;
    this.sun.shadow.mapSize.set(sm, sm);
    if (this.sun.shadow.map) {
      this.sun.shadow.map.depthTexture?.dispose();
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
  }

  update(focus, dt) {
    const u = this.sky.material.uniforms;
    u.time.value += dt;

    if (this.dirty) {
      const phi = THREE.MathUtils.degToRad(90 - this.elevation);
      const theta = THREE.MathUtils.degToRad(this.azimuth);
      this.sunDir.setFromSphericalCoords(1, phi, theta);
      u.sunPosition.value.copy(this.sunDir);

      const e = this.elevation;
      const golden = 1 - smoothstep(2, 25, e); // 1 near the horizon
      const night = 1 - smoothstep(-4, 2, e);
      this.dusk = 1 - smoothstep(-1, 11, e);

      // Sun colour: deep amber-orange near horizon, warm white at midday.
      const c = new THREE.Color().setRGB(1.0, 0.9 - golden * 0.38, 0.76 - golden * 0.54);
      this.sun.color.copy(c);
      this.sun.intensity = THREE.MathUtils.lerp(1.75, 2.3, golden) * (1 - night * 0.97);

      u.rayleigh.value = THREE.MathUtils.lerp(1.0, 2.4, golden);
      u.turbidity.value = THREE.MathUtils.lerp(4, 7.5, golden);

      const fogDay = new THREE.Color(0.68, 0.66, 0.64);
      const fogGold = new THREE.Color(0.75, 0.49, 0.35);
      const fogNight = new THREE.Color(0.08, 0.1, 0.16);
      this.fog.color.copy(fogDay).lerp(fogGold, golden).lerp(fogNight, night);
      this.bounce.intensity = 0.3 * (1 - night * 0.78);
      this.bounce.color.setRGB(0.62 - night * 0.32, 0.71 - night * 0.36, 0.82 - night * 0.25);
      this.bounce.groundColor.setRGB(0.56 + golden * 0.08, 0.36 - golden * 0.06, 0.23);

      this.scene.environmentIntensity = THREE.MathUtils.lerp(0.3, 0.36, golden) * (1 - night * 0.85) + 0.03;

      if (this.envRT) this.envRT.dispose();
      // Hide clouds while baking so the env map is smooth.
      const cov = u.cloudCoverage.value;
      u.cloudCoverage.value = 0;
      this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
      u.cloudCoverage.value = cov;
      this.scene.environment = this.envRT.texture;
      this.dirty = false;
      this.baseSun = this.sun.intensity;
      this.baseEnvI = this.scene.environmentIntensity;
      this.baseBounce = this.bounce.intensity;
      this.baseFog = this.fog.color.clone();
    }
    // Weather and night dim the light every frame without rebuilding the sky.
    const dim = this.weatherDim ?? 1;
    this.sun.intensity = this.baseSun * dim;
    this.scene.environmentIntensity = this.baseEnvI * (0.5 + 0.5 * dim);
    this.bounce.intensity = this.baseBounce * (0.6 + 0.4 * dim);

    // Shadow camera follows the player, snapped to texels to stop shimmering.
    const texel = (this.sun.shadow.camera.right * 2) / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx, focus.y, fz).addScaledVector(this.sunDir, 500);
    this.sun.target.updateMatrixWorld();
  }
}
