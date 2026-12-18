import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

import { createTerrain, heightAt, slopeAt, riverDist, RIVER_HALF, forestMask, mesaMask, townDist, SETTLEMENTS } from './terrain.js';
import { setTextureQuality, whenTexturesReady } from './textures.js';
import { Environment } from './environment.js';
import { createVegetation, windU } from './vegetation.js';
import { buildRider, buildHorse, buildModelHorse, GAIT_SPEEDS } from './characters.js';
import { Audio } from './audio.js';
import { buildSculptedHorse } from './horse.js';
import { loadHorseModel } from './horseModel.js';
import { HoofDust } from './dust.js';
import { createTown } from './town.js';
import { Combat } from './combat.js';
import { Duel } from './duel.js';
import { Missions } from './missions.js';
import { createRiver } from './water.js';
import { Weather } from './weather.js';
import { Shop, SHOPS, LOOKS, COATS } from './shop.js';
import { Law } from './law.js';
import { Quests } from './quests.js';
import { UI } from './ui.js';
import { WEAPONS } from './combat.js';
import { Wildlife } from './wildlife.js';
import { Outlaw } from './npc.js';
import { bridgeHeight, roadDist } from './roads.js';

const $ = (id) => document.getElementById(id);

const SETTINGS_KEY = 'last-sundown-settings-v1';
let savedSettings = null;
try {
  savedSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY));
} catch {
  savedSettings = null;
}

// ---------------------------------------------------------------- renderer
const AA = new URLSearchParams(location.search).get('aa') !== '0';
const renderer = new THREE.WebGLRenderer({ antialias: AA, powerPreference: 'high-performance' });
// Integrated GPUs get a lighter profile. Override with ?q=high, ?q=med, or ?q=low.
const glInfo = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
const gpuName = glInfo ? renderer.getContext().getParameter(glInfo.UNMASKED_RENDERER_WEBGL) : '';
const qParam = new URLSearchParams(location.search).get('q');
let quality = ['low', 'med', 'high'].includes(qParam)
  ? qParam
  : ['low', 'med', 'high'].includes(savedSettings?.quality)
    ? savedSettings.quality
    : (/Intel|UHD|Iris|Mali|Adreno|PowerVR|SwiftShader/i.test(gpuName) ? 'low' : 'high');
setTextureQuality(quality);
const MAX_RATIO = 1; // 1 CSS pixel per pixel: at 1.25x display scaling the GTX 1650 dropped below 60 fps in town
let pixelRatio = MAX_RATIO;
renderer.setPixelRatio(pixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 6000);

// ---------------------------------------------------------------- post (allocated only when enabled)
let rt = null;
let composer = null;
let renderPass = null;
let gtao = null;
let bloom = null;
let outputPass = null;
let grade = null;
let gtaoEnabled = false; // O toggles; costly on laptops

const GRADE_SHADER = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2() } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform vec2 uRes; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c += vec3(0.025, 0.008, -0.018) * smoothstep(0.35, 1.0, l);
      c += vec3(-0.01, 0.0, 0.018) * (1.0 - smoothstep(0.0, 0.35, l));
      vec2 d = vUv - 0.5;
      c *= mix(0.7, 1.0, smoothstep(0.85, 0.2, length(d * vec2(1.0, 0.8))));
      float n = fract(sin(dot(vUv * uRes + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
      c += (n - 0.5) * 0.022;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

function disposePostProcessing() {
  if (gtao) { gtao.dispose(); gtao = null; }
  if (bloom) { bloom.dispose(); bloom = null; }
  if (outputPass) { outputPass.dispose(); outputPass = null; }
  if (grade) { grade.dispose(); grade = null; }
  if (renderPass) { renderPass.dispose?.(); renderPass = null; }
  if (composer) { composer.dispose(); composer = null; }
  if (rt) { rt.dispose(); rt = null; }
}

function syncPostProcessing() {
  disposePostProcessing();
  const vig = $('vignette');
  if (vig) vig.style.display = quality === 'low' ? '' : 'none';
  if (quality === 'low') return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  rt = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    samples: quality === 'high' ? 2 : 0,
  });
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pixelRatio);
  renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  if (gtaoEnabled) {
    gtao = new GTAOPass(scene, camera, w, h);
    gtao.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.5, thickness: 2, scale: 1, samples: 12 });
    gtao.blendIntensity = 0.85;
    composer.addPass(gtao);
  }
  if (quality === 'high') {
    bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.12, 0.5, 2.5);
    composer.addPass(bloom);
  }
  outputPass = new OutputPass();
  composer.addPass(outputPass);
  grade = new ShaderPass(GRADE_SHADER);
  grade.uniforms.uRes.value.set(w, h);
  composer.addPass(grade);
}

syncPostProcessing();

// ---------------------------------------------------------------- world
let env, terrain, veg, rider, horse, hoofDust, town, combat, duel, missions, river, weather, shop, law, quests, ui;
let duelSource = null;
let river2, wildlife;
// Ground height including bridge decks.
const groundAt = (x, z) => Math.max(heightAt(x, z), bridgeHeight(x, z));
const SAVE_KEY = 'last-sundown-save-v1';
const state = { owned: [], look: 'look_default', coat: 'coat_bay', weapon: 'revolver', autoAim: true };
let restored = false;
let colliders = [];
let vegColliders = [];
let dustAcc = 0;
const audio = new Audio();
if (typeof savedSettings?.volume === 'number') audio.setVolume(savedSettings.volume);

function setLoadProgress(pct, stage) {
  const fill = $('loadFill');
  const st = $('loadStage');
  const pc = $('loadPct');
  if (fill) fill.style.width = `${pct}%`;
  if (st) st.textContent = stage;
  if (pc) pc.textContent = `${pct}%`;
}
const nextPaint = () => new Promise((r) => requestAnimationFrame(() => r()));

async function buildWorld() {
  setLoadProgress(8, 'Setting up sky & sun lighting…');
  await nextPaint();
  env = new Environment(renderer, scene, quality);

  setLoadProgress(22, 'Sculpting valley terrain & sandstone mesas…');
  await nextPaint();
  terrain = createTerrain(quality);
  scene.add(terrain);

  setLoadProgress(36, 'Carving rivers & bridges…');
  await nextPaint();
  river = createRiver(scene, quality);
  river2 = createRiver(scene, quality, 'south');
  for (const m of [terrain, river.mesh, river2.mesh]) {
    m.updateMatrixWorld(true);
    m.matrixAutoUpdate = false;
    m.matrixWorldAutoUpdate = false;
  }

  setLoadProgress(52, 'Planting pine forests & desert flora…');
  await nextPaint();
  veg = createVegetation(scene, quality);

  setLoadProgress(68, 'Building Dustwater & 4 frontier towns…');
  await nextPaint();
  town = createTown(scene, quality);
  weather = new Weather({ scene, env, audio, terrainUniforms: terrain.userData.uniforms, river, town, quality });
  weather.onSeasonChange = (season) => {
    if (started && missions) missions.toast(`<b>${season}</b> has arrived in the valley.`, 3600);
  };
  colliders = town.colliders;
  vegColliders = veg.colliders || [];
  hoofDust = new HoofDust(scene, quality === 'high' ? 500 : 300);

  setLoadProgress(80, 'Populating wildlife, riders & wagons…');
  await nextPaint();
  wildlife = new Wildlife(scene, quality);
  wildlife.onAttack = (dmg, fromPos) => {
    if (fight.dead) return;
    if (player.mounted && !steed.dead && Math.random() < 0.45) damageHorse(dmg);
    else combat.damage(dmg, fromPos);
  };
  rider = buildRider({ ...LOOKS.look_default, seed: 4242, longGuns: true });
  scene.add(rider.root);

  // Sculpted, skinned horse built in code (src/horse.js), or the earlier rigged model with ?horse=model.
  if (new URLSearchParams(location.search).get('horse') === 'model') {
    try {
      horse = buildModelHorse(await loadHorseModel());
    } catch {
      horse = buildSculptedHorse();
    }
  } else horse = buildSculptedHorse({ color: COATS.coat_bay });
  horse.root.rotation.order = 'YXZ';
  scene.add(horse.root);

  combat = new Combat({ scene, camera, audio, dust: hoofDust });
  combat.onHit = (hit) => {
    if (hit?.npc?.isAnimal && hit.killed) {
      const val = hit.npc.peltValue || 12;
      missions.money += val;
      missions.updateMoney();
      missions.toast(`Clean kill. <b>+$${val}</b> for the pelt.`, 2200);
    }
    const me = player.mounted ? steed.pos : player.pos;
    if (hit?.npc?.isCivilian) law.crime(hit.killed ? 'kill' : 'shot', me);
    else if (hit?.npc?.isLaw) law.crime(hit.killed ? 'lawman' : 'shot', me);
  };
  duel = new Duel({ camera, audio });
  missions = new Missions({ scene, town, audio, combat, getHorseRoot: () => horse.root });
  missions.onChange = saveGame;
  law = new Law({ scene, town, audio });
  law.toast = (m) => missions.toast(m, 4200);
  law.onChange = saveGame;
  quests = new Quests({ scene, town, audio, toast: (m, ms) => missions.toast(m, ms), onChange: saveGame, getHorseRoot: () => horse.root });
  ui = new UI({
    town: () => town,
    quests: () => quests,
    missions: () => missions,
    law: () => law,
    state: () => state,
    combat: () => combat,
    playerPos: () => (player.mounted ? steed.pos : player.pos),
    playerYaw: () => (player.mounted ? steed.yaw : player.yaw),
    horsePos: () => steed.pos,
    toggleAutoAim: () => {
      state.autoAim = !state.autoAim;
      missions.toast(`Auto-aim ${state.autoAim ? 'on' : 'off'}`);
      showAutoAim();
      saveGame();
    },
  });
  shop = new Shop({
    getState: () => ({ money: missions.money, owned: state.owned, look: state.look, coat: state.coat, weapon: combat.weapon }),
    buy: (it) => {
      missions.money -= it.price;
      if (!it.repeatable) state.owned.push(it.id);
      missions.updateMoney();
      applyUpgrades();
      if (it.id === 'tonic' || it.id === 'bandage') {
        combat.health = combat.maxHealth;
        $('hurt').style.opacity = '0';
      } else if (it.id === 'ammo_box') {
        for (const k of Object.keys(combat.ammoBy)) combat.ammoBy[k] = WEAPONS[k].mag;
        combat.steady = 1;
      } else if (it.id === 'oats') {
        steed.stamina = 1;
        steed.winded = false;
        steed.health = steed.maxHealth;
        if (steed.dead) reviveHorse(true);
      }
      saveGame();
    },
    equip: (it) => {
      if (it.kind === 'look') setLook(it.id);
      else if (it.kind === 'coat') setCoat(it.id);
      else if (it.kind === 'weapon') selectWeapon(it.id.slice(2));
      saveGame();
    },
    audio,
  });

  // Compile every shader now (including hidden vegetation chunks, a camp and gun effects)
  // so nothing stutters the first time it comes into view.
  const cleanup = missions.prewarm(town.spawn.clone().add(new THREE.Vector3(0, 0, 8)));
  const hidden = [];
  scene.traverse((o) => {
    if (!o.visible) {
      hidden.push(o);
      o.visible = true;
    }
  });
  camera.position.set(0, 20, 30);
  camera.lookAt(0, 0, 0);
  try {
    await renderer.compileAsync(scene, camera);
  } catch {
    renderer.compile(scene, camera);
  }
  setLoadProgress(92, 'Uploading textures & compiling shaders…');
  await whenTexturesReady();
  // One real frame with everything visible uploads all textures and fills the shadow map.
  renderer.render(scene, camera);
  camera.position.set(0, 3, -20);
  camera.lookAt(0, 2, 20);
  renderer.render(scene, camera);
  hidden.forEach((o) => (o.visible = false));
  cleanup();
  setLoadProgress(100, 'Ready to ride.');
}

// ---------------------------------------------------------------- state
const player = { pos: new THREE.Vector3(1.5, 0, -8), yaw: Math.PI, yawRate: 0, vx: 0, vz: 0, speed: 0, mounted: false, stepPhase: 0 };
const steed = {
  pos: new THREE.Vector3(4.2, 0, -4),
  yaw: Math.PI,
  speed: 0,
  level: 0,
  cruise: 2, // gait W rides at: 1 walk, 2 trot, 3 canter
  winded: false,
  stamina: 1,
  health: 100,
  maxHealth: 100,
  dead: false,
  deadT: 0,
  yawRate: 0,
  pitch: 0,
  roll: 0,
  called: false,
};
const cam = { yaw: 0, pitch: 0.16, dist: 4.2, distMounted: 7, zoom: 1, lastMouse: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), focus: new THREE.Vector3(), colDist: 7, aimK: 0 };
const fight = { aimHeld: false, aimToggle: false, lastShot: -9, dead: false, deadT: 0, timeScale: 1 };

const keys = new Set();
let locked = false;
let started = false;
let paused = false;
let showFps = false;
let lastPointerUnlockAt = 0;

const QUALITY_INFO = {
  low: '256×256 terrain · 512px textures & shadows · Direct render',
  med: '360×360 terrain · 1024px textures & shadows · Color grade',
  high: '640×640 terrain · 2048px textures & shadows · Bloom & MSAA',
};

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ quality, volume: audio.volume }));
  } catch {
    // ignore storage errors
  }
}

function renderPauseUI() {
  const el = $('pause');
  if (!el) return;
  for (const btn of el.querySelectorAll('[data-quality]')) {
    btn.classList.toggle('active', btn.dataset.quality === quality);
  }
  const tag = $('pauseQualTag');
  if (tag) tag.textContent = quality.toUpperCase();
  const desc = $('pauseQualDesc');
  if (desc) desc.textContent = QUALITY_INFO[quality] || '';
  const vol = $('pauseVol');
  const volPct = Math.round(audio.volume * 100);
  if (vol) vol.value = String(volPct);
  const volLabel = $('pauseVolLabel');
  if (volLabel) volLabel.textContent = `${volPct}%`;
  const aimBtn = $('pauseAimBtn');
  if (aimBtn) aimBtn.textContent = `Auto-aim: ${state.autoAim ? 'ON' : 'OFF'}`;
  const fpsBtn = $('pauseFpsBtn');
  if (fpsBtn) fpsBtn.textContent = `FPS HUD: ${showFps ? 'ON' : 'OFF'}`;
  const saveBtn = $('pauseSaveBtn');
  if (saveBtn) {
    saveBtn.style.display = started ? '' : 'none';
    saveBtn.textContent = 'Save Game';
  }
}

function setPaused(v) {
  paused = !!v;
  keys.clear();
  fight.aimHeld = false;
  dragging = false;
  if (paused && document.pointerLockElement === renderer.domElement) {
    document.exitPointerLock?.();
  }
  $('pause')?.classList.toggle('show', paused);
  if (paused) renderPauseUI();
}

async function setQuality(next) {
  if (!['low', 'med', 'high'].includes(next) || next === quality) return;
  quality = next;
  if (quality === 'low') gtaoEnabled = false;
  setTextureQuality(quality);
  if (env) env.setQuality(quality);
  if (terrain) {
    const prevU = terrain.userData.uniforms;
    const nextTerrain = createTerrain(quality);
    nextTerrain.userData.uniforms.uWet.value = prevU.uWet.value;
    nextTerrain.userData.uniforms.uRain.value = prevU.uRain.value;
    nextTerrain.userData.uniforms.uRainT.value = prevU.uRainT.value;
    nextTerrain.userData.uniforms.uStorm.value = prevU.uStorm.value;
    nextTerrain.updateMatrixWorld(true);
    nextTerrain.matrixAutoUpdate = false;
    nextTerrain.matrixWorldAutoUpdate = false;
    scene.remove(terrain);
    terrain.geometry.dispose();
    terrain.material.dispose();
    terrain = nextTerrain;
    scene.add(terrain);
    if (weather) weather.terrainU = terrain.userData.uniforms;
  }
  syncPostProcessing();
  await whenTexturesReady();
  saveSettings();
  renderPauseUI();
}

const posterOpen = () => missions && missions.state === 'poster';
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
if (isTouch) document.body.classList.add('touch');
const joy = { id: null, cx: 0, cy: 0, x: 0, y: 0, sprint: false };
let touchSteady = false;
let touchSprint = false;

function showBtn(id, on, label = null) {
  const el = $(id);
  if (!el) return;
  el.style.display = on ? 'flex' : 'none';
  if (on && label !== null && el.textContent !== label) el.textContent = label;
}

function updateTouchHud(aiming, me, t) {
  const ns = law.nearestStation(me);
  const canPay = law.bounty > 0 && ns && ns.dist < 4.2;
  const nearSh = !player.mounted && nearShop(player.pos);
  const hasPrompt = !!(quests.prompt(me) || missions.prompt(me));
  const nearHorse = !player.mounted && !steed.dead && player.pos.distanceTo(steed.pos) < 3.2;

  let useLabel = null;
  if (player.mounted) useLabel = 'Dismount';
  else if (hasPrompt) useLabel = 'Use';
  else if (canPay) useLabel = `Pay $${law.bounty}`;
  else if (nearSh) useLabel = 'Shop';
  else if (nearHorse) useLabel = 'Mount';

  const blockedUi = fight.dead || duel.active || posterOpen() || shop.open || ui.open || !!quests.dialogue;
  showBtn('tUse', !blockedUi && !!useLabel, useLabel);
  showBtn('tWhistle', !blockedUi && !player.mounted && (player.pos.distanceTo(steed.pos) > 4 || steed.dead), 'Whistle');
  showBtn('tPace', !blockedUi && player.mounted, ['Stand', 'Walk', 'Trot', 'Canter'][steed.cruise] || 'Pace');
  const movingOnFoot = !player.mounted && !aiming && (Math.hypot(joy.x, joy.y) > 0.15 || player.speed > 0.3);
  showBtn('tSpur', !blockedUi && (player.mounted || movingOnFoot), player.mounted ? 'Gallop' : 'Sprint');
  $('tSpur')?.classList.toggle('active', touchSprint);

  const hostileNear = hostileTargets().some((n) => n.pos && n.pos.distanceTo(me) < 42);
  const showFire = !fight.dead && (aiming || duel.active || combat.steadyOn || hostileNear || t - fight.lastShot < 4);
  showBtn('tShoot', showFire, duel.active ? 'DRAW' : 'Fire');
  showBtn('tReload', !blockedUi && combat.ammo < combat.maxAmmo && combat.reloadT <= 0, 'Reload');
  showBtn('tSteady', !blockedUi && aiming && combat.steady > 0.08, 'Steady');
  showBtn('tBribe', !blockedUi && (law.stars > 0 || law.bounty > 0) && law.nearest && law.nearest.d < 25, 'Bribe');
  showBtn('tAim', !fight.dead && !duel.active, 'Aim');
  const gunNames = { revolver: 'Revolver', rifle: 'Rifle', shotgun: 'Shotgun', sharps: 'Sharps' };
  showBtn('tGun', !blockedUi, gunNames[combat.weapon] || 'Gun');

  $('tAim')?.classList.toggle('active', aiming);
  $('tSteady')?.classList.toggle('active', combat.steadyOn);
}

function onTouchTap(id, fn) {
  const el = $(id);
  if (!el) return;
  let touched = false;
  el.addEventListener('touchend', (e) => {
    e.preventDefault();
    e.stopPropagation();
    touched = true;
    fn();
  }, { passive: false });
  el.addEventListener('click', (e) => {
    if (touched) { touched = false; return; }
    fn();
  });
}

function interactAction() {
  const at = player.mounted ? steed.pos : player.pos;
  const shopName = nearShop(at);
  const ns = law.nearestStation(at);
  const nearFolk = town.folk.find((f) => f.alive && f.flee <= 0 && f.r.root.position.distanceTo(at) < 3.0);
  if (quests.interact(at, steed.pos)) {
    // a conversation or quest item
  } else if (missions.interact(at, steed.pos)) {
    // handled by the bounty system
  } else if (law.bounty > 0 && ns && ns.dist < 4.2) {
    missions.toast(law.payOff(missions));
  } else if (shopName && !player.mounted) shop.show(shopName);
  else if (!player.mounted && steed.pos.distanceTo(at) < 3.2 && !steed.dead) mountRider();
  else if (player.mounted) dismountRider();
  else if (nearFolk) {
    missions.toast(`“${town.randomLine({ wanted: law.bounty > 0, storm: weather.cur.storm, dusk: env.dusk })}”`, 3600);
  } else toggleMount();
}

window.addEventListener('keydown', (e) => {
  const k = e.code;
  if (paused) {
    if (k === 'Escape') setPaused(false);
    return;
  }
  if (!started) return;
  if (shop && shop.open) {
    if (/^Digit[1-9]$/.test(k)) {
      const msg = shop.choose(Number(k.slice(5)) - 1);
      if (msg) missions.toast(msg);
    }
    if (k === 'KeyX' || k === 'Escape' || k === 'KeyE') shop.close();
    return;
  }
  if (k === 'Escape') {
    if (performance.now() - lastPointerUnlockAt < 180) return;
    if (ui.open) {
      ui.toggleMap(false);
      ui.toggleInfo(false);
    } else if (posterOpen()) {
      missions.closePoster();
    } else if (!fight.dead && !duel.active && !quests.dialogue) {
      setPaused(true);
    }
    return;
  }
  if (keys.has(k)) return;
  keys.add(k);
  if (fight.dead || duel.active) return;
  if (quests.dialogue) {
    if (k === 'KeyE' || k === 'Space' || k === 'Enter') quests.advanceDialogue();
    return;
  }
  if (k === 'KeyM') ui.toggleMap();
  if (k === 'KeyI') ui.toggleInfo();
  if (ui.open) {
    if (k === 'Escape' || k === 'KeyX') ui.toggleMap(false), ui.toggleInfo(false);
    return;
  }
  if (k === 'Digit1') selectWeapon('revolver');
  if (k === 'Digit2') selectWeapon('rifle');
  if (k === 'Digit3') selectWeapon('shotgun');
  if (k === 'Digit4') selectWeapon('sharps');
  if (k === 'KeyT') ui.g.toggleAutoAim();
  if (k === 'KeyB') {
    const msg = law.bribe(missions, player.mounted ? steed.pos : player.pos);
    if (msg) missions.toast(msg);
  }
  if (posterOpen()) {
    if (k === 'KeyE') missions.interact(player.pos, steed.pos);
    if (k === 'KeyX' || k === 'Escape') missions.closePoster();
    return;
  }
  if (k === 'KeyE') interactAction();
  if (k === 'KeyH') whistle();
  if (k === 'KeyR') combat.reload();
  if (k === 'KeyF') fight.aimToggle = !fight.aimToggle;
  if (k === 'BracketLeft') weather.shiftTime(-1);
  if (k === 'BracketRight') weather.shiftTime(1);
  if (k === 'KeyK') weather.set(['clear', 'cloudy', 'rain', 'storm', 'dust'][(['clear', 'cloudy', 'rain', 'storm', 'dust'].indexOf(weather.name) + 1) % 5]);
  if (k === 'KeyO') {
    if (quality === 'low') {
      missions.toast('Ambient occlusion is disabled on Low quality');
    } else {
      gtaoEnabled = !gtaoEnabled;
      syncPostProcessing();
      missions.toast(`Ambient occlusion ${gtaoEnabled ? 'on' : 'off'}`);
    }
  }
  if (k === 'F3') {
    showFps = !showFps;
    $('fps').style.display = showFps ? 'block' : 'none';
    e.preventDefault();
  }
  if (player.mounted && k === 'KeyC') steed.cruise = steed.cruise >= 3 ? 1 : steed.cruise + 1;
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => {
  keys.clear();
  fight.aimHeld = false;
});

const overlay = $('overlay');
// Pointer lock is refused in some embedded browsers; fall back to drag-to-look.
let dragLook = false;
let dragging = false;
function lockPointer() {
  if (isTouch) {
    dragLook = true;
    return;
  }
  if (dragLook) return;
  try {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => (dragLook = true));
  } catch {
    dragLook = true;
  }
}
function startGame() {
  if (!missions) return;
  audio.start();
  if (!started && restored) missions.toast(`Welcome back. <b>$${missions.money}</b> in your purse.`);
  started = true;
  overlay.classList.add('hidden');
  lockPointer();
}
overlay.addEventListener('click', startGame);
$('playBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  startGame();
});
$('titleSettingsBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setPaused(true);
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('mousedown', (e) => {
  if (paused) return;
  dragging = true;
  if (started && !locked) lockPointer();
  if (!started || fight.dead) return;
  if (e.button === 2) fight.aimHeld = true;
  if (e.button === 0) {
    if (duel.active) duel.onClick();
    else if (combat.steadyOn) combat.mark(allTargets());
    else if (!posterOpen() && !ui.open && !quests.dialogue && !shop.open) shoot();
  }
});
window.addEventListener('mouseup', (e) => {
  dragging = false;
  if (e.button === 2) fight.aimHeld = false;
});
document.addEventListener('pointerlockchange', () => {
  const wasLocked = locked;
  locked = document.pointerLockElement === renderer.domElement;
  overlay.classList.toggle('hidden', locked || started);
  if (wasLocked && !locked && started && !paused && !shop?.open && !ui?.open && !posterOpen() && !quests?.dialogue && !duel?.active && !fight.dead) {
    lastPointerUnlockAt = performance.now();
    setPaused(true);
  }
});
document.addEventListener('mousemove', (e) => {
  if (paused) return;
  if (duel && duel.active) {
    duel.onMouse(e.movementX, e.movementY);
    return;
  }
  if (!locked && !(dragLook && dragging)) return;
  const sens = cam.aimK > 0.5 ? 0.55 : 1;
  cam.yaw -= e.movementX * 0.0022 * sens;
  cam.pitch = THREE.MathUtils.clamp(cam.pitch + e.movementY * 0.0019 * sens, -0.5, 1.25);
  cam.lastMouse = performance.now();
});
window.addEventListener('wheel', (e) => {
  if (paused) return;
  cam.zoom = THREE.MathUtils.clamp(cam.zoom + Math.sign(e.deltaY) * 0.12, 0.55, 2.2);
});

function mountRider() {
  player.mounted = true;
  player.vx = 0;
  player.vz = 0;
  player.speed = 0;
  player.yawRate = 0;
  steed.called = false;
  scene.remove(rider.root);
  horse.saddleAnchor.add(rider.root);
  rider.root.position.set(0, 0.02, 0);
  rider.root.rotation.set(0, 0, 0);
  steed.level = 0;
  audio.mount();
}

function dismountRider() {
  player.mounted = false;
  player.vx = 0;
  player.vz = 0;
  player.speed = 0;
  player.yawRate = 0;
  horse.saddleAnchor.remove(rider.root);
  scene.add(rider.root);
  const dirs = [
    new THREE.Vector3(Math.cos(steed.yaw), 0, -Math.sin(steed.yaw)),
    new THREE.Vector3(-Math.cos(steed.yaw), 0, Math.sin(steed.yaw)),
    new THREE.Vector3(-Math.sin(steed.yaw), 0, -Math.cos(steed.yaw)),
    new THREE.Vector3(Math.sin(steed.yaw), 0, Math.cos(steed.yaw)),
  ];
  let placed = false;
  for (const d of dirs) {
    const cx = steed.pos.x + d.x * 1.15;
    const cz = steed.pos.z + d.z * 1.15;
    if (!blocked(cx, cz, 0.35)) {
      player.pos.set(cx, groundAt(cx, cz), cz);
      placed = true;
      break;
    }
  }
  if (!placed) player.pos.copy(steed.pos);
  player.yaw = steed.yaw;
  steed.level = 0;
  audio.mount();
}

function toggleMount() {
  if (player.mounted) dismountRider();
  else if (!steed.dead && player.pos.distanceTo(steed.pos) < 3.2) mountRider();
  else if (steed.dead && player.pos.distanceTo(steed.pos) < 3.2) missions.toast('Your horse is dead. Wait a moment or visit a Livery Stable.');
}

function damageHorse(amount) {
  if (steed.dead) return;
  steed.health = Math.max(0, steed.health - amount);
  if (steed.health <= 0) {
    steed.dead = true;
    steed.deadT = 0;
    steed.speed = 0;
    steed.called = false;
    if (player.mounted) dismountRider();
    missions.toast('<b>Your horse was killed!</b> A stray will find you soon, or visit a Livery Stable.', 4500);
  }
}

function reviveHorse(nearPlayer = false) {
  steed.dead = false;
  steed.deadT = 0;
  steed.health = steed.maxHealth;
  steed.stamina = 1;
  steed.winded = false;
  if (nearPlayer) {
    steed.pos.set(player.pos.x + 6, 0, player.pos.z + 6);
    steed.pos.y = groundAt(steed.pos.x, steed.pos.z);
  }
  horse.root.rotation.set(0, steed.yaw, 0);
}

function whistle() {
  audio.whistle();
  if (steed.dead && steed.deadT > 18) {
    reviveHorse(true);
    missions.toast('A fresh mount answers your whistle.');
  }
  if (!player.mounted && !steed.dead) steed.called = true;
}

// ---------------------------------------------------------------- upgrades & saving
function nearShop(pos) {
  for (const name of Object.keys(SHOPS)) {
    const f = town.fronts[name];
    if (f && Math.hypot(f.x - pos.x, f.z - pos.z) < 3.4) return name;
  }
  return null;
}

function applyUpgrades() {
  const o = new Set(state.owned);
  combat.spreadMul = o.has('barrel') ? 0.6 : 1;
  combat.reloadTime = o.has('loader') ? 0.9 : 1.6;
  combat.dmgMul = o.has('rounds') ? 1.4 : 1;
  combat.steadyDrain = o.has('focus') ? 0.13 : 0.22;
  combat.maxHealth = o.has('tonic') ? 130 : 100;
  combat.health = Math.min(combat.health, combat.maxHealth);
  combat.regenDelay = o.has('salve') ? 1.5 : 3;
  combat.regenRate = o.has('salve') ? 36 : 18;
  steed.drainMul = o.has('bloodline') ? 0.5 : 1;
  GAIT_SPEEDS.gallop = o.has('shoes') ? 15 : 13;
}

function disposeHierarchy(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const skeletons = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.skeleton) skeletons.add(obj.skeleton);
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (!m) continue;
        materials.add(m);
        for (const v of Object.values(m)) {
          if (v && v.isTexture) textures.add(v);
        }
      }
    }
  });
  for (const g of geometries) g.dispose();
  for (const t of textures) t.dispose();
  for (const m of materials) m.dispose();
  for (const s of skeletons) s.dispose();
}

function setLook(id) {
  if (!LOOKS[id]) return;
  state.look = id;
  const old = rider;
  const parent = old.root.parent || scene;
  rider = buildRider({ ...LOOKS[id], seed: 4242, longGuns: true });
  rider.setWeapon(combat.weapon);
  rider.root.position.copy(old.root.position);
  rider.root.rotation.copy(old.root.rotation);
  parent.remove(old.root);
  disposeHierarchy(old.root);
  parent.add(rider.root);
}

function setCoat(id) {
  if (!COATS[id]) return;
  state.coat = id;
  const old = horse;
  horse = buildSculptedHorse({ color: COATS[id] });
  horse.root.rotation.order = 'YXZ';
  horse.root.position.copy(old.root.position);
  horse.root.rotation.copy(old.root.rotation);
  if (player.mounted) {
    old.saddleAnchor.remove(rider.root);
    horse.saddleAnchor.add(rider.root);
  }
  if (missions.carriedBody) horse.root.add(missions.carriedBody);
  if (quests?.carried) horse.root.add(quests.carried);
  scene.remove(old.root);
  disposeHierarchy(old.root);
  scene.add(horse.root);
}

let resettingGame = false;
function saveGame() {
  if (resettingGame || !missions || !weather || duel?.active || fight.dead) return;
  const data = {
    v: 1,
    savedAt: Date.now(),
    money: missions.money,
    claimed: missions.claimed,
    owned: state.owned,
    look: state.look,
    coat: state.coat,
    health: Math.round(combat.health),
    player: { x: player.pos.x, z: player.pos.z, yaw: player.yaw, mounted: player.mounted },
    horse: { x: steed.pos.x, z: steed.pos.z, yaw: steed.yaw, stamina: steed.stamina, cruise: steed.cruise },
    cam: { yaw: cam.yaw, zoom: cam.zoom },
    day: weather.day,
    weather: weather.name,
    bounty: missions.serialize(),
    weapon: combat.weapon,
    autoAim: state.autoAim,
    ammo: combat.ammoBy,
    law: { bounty: law.bounty },
    quests: quests.serialize(),
  };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or blocked: the game still plays, it just won't remember.
  }
}

function loadGame() {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem(SAVE_KEY));
  } catch {
    d = null;
  }
  if (!d || d.v !== 1) return false;
  missions.money = d.money ?? missions.money;
  missions.claimed = d.claimed ?? missions.claimed;
  state.owned = Array.isArray(d.owned) ? d.owned : [];
  if (d.look && d.look !== state.look) setLook(d.look);
  if (d.coat && d.coat !== state.coat) setCoat(d.coat);
  applyUpgrades();
  combat.health = Math.min(combat.maxHealth, d.health ?? combat.maxHealth);
  if (d.player) {
    player.pos.set(d.player.x, 0, d.player.z);
    player.pos.y = heightAt(player.pos.x, player.pos.z);
    player.yaw = d.player.yaw ?? player.yaw;
  }
  if (d.horse) {
    steed.pos.set(d.horse.x, 0, d.horse.z);
    steed.pos.y = heightAt(steed.pos.x, steed.pos.z);
    steed.yaw = d.horse.yaw ?? steed.yaw;
    steed.stamina = d.horse.stamina ?? 1;
    steed.cruise = d.horse.cruise ?? 2;
    horse.root.position.copy(steed.pos);
    horse.root.rotation.set(0, steed.yaw, 0);
  }
  if (d.cam) {
    cam.yaw = d.cam.yaw ?? cam.yaw;
    cam.zoom = d.cam.zoom ?? 1;
  }
  if (typeof d.day === 'number') weather.day = d.day;
  if (d.weather) {
    weather.set(d.weather);
    Object.assign(weather.cur, weather.target);
  }
  weather.lastElev = -99;
  missions.restore(d.bounty);
  quests.restore(d.quests);
  if (d.law) law.bounty = d.law.bounty || 0;
  if (typeof d.autoAim === 'boolean') state.autoAim = d.autoAim;
  if (d.ammo) Object.assign(combat.ammoBy, d.ammo);
  if (d.weapon && WEAPONS[d.weapon] && (d.weapon !== 'sharps' || state.owned.includes('w_sharps'))) {
    combat.weapon = d.weapon;
    state.weapon = d.weapon;
    rider.setWeapon(d.weapon);
  }
  missions.updateMoney();
  if (d.player?.mounted) mountRider();
  return true;
}

// ---------------------------------------------------------------- helpers
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _m = new THREE.Vector3();

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function blocked(x, z, r) {
  for (const c of colliders) {
    if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) return true;
  }
  for (const vc of vegColliders) {
    const dx = x - vc.x;
    const dz = z - vc.z;
    const rr = vc.r + r;
    if (dx * dx + dz * dz < rr * rr) return true;
  }
  if (town?.travellers) {
    for (const tr of town.travellers) {
      if (!tr.root.visible) continue;
      const trR = (tr.wheels ? 1.75 : 0.7) + r;
      const dx = x - tr.root.position.x;
      const dz = z - tr.root.position.z;
      if (dx * dx + dz * dz < trR * trR) return true;
    }
  }
  return false;
}

// Moves an entity along (dx,dz) unless the ground is too steep or a wall is in the way.
function tryMove(pos, dx, dz, maxSlope, radius = 0.4) {
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-6) return true;
  const steps = Math.max(1, Math.ceil(dist / (radius * 0.6)));
  const sx = dx / steps;
  const sz = dz / steps;
  let anyMoved = false;
  for (let i = 0; i < steps; i++) {
    const nx = pos.x + sx;
    const nz = pos.z + sz;
    if (Math.hypot(nx, nz) > 880) break;
    if (slopeAt(nx, nz) > maxSlope && heightAt(nx, nz) > heightAt(pos.x, pos.z)) break;
    if (blocked(nx, nz, radius)) {
      if (!blocked(nx, pos.z, radius)) { pos.x = nx; anyMoved = true; }
      else if (!blocked(pos.x, nz, radius)) { pos.z = nz; anyMoved = true; }
      else break;
    } else {
      pos.x = nx;
      pos.z = nz;
      anyMoved = true;
    }
  }
  return anyMoved;
}

const isAiming = () => (fight.aimHeld || fight.aimToggle) && !paused && !fight.dead && !duel.active && !posterOpen() && !(ui && ui.open) && !(quests && quests.dialogue);

// ---------------------------------------------------------------- combat
function allTargets() {
  return [...missions.npcs, ...quests.hostiles, ...law.lawmen, ...raiders, ...town.folk, ...wildlife.targets];
}
function hostileTargets() {
  const armedFolk = town.folk.filter((f) => f.alive && f.state === 'combat');
  return [...missions.npcs, ...quests.hostiles, ...raiders, ...armedFolk, ...(law.stars > 0 ? law.lawmen : []), ...wildlife.hostiles].filter((n) => n.alive && n.state !== 'surrendered' && n.state !== 'duel');
}

function selectWeapon(id) {
  if (id === 'sharps' && !state.owned.includes('w_sharps')) {
    missions.toast(`You don't own a ${WEAPONS[id].name}. The Gunsmith sells one.`);
    return;
  }
  if (combat.setWeapon(id)) {
    state.weapon = id;
    rider.setWeapon(id);
    missions.toast(WEAPONS[id].name, 1400);
  }
}

// Auto-aim: while aiming, the view eases onto the nearest hostile near the crosshair.
const _aim = new THREE.Vector3();
const _aimFwd = new THREE.Vector3();
const _bestDir = new THREE.Vector3();
let aimWasOn = false;
let autoAimLocked = false;
function autoAim(dt, aiming) {
  autoAimLocked = false;
  if (!aiming || !state.autoAim) {
    aimWasOn = aiming;
    return;
  }
  camera.getWorldDirection(_aimFwd);
  const range = combat.W.range;
  let bestAng = Infinity;
  let hasBest = false;
  for (const n of hostileTargets()) {
    const hs = n.hitSpheres ? n.hitSpheres() : null;
    const tgtPos = hs && hs[1] ? hs[1].c : null;
    if (tgtPos) _aim.copy(tgtPos).sub(camera.position);
    else _aim.set(n.pos.x, n.pos.y + (n.isAnimal ? 0.75 : 1.3), n.pos.z).sub(camera.position);
    const d = _aim.length();
    if (d > range || d < 0.8) continue;
    const ang = _aimFwd.angleTo(_aim);
    if (ang < 0.38 && ang < bestAng) {
      bestAng = ang;
      _bestDir.copy(_aim).normalize();
      hasBest = true;
    }
  }
  if (hasBest) {
    autoAimLocked = true;
    const yawT = Math.atan2(-_bestDir.x, -_bestDir.z);
    const pitchT = Math.asin(THREE.MathUtils.clamp(-_bestDir.y, -0.99, 0.99));
    // Snap most of the way when aiming starts, then track smoothly.
    const k = !aimWasOn ? 0.9 : Math.min(1, dt * 12);
    cam.yaw += wrapAngle(yawT - cam.yaw) * k;
    cam.pitch += (THREE.MathUtils.clamp(pitchT, -0.5, 1.25) - cam.pitch) * k;
  }
  aimWasOn = aiming;
}

const _muzzleOut = new THREE.Vector3();
function muzzlePos() {
  rider.root.updateMatrixWorld(true);
  return rider.muzzle.getWorldPosition(_muzzleOut);
}

function shoot() {
  fight.lastShot = clock.elapsedTime;
  const aiming = isAiming();
  const moving = player.mounted ? Math.abs(steed.speed) / 13 : player.speed / 5;
  const W = combat.W;
  const spread = aiming ? W.spread + moving * 0.02 : W.hip + moving * 0.03;
  // Raise the arm before the shot so the muzzle flash is in the right place.
  rider.animate(0, 0, player.mounted, clock.elapsedTime, 0, 0, true, -cam.pitch * 0.8, combat.kick, combat.reloadT > 0);
  combat.fire(allTargets(), muzzlePos(), spread);
  // Gunfire carries: nearby camps wake up, townsfolk scatter.
  const me = player.mounted ? steed.pos : player.pos;
  for (const n of [...missions.npcs, ...quests.hostiles]) if (n.pos.distanceTo(me) < 120) n.alert();
  if (raiders.length && raidCenter && me.distanceTo(raidCenter) < 52) raidInterfered = true;
  town.alarm(me);
  wildlife.gunshot(me);
}

function enemyShoot(npc, dist) {
  const muzzle = npc.muzzleWorld(new THREE.Vector3());
  audio.gunshot(dist);
  combat.muzzleFlash(muzzle, 0.45);
  const fast = player.mounted ? Math.abs(steed.speed) : player.speed;
  let chance = THREE.MathUtils.clamp(0.36 - dist / 90, 0.05, 0.3);
  if (fast > 6) chance *= 0.45;
  else if (fast > 3) chance *= 0.7;
  if (combat.steadyOn) chance *= 0.5;
  const head = (player.mounted ? steed.pos : player.pos).clone().add(new THREE.Vector3(0, player.mounted ? 2.3 : 1.5, 0));
  if (Math.random() < chance) {
    if (player.mounted && !steed.dead && Math.random() < 0.28) damageHorse(7 + Math.random() * 6);
    else combat.damage(8 + Math.random() * 6, npc.pos);
    combat.tracer(muzzle, head);
  } else {
    const miss = head.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.3) * 2, (Math.random() - 0.5) * 3));
    combat.tracer(muzzle, miss);
    if (dist < 70 && Math.random() < 0.5) audio.whizz();
  }
}

let raiders = [];
let raidTimer = 55;
let raidCenter = null;
let raidTownName = '';
let raidAwayT = 0;
let raidDuration = 0;
let raidInterfered = false;
let raidFires = [];
let raidDebris = [];

function clearRaid() {
  for (const r of raiders) r.remove();
  raiders = [];
  for (const f of raidFires) {
    scene.remove(f.light);
    scene.remove(f.flame);
    f.flame.material.dispose();
  }
  raidFires = [];
  for (const d of raidDebris) {
    scene.remove(d);
    d.geometry.dispose();
    d.material.dispose();
  }
  raidDebris = [];
  raidCenter = null;
  raidTownName = '';
  raidAwayT = 0;
  raidDuration = 0;
  raidInterfered = false;
}

function spawnRaidFire(x, y, z) {
  const light = new THREE.PointLight(0xff6b1a, 2.6, 20);
  light.position.set(x, y + 2.6, z);
  scene.add(light);
  const flame = new THREE.Sprite(new THREE.SpriteMaterial({
    map: combat.flashMat.map,
    color: 0xff7b24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
  }));
  flame.position.set(x, y + 2.2, z);
  flame.scale.set(2.4, 3.2, 1);
  scene.add(flame);
  raidFires.push({ light, flame, x, y, z, acc: 0 });
}

function spawnRaidDebris(x, z) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x3b2a1c, roughness: 0.95 });
  for (let i = 0; i < 6; i++) {
    const dx = x + (Math.random() - 0.5) * 16;
    const dz = z + (Math.random() - 0.5) * 16;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(0.9 + Math.random() * 0.7, 0.14, 0.28), mat.clone());
    plank.position.set(dx, heightAt(dx, dz) + 0.09, dz);
    plank.rotation.set((Math.random() - 0.5) * 0.3, Math.random() * Math.PI, (Math.random() - 0.5) * 0.25);
    scene.add(plank);
    raidDebris.push(plank);
  }
}

function raidShoot(npc, dist) {
  const muzzle = npc.muzzleWorld(new THREE.Vector3());
  audio.gunshot(dist, 'revolver');
  combat.muzzleFlash(muzzle, 0.55);
  const airTarget = muzzle.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 6 + Math.random() * 5, (Math.random() - 0.5) * 4));
  combat.tracer(muzzle, airTarget);
  if (Math.random() < 0.35 && hoofDust) hoofDust.emit(npc.pos.x, npc.pos.y + 0.3, npc.pos.z, 0, 0, 0.6);
}

function updateRaids(dt, t, me, npcCtx) {
  if (!started || duel.active || fight.dead) return;
  if (!raiders.length) {
    raidTimer -= dt;
    if (raidTimer <= 0) {
      raidTimer = 95 + Math.random() * 55;
      const towns = [{ name: 'Dustwater', x: 0, z: 0 }, ...SETTLEMENTS];
      let best = towns[0];
      let bestD = Infinity;
      for (const tw of towns) {
        const d = Math.hypot(me.x - tw.x, me.z - tw.z);
        if (d < bestD) { bestD = d; best = tw; }
      }
      if (bestD < 140) {
        raidCenter = new THREE.Vector3(best.x, 0, best.z);
        raidTownName = best.name;
        raidInterfered = false;
        raidDuration = 0;
        raidAwayT = 0;

        // Pick building fronts near this town to burn and vandalize.
        const spots = [];
        for (const f of Object.values(town.fronts || {})) {
          if (Math.hypot(f.x - best.x, f.z - best.z) < 65) spots.push(f.clone());
        }
        if (!spots.length) spots.push(new THREE.Vector3(best.x - 6, heightAt(best.x - 6, best.z), best.z + 5), new THREE.Vector3(best.x + 6, heightAt(best.x + 6, best.z), best.z - 5));
        for (let fi = 0; fi < Math.min(2, spots.length); fi++) {
          const sp = spots[fi];
          spawnRaidFire(sp.x, sp.y, sp.z);
        }
        spawnRaidDebris(best.x, best.z);

        const count = 3 + (Math.random() < 0.4 ? 1 : 0);
        const angBase = Math.random() * Math.PI * 2;
        for (let i = 0; i < count; i++) {
          const a = angBase + (i - 1) * 0.25;
          const r = 36 + Math.random() * 12;
          const rx = best.x + Math.cos(a) * r;
          const rz = best.z + Math.sin(a) * r;
          const o = new Outlaw(scene, rx, rz, { look: i });
          o.state = 'raid';
          o.raidSpots = spots;
          o.raidTarget = spots[i % spots.length];
          o.hp = 90;
          o.isRaider = true;
          o.fireTimer = 1.0 + Math.random() * 1.4;
          raiders.push(o);
        }
        town.alarm(raidCenter, 75, false);
        missions.toast(`<b>GANG RAID!</b> Bandits are burning & tearing up ${best.name}! (Stay clear or intervene)`, 5000);
        audio.sting?.();
      }
    }
    return;
  }

  // Animate burning house flames & rising smoke.
  for (const f of raidFires) {
    const fl = 0.8 + 0.35 * Math.sin(t * 14 + f.x) * Math.cos(t * 9.3 + f.z);
    f.light.intensity = 2.4 * fl;
    f.flame.scale.set(2.1 * fl, 3.0 * fl, 1);
    f.acc += dt * 7;
    while (f.acc > 1) {
      f.acc -= 1;
      hoofDust?.emit(f.x + (Math.random() - 0.5) * 1.4, f.y + 2.8, f.z + (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4, 1.35);
    }
  }

  // Check if player interfered (shot/hit a raider, aimed close, or charged in with a weapon).
  const aiming = isAiming();
  for (const r of raiders) {
    if (!r.alive) continue;
    if (r.state === 'combat' || r.hp < 90) raidInterfered = true;
    const d = r.pos.distanceTo(me);
    if ((aiming && d < 24) || (d < 7.5 && (aiming || t - fight.lastShot < 2.5))) raidInterfered = true;
  }
  if (raidInterfered) {
    for (const r of raiders) if (r.alive && r.state === 'raid') r.state = 'combat';
  }

  let aliveCount = 0;
  for (const r of raiders) {
    r.update(dt, t, npcCtx);
    if (r.alive) aliveCount++;
  }
  if (aliveCount === 0) {
    clearRaid();
    missions.money += 60;
    missions.updateMoney();
    saveGame();
    missions.toast('<b>RAID REPELLED!</b> You saved the town and earned <b>$60</b>.', 4200);
    return;
  }
  raidDuration += dt;
  if (!raidInterfered && raidDuration > 45) {
    const name = raidTownName || 'town';
    clearRaid();
    missions.toast(`The gangsters looted ${name} and rode off.`, 3800);
    return;
  }
  if (raidCenter && Math.hypot(me.x - raidCenter.x, me.z - raidCenter.z) > 165) {
    raidAwayT += dt;
    if (raidAwayT > 25) clearRaid();
  } else {
    raidAwayT = 0;
  }
}

function die() {
  fight.dead = true;
  fight.deadT = 0;
  $('dead').classList.add('show');
  if (player.mounted) dismountRider();
}

function respawn() {
  fight.dead = false;
  const hadRecord = law.stars > 0 || law.bounty > 0;
  law.clear();
  law.onChange();
  $('dead').classList.remove('show');
  combat.reset();
  $('hurt').style.opacity = '0';
  missions.fail(hadRecord ? 'You were gunned down in Dustwater. Your criminal record was wiped clean.' : 'You came to in Dustwater. The trail went cold.');
  player.pos.copy(town.spawn);
  player.vx = 0;
  player.vz = 0;
  player.speed = 0;
  player.yawRate = 0;
  steed.pos.set(town.spawn.x + 2.7, 0, town.spawn.z + 4);
  steed.speed = 0;
  steed.yawRate = 0;
  cam.vel.set(0, 0, 0);
  cam.yaw = 0;
}

function surfaceAt(x, z) {
  const onBridge = bridgeHeight(x, z) > heightAt(x, z) + 0.05;
  if (onBridge) return 'wood';
  if (riverDist(x, z) < RIVER_HALF + 0.5) return 'water';
  if (slopeAt(x, z) > 0.34 || mesaMask(x, z) > 0.45) return 'rock';
  if (roadDist(x, z) < 5 || townDist(x, z) < 2) return 'dirt';
  if (forestMask(x, z) > 0.2 || riverDist(x, z) < 34) return 'grass';
  return 'dirt';
}

function rayBox2D(ox, oz, dx, dz, minX, maxX, minZ, maxZ) {
  let tmin = 0;
  let tmax = 1;
  if (Math.abs(dx) < 1e-6) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (Math.abs(dz) < 1e-6) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

// ---------------------------------------------------------------- update
function updatePlayerOnFoot(dt, aiming) {
  _f.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  _r.set(-_f.z, 0, _f.x);
  const frozen = shop.open || posterOpen() || ui.open || !!quests.dialogue;
  const fwd = frozen ? 0 : THREE.MathUtils.clamp(((keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0)) - joy.y, -1, 1);
  const side = frozen ? 0 : THREE.MathUtils.clamp(((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)) + joy.x, -1, 1);
  _v.set(0, 0, 0).addScaledVector(_f, fwd).addScaledVector(_r, side);
  const moving = _v.lengthSq() > 0.02 && !fight.dead;
  const run = (keys.has('ShiftLeft') || keys.has('ShiftRight') || joy.sprint || touchSprint) && !aiming;
  const targetSpeed = moving ? (run ? 5.2 : aiming ? 1.5 : 1.75) : 0;

  let tvx = 0;
  let tvz = 0;
  if (moving) {
    _v.normalize();
    tvx = _v.x * targetSpeed;
    tvz = _v.z * targetSpeed;
  }
  const curSp = Math.hypot(player.vx, player.vz);
  const reversing = moving && curSp > 0.3 && (player.vx * tvx + player.vz * tvz) < 0;
  const rate = !moving ? 10.5 : reversing ? 14.0 : run ? 7.0 : 9.5;
  player.vx = THREE.MathUtils.damp(player.vx, tvx, rate, dt);
  player.vz = THREE.MathUtils.damp(player.vz, tvz, rate, dt);
  player.speed = Math.hypot(player.vx, player.vz);
  if (player.speed < 0.01 && !moving) {
    player.vx = 0;
    player.vz = 0;
    player.speed = 0;
  }

  // Aiming: face where the camera looks and strafe; otherwise turn with inertia towards velocity.
  const moveYaw = player.speed > 0.15 ? Math.atan2(player.vx, player.vz) : player.yaw;
  const faceYaw = aiming ? cam.yaw + Math.PI : moveYaw;
  const yawDiff = wrapAngle(faceYaw - player.yaw);
  const maxTurn = aiming ? 14 : THREE.MathUtils.lerp(11, 6.5, THREE.MathUtils.clamp(player.speed / 5.2, 0, 1));
  const wantYawRate = THREE.MathUtils.clamp(yawDiff * (aiming ? 12 : 8), -maxTurn, maxTurn);
  player.yawRate = THREE.MathUtils.damp(player.yawRate, wantYawRate, aiming ? 18 : 11, dt);
  player.yaw = wrapAngle(player.yaw + player.yawRate * dt);

  const ox = player.pos.x;
  const oz = player.pos.z;
  const moved = tryMove(player.pos, player.vx * dt, player.vz * dt, 1.1, 0.35);
  if (!moved) {
    player.vx *= 0.4;
    player.vz *= 0.4;
  } else if (dt > 1e-4) {
    // Keep velocity aligned with wall-sliding result.
    player.vx = (player.pos.x - ox) / dt;
    player.vz = (player.pos.z - oz) / dt;
  }
  player.pos.y = groundAt(player.pos.x, player.pos.z);

  rider.root.position.copy(player.pos);
  rider.root.rotation.set(0, player.yaw, 0);
}

function updateHorse(dt) {
  if (steed.dead) {
    steed.deadT += dt;
    steed.speed = 0;
    const fall = Math.min(1, steed.deadT / 0.6);
    horse.root.position.copy(steed.pos);
    horse.root.rotation.set(0, steed.yaw, fall * fall * 1.48);
    const res = horse.animate(dt, 0, clock.elapsedTime, 0);
    if (steed.deadT > 22) reviveHorse(true);
    return res;
  }
  let target = 0;
  let turn = 0;
  let braking = false;
  if (player.mounted && !fight.dead) {
    // W rides at the cruise gait; holding Shift spurs into a gallop until the horse is winded.
    const shift = keys.has('ShiftLeft') || keys.has('ShiftRight') || joy.sprint || touchSprint;
    const w = keys.has('KeyW') || shift || joy.y < -0.2;
    steed.level = w ? (shift && !steed.winded ? 4 : steed.cruise) : 0;
    if (steed.level === 4 && Math.abs(steed.speed) > GAIT_SPEEDS.canter * 0.85) {
      steed.stamina -= dt * 0.08 * (steed.drainMul ?? 1);
      if (steed.stamina <= 0) {
        steed.stamina = 0;
        steed.winded = true;
      }
    } else {
      const recRate = steed.level === 0 ? 0.11 : steed.level === 1 ? 0.085 : steed.level === 2 ? 0.055 : 0.025;
      steed.stamina = Math.min(1, steed.stamina + dt * recRate);
      if (steed.winded && steed.stamina > 0.38) steed.winded = false;
    }
    target = w ? GAIT_SPEEDS[['stand', 'walk', 'trot', 'canter', 'gallop'][steed.level]] : 0;
    if (!w && (keys.has('KeyS') || joy.y > 0.35)) {
      target = -1.2; // back up
      braking = steed.speed > 0.2;
    }
    turn = THREE.MathUtils.clamp(((keys.has('KeyA') ? 1 : 0) - (keys.has('KeyD') ? 1 : 0)) - joy.x, -1, 1);
  } else if (steed.called) {
    const dx = player.pos.x - steed.pos.x;
    const dz = player.pos.z - steed.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 2.6) steed.called = false;
    else {
      const want = Math.atan2(dx, dz);
      turn = THREE.MathUtils.clamp(wrapAngle(want - steed.yaw) * 2, -1, 1);
      target = d > 25 ? GAIT_SPEEDS.canter : d > 8 ? GAIT_SPEEDS.trot : GAIT_SPEEDS.walk;
    }
  }

  // Sample terrain normal along forward and lateral axes for pitch, roll, and uphill grade.
  _f.set(Math.sin(steed.yaw), 0, Math.cos(steed.yaw));
  _r.set(Math.cos(steed.yaw), 0, -Math.sin(steed.yaw)); // local +X (left)
  const hF = groundAt(steed.pos.x + _f.x * 0.9, steed.pos.z + _f.z * 0.9);
  const hB = groundAt(steed.pos.x - _f.x * 0.9, steed.pos.z - _f.z * 0.9);
  const hL = groundAt(steed.pos.x + _r.x * 0.6, steed.pos.z + _r.z * 0.6);
  const hR = groundAt(steed.pos.x - _r.x * 0.6, steed.pos.z - _r.z * 0.6);
  const slopePitch = Math.atan2(hF - hB, 1.8);
  const terrainRoll = Math.atan2(hL - hR, 1.2);

  // Reduce uphill speed slightly (and gently ease speed when wading in water).
  if (target > 0 && slopePitch > 0.04) {
    const uphillPenalty = 1 - THREE.MathUtils.clamp((slopePitch - 0.04) * 0.72, 0, 0.36);
    target *= uphillPenalty;
  }
  const surf = surfaceAt(steed.pos.x, steed.pos.z);
  if (target > 0 && surf === 'water') target *= 0.78;

  // Weighty acceleration, gentle coasting, firmer braking.
  const accelRate = target > steed.speed ? (steed.speed < 2 ? 2.4 : 2.0) : braking ? 4.8 : 2.6;
  steed.speed = THREE.MathUtils.damp(steed.speed, target, accelRate, dt);
  if (Math.abs(steed.speed) < 0.02 && target === 0) steed.speed = 0;

  // Speed-scaled turn radius with inertia; high-speed turns bleed a little forward momentum.
  const sp = Math.abs(steed.speed);
  const maxTurn = THREE.MathUtils.lerp(1.5, 0.62, THREE.MathUtils.clamp(sp / 13, 0, 1));
  steed.yawRate = THREE.MathUtils.damp(steed.yawRate, turn * maxTurn, turn !== 0 ? 3.8 : 5.4, dt);
  steed.yaw = wrapAngle(steed.yaw + steed.yawRate * dt);
  if (sp > 4) steed.speed *= Math.max(0.8, 1 - Math.abs(steed.yawRate) * 0.035 * dt);

  const s = steed.speed * dt;
  const moved = tryMove(steed.pos, Math.sin(steed.yaw) * s, Math.cos(steed.yaw) * s, 0.85, 0.9);
  if (!moved) steed.speed *= 0.45;

  steed.pos.y = (hF + hB) * 0.5;
  const targetPitch = THREE.MathUtils.clamp(-slopePitch, -0.45, 0.45);
  const bankFactor = THREE.MathUtils.smoothstep(sp, 2.2, 12.0) * 0.22;
  const bankRoll = -steed.yawRate * bankFactor;
  const targetRoll = THREE.MathUtils.clamp(terrainRoll * 0.65 + bankRoll, -0.35, 0.35);

  steed.pitch = THREE.MathUtils.damp(steed.pitch, targetPitch, 7.5, dt);
  steed.roll = THREE.MathUtils.damp(steed.roll, targetRoll, 7.0, dt);
  horse.root.position.copy(steed.pos);
  horse.root.rotation.set(steed.pitch, steed.yaw, steed.roll);

  const res = horse.animate(dt, sp, clock.elapsedTime, steed.yawRate);

  // Hoof dust: more and bigger the faster the horse goes (skipped in water).
  if (sp > 2.5 && surf !== 'water') {
    dustAcc += dt * (sp - 2) * (sp > 10 ? 14 : 7);
    while (dustAcc > 1) {
      dustAcc -= 1;
      const along = (Math.random() - 0.5) * 1.6;
      const side = (Math.random() - 0.5) * 0.5;
      const x = steed.pos.x + _f.x * along - _f.z * side;
      const z = steed.pos.z + _f.z * along + _f.x * side;
      hoofDust.emit(x, heightAt(x, z), z, -_f.x * sp * 0.12, -_f.z * sp * 0.12, sp / 13);
    }
  }
  for (const v of res.strikes) audio.hoof(Math.min(1, v), surf);
  if (player.mounted && sp > 0.5 && Math.random() < dt * (0.25 + sp * 0.04)) audio.creak(0.12 + sp * 0.012);
  return res;
}

function updateCamera(dt, horseRes, aiming) {
  const mounted = player.mounted;
  const rawFocus = mounted ? _v.copy(steed.pos).add(_m.set(0, 2.35, 0)) : _v.copy(player.pos).add(_m.set(0, 1.55, 0));
  // Smooth the focus point so horse bounce and steps don't jitter the view.
  if (cam.focus.lengthSq() === 0) cam.focus.copy(rawFocus);
  cam.focus.x = THREE.MathUtils.damp(cam.focus.x, rawFocus.x, 16, dt);
  cam.focus.z = THREE.MathUtils.damp(cam.focus.z, rawFocus.z, 16, dt);
  cam.focus.y = THREE.MathUtils.damp(cam.focus.y, rawFocus.y, 8, dt);
  const focus = cam.focus;
  const speed = mounted ? Math.abs(steed.speed) : player.speed;

  cam.aimK = THREE.MathUtils.damp(cam.aimK, aiming ? 1 : 0, 10, dt);

  // Drift back behind the horse when riding and the mouse is idle.
  if (mounted && speed > 1 && !aiming && performance.now() - cam.lastMouse > 1400) {
    const behind = steed.yaw + Math.PI;
    cam.yaw += wrapAngle(behind - cam.yaw) * Math.min(1, dt * 1.2);
  }

  const baseDist = (mounted ? cam.distMounted + speed * 0.12 : cam.dist + speed * 0.1) * cam.zoom;
  const desiredDist = THREE.MathUtils.lerp(baseDist, mounted ? 3.6 : 2.1, cam.aimK);
  const cp = Math.cos(cam.pitch);
  const dirX = Math.sin(cam.yaw) * cp;
  const dirY = Math.sin(cam.pitch);
  const dirZ = Math.cos(cam.yaw) * cp;
  const shoulder = THREE.MathUtils.lerp(mounted ? 0.7 : 0.55, mounted ? 0.9 : 0.75, cam.aimK);
  const right = _r.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)).multiplyScalar(shoulder);

  // Raycast against building colliders so the camera smoothly pulls in instead of clipping walls.
  const endX = focus.x + right.x + dirX * desiredDist;
  const endZ = focus.z + right.z + dirZ * desiredDist;
  const rayDX = endX - focus.x;
  const rayDZ = endZ - focus.z;
  let hitT = 1;
  const pad = 0.35;
  for (const c of colliders) {
    const t = rayBox2D(focus.x, focus.z, rayDX, rayDZ, c.minX - pad, c.maxX + pad, c.minZ - pad, c.maxZ + pad);
    if (t !== null && t > 0.05 && t < hitT) hitT = t;
  }
  const targetDist = Math.max(0.9, desiredDist * hitT);
  if (!Number.isFinite(cam.colDist)) cam.colDist = targetDist;
  cam.colDist = THREE.MathUtils.damp(cam.colDist, targetDist, targetDist < cam.colDist ? 24 : 7, dt);

  const want = _f.set(
    focus.x + right.x + dirX * cam.colDist,
    focus.y + dirY * cam.colDist,
    focus.z + right.z + dirZ * cam.colDist
  );
  // Sample terrain height along the camera arm so ridges never clip the view.
  for (const frac of [0.5, 0.8, 1.0]) {
    const sx = THREE.MathUtils.lerp(focus.x, want.x, frac);
    const sz = THREE.MathUtils.lerp(focus.z, want.z, frac);
    const minY = groundAt(sx, sz) + 0.45;
    if (frac === 1.0 && want.y < minY) want.y = minY;
    else if (frac < 1.0) {
      const rayY = THREE.MathUtils.lerp(focus.y, want.y, frac);
      if (rayY < minY) want.y += (minY - rayY) / frac;
    }
  }

  // Subtle critically-damped spring follow (sub-stepped for unconditional stability).
  if (cam.pos.lengthSq() === 0) {
    cam.pos.copy(want);
    cam.vel.set(0, 0, 0);
  } else {
    const stiffness = aiming ? 260 : mounted ? 115 : 145;
    const damping = aiming ? 32 : mounted ? 21 : 24;
    const steps = dt > 0.02 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const ax = (want.x - cam.pos.x) * stiffness - cam.vel.x * damping;
      const ay = (want.y - cam.pos.y) * stiffness - cam.vel.y * damping;
      const az = (want.z - cam.pos.z) * stiffness - cam.vel.z * damping;
      cam.vel.x += ax * h;
      cam.vel.y += ay * h;
      cam.vel.z += az * h;
      cam.pos.x += cam.vel.x * h;
      cam.pos.y += cam.vel.y * h;
      cam.pos.z += cam.vel.z * h;
    }
  }
  const finalMinY = groundAt(cam.pos.x, cam.pos.z) + 0.42;
  if (cam.pos.y < finalMinY) {
    cam.pos.y = finalMinY;
    if (cam.vel.y < 0) cam.vel.y = 0;
  }
  camera.position.copy(cam.pos);

  // Subtle head/saddle bob + gallop cadence, attenuated while aiming.
  const bobAttn = 1 - cam.aimK * 0.78;
  if (mounted && speed > 0.4) {
    const gallopK = THREE.MathUtils.clamp((speed - 6) / 7, 0, 1);
    camera.position.y += (horseRes?.bounce || 0) * 0.24 * bobAttn + Math.sin(clock.elapsedTime * 15) * 0.018 * gallopK * bobAttn;
    camera.position.x += Math.sin(clock.elapsedTime * 9.7) * 0.009 * gallopK * bobAttn;
  } else if (!mounted && speed > 0.4) {
    const walkK = THREE.MathUtils.clamp(speed / 5.2, 0, 1);
    camera.position.y += Math.abs(Math.cos(player.stepPhase * Math.PI)) * 0.022 * walkK * bobAttn;
    camera.position.x += Math.sin(player.stepPhase * Math.PI) * 0.008 * walkK * bobAttn;
  }
  if (combat.recoilPitch > 0.0001) {
    const step = Math.min(combat.recoilPitch, combat.recoilPitch * Math.min(1, dt * 22));
    cam.pitch = THREE.MathUtils.clamp(cam.pitch - step, -0.5, 1.25);
    combat.recoilPitch -= step;
  }
  camera.lookAt(focus.x + right.x, focus.y + right.y, focus.z + right.z);
  const shakeAmt = (combat.shake || 0) * 0.015;
  if (shakeAmt > 0.0005) {
    camera.rotateY((Math.random() - 0.5) * shakeAmt);
    camera.rotateZ((Math.random() - 0.5) * shakeAmt);
  }
  if (aiming && !combat.steadyOn) {
    const sw = combat.W.sway * (mounted ? 1.5 : 1);
    camera.rotateY(Math.sin(clock.elapsedTime * 1.4) * sw);
    camera.rotateX(Math.cos(clock.elapsedTime * 1.9) * sw * 0.7);
  }
  camera.rotateX(combat.kick * 0.03);
  // Hide the rider if the camera gets pushed inside them.
  rider.root.visible = camera.position.distanceTo(focus) > 1.0;

  // Gentle speed-based FOV widening during trot/canter/gallop.
  const gallopFov = THREE.MathUtils.smoothstep(speed, 4.0, 14.0) * 8.5;
  const fov = THREE.MathUtils.lerp(55 + gallopFov, combat.W.fov, cam.aimK);
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = THREE.MathUtils.damp(camera.fov, fov, 5.5, dt);
    camera.updateProjectionMatrix();
  }
}

function updateHud(aiming) {
  const prompt = $('prompt');
  const at = player.mounted ? steed.pos : player.pos;
  const ns = law.nearestStation(at);
  const mp = quests.prompt(at) || missions.prompt(at) || (law.bounty > 0 && ns && ns.dist < 4.2 ? `<kbd>E</kbd>Pay $${law.bounty} at ${ns.station.label}` : null);
  let text = null;
  if (fight.dead || duel.active || posterOpen() || shop.open || ui.open || quests.dialogue) text = null;
  else if (mp) text = mp;
  else if (!player.mounted && !shop.open && nearShop(player.pos)) text = `<kbd>E</kbd>Visit the ${SHOPS[nearShop(player.pos)].title}`;
  else if (shop.open) text = null;
  else if (!player.mounted && player.pos.distanceTo(steed.pos) < 3.2) text = '<kbd>E</kbd>Mount';
  else if (player.mounted && Math.abs(steed.speed) < 0.3 && steed.level === 0) text = '<kbd>W</kbd>Ride &nbsp; <kbd>E</kbd>Dismount';
  else if (!player.mounted && player.pos.distanceTo(steed.pos) > 30 && !steed.called) text = '<kbd>H</kbd>Whistle for your horse';
  if (text) {
    if (prompt.innerHTML !== text) prompt.innerHTML = text;
    prompt.classList.add('show');
  } else prompt.classList.remove('show');

  const gait = $('gait');
  gait.classList.toggle('show', player.mounted && !duel.active);
  if (player.mounted) {
    const names = ['Standing', 'Walk', 'Trot', 'Canter', 'Gallop'];
    const sp = Math.abs(steed.speed);
    let i = 0;
    for (let g = 1; g < 5; g++) if (sp > [0, 0.3, 3, 6, 10][g]) i = g;
    gait.querySelector('.name').textContent = steed.speed < -0.1 ? 'Backing' : steed.winded ? `${names[i]} · winded` : names[i];
    gait.classList.toggle('winded', steed.winded);
    gait.querySelector('#stamina div').style.width = `${steed.stamina * 100}%`;
  }

  // Weapon & Health HUD.
  const ch = $('crosshair');
  ch.classList.toggle('show', aiming);
  ch.classList.toggle('locked', aiming && autoAimLocked);
  const hb = $('healthBar')?.firstElementChild;
  const hv = $('healthVal');
  const hp = Math.max(0, Math.round(combat.health));
  if (hb) hb.style.width = `${(hp / combat.maxHealth) * 100}%`;
  if (hv) hv.textContent = String(hp);
  const hh = $('horseHealth');
  if (hh) {
    hh.style.display = player.mounted && !steed.dead ? 'block' : 'none';
    const hhb = $('horseBar')?.firstElementChild;
    const hhv = $('horseVal');
    const shp = Math.max(0, Math.round(steed.health));
    if (hhb) hhb.style.width = `${(shp / steed.maxHealth) * 100}%`;
    if (hhv) hhv.textContent = String(shp);
  }
  const recent = clock.elapsedTime - fight.lastShot < 4;
  const reloading = combat.reloadT > 0;
  $('ammo').classList.toggle('show', (aiming || recent || reloading || combat.ammo === 0) && !duel.active);
  const rounds = `${combat.W.name.toUpperCase()}  ` + (reloading ? 'RELOADING' : combat.ammo === 0 ? 'EMPTY · R' : '●'.repeat(combat.ammo) + '○'.repeat(combat.maxAmmo - combat.ammo));
  const re = $('ammo').querySelector('.rounds');
  if (re.textContent !== rounds) re.textContent = rounds;
  const rbar = $('reloadBar');
  if (rbar) {
    rbar.style.display = reloading ? 'block' : 'none';
    if (reloading) rbar.firstElementChild.style.width = `${Math.max(0, Math.min(100, (1 - combat.reloadT / (combat.reloadMax || 1)) * 100))}%`;
  }
  $('steady').firstElementChild.style.width = `${combat.steady * 100}%`;
  $('slowmo').classList.toggle('show', combat.steadyOn);

  // Objective marker.
  const mk = quests.marker() || missions.marker();
  const el = $('marker');
  if (mk && !duel.active && !fight.dead) {
    const p = _m.copy(mk.pos);
    p.y += 3;
    const d = Math.round(p.distanceTo(camera.position));
    p.project(camera);
    let x = (p.x * 0.5 + 0.5) * window.innerWidth;
    let y = (-p.y * 0.5 + 0.5) * window.innerHeight;
    if (p.z > 1) {
      // Behind the camera: pin to the bottom edge on the correct side.
      x = p.x > 0 ? 40 : window.innerWidth - 40;
      y = window.innerHeight - 70;
    }
    x = THREE.MathUtils.clamp(x, 40, window.innerWidth - 40);
    y = THREE.MathUtils.clamp(y, 70, window.innerHeight - 40);
    if (x > window.innerWidth - 215 && y < 145) y = 145;
    if (x < 240 && y < 110) y = 110;
    el.style.display = d > 4 ? 'block' : 'none';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const label = `${mk.label} · ${d} m`;
    const lab = el.querySelector('.label');
    if (lab.textContent !== label) lab.textContent = label;
  } else el.style.display = 'none';
}

// ---------------------------------------------------------------- loop
const clock = { elapsedTime: 0, timer: new THREE.Timer(), start() { this.timer.reset(); }, getDelta() { this.timer.update(); const d = this.timer.getDelta(); this.elapsedTime += d; return d; } };
let fpsAcc = 0;
let fpsFrames = 0;
let resLow = 0;
let resHigh = 0;
let wasDuel = false;
let idleTime = 0;

function tick(fixedDt) {
  const realDt = fixedDt ?? Math.min(clock.getDelta(), 0.05);
  if (fixedDt) clock.elapsedTime += fixedDt;
  const t = clock.elapsedTime;

  const aiming = isAiming();
  // Slow-mo from Steady Hand, hitstop on kills/headshots, or the duel.
  let ts = combat.updateSteady(realDt, keys.has('KeyQ') || touchSteady, aiming);
  if (combat.hitstopT > 0 && !duel.active) ts = Math.min(ts, 0.08);
  if (duel.active) ts = duel.update(realDt, rider, t);
  fight.timeScale = THREE.MathUtils.damp(fight.timeScale, ts, 16, realDt);
  const dt = realDt * fight.timeScale;

  if (wasDuel && !duel.active) {
    const r = duel.result;
    if (duelSource === 'quest') quests.duelResult(r);
    else missions.duelResult(r);
    if (r === 'early' || r === 'lost') combat.damage(60);
    cam.vel.set(0, 0, 0);
  }
  wasDuel = duel.active;

  if (!duel.active) {
    if (!player.mounted) updatePlayerOnFoot(dt, aiming);
    const showGun = aiming || t - fight.lastShot < 0.6;
    if (player.mounted) {
      // Turn in the saddle towards where you aim.
      const rel = showGun ? THREE.MathUtils.clamp(wrapAngle(cam.yaw + Math.PI - steed.yaw), -1.7, 1.7) : 0;
      rider.root.rotation.y = THREE.MathUtils.damp(rider.root.rotation.y, rel, 12, realDt);
    }
    const riderStep = rider.animate(dt, player.mounted ? 0 : player.speed, player.mounted, t, 0, 0, showGun, -cam.pitch * 0.8, combat.kick, combat.reloadT > 0);
    if (riderStep?.stepped && !player.mounted) {
      audio.step(0.25 + player.speed * 0.08, surfaceAt(player.pos.x, player.pos.z));
    }
    if (riderStep) player.stepPhase = riderStep.phase;
  }
  const horseRes = updateHorse(dt);
  if (player.mounted && !duel.active) rider.animate(0, 0, true, t, horseRes.phase, horseRes.bounce * 0.4, aiming || t - fight.lastShot < 0.6, -cam.pitch * 0.8, combat.kick, combat.reloadT > 0);
  autoAim(realDt, aiming && !combat.steadyOn);
  if (!duel.active) updateCamera(realDt, horseRes, aiming);

  // Missions, outlaws and the duel trigger.
  const me = player.mounted ? steed.pos : player.pos;
  const npcCtx = {
    player: me,
    playerHeadY: me.y + (player.mounted ? 2.3 : 1.5),
    shoot: enemyShoot,
    raidShoot,
    sunColor: env.sun.color,
    mountedFast: player.mounted && Math.abs(steed.speed) > 6,
    camPos: camera.position,
  };
  let req = missions.update(dt, t, npcCtx);
  if (req) duelSource = 'bounty';
  const qreq = quests.update(dt, t, npcCtx);
  if (qreq && !req) {
    req = qreq;
    duelSource = 'quest';
  }
  law.update(dt, t, npcCtx);
  updateRaids(dt, t, me, npcCtx);
  if (started && !paused && !fight.dead && !duel.active) town.threaten(me, aiming, env.dusk);
  if (quests.money) {
    missions.money += quests.money;
    quests.money = 0;
    missions.updateMoney();
    saveGame();
  }
  if (req && req.duel && !fight.dead) {
    if (player.mounted) dismountRider();
    fight.aimHeld = fight.aimToggle = false;
    duel.start(req.duel, player.pos);
    player.pos.copy(duel.p);
  }
  combat.update(realDt, dt, { npcs: allTargets(), muzzle: muzzlePos() });
  if (combat.health <= 0 && !fight.dead) die();
  if (fight.dead) {
    fight.deadT += realDt;
    if (fight.deadT > 3) respawn();
  }

  const curSpeed = player.mounted ? Math.abs(steed.speed) : player.speed;
  if (started && !paused && !duel.active && !quests.dialogue && !shop.open) {
    const line = town.nearbyChatter(me, t, { wanted: law.bounty > 0, storm: weather.cur.storm, dusk: env.dusk });
    if (line) missions.toast(`“${line}”`, 3000);
  }
  if (curSpeed > 0.25 || aiming || keys.size > 0 || ui.open || shop.open || posterOpen() || quests.dialogue || duel.active) {
    idleTime = 0;
  } else {
    idleTime += realDt;
  }
  document.body.classList.toggle('hud-idle', started && idleTime > 6 && !paused);
  document.body.classList.toggle('playing', started && !paused && !fight.dead && !shop.open && !ui.open && !posterOpen() && !quests.dialogue);
  if (isTouch) updateTouchHud(aiming, me, t);
  town.update(dt, t, camera.position, env.dusk, weather.cur.storm, npcCtx);
  wildlife.update(dt, t, me, camera.position, curSpeed);
  river2.update(t, weather.cur.rain);
  const wx = weather.update(dt, t, camera.position);
  renderer.toneMappingExposure = 0.5 * wx.exposure;
  windU.uWind.value = 0.5 + wx.wind;
  if (weather.seasons) {
    windU.uSnow.value = weather.seasons.winter;
    windU.uAutumn.value = weather.seasons.autumn;
  }
  env.update(me, dt);
  hoofDust.update(dt, env.sun.color, 0.5 + wx.wind);
  veg.update(t, me, steed.pos, camera.position, env.sunDir, env.sun.color);
  audio.update(t, curSpeed, {
    riverDist: riverDist(me.x, me.z),
    townDist: townDist(me.x, me.z),
    dusk: env.dusk,
    rain: weather.cur.rain,
  });
  if (grade) grade.uniforms.uTime.value = t;
  updateHud(aiming);
  ui.update();
  const wl = $('weather');
  if (wl.textContent !== weather.label) wl.textContent = weather.label;

  if (!composer || window.__ls?.direct) renderer.render(scene, camera); // direct: no post passes, CSS vignette instead
  else composer.render();

  fpsAcc += realDt;
  fpsFrames++;
  if (fpsAcc > 0.5) {
    const fps = fpsFrames / fpsAcc;
    if (showFps) $('fps').textContent = `${Math.round(fps)} fps · ${quality} · ${pixelRatio.toFixed(2)}x · ${renderer.info.render.triangles.toLocaleString()} tris`;
    // Dynamic resolution with hysteresis: only change after two bad (or good) windows in a row.
    resLow = fps < 42 ? resLow + 1 : 0;
    resHigh = fps > 57 ? resHigh + 1 : 0;
    let next = pixelRatio;
    if (resLow >= 2) next = Math.max(0.75, pixelRatio - 0.05);
    else if (resHigh >= 4) next = Math.min(MAX_RATIO, pixelRatio + 0.05);
    if (Math.abs(next - pixelRatio) > 0.001 && started) {
      pixelRatio = next;
      resLow = resHigh = 0;
      renderer.setPixelRatio(pixelRatio);
      if (composer) composer.setPixelRatio(pixelRatio);
      resize();
    }
    fpsAcc = 0;
    fpsFrames = 0;
  }
}

let saveT = 0;
const perf = { cpu: 0 };
function frame() {
  const c0 = performance.now();
  if (paused) {
    clock.timer.update();
    clock.timer.getDelta();
    if (!composer || window.__ls?.direct) renderer.render(scene, camera);
    else composer.render();
  } else {
    tick();
    saveT += 1 / 60;
    if (saveT > 5) {
      saveT = 0;
      saveGame();
    }
  }
  perf.cpu = performance.now() - c0;
  requestAnimationFrame(frame);
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (composer) composer.setSize(w, h);
  if (grade) grade.uniforms.uRes.value.set(w, h);
}
window.addEventListener('resize', resize);
window.addEventListener('beforeunload', () => saveGame());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveGame();
});
function showAutoAim() {
  const el = document.querySelector('#aaToggle b');
  if (el) el.textContent = state.autoAim ? 'ON' : 'OFF';
}
document.getElementById('aaToggle')?.addEventListener('click', (e) => {
  e.stopPropagation();
  state.autoAim = !state.autoAim;
  showAutoAim();
  saveGame();
});
document.getElementById('newgame')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const hasAnySave = !!(localStorage.getItem(SAVE_KEY) || localStorage.getItem('ls-progress'));
  const hasSessionProgress = started || (law && (law.bounty > 0 || law.stars > 0));
  if (!hasAnySave || confirm('Erase all saved progress (money, upgrades, horse, quests, criminal records) and start from 0?')) {
    resettingGame = true;
    localStorage.removeItem(SAVE_KEY);
    localStorage.removeItem('ls-progress');
    if (law) {
      law.clear();
      law.onChange();
    }
    if (hasAnySave || hasSessionProgress) location.reload();
    else {
      resettingGame = false;
      startGame();
    }
  }
});
$('ending')?.addEventListener('click', () => $('ending').classList.remove('show'));
$('pauseBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (started && !fight.dead && !duel?.active) setPaused(!paused);
});
$('pause')?.addEventListener('click', (e) => {
  if (e.target === $('pause')) {
    setPaused(false);
    if (started) lockPointer();
    return;
  }
  const qBtn = e.target.closest('[data-quality]');
  if (qBtn) {
    setQuality(qBtn.dataset.quality);
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'resume') {
    setPaused(false);
    if (started) lockPointer();
  } else if (act === 'autoaim') {
    state.autoAim = !state.autoAim;
    showAutoAim();
    saveGame();
    renderPauseUI();
  } else if (act === 'fps') {
    showFps = !showFps;
    $('fps').style.display = showFps ? 'block' : 'none';
    renderPauseUI();
  } else if (act === 'save') {
    saveGame();
    const saveBtn = $('pauseSaveBtn');
    if (saveBtn) saveBtn.textContent = 'Saved ✓';
    missions?.toast('Progress saved.');
  }
});
$('pauseVol')?.addEventListener('input', (e) => {
  const v = Number(e.target.value) / 100;
  audio.setVolume(v);
  const volLabel = $('pauseVolLabel');
  if (volLabel) volLabel.textContent = `${Math.round(audio.volume * 100)}%`;
  saveSettings();
});

// ---- Mobile touch joystick, look drag, pinch-zoom, double-tap & action buttons
if (isTouch) {
  const joyEl = $('joy');
  const knob = $('joyKnob');
  const maxR = 42;
  const resetJoy = () => {
    joy.id = null;
    joy.x = joy.y = 0;
    joy.sprint = false;
    if (knob) knob.style.transform = 'translate(0px, 0px)';
  };
  joyEl?.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const t = e.changedTouches[0];
    const r = joyEl.getBoundingClientRect();
    joy.id = t.identifier;
    joy.cx = r.left + r.width / 2;
    joy.cy = r.top + r.height / 2;
  }, { passive: false });
  joyEl?.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier !== joy.id) continue;
      let dx = t.clientX - joy.cx;
      let dy = t.clientY - joy.cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) {
        dx = (dx / d) * maxR;
        dy = (dy / d) * maxR;
      }
      joy.x = dx / maxR;
      joy.y = dy / maxR;
      joy.sprint = d > maxR * 0.82;
      if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }, { passive: false });
  joyEl?.addEventListener('touchend', (e) => {
    for (const t of e.changedTouches) if (t.identifier === joy.id) resetJoy();
  });
  joyEl?.addEventListener('touchcancel', resetJoy);

  let lookId = null;
  let lx = 0;
  let ly = 0;
  let pinchD = 0;
  let lastTap = 0;
  renderer.domElement.addEventListener('touchstart', (e) => {
    if (!started || paused) return;
    if (e.touches.length === 2) {
      const a = e.touches[0];
      const b = e.touches[1];
      pinchD = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      lookId = null;
      return;
    }
    if (e.touches.length === 1 && lookId === null) {
      const t = e.changedTouches[0];
      lookId = t.identifier;
      lx = t.clientX;
      ly = t.clientY;
      const now = performance.now();
      if (now - lastTap < 270) {
        if (duel.active) duel.onClick();
        else if (!fight.dead) fight.aimToggle = !fight.aimToggle;
        lastTap = 0;
      } else lastTap = now;
    }
  }, { passive: true });
  renderer.domElement.addEventListener('touchmove', (e) => {
    if (!started || paused) return;
    if (e.touches.length === 2) {
      const a = e.touches[0];
      const b = e.touches[1];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinchD > 0) cam.zoom = THREE.MathUtils.clamp(cam.zoom - (d - pinchD) * 0.004, 0.55, 2.2);
      pinchD = d;
      return;
    }
    for (const t of e.changedTouches) {
      if (t.identifier !== lookId) continue;
      const dx = t.clientX - lx;
      const dy = t.clientY - ly;
      lx = t.clientX;
      ly = t.clientY;
      if (duel?.active) {
        duel.onMouse(dx * 1.4, dy * 1.4);
      } else {
        const sens = cam.aimK > 0.5 ? 0.55 : 1;
        cam.yaw -= dx * 0.0042 * sens;
        cam.pitch = THREE.MathUtils.clamp(cam.pitch + dy * 0.0034 * sens, -0.5, 1.25);
        cam.lastMouse = performance.now();
      }
    }
  }, { passive: true });
  const endLook = (e) => {
    if (e.touches.length < 2) pinchD = 0;
    for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null;
  };
  renderer.domElement.addEventListener('touchend', endLook);
  renderer.domElement.addEventListener('touchcancel', endLook);

  $('tShoot')?.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (!started || paused || fight.dead) return;
    if (duel.active) duel.onClick();
    else if (combat.steadyOn) combat.mark(allTargets());
    else shoot();
  }, { passive: false });
  onTouchTap('tAim', () => { if (started && !fight.dead) fight.aimToggle = !fight.aimToggle; });
  onTouchTap('tReload', () => combat?.reload());
  onTouchTap('tUse', () => interactAction());
  onTouchTap('tWhistle', () => whistle());
  onTouchTap('tMap', () => ui?.toggleMap());
  onTouchTap('tBribe', () => {
    const msg = law.bribe(missions, player.mounted ? steed.pos : player.pos);
    if (msg) missions.toast(msg);
  });
  onTouchTap('tPace', () => { if (player.mounted) steed.cruise = steed.cruise >= 3 ? 1 : steed.cruise + 1; });
  onTouchTap('tGun', () => {
    const order = state.owned.includes('w_sharps') ? ['revolver', 'rifle', 'shotgun', 'sharps'] : ['revolver', 'rifle', 'shotgun'];
    selectWeapon(order[(order.indexOf(combat.weapon) + 1) % order.length]);
  });
  $('tSpur')?.addEventListener('touchstart', (e) => { e.preventDefault(); touchSprint = true; }, { passive: false });
  $('tSpur')?.addEventListener('touchend', (e) => { e.preventDefault(); touchSprint = false; }, { passive: false });
  $('tSpur')?.addEventListener('touchcancel', () => { touchSprint = false; });
  $('tSteady')?.addEventListener('touchstart', (e) => { e.preventDefault(); touchSteady = true; }, { passive: false });
  $('tSteady')?.addEventListener('touchend', (e) => { e.preventDefault(); touchSteady = false; }, { passive: false });
  $('tSteady')?.addEventListener('touchcancel', () => { touchSteady = false; });
  $('dialogue')?.addEventListener('click', () => quests?.advanceDialogue());
  $('posterAccept')?.addEventListener('click', () => missions?.interact(player.pos, steed.pos));
  $('posterClose')?.addEventListener('click', () => missions?.closePoster());
}

// Let the loading text paint before the heavy world build.
setTimeout(async () => {
  await buildWorld();
  player.pos.y = heightAt(player.pos.x, player.pos.z);
  steed.pos.y = heightAt(steed.pos.x, steed.pos.z);
  applyUpgrades();
  restored = loadGame();
  if (restored) {
    const pb = $('playBtn');
    if (pb) pb.textContent = 'Continue';
  }
  showAutoAim();
  renderPauseUI();
  cam.pos.set(player.pos.x, player.pos.y + 3, player.pos.z + 6);
  resize();
  $('loading').remove();
  // Expose for debugging in the console.
  window.__ls = {
    THREE, audio, player, steed, cam, env, renderer, keys, scene, camera, missions, combat, duel, fight, town, weather, river,
    get terrain() { return terrain; },
    get composer() { return composer; },
    get gtao() { return gtao; },
    get bloom() { return bloom; },
    get grade() { return grade; },
    get quality() { return quality; },
    get paused() { return paused; },
    setQuality, setPaused, setLook, setCoat,
    shoot, mountRider, dismountRider, saveGame, loadGame, state, shop, applyUpgrades, law, quests, ui, selectWeapon, wildlife, groundAt,
    perf,
    sun: () => env.sun,
    setRatio: (r) => { pixelRatio = r; renderer.setPixelRatio(r); if (composer) composer.setPixelRatio(r); resize(); },
    tick: (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) tick(dt); },
    shot: (name, n = 20) => { for (let i = 0; i < n; i++) tick(1 / 60); return fetch(`/__shot?name=${name}`, { method: 'POST', body: renderer.domElement.toDataURL('image/png') }).then((r) => r.text()); },
  };
  clock.start();
  frame();
  if (new URLSearchParams(location.search).get('bench') === '1') import('./bench.js').then((m) => m.runBench(window.__ls));
}, 60);
