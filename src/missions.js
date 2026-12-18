import * as THREE from 'three';
import { heightAt, slopeAt, mesaMask } from './terrain.js';
import { Outlaw } from './npc.js';
import { buildRider } from './characters.js';
import { inTown } from './vegetation.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- bounty generation
const FIRST = ['Silas', 'Eli', 'Jebediah', 'Wade', 'Cole', 'Amos', 'Ruth', 'Lyle', 'Hattie', 'Boone', 'Clem', 'Josiah', 'Mae', 'Ike', 'Virgil', 'Della'];
const LAST = ['Crane', 'Holloway', 'Pike', 'Mercer', 'Vance', 'Tully', 'Garrow', 'Shade', 'Lark', 'Rourke', 'Dunmore', 'Kell', 'Brandt', 'Fenn'];
const ALIAS = ['Rattler', 'Two-Bit', 'Dry Gulch', 'Ash', 'Coyote', 'Deacon', 'Sixes', 'Whisper', 'Snake-Eye', 'Tinhorn', 'Red', 'Buzzard'];
const CRIMES = [
  'Robbed the Dustwater stage at Copper Pass',
  'Rustled forty head from the Halvorsen ranch',
  'Shot a deputy over a hand of faro',
  'Held up the bank in Mesa Verde Crossing',
  'Burned the Larkin homestead',
  'Stole the payroll from the railroad survey',
];

function pick(a) {
  return a[Math.floor(Math.random() * a.length)];
}

function compass(dx, dz) {
  // +Z is south in our world (sun sets roughly to -Z), so flip for a north-up compass.
  const ang = Math.atan2(dx, -dz);
  const dirs = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  return dirs[(Math.round(ang / (Math.PI / 4)) + 8) % 8];
}

// ---------------------------------------------------------------- camp visuals
function smokeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function buildCamp(scene, pos) {
  const group = new THREE.Group();
  group.position.copy(pos);
  const wood = new THREE.MeshStandardMaterial({ color: 0x3a2a1e, roughness: 0.9 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x6a5a4c, roughness: 0.95 });
  const canvas = new THREE.MeshStandardMaterial({ color: 0xb8a582, roughness: 0.95, side: THREE.DoubleSide });

  // Fire: crossed logs, ring of stones, flickering flame sprites.
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 1.0, 6), wood);
    log.rotation.z = Math.PI / 2 - 0.25;
    log.rotation.y = (i / 3) * Math.PI;
    log.position.y = 0.12;
    log.castShadow = true;
    group.add(log);
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const st = new THREE.Mesh(new THREE.IcosahedronGeometry(0.14, 0), stone);
    st.position.set(Math.cos(a) * 0.6, 0.06, Math.sin(a) * 0.6);
    group.add(st);
  }
  const flameTex = smokeTexture();
  const flames = [];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, color: i < 2 ? 0xffa040 : 0xff6a20, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    f.position.set((Math.random() - 0.5) * 0.2, 0.35 + i * 0.1, (Math.random() - 0.5) * 0.2);
    group.add(f);
    flames.push(f);
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, color: 0xff7a30, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35 }));
  glow.scale.setScalar(3.2);
  glow.position.y = 0.4;
  group.add(glow);

  // A-frame tents and bedrolls.
  for (const [tx, tz, ry] of [[4.5, -2, 0.4], [-3.8, 3.2, 2.2]]) {
    // A-frame: two canvas sheets leaning on a ridge pole.
    const tent = new THREE.Group();
    for (const side of [-1, 1]) {
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.55), canvas);
      sheet.rotation.set(-side * 0.62, 0, 0); // lean in towards the ridge
      sheet.position.set(0, 0.63, side * 0.45);
      sheet.castShadow = true;
      sheet.receiveShadow = true;
      tent.add(sheet);
    }
    const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.9, 5), wood);
    ridge.rotation.z = Math.PI / 2;
    ridge.position.y = 1.27;
    tent.add(ridge);
    tent.rotation.y = ry;
    tent.position.set(tx, 0, tz);
    group.add(tent);
  }
  for (let i = 0; i < 3; i++) {
    const a = 0.6 + i * 1.9;
    const roll = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 1.4, 4, 8), new THREE.MeshStandardMaterial({ color: [0x5a3a2a, 0x3a4a3a, 0x6a5a3a][i], roughness: 0.95 }));
    roll.rotation.z = Math.PI / 2;
    roll.rotation.y = a;
    roll.position.set(Math.cos(a) * 2.4, 0.14, Math.sin(a) * 2.4);
    group.add(roll);
  }
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55, 0.5), wood);
  crate.position.set(1.8, 0.28, 2.6);
  crate.castShadow = true;
  group.add(crate);

  // Smoke column: the diegetic marker you ride towards.
  const N = 120;
  const geo = new THREE.BufferGeometry();
  const P = new Float32Array(N * 3);
  const seed = new Float32Array(N);
  for (let i = 0; i < N; i++) seed[i] = Math.random();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uMap: { value: flameTex }, uColor: { value: new THREE.Color(0.4, 0.38, 0.37) } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float seed;
      uniform float uTime;
      varying float vA;
      void main() {
        float life = fract(uTime * 0.045 + seed);
        vec3 p = vec3(0.0);
        p.y = 0.6 + life * 70.0;
        p.x = life * life * 26.0 + sin(seed * 40.0 + uTime * 0.3) * (1.0 + life * 5.0);
        p.z = life * life * 12.0 + cos(seed * 30.0 + uTime * 0.25) * (1.0 + life * 5.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (3.0 + life * 22.0) * 300.0 / max(-mv.z, 1.0);
        vA = smoothstep(0.0, 0.05, life) * pow(1.0 - life, 1.3) * 0.85;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      varying float vA;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).a * vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
  const smoke = new THREE.Points(geo, smokeMat);
  smoke.frustumCulled = false;
  group.add(smoke);

  scene.add(group);
  return {
    group,
    update(t, sunColor) {
      smokeMat.uniforms.uTime.value = t;
      if (sunColor) smokeMat.uniforms.uColor.value.setRGB(0.3 + sunColor.r * 0.16, 0.28 + sunColor.g * 0.14, 0.28 + sunColor.b * 0.12);
      flames.forEach((f, i) => {
        const s = 0.55 + Math.sin(t * (9 + i * 3) + i) * 0.12 + Math.random() * 0.08;
        f.scale.set(s * 0.8, s * 1.3, 1);
      });
      glow.material.opacity = 0.3 + Math.sin(t * 11) * 0.05;
    },
    dispose() {
      scene.remove(group);
      group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m.map) m.map.dispose();
            m.dispose();
          }
        }
      });
    },
  };
}

// ---------------------------------------------------------------- mission manager
export class Missions {
  constructor({ scene, town, audio, combat, getHorseRoot }) {
    this.scene = scene;
    this.town = town;
    this.audio = audio;
    this.combat = combat;
    this.getHorseRoot = getHorseRoot;
    this.state = 'idle'; // idle | poster | hunt | duel | capture | collect | return
    this.npcs = [];
    this.camp = null;
    this.bounty = null;
    // Older builds kept money here; the main save takes over from now on.
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem('ls-progress') || '{}');
    } catch {
      saved = {};
    }
    this.money = saved.money || 0;
    this.claimed = saved.claimed || 0;
    this.onChange = () => {};
    this.sites = this.findSites();
    this.updateMoney();
    this.setObjective('Check the bounty board outside the Sheriff’s office');
  }

  // Build a camp, outlaw and effects once so their shaders compile during loading.
  prewarm(at) {
    const camp = buildCamp(this.scene, at);
    const o = new Outlaw(this.scene, at.x + 2, at.z);
    const flash = new THREE.Sprite(this.combat.flashMat);
    flash.position.copy(at);
    this.scene.add(flash);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([at, at.clone().add(new THREE.Vector3(0, 1, 0))]), this.combat.tracerMat);
    this.scene.add(line);
    return () => {
      camp.dispose();
      o.remove();
      this.scene.remove(flash);
      this.scene.remove(line);
    };
  }

  save() {
    this.onChange();
  }

  // What to store so a returning player resumes their bounty.
  serialize() {
    if (!this.bounty || this.state === 'idle' || this.state === 'poster') return null;
    const b = this.bounty;
    const mission = this.state === 'return' ? 'return' : 'hunt';
    return { ...b, site: b.site.toArray(), mission, carried: this.carried || null };
  }

  restore(data) {
    if (!data) return;
    const b = { ...data, site: new THREE.Vector3().fromArray(data.site) };
    this.bounty = b;
    if (data.mission === 'return') {
      this.state = 'return';
      this.carried = data.carried;
      if (data.carried === 'alive') this.loadBody();
      const pay = data.carried === 'alive' ? b.rewardAlive : b.rewardDead;
      this.setObjective('Return to the bounty board in Dustwater to claim <b>$' + pay + '</b>');
    } else this.startHunt();
  }

  findSites() {
    const out = [];
    for (let i = 0; i < 600 && out.length < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 230 + Math.random() * 330;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (inTown(x, z, 40) || mesaMask(x, z) > 0.01) continue;
      let ok = true;
      for (let k = 0; k < 8 && ok; k++) {
        const kx = x + Math.cos(k) * 9;
        const kz = z + Math.sin(k) * 9;
        if (slopeAt(kx, kz) > 0.22) ok = false;
      }
      if (ok) out.push(new THREE.Vector3(x, heightAt(x, z), z));
    }
    return out;
  }

  makeBounty() {
    const site = pick(this.sites);
    const tier = Math.min(4, 1 + Math.floor(this.claimed / 2));
    const reward = 60 + tier * 40 + Math.floor(Math.random() * 4) * 10;
    const first = pick(FIRST);
    return {
      name: `${first} “${pick(ALIAS)}” ${pick(LAST)}`,
      short: first,
      crime: pick(CRIMES),
      site,
      gang: 2 + Math.min(3, tier) + (Math.random() < 0.4 ? 1 : 0) - 1,
      rewardDead: reward,
      rewardAlive: Math.round(reward * 1.6),
      where: `${compass(site.x, site.z)} of town, about ${Math.round(site.length() / 50) * 50} m`,
    };
  }

  setObjective(text) {
    // Bounties show on their own line; the story quest owns the main objective.
    $('bountyObj').innerHTML = text;
  }

  toast(text, ms = 3200) {
    const el = $('toast');
    el.innerHTML = text;
    el.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => el.classList.remove('show'), ms);
  }

  updateMoney() {
    $('money').innerHTML = `$${this.money}<span>${this.claimed} bounties</span>`;
  }

  // E pressed. Returns true if the mission system used the key.
  interact(playerPos, horsePos) {
    const nearBoard = playerPos.distanceTo(this.town.board) < 3.2;
    if (this.state === 'poster') {
      this.accept();
      return true;
    }
    if (nearBoard && this.state === 'idle') {
      this.openPoster();
      return true;
    }
    if (nearBoard && this.state === 'return') {
      this.claim();
      return true;
    }
    const tgt = this.target;
    if (tgt && this.state === 'collect' && playerPos.distanceTo(tgt.pos) < 2.6) {
      this.state = 'return';
      this.carried = 'proof';
      this.toast(`Took ${this.bounty.short}’s gun belt as proof.`);
      this.save();
      this.setObjective('Return to the bounty board in Dustwater to claim <b>$' + this.bounty.rewardDead + '</b>');
      return true;
    }
    if (tgt && this.state === 'capture' && playerPos.distanceTo(tgt.pos) < 2.6) {
      if (horsePos.distanceTo(tgt.pos) > 9) {
        this.toast('Bring your horse closer. Press <kbd>H</kbd> to whistle.');
        return true;
      }
      this.hogtie();
      return true;
    }
    return false;
  }

  openPoster() {
    this.bounty = this.makeBounty();
    const b = this.bounty;
    $('posterName').textContent = b.name;
    $('posterCrime').textContent = b.crime;
    $('posterWhere').textContent = `Last seen ${b.where}. Rides with ${b.gang} others.`;
    $('posterDead').textContent = `$${b.rewardDead}`;
    $('posterAlive').textContent = `$${b.rewardAlive}`;
    $('poster').classList.add('show');
    this.state = 'poster';
    this.audio.play('cloth', 0.4);
  }

  closePoster() {
    if (this.state !== 'poster') return;
    $('poster').classList.remove('show');
    this.state = 'idle';
  }

  accept() {
    $('poster').classList.remove('show');
    this.startHunt();
    this.toast('Bounty accepted. Follow the smoke.');
    this.audio.play('leather', 0.5);
    this.save();
  }

  startHunt() {
    const b = this.bounty;
    this.state = 'hunt';
    this.announced = false;
    this.camp = buildCamp(this.scene, b.site);
    // Gang around the fire, the target a little apart.
    this.npcs = [];
    for (let i = 0; i < b.gang; i++) {
      const a = (i / b.gang) * Math.PI * 2 + Math.random() * 0.4;
      const r = 2.2 + Math.random() * 1.2;
      this.npcs.push(new Outlaw(this.scene, b.site.x + Math.cos(a) * r, b.site.z + Math.sin(a) * r, { look: i }));
    }
    const ta = Math.random() * Math.PI * 2;
    this.target = new Outlaw(this.scene, b.site.x + Math.cos(ta) * 6, b.site.z + Math.sin(ta) * 6, { isTarget: true });
    this.target.name = b.name;
    this.npcs.push(this.target);
    this.searchMarker = b.site.clone().add(new THREE.Vector3((Math.random() - 0.5) * 70, 0, (Math.random() - 0.5) * 70));
    this.setObjective(`Hunt down <b>${b.name}</b><br><span class="dim">Ride ${b.where}. Look for campfire smoke.</span>`);
  }

  hogtie() {
    const tgt = this.target;
    tgt.remove();
    this.npcs = this.npcs.filter((n) => n !== tgt);
    this.loadBody();
    this.state = 'return';
    this.carried = 'alive';
    this.audio.play('cloth', 0.7);
    this.audio.play('leather', 0.6, 1, 0.2);
    this.toast(`${this.bounty.short} is hogtied and across your saddle.`);
    this.setObjective('Ride back to Dustwater and claim <b>$' + this.bounty.rewardAlive + '</b> at the bounty board');
    this.save();
  }

  // Lay a bound outlaw across the horse behind the saddle.
  loadBody() {
    const body = buildRider({ coat: 0x1c1816, shirt: 0x5a1e18, hat: 0x0f0d0c, bandana: 0x9a1a14 });
    body.surrender();
    body.root.rotation.set(0, Math.PI / 2, Math.PI / 2);
    body.root.position.set(0.55, 1.5, -0.55);
    body.root.scale.setScalar(0.95);
    this.getHorseRoot().add(body.root);
    this.carriedBody = body.root;
  }

  claim() {
    const pay = this.carried === 'alive' ? this.bounty.rewardAlive : this.bounty.rewardDead;
    this.money += pay;
    this.claimed += 1;
    this.save();
    this.updateMoney();
    this.audio.play('leather', 0.6);
    this.toast(`Bounty claimed: <b>+$${pay}</b>${this.carried === 'alive' ? ' (brought in alive)' : ''}`, 4000);
    this.cleanup();
    this.state = 'idle';
    this.setObjective('Check the bounty board for new work');
  }

  fail(reason) {
    this.toast(reason, 4000);
    this.cleanup();
    this.state = 'idle';
    this.setObjective('Check the bounty board outside the Sheriff’s office');
  }

  cleanup() {
    this.npcs.forEach((n) => n.remove());
    this.npcs = [];
    this.target = null;
    if (this.camp) this.camp.dispose();
    this.camp = null;
    if (this.carriedBody) this.carriedBody.parent?.remove(this.carriedBody);
    this.carriedBody = null;
    this.carried = null;
  }

  // Called by the game each frame. Returns a request: { duel: npc } when the target calls you out.
  update(dt, t, ctx) {
    if (this.camp) this.camp.update(t, ctx.sunColor);
    for (const n of this.npcs) n.update(dt, t, ctx);

    if (this.state === 'hunt') {
      const tgt = this.target;
      const gangAlive = this.npcs.some((n) => n !== tgt && n.alive);
      const dist = ctx.player.distanceTo(tgt.pos);
      if (dist < 140 && !this.announced) {
        this.announced = true;
        this.setObjective(`Deal with <b>${this.bounty.name}</b>’s gang`);
      }
      if (!tgt.alive) {
        this.state = 'collect';
        this.toast(`${this.bounty.short} is dead.`);
        this.setObjective(`Search ${this.bounty.short}’s body for proof (<kbd>E</kbd>)`);
      } else if (!gangAlive && tgt.state !== 'duel' && dist < 60 && !ctx.mountedFast) {
        this.state = 'duel';
        return { duel: tgt };
      }
    }
    return null;
  }

  duelResult(result) {
    const tgt = this.target;
    if (result === 'alive') {
      tgt.surrender();
      this.state = 'capture';
      this.setObjective(`Hogtie <b>${this.bounty.short}</b> (<kbd>E</kbd>) and load him on your horse`);
    } else if (result === 'dead') {
      tgt.hit('body', 999);
      this.state = 'collect';
      this.setObjective(`Search ${this.bounty.short}’s body for proof (<kbd>E</kbd>)`);
    } else {
      // Lost the draw: the fight goes on.
      tgt.state = 'combat';
      this.state = 'hunt';
      this.setObjective(`Bring down <b>${this.bounty.name}</b>`);
    }
  }

  // Where the HUD marker should point, with a label.
  marker() {
    switch (this.state) {
      case 'idle':
      case 'return':
        return { pos: this.town.board, label: this.state === 'return' ? 'Claim reward' : 'Bounty board' };
      case 'hunt':
        return this.announced
          ? { pos: this.target.pos, label: this.bounty.short }
          : { pos: this.searchMarker, label: 'Last seen' };
      case 'collect':
      case 'capture':
        return { pos: this.target.pos, label: this.bounty.short };
      default:
        return null;
    }
  }

  prompt(playerPos) {
    if (this.state === 'idle' && playerPos.distanceTo(this.town.board) < 3.2) return '<kbd>E</kbd>Read the bounty board';
    if (this.state === 'return' && playerPos.distanceTo(this.town.board) < 3.2) return '<kbd>E</kbd>Claim bounty';
    if (this.target && this.state === 'collect' && playerPos.distanceTo(this.target.pos) < 2.6) return '<kbd>E</kbd>Take proof';
    if (this.target && this.state === 'capture' && playerPos.distanceTo(this.target.pos) < 2.6) return '<kbd>E</kbd>Hogtie';
    return null;
  }
}
