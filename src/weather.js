import * as THREE from 'three';

const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];
function seasonWeight(p, center) {
  let d = Math.abs(p - center);
  if (d > 2) d = 4 - d;
  return Math.max(0, 1 - d * 1.25);
}

// Dynamic weather + a moving sun + automatic season cycle. Each weather state is a set of targets that the
// current state eases towards, so changes roll in over tens of seconds.
const PRESETS = {
  clear: { label: 'Clear', cloud: 0.22, density: 0.3, fog: 1.0, rain: 0, wind: 0.5, dim: 1.0, storm: 0, dust: 0 },
  cloudy: { label: 'Overcast', cloud: 0.62, density: 0.6, fog: 1.35, rain: 0, wind: 0.8, dim: 0.62, storm: 0.25, dust: 0 },
  rain: { label: 'Rain', cloud: 0.8, density: 0.72, fog: 1.9, rain: 0.5, wind: 1.0, dim: 0.42, storm: 0.55, dust: 0 },
  storm: { label: 'Thunderstorm', cloud: 0.95, density: 0.9, fog: 2.6, rain: 1.0, wind: 1.6, dim: 0.24, storm: 1.0, dust: 0 },
  dust: { label: 'Dust storm', cloud: 0.15, density: 0.25, fog: 4.2, rain: 0, wind: 2.2, dim: 0.55, storm: 0, dust: 1 },
};
// What can follow what (weights).
const NEXT = {
  clear: [['clear', 2], ['cloudy', 3], ['dust', 1]],
  cloudy: [['clear', 2], ['rain', 3], ['storm', 1]],
  rain: [['cloudy', 2], ['storm', 2], ['clear', 1]],
  storm: [['rain', 3], ['cloudy', 1]],
  dust: [['clear', 3], ['cloudy', 1]],
};
const KEYS = ['cloud', 'density', 'fog', 'rain', 'wind', 'dim', 'storm', 'dust'];

function pickNext(name) {
  const opts = NEXT[name];
  const total = opts.reduce((s, o) => s + o[1], 0);
  let r = Math.random() * total;
  for (const [n, w] of opts) if ((r -= w) <= 0) return n;
  return opts[0][0];
}

function rainLines(count) {
  const pos = new Float32Array(count * 6);
  const end = new Float32Array(count * 2);
  const seed = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = Math.random() * 60;
    const y = Math.random() * 30;
    const z = Math.random() * 60;
    const s = Math.random();
    for (let k = 0; k < 2; k++) {
      pos.set([x, y, z], i * 6 + k * 3);
      end[i * 2 + k] = k;
      seed[i * 2 + k] = s;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector2(1, 0.4) }, uLight: { value: 1 }, uSnow: { value: 0 } };
  const m = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime, uSnow;
      uniform vec3 uCam;
      uniform vec2 uWind;
      attribute float aEnd;
      attribute float aSeed;
      varying float vA;
      void main() {
        float speed = mix(11.0 + aSeed * 4.0, 2.8 + aSeed * 1.5, uSnow);
        vec3 rel;
        rel.y = mod(position.y * 0.8 - uTime * speed, 24.0) - 8.0;
        float drift = (rel.y + 8.0) * 0.12;
        float swirl = sin(uTime * 1.5 + aSeed * 14.0) * uSnow * 0.45;
        rel.x = mod(position.x * 0.6 - uCam.x + uWind.x * drift + swirl, 36.0) - 18.0;
        rel.z = mod(position.z * 0.6 - uCam.z + uWind.y * drift + cos(uTime * 1.3 + aSeed * 11.0) * uSnow * 0.45, 36.0) - 18.0;
        vec3 wp = vec3(uCam.x, uCam.y, uCam.z) + rel;
        vec3 vel = normalize(vec3(-uWind.x * 0.15, -1.0, -uWind.y * 0.15));
        wp -= vel * aEnd * mix(0.5 + aSeed * 0.3, 0.1, uSnow);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = length(rel);
        vA = smoothstep(19.0, 5.0, d) * smoothstep(0.3, 1.5, d);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLight, uSnow;
      varying float vA;
      void main() {
        vec3 col = mix(vec3(0.7, 0.73, 0.78), vec3(0.95, 0.97, 1.0), uSnow);
        gl_FragColor = vec4(col * uLight, mix(0.28, 0.68, uSnow) * vA);
      }`,
  });
  const lines = new THREE.LineSegments(g, m);
  lines.frustumCulled = false;
  lines.geometry.setDrawRange(0, 0);
  return { lines, uniforms, count };
}

export class Weather {
  constructor({ scene, env, audio, terrainUniforms, river, town, quality }) {
    this.env = env;
    this.audio = audio;
    this.terrainU = terrainUniforms;
    this.river = river;
    this.town = town;
    this.name = 'clear';
    this.cur = { ...PRESETS.clear };
    this.target = PRESETS.clear;
    this.timer = 150 + Math.random() * 90;
    this.wet = 0;
    this.flash = 0;
    this.flashT = 0;
    this.thunderAt = -1;
    this.day = 0.06; // 0 = sunrise, 0.5 = noon, 1 = sunset
    this.dayLength = 24 * 60; // seconds of daylight
    this.seasonProg = 0.25; // 0-1 Spring, 1-2 Summer, 2-3 Autumn, 3-4 Winter
    this.seasonLength = 150; // seconds per season (automatic cycle)
    this.seasonIdx = 0;
    this.onSeasonChange = null;
    this.winterFog = new THREE.Color(0.76, 0.81, 0.86);
    this.autumnFog = new THREE.Color(0.78, 0.58, 0.38);
    this.lastElev = -99;
    this.rain = rainLines(quality === 'high' ? 6000 : quality === 'med' ? 4500 : 2500);
    scene.add(this.rain.lines);
    // Overcast layer: greys the sky in storms, browns it in dust.
    this.hazeMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color() }, uAmount: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uAmount; varying vec3 vDir;
        void main(){ float h = smoothstep(-0.1, 0.6, vDir.y); gl_FragColor = vec4(uColor * (1.0 - h * 0.25), uAmount * (0.8 + 0.2 * (1.0 - h))); }`,
    });
    this.haze = new THREE.Mesh(new THREE.SphereGeometry(5000, 24, 12), this.hazeMat);
    this.haze.renderOrder = -1;
    this.haze.frustumCulled = false;
    scene.add(this.haze);
    this.stormGray = new THREE.Color(0.32, 0.34, 0.37);
    this.dustBrown = new THREE.Color(0.62, 0.46, 0.3);
  }

  set(name) {
    this.name = name;
    this.target = PRESETS[name];
    this.timer = 150 + Math.random() * 150;
  }

  // dawn/dusk dimming as the day wraps round through a short night.
  get nightDim() {
    const edge = Math.min(this.day, 1 - this.day);
    return THREE.MathUtils.smoothstep(edge, 0.0, 0.035) * 0.75 + 0.25;
  }

  get label() {
    const hour = 6 + this.day * 13;
    const h = Math.floor(hour);
    const m = Math.floor((hour - h) * 60 / 15) * 15;
    const ampm = h >= 12 ? 'pm' : 'am';
    const h12 = ((h + 11) % 12) + 1;
    const season = SEASONS[this.seasonIdx] || 'Spring';
    let wLabel = this.target.label;
    if (this.seasonIdx === 3) {
      if (this.name === 'rain') wLabel = 'Snowfall';
      else if (this.name === 'storm') wLabel = 'Blizzard';
    }
    return `${season} · ${wLabel} · ${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  shiftTime(dir) {
    this.day = (this.day + dir * 0.04 + 1) % 1;
    this.lastElev = -99;
  }

  update(dt, t, camPos) {
    // Weather changes.
    this.timer -= dt;
    if (this.timer <= 0) this.set(pickNext(this.name));
    const c = this.cur;
    for (const k of KEYS) c[k] = THREE.MathUtils.damp(c[k], this.target[k], 0.07, dt);

    // Automatic season progression.
    this.seasonProg = (this.seasonProg + dt / this.seasonLength) % 4;
    const nextSeasonIdx = Math.floor(this.seasonProg) % 4;
    if (nextSeasonIdx !== this.seasonIdx) {
      this.seasonIdx = nextSeasonIdx;
      this.onSeasonChange?.(SEASONS[nextSeasonIdx]);
    }
    const sSpring = seasonWeight(this.seasonProg, 0.5);
    const sAutumn = seasonWeight(this.seasonProg, 2.5);
    const sWinter = seasonWeight(this.seasonProg, 3.5);

    // Sun path: east to west; brief night at the wrap.
    this.day = (this.day + dt / this.dayLength) % 1;
    const elev = 2 + 58 * Math.sin(Math.PI * this.day);
    if (Math.abs(elev - this.lastElev) > 3 || this.lastElev < -90) {
      this.lastElev = elev;
      this.env.azimuth = 100 + 160 * this.day;
      this.env.setElevation(elev);
    }

    const env = this.env;
    const u = env.sky.material.uniforms;
    u.cloudCoverage.value = c.cloud;
    u.cloudDensity.value = c.density;
    u.cloudSpeed.value = 0.000012 * (0.6 + c.wind);
    env.weatherDim = c.dim * this.nightDim;
    env.fog.density = 0.0011 * c.fog * (1 + sWinter * 0.25);
    if (env.baseFog) {
      env.fog.color.copy(env.baseFog)
        .lerp(this.autumnFog, sAutumn * 0.22)
        .lerp(this.winterFog, sWinter * 0.45)
        .lerp(this.stormGray, c.storm * 0.75)
        .lerp(this.dustBrown, c.dust * 0.8)
        .multiplyScalar(0.55 + 0.45 * this.nightDim);
    }

    // Sky haze: storm grey or dust brown, tinted by the fog so it sits in the scene.
    this.haze.position.copy(camPos);
    const hz = Math.max(c.storm * 0.85, c.dust * 0.75);
    this.hazeMat.uniforms.uAmount.value = hz;
    this.hazeMat.uniforms.uColor.value.copy(env.fog.color).multiplyScalar(c.dust > c.storm ? 1.0 : 0.8 + this.flash * 0.6);

    // Rain / Snow streaks.
    const ru = this.rain.uniforms;
    ru.uTime.value = t;
    ru.uCam.value.copy(camPos);
    ru.uWind.value.set(1, 0.45).multiplyScalar(c.wind * 3);
    ru.uLight.value = 0.5 + 0.5 * c.dim + this.flash;
    ru.uSnow.value = sWinter;
    this.rain.lines.geometry.setDrawRange(0, Math.floor(this.rain.count * 2 * Math.min(1, c.rain)));

    // Ground gets wet in rain and dries slowly afterwards.
    this.wet = c.rain > 0.1 && sWinter < 0.5 ? Math.min(1, this.wet + dt * c.rain / 40) : Math.max(0, this.wet - dt / 150);
    if (this.terrainU) {
      this.terrainU.uWet.value = this.wet;
      this.terrainU.uRain.value = c.rain * (1 - sWinter);
      this.terrainU.uRainT.value = t;
      this.terrainU.uStorm.value = Math.max(c.storm, c.cloud * 0.6);
      this.terrainU.uSnow.value = sWinter;
      this.terrainU.uAutumn.value = sAutumn;
      this.terrainU.uSpring.value = sSpring;
    }
    this.seasons = { spring: sSpring, autumn: sAutumn, winter: sWinter };
    if (this.river) this.river.update(t, c.rain);
    if (this.town) this.town.wind = 0.6 + c.wind;

    // Lightning and thunder in storms.
    if (c.storm > 0.8 && c.rain > 0.6 && Math.random() < dt * 0.09) {
      this.flash = 1;
      this.flashT = 0;
      this.thunderAt = t + 0.6 + Math.random() * 2.4;
    }
    if (this.flash > 0) {
      this.flashT += dt;
      // Double flicker.
      this.flash = Math.max(0, 1 - this.flashT * 5) + (this.flashT > 0.12 && this.flashT < 0.2 ? 0.6 : 0);
    }
    if (this.thunderAt > 0 && t >= this.thunderAt) {
      this.thunderAt = -1;
      this.audio.thunder?.(0.5 + Math.random() * 0.5);
    }
    this.audio.setWeather?.(c.rain, c.wind);

    // Auto-exposure: the ground gets far more light at noon than at sunset.
    const sunUp = Math.sin(THREE.MathUtils.degToRad(Math.max(elev, 0)));
    const auto = THREE.MathUtils.clamp(Math.pow(0.24 / (sunUp * 0.9 + 0.1), 0.62), 0.42, 1.2);
    return { wind: c.wind, exposure: auto * (0.72 + 0.28 * c.dim) * (0.45 + 0.55 * this.nightDim) * (1 + this.flash * 2.2) };
  }
}
