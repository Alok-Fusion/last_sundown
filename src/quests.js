import * as THREE from 'three';
import { heightAt, slopeAt, mesaMask, riverDist, townDist, forestMask } from './terrain.js';
import { Outlaw } from './npc.js';
import { buildCamp } from './missions.js';
import { buildRider } from './characters.js';
import { mulberry32 } from './noise.js';

const $ = (id) => document.getElementById(id);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- people of Dustwater
const PEOPLE = {
  sheriff: { name: 'Sheriff Hollis Pike', shop: 'SHERIFF', side: 2.4, look: { coat: 0x2c2a2e, shirt: 0xb8b0a0, hat: 0x6a5a40, bandana: 0x23345a, longCoat: false } },
  clerk: { name: 'Ada Moss', shop: 'TELEGRAPH', side: -2.4, look: { coat: 0x3a2e40, shirt: 0xd8ccb8, hat: 0x2a2228, bandana: 0x6a3a5a, longCoat: false } },
  mayor: { name: 'Mayor Ellis Grange', shop: 'TOWN HALL', side: -4.2, look: { coat: 0x1a1a1e, shirt: 0xe0dcd0, hat: 0x101012, bandana: 0x3a1a1a } },
  banker: { name: 'Mr. Whitlock', shop: 'BANK', side: 2.2, look: { coat: 0x2a2a30, shirt: 0xd0ccc0, hat: 0x18181a, bandana: 0x40402a, longCoat: false } },
  doctor: { name: 'Doc Elias Fenn', shop: 'DOCTOR', side: -2.6, look: { coat: 0x3a3a38, shirt: 0xe8e4d8, hat: 0x2a2a28, bandana: 0x2a3a2a, longCoat: false } },
  postmaster: { name: 'Hiram Cole', shop: 'POST OFFICE', side: 2.4, look: { coat: 0x4a4038, shirt: 0xa0b0b8, hat: 0x3a3028, bandana: 0x2a2a3a, longCoat: false } },
  rosa: { name: 'Rosa Delgado', shop: 'SALOON', side: 3.4, look: { coat: 0x5a1a22, shirt: 0xe0c8a8, hat: 0x2a1018, bandana: 0xb08040, longCoat: false } },
};

// ---------------------------------------------------------------- quests
// Steps: goto (reach a site), clear (kill a gang, optional leader + duel), collect (pick up items),
// return (talk to a person to finish). Sites are rolled when a quest starts and saved.
export const QUESTS = {
  story1: {
    title: 'Chapter 1 · Dust and Iron', story: true, giver: 'sheriff', reward: 100,
    sites: { creek: [230, 340] },
    intro: [
      'So you’re the stranger who rode in from the west. Good. Dustwater needs a gun that isn’t pointed at it.',
      'Rustlers have been running off the Halvorsen herd. They camp at Dry Creek. I’ve marked it on your map.',
      'Clear them out and there’s a hundred dollars in it. Don’t make me regret this.',
    ],
    steps: [
      { type: 'goto', site: 'creek', text: 'Ride to the rustlers’ camp at Dry Creek' },
      { type: 'clear', site: 'creek', gang: 3, text: 'Clear out the rustlers' },
      { type: 'return', npc: 'sheriff', text: 'Report back to Sheriff Pike', lines: ['Dry Creek’s quiet? Then you’re worth the trouble. Here’s your hundred.', 'Ada at the telegraph office has been asking for help. Go see her.'] },
    ],
  },
  story2: {
    title: 'Chapter 2 · The Copper Pass Stage', story: true, giver: 'clerk', requires: 'story1', reward: 200,
    sites: { wreck: [280, 380], trail: [120, 160, 'wreck'] },
    intro: [
      'A wire just came from Copper Pass. The stage was hit. Driver’s shot, the strongbox is gone.',
      'Folks say it’s the Crane gang. Find the wreck and follow their tracks.',
      'Mr. Whitlock at the bank wants that box back more than he wants the men.',
    ],
    steps: [
      { type: 'goto', site: 'wreck', text: 'Find the wrecked stagecoach', prop: 'wreck' },
      { type: 'goto', site: 'trail', text: 'Follow the wagon tracks to the gang' },
      { type: 'clear', site: 'trail', gang: 4, text: 'Take on the Crane gang' },
      { type: 'collect', site: 'trail', count: 1, item: 'strongbox', label: 'Take the strongbox', text: 'Recover the strongbox' },
      { type: 'return', npc: 'banker', text: 'Bring the strongbox to Mr. Whitlock at the bank', lines: ['My strongbox! Every cent accounted for. You have the bank’s gratitude.', 'The Mayor will want to hear Silas Crane’s men are bleeding. Pay him a visit at the Town Hall.'] },
    ],
  },
  story3: {
    title: 'Chapter 3 · Last Sundown', story: true, giver: 'mayor', requires: 'story2', reward: 300, aliveBonus: 200,
    sites: { butte: [380, 560, 'mesa'] },
    intro: [
      'Silas Crane. He’s robbed this valley blind for six years and the law’s never laid a hand on him.',
      'He’s holed up at the old mining camp under Red Butte with what’s left of his gang.',
      'Bring him to me. Alive, and I’ll pay five hundred. Dead, three. Either way, end it.',
    ],
    steps: [
      { type: 'goto', site: 'butte', text: 'Ride to Silas Crane’s hideout under Red Butte' },
      { type: 'clear', site: 'butte', gang: 5, leader: 'Silas Crane', text: 'Face Silas Crane and his gang' },
      { type: 'return', npc: 'mayor', text: 'Return to Mayor Grange at the Town Hall', lines: ['So it’s done. Six years of fear, finished by one stranger.', 'Dustwater owes you. Stay as long as you like. There’s always work on the bounty board.'], ending: true },
    ],
  },
  side_sage: {
    title: 'Side · Desert Sage', giver: 'doctor', reward: 60,
    sites: { sage: [90, 320, 'spread5'] },
    intro: ['My tinctures are running dry. Desert sage grows wild out in the valley.', 'Bring me five bundles and I’ll make it worth your while.'],
    steps: [
      { type: 'collect', site: 'sage', count: 5, item: 'sage', label: 'Pick the sage', text: 'Gather desert sage' },
      { type: 'return', npc: 'doctor', text: 'Bring the sage to Doc Fenn', lines: ['Fine, fresh bundles. Here, for your trouble.'] },
    ],
  },
  side_wire: {
    title: 'Side · Downed Wire', giver: 'postmaster', reward: 80,
    sites: { poles: [200, 330, 'line3'] },
    intro: ['The telegraph line’s down in three places. Wind, or somebody who didn’t want to be reported.', 'Fix the poles and Dustwater can talk to the world again.'],
    steps: [
      { type: 'collect', site: 'poles', count: 3, item: 'pole', label: 'Repair the line', text: 'Repair the telegraph poles' },
      { type: 'return', npc: 'postmaster', text: 'Tell Hiram Cole the line is up', lines: ['The key’s clicking again! Here’s eighty dollars and my thanks.'] },
    ],
  },
  side_letter: {
    title: 'Side · A Letter for the Larkins', giver: 'rosa', reward: 50,
    sites: { home: [320, 460] },
    intro: ['My sister married Tom Larkin and moved out to the far side of the valley.', 'Would you carry her a letter? She’ll pay you, I promise.'],
    steps: [
      { type: 'deliver', site: 'home', text: 'Deliver Rosa’s letter to the Larkin homestead', prop: 'homestead', npcName: 'Mae Larkin', lines: ['A letter from Rosa? Bless you, stranger. It’s been a year.', 'Here, take this. And tell her we’re well.'] },
    ],
  },
};

// ---------------------------------------------------------------- props
function wreckProp(scene, pos) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.9 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1e1610, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.6, 3.6), wood);
  body.position.set(0, 0.85, 0);
  body.rotation.z = Math.PI / 2 - 0.15;
  g.add(body);
  for (const [x, z] of [[-1.1, -1.2], [-1.1, 1.3], [0.6, 1.8]]) {
    const w = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.06, 6, 18), dark);
    w.position.set(x, x < 0 ? 1.6 : 0.08, z);
    w.rotation.set(x < 0 ? 0 : Math.PI / 2, Math.PI / 2, 0);
    g.add(w);
  }
  for (let i = 0; i < 4; i++) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 0.5), wood);
    c.position.set(1.5 + Math.random() * 3, 0.2, -2 + Math.random() * 4);
    c.rotation.y = Math.random() * 3;
    g.add(c);
  }
  g.traverse((o) => o.isMesh && ((o.castShadow = true), (o.receiveShadow = true)));
  g.position.copy(pos);
  scene.add(g);
  return g;
}

function homesteadProp(scene, pos) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x6a5440, roughness: 0.9 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x3e3228, roughness: 0.9 });
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 5), wood);
  cabin.position.y = 1.5;
  g.add(cabin);
  const top = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2.2, 4), roof);
  top.rotation.y = Math.PI / 4;
  top.scale.set(1, 1, 0.8);
  top.position.y = 4.1;
  g.add(top);
  const door = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1), new THREE.MeshStandardMaterial({ color: 0x24180e }));
  door.position.set(0, 1, 2.52);
  g.add(door);
  for (let i = 0; i < 8; i++) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.2, 0.15), wood);
    post.position.set(-8 + i * 2.3, 0.6, 6);
    g.add(post);
  }
  g.traverse((o) => o.isMesh && ((o.castShadow = true), (o.receiveShadow = true)));
  g.position.copy(pos);
  scene.add(g);
  return g;
}

function itemProp(scene, kind, pos) {
  const g = new THREE.Group();
  if (kind === 'sage') {
    const m = new THREE.MeshStandardMaterial({ color: 0x8a9a7a, roughness: 0.9 });
    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 0), m);
      b.position.set((Math.random() - 0.5) * 0.4, 0.2 + Math.random() * 0.15, (Math.random() - 0.5) * 0.4);
      g.add(b);
    }
  } else if (kind === 'pole') {
    const wood = new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 0.9 });
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 6.5, 6), wood);
    p.position.y = 0.4;
    p.rotation.z = 1.35; // fallen
    g.add(p);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.4), wood);
    bar.position.set(-2.8, 1.1, 0);
    g.add(bar);
  } else {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.45), new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 0.6 }));
    box.position.y = 0.23;
    g.add(box);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.06, 0.47), new THREE.MeshStandardMaterial({ color: 0x8a7a4a, metalness: 0.8, roughness: 0.35 }));
    band.position.y = 0.3;
    g.add(band);
  }
  // A soft gold glow so it can be spotted.
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture('#f6d79a'), transparent: true, depthWrite: false, opacity: 0.85 }));
  glow.position.y = 1.4;
  glow.scale.setScalar(0.5);
  g.add(glow);
  g.userData.glow = glow;
  g.traverse((o) => o.isMesh && (o.castShadow = true));
  g.position.copy(pos);
  scene.add(g);
  return g;
}

const texCache = {};
function dotTexture(color) {
  if (texCache[color]) return texCache[color];
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  grd.addColorStop(0, color);
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return (texCache[color] = new THREE.CanvasTexture(c));
}

function badgeTexture(ch) {
  const key = 'badge' + ch;
  if (texCache[key]) return texCache[key];
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(20,12,6,0.75)';
  g.beginPath();
  g.arc(64, 64, 46, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#f6d79a';
  g.lineWidth = 6;
  g.stroke();
  g.fillStyle = '#f6d79a';
  g.font = 'bold 72px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(ch, 64, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return (texCache[key] = t);
}

// ---------------------------------------------------------------- quest manager
export class Quests {
  constructor({ scene, town, audio, toast, onChange, getHorseRoot }) {
    this.scene = scene;
    this.town = town;
    this.audio = audio;
    this.toast = toast;
    this.onChange = onChange;
    this.getHorseRoot = getHorseRoot;
    this.completed = [];
    this.active = null; // { id, step, sites, got: [], alive }
    this.entities = { npcs: [], props: [], items: [], camp: null, leader: null, extra: null };
    this.dialogue = null;
    this.people = {};
    this.money = 0; // reward paid out, collected by main
    this.spawnPeople();
    this.refreshObjective();
  }

  // ---- quest-givers standing outside their buildings
  spawnPeople() {
    for (const [id, p] of Object.entries(PEOPLE)) {
      const front = this.town.fronts[p.shop];
      const face = this.town.faces[p.shop] ?? 0;
      if (!front) continue;
      const side = new THREE.Vector3(Math.cos(face), 0, -Math.sin(face));
      const pos = front.clone().addScaledVector(side, p.side);
      pos.y = heightAt(pos.x, pos.z) + 0.22;
      const r = buildRider({ ...p.look, seed: 700 + Object.keys(PEOPLE).indexOf(id) });
      r.root.position.copy(pos);
      r.root.rotation.y = face;
      this.scene.add(r.root);
      const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map: badgeTexture('!'), transparent: true, depthWrite: false }));
      badge.scale.setScalar(0.55);
      badge.position.y = 2.35;
      r.root.add(badge);
      this.people[id] = { ...p, id, r, pos, badge };
    }
  }

  available(id) {
    const q = QUESTS[id];
    if (this.completed.includes(id) || this.active?.id === id) return false;
    if (q.requires && !this.completed.includes(q.requires)) return false;
    if (q.story && this.active && QUESTS[this.active.id].story) return false;
    return !this.active; // one quest at a time
  }

  questFor(personId) {
    return Object.keys(QUESTS).find((id) => QUESTS[id].giver === personId && this.available(id));
  }

  get step() {
    return this.active ? QUESTS[this.active.id].steps[this.active.step] : null;
  }

  // ---- sites
  rollSites(q) {
    const rng = mulberry32((Date.now() & 0xffff) + q.title.length);
    const sites = {};
    const ok = (x, z) => townDist(x, z) > 60 && riverDist(x, z) > 25 && mesaMask(x, z) < 0.01 && slopeAt(x, z) < 0.25 && forestMask(x, z) < 0.3 && Math.hypot(x, z) < 620;
    for (const [name, [rMin, rMax, mode]] of Object.entries(q.sites)) {
      const centre = mode && sites[mode] ? V(...sites[mode]) : V(0, 0, 0);
      const pick = () => {
        for (let i = 0; i < 4000; i++) {
          const a = rng() * Math.PI * 2;
          const r = rMin + rng() * (rMax - rMin);
          const x = centre.x + Math.cos(a) * r;
          const z = centre.z + Math.sin(a) * r;
          if (!ok(x, z)) continue;
          if (mode === 'mesa') {
            // Near the foot of a mesa.
            let nearMesa = false;
            for (let k = 0; k < 8; k++) if (mesaMask(x + Math.cos(k) * 45, z + Math.sin(k) * 45) > 0.3) nearMesa = true;
            if (!nearMesa) continue;
          }
          return [x, heightAt(x, z), z];
        }
        return [centre.x + rMin, 0, centre.z];
      };
      if (mode === 'spread5' || mode === 'line3') {
        const n = mode === 'spread5' ? 5 : 3;
        const list = [];
        if (mode === 'line3') {
          const start = pick();
          const a = rng() * Math.PI * 2;
          for (let i = 0; i < n; i++) {
            const x = start[0] + Math.cos(a) * i * 55;
            const z = start[2] + Math.sin(a) * i * 55;
            list.push([x, heightAt(x, z), z]);
          }
        } else for (let i = 0; i < n; i++) list.push(pick());
        sites[name] = list;
      } else sites[name] = pick();
    }
    return sites;
  }

  sitePos(name) {
    const s = this.active.sites[name];
    return Array.isArray(s[0]) ? V(...s[0]) : V(...s);
  }

  // ---- talking
  talk(name, lines, done) {
    this.dialogue = { name, lines, i: 0, done };
    this.showLine();
    this.audio.play('cloth', 0.3);
  }

  showLine() {
    const d = this.dialogue;
    $('dialogue').innerHTML = `<div class="who">${d.name}</div><div class="say">${d.lines[d.i]}</div><div class="next"><kbd>E</kbd> ${d.i < d.lines.length - 1 ? 'continue' : 'done'}</div>`;
    $('dialogue').classList.add('show');
  }

  advanceDialogue() {
    const d = this.dialogue;
    if (!d) return;
    d.i++;
    if (d.i >= d.lines.length) {
      $('dialogue').classList.remove('show');
      this.dialogue = null;
      d.done?.();
    } else this.showLine();
  }

  // ---- E pressed. Returns true if used.
  interact(at, horsePos) {
    if (this.dialogue) {
      this.advanceDialogue();
      return true;
    }
    // Quest-givers.
    for (const p of Object.values(this.people)) {
      if (p.pos.distanceTo(at) > 2.8) continue;
      const step = this.step;
      if (step && step.type === 'return' && step.npc === p.id) {
        this.talk(p.name, step.lines, () => this.finish());
        return true;
      }
      const qid = this.questFor(p.id);
      if (qid) {
        const q = QUESTS[qid];
        this.talk(p.name, q.intro, () => this.start(qid));
        return true;
      }
      if (this.active && QUESTS[this.active.id].giver === p.id) {
        this.talk(p.name, ['Well? Get to it. Check your map with M if you’re lost.'], null);
        return true;
      }
    }
    const step = this.step;
    if (!step) return false;
    if (step.type === 'collect') {
      for (const it of this.entities.items) {
        if (!it.taken && it.g.position.distanceTo(at) < 2.6) {
          it.taken = true;
          this.scene.remove(it.g);
          this.active.got.push(it.i);
          this.audio.play('leather', 0.5);
          const left = step.count - this.active.got.length;
          this.toast(left > 0 ? `${step.label.replace(/^\w+ the /, '')}: ${this.active.got.length}/${step.count}` : 'Got everything.');
          if (left <= 0) this.advance();
          else this.refreshObjective();
          this.onChange();
          return true;
        }
      }
    }
    if (step.type === 'deliver' && this.entities.extra && this.entities.extra.pos.distanceTo(at) < 3) {
      this.talk(step.npcName, step.lines, () => this.finish());
      return true;
    }
    return false;
  }

  start(id) {
    const q = QUESTS[id];
    this.active = { id, step: 0, sites: this.rollSites(q), got: [], alive: false };
    this.toast(`<b>${q.title}</b> started`);
    this.setupStep();
    this.onChange();
  }

  advance() {
    this.clearEntities(false);
    this.active.step++;
    this.active.got = [];
    this.setupStep();
    this.onChange();
  }

  finish() {
    const q = QUESTS[this.active.id];
    const pay = q.reward + (this.active.alive && q.aliveBonus ? q.aliveBonus : 0);
    this.money += pay;
    this.completed.push(this.active.id);
    this.toast(`<b>${q.title}</b> complete · +$${pay}`, 4500);
    const ending = this.step?.ending;
    this.clearEntities(true);
    this.active = null;
    this.refreshObjective();
    this.onChange();
    if (ending) {
      const el = $('ending');
      el.classList.add('show');
      setTimeout(() => el.classList.remove('show'), 9000);
    }
  }

  // Spawn what the current step needs.
  setupStep() {
    const step = this.step;
    const a = this.active;
    if (!step) return;
    if (step.prop === 'wreck') this.entities.props.push(wreckProp(this.scene, this.sitePos(step.site)));
    if (step.type === 'goto' && QUESTS[a.id].steps[a.step + 1]?.type === 'clear') this.spawnGang(QUESTS[a.id].steps[a.step + 1]);
    if (step.type === 'clear' && !this.entities.camp) this.spawnGang(step);
    if (step.type === 'collect') {
      const s = a.sites[step.site];
      const spots = Array.isArray(s[0]) ? s : [s];
      spots.slice(0, step.count).forEach((p, i) => {
        if (a.got.includes(i)) return;
        const pos = V(...p);
        if (step.item === 'strongbox') pos.add(V(3, 0, 2));
        pos.y = heightAt(pos.x, pos.z);
        this.entities.items.push({ i, g: itemProp(this.scene, step.item, pos) });
      });
    }
    if (step.type === 'deliver') {
      const pos = this.sitePos(step.site);
      this.entities.props.push(homesteadProp(this.scene, pos));
      const r = buildRider({ coat: 0x5a4a3a, shirt: 0xc8b8a0, hat: 0x6a5a3a, bandana: 0x5a2a2a, longCoat: false, seed: 909 });
      const np = pos.clone().add(V(1.5, 0, 4));
      np.y = heightAt(np.x, np.z);
      r.root.position.copy(np);
      this.scene.add(r.root);
      this.entities.extra = { r, pos: np };
    }
    this.refreshObjective();
  }

  spawnGang(step) {
    const pos = this.sitePos(step.site);
    this.entities.camp = buildCamp(this.scene, pos);
    for (let i = 0; i < step.gang; i++) {
      const ang = (i / step.gang) * Math.PI * 2;
      const o = new Outlaw(this.scene, pos.x + Math.cos(ang) * 3, pos.z + Math.sin(ang) * 3, { look: i });
      this.entities.npcs.push(o);
    }
    if (step.leader) {
      const l = new Outlaw(this.scene, pos.x + 6, pos.z + 2, { isTarget: true });
      l.name = step.leader;
      this.entities.leader = l;
      this.entities.npcs.push(l);
    }
  }

  clearEntities(all) {
    const e = this.entities;
    if (all) {
      e.npcs.forEach((n) => n.remove());
      e.npcs = [];
      e.camp?.dispose();
      e.camp = null;
      e.leader = null;
      e.props.forEach((p) => this.scene.remove(p));
      e.props = [];
      if (e.extra) this.scene.remove(e.extra.r.root);
      e.extra = null;
      if (this.carried) this.carried.parent?.remove(this.carried);
      this.carried = null;
    }
    e.items.forEach((it) => this.scene.remove(it.g));
    e.items = [];
  }

  // ---- per-frame
  update(dt, t, ctx) {
    // Badges: ! for a new quest, ? when you're due back.
    for (const p of Object.values(this.people)) {
      const due = this.step?.type === 'return' && this.step.npc === p.id;
      const has = this.questFor(p.id);
      p.badge.visible = !!(due || has);
      if (due) p.badge.material.map = badgeTexture('?');
      else if (has) p.badge.material.map = badgeTexture('!');
      p.badge.position.y = 2.35 + Math.sin(t * 2.5) * 0.05;
      const d = p.r.root.position.distanceTo(ctx.camPos);
      p.r.root.visible = d < 90;
      p.r.setShadows(d < 30);
      if (d < 120) p.r.animate(dt, 0, false, t + p.pos.x);
      // Face the player when they're close.
      if (p.pos.distanceTo(ctx.player) < 6) {
        const want = Math.atan2(ctx.player.x - p.pos.x, ctx.player.z - p.pos.z);
        p.r.root.rotation.y += ((want - p.r.root.rotation.y + Math.PI * 3) % (Math.PI * 2) - Math.PI) * Math.min(1, dt * 4);
      }
    }
    if (this.entities.extra) this.entities.extra.r.animate(dt, 0, false, t);
    for (const it of this.entities.items) {
      it.g.userData.glow.material.opacity = 0.55 + Math.sin(t * 3) * 0.3;
    }
    if (this.entities.camp) this.entities.camp.update(t, ctx.sunColor);
    for (const n of this.entities.npcs) n.update(dt, t, ctx);

    const step = this.step;
    if (!step) return null;
    if (step.type === 'goto' && ctx.player.distanceTo(this.sitePos(step.site)) < 45) this.advance();
    if (step.type === 'clear') {
      const leader = this.entities.leader;
      const gangAlive = this.entities.npcs.some((n) => n !== leader && n.alive);
      if (!gangAlive && leader && leader.alive && leader.state !== 'duel' && leader.state !== 'surrendered' && ctx.player.distanceTo(leader.pos) < 60) {
        return { duel: leader };
      }
      if (!gangAlive && (!leader || !leader.alive || leader.state === 'surrendered')) this.advance();
    }
    return null;
  }

  duelResult(r) {
    const leader = this.entities.leader;
    if (!leader) return;
    if (r === 'alive') {
      leader.surrender();
      this.active.alive = true;
      // Bound and thrown over the saddle.
      leader.remove();
      this.entities.npcs = this.entities.npcs.filter((n) => n !== leader);
      const body = buildRider({ coat: 0x1c1816, shirt: 0x5a1e18, hat: 0x0f0d0c, bandana: 0x9a1a14 });
      body.surrender();
      body.root.rotation.set(0, Math.PI / 2, Math.PI / 2);
      body.root.position.set(0.55, 1.5, -0.55);
      this.getHorseRoot().add(body.root);
      this.carried = body.root;
      this.entities.leader = null;
      this.toast(`${leader.name} is bound and thrown over your saddle.`);
    } else if (r === 'dead') leader.hit('body', 999);
    else leader.state = 'combat';
  }

  // ---- HUD
  refreshObjective() {
    const el = $('objective');
    if (this.active) {
      const q = QUESTS[this.active.id];
      const st = this.step;
      let extra = '';
      if (st?.type === 'collect') extra = ` (${this.active.got.length}/${st.count})`;
      el.innerHTML = `<span class="dim">${q.title}</span><br>${st ? st.text + extra : ''}`;
    } else {
      const next = Object.keys(QUESTS).find((id) => QUESTS[id].story && this.available(id));
      if (next) el.innerHTML = `<span class="dim">Story</span><br>Talk to ${PEOPLE[QUESTS[next].giver].name} <b>!</b>`;
      else if (this.completed.includes('story3')) el.innerHTML = '<span class="dim">Story complete</span><br>Bounties and odd jobs await.';
      else el.innerHTML = '';
    }
  }

  marker() {
    const st = this.step;
    if (!st) {
      const next = Object.keys(QUESTS).find((id) => QUESTS[id].story && this.available(id));
      if (next) {
        const g = this.people[QUESTS[next].giver];
        if (g) return { pos: g.pos, label: g.name };
      }
      return null;
    }
    if (st.type === 'return') return { pos: this.people[st.npc].pos, label: this.people[st.npc].name };
    if (st.type === 'collect') {
      const it = this.entities.items.find((i) => !i.taken);
      return it ? { pos: it.g.position, label: st.label.split(' the ')[1] || 'Item' } : null;
    }
    if (st.type === 'deliver') return { pos: this.sitePos(st.site), label: 'Larkin homestead' };
    return { pos: this.sitePos(st.site), label: QUESTS[this.active.id].title.split('·')[1]?.trim() || 'Quest' };
  }

  prompt(at) {
    if (this.dialogue) return null;
    for (const p of Object.values(this.people)) {
      if (p.pos.distanceTo(at) < 2.8) {
        const due = this.step?.type === 'return' && this.step.npc === p.id;
        if (due || this.questFor(p.id)) return `<kbd>E</kbd>Talk to ${p.name}`;
      }
    }
    const st = this.step;
    if (st?.type === 'collect' && this.entities.items.some((it) => !it.taken && it.g.position.distanceTo(at) < 2.6)) return `<kbd>E</kbd>${st.label}`;
    if (st?.type === 'deliver' && this.entities.extra && this.entities.extra.pos.distanceTo(at) < 3) return '<kbd>E</kbd>Hand over the letter';
    return null;
  }

  get hostiles() {
    return this.entities.npcs;
  }

  // ---- saving
  serialize() {
    return { completed: this.completed, active: this.active };
  }

  restore(d) {
    if (!d) return;
    this.completed = d.completed || [];
    if (d.active && QUESTS[d.active.id]) {
      this.active = d.active;
      // A fight in progress restarts at the camp.
      this.setupStep();
      if (this.active.alive && this.step?.type === 'return' && !this.carried) {
        const body = buildRider({ coat: 0x1c1816, shirt: 0x5a1e18, hat: 0x0f0d0c, bandana: 0x9a1a14 });
        body.surrender();
        body.root.rotation.set(0, Math.PI / 2, Math.PI / 2);
        body.root.position.set(0.55, 1.5, -0.55);
        this.getHorseRoot().add(body.root);
        this.carried = body.root;
      }
    }
    this.refreshObjective();
  }

  // For the info panel and map.
  list() {
    return Object.entries(QUESTS).map(([id, q]) => ({
      id,
      title: q.title,
      story: !!q.story,
      done: this.completed.includes(id),
      active: this.active?.id === id,
      giver: PEOPLE[q.giver].name,
      locked: !!(q.requires && !this.completed.includes(q.requires)),
    }));
  }
}
