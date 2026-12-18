import * as THREE from 'three';
import { buildSculptedHorse } from './horse.js';
import { heightAt, slopeAt, townDist, riverDist, RIVER_HALF, mesaMask } from './terrain.js';
import { roadDist } from './roads.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _look = V();
const wrap = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
const okGround = (x, z) => townDist(x, z) > 25 && riverDist(x, z) > RIVER_HALF + 3 && slopeAt(x, z) < 0.6 && mesaMask(x, z) < 0.3 && Math.hypot(x, z) < 760;

// ---------------------------------------------------------------- deer
class Deer {
  constructor(scene, x, z, buck) {
    this.h = buildSculptedHorse({ wild: true, antlers: buck, color: buck ? 0x7a5634 : 0x8a6440, scale: 0.72, seed: Math.floor(Math.random() * 999) });
    this.root = this.h.root;
    this.root.rotation.order = 'YXZ';
    scene.add(this.root);
    this.scene = scene;
    this.pos = V(x, heightAt(x, z), z);
    this.yaw = Math.random() * Math.PI * 2;
    this.speed = 0;
    this.state = 'graze';
    this.timer = 2 + Math.random() * 6;
    this.alive = true;
    this.isAnimal = true;
    this.hp = 60;
    this.deadT = 0;
  }

  hitSpheres() {
    const p = this.pos;
    const f = V(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    return [
      { part: 'head', c: V(p.x + f.x * 0.85, p.y + 1.35, p.z + f.z * 0.85), r: 0.14 },
      { part: 'body', c: V(p.x + f.x * 0.25, p.y + 0.95, p.z + f.z * 0.25), r: 0.32 },
      { part: 'body', c: V(p.x - f.x * 0.3, p.y + 0.95, p.z - f.z * 0.3), r: 0.3 },
    ];
  }
  get peltValue() { return 12; }

  hit(part, dmg) {
    if (!this.alive) return false;
    this.hp -= dmg;
    this.scare(null, 1);
    if (this.hp <= 0) {
      this.alive = false;
      this.state = 'dead';
      return true;
    }
    return false;
  }

  scare(from, k = 1) {
    if (!this.alive) return;
    this.state = 'flee';
    this.timer = 6 + Math.random() * 4 * k;
    if (from) this.fleeYaw = Math.atan2(this.pos.x - from.x, this.pos.z - from.z) + (Math.random() - 0.5) * 0.6;
    else this.fleeYaw = this.yaw + (Math.random() - 0.5) * 1.2;
  }

  update(dt, t, player, playerSpeed = 0) {
    if (!this.alive) {
      this.deadT += dt;
      const k = Math.min(1, this.deadT / 0.6);
      this.root.rotation.z = k * k * 1.45;
      this.root.position.y = this.pos.y + k * 0.1;
      this.h.animate(dt, 0, t, 0);
      return;
    }
    const d = this.pos.distanceTo(player);
    // Spook distance scales with player speed: sneaking is ~16m, galloping spooks from ~48m.
    const spookDist = playerSpeed > 8 ? 48 : playerSpeed > 2.4 ? 30 : 16;
    if (this.state !== 'flee') {
      if (d < spookDist) this.scare(player);
      else if (d < spookDist + 14) this.state = 'alert';
      else if (this.state === 'alert') this.state = 'graze';
    }
    this.timer -= dt;
    let target = 0;
    let wantYaw = this.yaw;
    if (this.state === 'flee') {
      target = 11;
      wantYaw = this.fleeYaw;
      if (this.timer <= 0) {
        this.state = 'graze';
        this.timer = 4 + Math.random() * 6;
      }
    } else if (this.state === 'alert') {
      target = 0;
      wantYaw = Math.atan2(player.x - this.pos.x, player.z - this.pos.z);
    } else if (this.state === 'walk') {
      target = 1.4;
      wantYaw = this.walkYaw;
      if (this.timer <= 0) {
        this.state = 'graze';
        this.timer = 3 + Math.random() * 8;
      }
    } else if (this.timer <= 0) {
      this.state = 'walk';
      this.walkYaw = this.yaw + (Math.random() - 0.5) * 2.5;
      this.timer = 3 + Math.random() * 5;
    }
    // Steer away from towns, rivers, roads and cliffs.
    _look.set(this.pos.x + Math.sin(wantYaw) * 8, 0, this.pos.z + Math.cos(wantYaw) * 8);
    if (!okGround(_look.x, _look.z) || roadDist(_look.x, _look.z) < 4) {
      wantYaw += 1.2;
      this.fleeYaw = wantYaw;
      this.walkYaw = wantYaw;
    }
    const turn = THREE.MathUtils.clamp(wrap(wantYaw - this.yaw) * 2.5, -2.5, 2.5);
    this.yaw += turn * dt;
    this.speed = THREE.MathUtils.damp(this.speed, target, target > this.speed ? 2.5 : 4, dt);
    const nx = this.pos.x + Math.sin(this.yaw) * this.speed * dt;
    const nz = this.pos.z + Math.cos(this.yaw) * this.speed * dt;
    if (okGround(nx, nz)) {
      this.pos.x = nx;
      this.pos.z = nz;
    } else this.yaw += 1.5 * dt;
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
    this.h.animate(dt, this.speed / 0.72, t, turn * 0.3);
  }

  remove() {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.skeleton) o.skeleton.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}

// ---------------------------------------------------------------- wolves, cougars & bison (detailed procedural animals)
function buildAnimalMesh(kind) {
  const g = new THREE.Group();
  const isBison = kind === 'bison';
  const isCougar = kind === 'cougar';
  const coatCol = isBison ? 0x3b2618 : isCougar ? 0xb5884a : 0x6e6a64;
  const bellyCol = isBison ? 0x26180f : isCougar ? 0xd9be8a : 0xa59e92;
  const mat = new THREE.MeshStandardMaterial({ color: coatCol, roughness: isBison ? 0.95 : 0.85 });
  const sub = new THREE.MeshStandardMaterial({ color: bellyCol, roughness: 0.9 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.6 });
  const hornMat = new THREE.MeshStandardMaterial({ color: 0xc8bfa8, roughness: 0.5 });

  const s = isBison ? 1.45 : isCougar ? 0.95 : 0.85;
  // Torso & chest.
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22 * s, 0.72 * s, 6, 12), mat);
  torso.rotation.x = Math.PI / 2;
  torso.position.y = 0.72 * s;
  g.add(torso);
  if (isBison) {
    // Massive shaggy hump & beard.
    const hump = new THREE.Mesh(new THREE.SphereGeometry(0.35 * s, 12, 10), sub);
    hump.scale.set(0.95, 1.15, 1.1);
    hump.position.set(0, 0.98 * s, 0.28 * s);
    g.add(hump);
    const beard = new THREE.Mesh(new THREE.ConeGeometry(0.14 * s, 0.36 * s, 7), sub);
    beard.rotation.x = Math.PI;
    beard.position.set(0, 0.45 * s, 0.55 * s);
    g.add(beard);
  }
  // Neck & head.
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.13 * s, 0.17 * s, 0.34 * s, 8), isBison ? sub : mat);
  neck.position.set(0, 0.86 * s, 0.44 * s);
  neck.rotation.x = isBison ? 0.9 : 0.55;
  g.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15 * s, 10, 8), isBison ? sub : mat);
  head.scale.set(0.88, 0.85, 1.2);
  head.position.set(0, (isBison ? 0.82 : 0.98) * s, 0.64 * s);
  g.add(head);
  const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.055 * s, 0.085 * s, 0.22 * s, 8), isCougar ? sub : dark);
  snout.rotation.x = Math.PI / 2;
  snout.position.set(0, (isBison ? 0.78 : 0.95) * s, 0.78 * s);
  g.add(snout);
  for (const sx of [-1, 1]) {
    if (isBison) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.04 * s, 0.24 * s, 7), hornMat);
      horn.position.set(sx * 0.18 * s, 0.94 * s, 0.62 * s);
      horn.rotation.set(0.2, 0, -sx * 0.9);
      g.add(horn);
    } else {
      const ear = new THREE.Mesh(isCougar ? new THREE.SphereGeometry(0.045 * s, 6, 5) : new THREE.ConeGeometry(0.045 * s, 0.13 * s, 5), mat);
      ear.position.set(sx * 0.08 * s, 1.12 * s, 0.6 * s);
      g.add(ear);
    }
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018 * s, 6, 5), dark);
    eye.position.set(sx * 0.075 * s, (isBison ? 0.85 : 1.01) * s, 0.74 * s);
    g.add(eye);
  }
  // Four articulated leg pivots.
  const legs = [];
  for (const [lx, lz] of [[-0.14, 0.34], [0.14, 0.34], [-0.14, -0.34], [0.14, -0.34]]) {
    const piv = new THREE.Group();
    piv.position.set(lx * s, 0.62 * s, lz * s);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055 * s, 0.04 * s, 0.62 * s, 7), mat);
    leg.position.y = -0.31 * s;
    piv.add(leg);
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.048 * s, 6, 5), dark);
    paw.scale.set(1, 0.6, 1.3);
    paw.position.set(0, -0.6 * s, 0.02 * s);
    piv.add(paw);
    g.add(piv);
    legs.push(piv);
  }
  // Tail.
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * s, isCougar ? 0.028 * s : 0.055 * s, isCougar ? 0.65 * s : 0.38 * s, 6), isCougar ? mat : sub);
  tail.position.set(0, 0.68 * s, -0.58 * s);
  tail.rotation.x = isCougar ? 1.15 : 0.75;
  g.add(tail);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { root: g, legs, tail, scale: s };
}

class Critter {
  constructor(scene, kind, x, z) {
    this.kind = kind; // 'wolf' | 'cougar' | 'bison'
    this.isPredator = kind === 'wolf' || kind === 'cougar';
    this.isAnimal = true;
    this.peltValue = kind === 'bison' ? 30 : kind === 'cougar' ? 25 : 18;
    this.hp = kind === 'bison' ? 180 : kind === 'cougar' ? 95 : 70;
    this.alive = true;
    this.deadT = 0;
    this.pos = V(x, heightAt(x, z), z);
    this.yaw = Math.random() * Math.PI * 2;
    this.speed = 0;
    this.state = 'roam';
    this.timer = 2 + Math.random() * 5;
    this.atkCD = 0;
    this.phase = Math.random() * 6;
    this.mesh = buildAnimalMesh(kind);
    this.root = this.mesh.root;
    this.root.position.copy(this.pos);
    scene.add(this.root);
    this.scene = scene;
  }

  hitSpheres() {
    const p = this.pos;
    const s = this.mesh.scale;
    const f = V(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    return [
      { part: 'head', c: V(p.x + f.x * 0.65 * s, p.y + 0.92 * s, p.z + f.z * 0.65 * s), r: 0.2 * s },
      { part: 'body', c: V(p.x, p.y + 0.72 * s, p.z), r: 0.36 * s },
    ];
  }

  hit(part, dmg) {
    if (!this.alive) return false;
    this.hp -= dmg;
    if (this.isPredator) this.state = 'chase';
    else {
      this.state = 'flee';
      this.timer = 6;
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.state = 'dead';
      return true;
    }
    return false;
  }

  scare(from) {
    if (!this.alive) return;
    if (this.isPredator && Math.random() < 0.7) {
      this.state = 'flee';
      this.timer = 5;
      if (from) this.fleeYaw = Math.atan2(this.pos.x - from.x, this.pos.z - from.z);
    } else if (!this.isPredator) {
      this.state = 'flee';
      this.timer = 6;
      if (from) this.fleeYaw = Math.atan2(this.pos.x - from.x, this.pos.z - from.z);
    }
  }

  update(dt, t, player, onAttack) {
    if (!this.alive) {
      this.deadT += dt;
      const k = Math.min(1, this.deadT / 0.5);
      this.root.rotation.z = k * k * 1.45;
      this.root.position.y = this.pos.y + k * 0.12;
      return;
    }
    this.atkCD = Math.max(0, this.atkCD - dt);
    const d = this.pos.distanceTo(player);
    if (this.isPredator && this.state !== 'flee') {
      const aggro = this.kind === 'cougar' ? 28 : 24;
      if (d < aggro) this.state = 'chase';
      else if (this.state === 'chase' && d > 55) this.state = 'roam';
    } else if (!this.isPredator && this.state !== 'flee' && d < 20) {
      this.scare(player);
    }

    this.timer -= dt;
    let targetSp = 0;
    let wantYaw = this.yaw;
    if (this.state === 'chase') {
      wantYaw = Math.atan2(player.x - this.pos.x, player.z - this.pos.z);
      targetSp = d < 2.2 ? 0 : this.kind === 'cougar' ? 9.5 : 8.2;
      if (d < 2.4 && this.atkCD <= 0) {
        this.atkCD = 1.4;
        onAttack?.(this.kind === 'cougar' ? 14 : 9, this.pos);
      }
    } else if (this.state === 'flee') {
      wantYaw = this.fleeYaw ?? this.yaw;
      targetSp = this.kind === 'bison' ? 8.5 : 9.5;
      if (this.timer <= 0) this.state = 'roam';
    } else {
      if (this.timer <= 0) {
        this.walkYaw = this.yaw + (Math.random() - 0.5) * 2.4;
        this.timer = 3 + Math.random() * 5;
        this.moving = Math.random() < 0.65;
      }
      wantYaw = this.walkYaw ?? this.yaw;
      targetSp = this.moving ? (this.kind === 'bison' ? 1.3 : 1.6) : 0;
    }

    const turn = THREE.MathUtils.clamp(wrap(wantYaw - this.yaw) * 3, -3, 3);
    this.yaw += turn * dt;
    this.speed = THREE.MathUtils.damp(this.speed, targetSp, 4, dt);
    const nx = this.pos.x + Math.sin(this.yaw) * this.speed * dt;
    const nz = this.pos.z + Math.cos(this.yaw) * this.speed * dt;
    if (okGround(nx, nz)) {
      this.pos.x = nx;
      this.pos.z = nz;
    } else {
      this.yaw += 1.8 * dt;
    }
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    this.root.position.copy(this.pos);
    this.root.rotation.set(0, this.yaw, 0);

    this.phase += dt * (this.speed > 0.2 ? 2.5 + this.speed * 1.4 : 0);
    const amp = Math.min(0.65, this.speed * 0.12);
    this.mesh.legs.forEach((leg, i) => {
      const s = i === 0 || i === 3 ? 1 : -1;
      leg.rotation.x = Math.sin(this.phase) * amp * s;
    });
    this.mesh.tail.rotation.z = Math.sin(t * 2.5 + this.pos.x) * 0.18;
  }

  remove() {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}

// ---------------------------------------------------------------- jackrabbits
function rabbitMesh() {
  const g = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0x8a7458, roughness: 0.95 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), fur);
  body.scale.set(0.8, 0.8, 1.25);
  body.position.y = 0.17;
  g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), fur);
  head.position.set(0, 0.28, 0.17);
  g.add(head);
  for (const s of [1, -1]) {
    const ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.15, 2, 6), fur);
    ear.position.set(s * 0.03, 0.42, 0.13);
    ear.rotation.x = -0.35;
    g.add(ear);
  }
  const tail = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), new THREE.MeshStandardMaterial({ color: 0xe8e0d4 }));
  tail.position.set(0, 0.2, -0.2);
  g.add(tail);
  g.traverse((o) => o.isMesh && (o.castShadow = true));
  return g;
}

// ---------------------------------------------------------------- birds
function birdMesh(color, span) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.9, side: THREE.DoubleSide });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(span * 0.08, span * 0.3, 3, 6), mat);
  body.rotation.x = Math.PI / 2;
  g.add(body);
  const wings = [];
  for (const s of [1, -1]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(span * 0.5, span * 0.22), mat);
    w.geometry.translate(s * span * 0.25, 0, 0);
    w.rotation.x = -Math.PI / 2;
    const pivot = new THREE.Group();
    pivot.add(w);
    g.add(pivot);
    wings.push({ pivot, s });
  }
  g.userData.wings = wings;
  return g;
}

export class Wildlife {
  constructor(scene, quality) {
    this.scene = scene;
    this.maxDeer = quality === 'high' ? 9 : quality === 'med' ? 7 : 6;
    this.maxCritters = quality === 'high' ? 8 : quality === 'med' ? 6 : 4;
    this.deer = [];
    this.critters = [];
    this.rabbits = [];
    this.spawnT = 0;
    this.onAttack = null;
    // Vultures circle high over a slowly moving spot.
    this.vultures = [];
    for (let i = 0; i < 5; i++) {
      const b = birdMesh(0x1a1412, 1.9);
      scene.add(b);
      this.vultures.push({ b, phase: Math.random() * 6.28, r: 25 + Math.random() * 20, h: 45 + Math.random() * 25, speed: 0.18 + Math.random() * 0.08 });
    }
    this.vultureCentre = V(120, 0, -80);
    // A crow flock crosses the sky now and then.
    this.crows = [];
    for (let i = 0; i < 9; i++) {
      const b = birdMesh(0x0c0c0e, 0.7);
      b.visible = false;
      scene.add(b);
      this.crows.push({ b, off: V((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 14), phase: Math.random() * 6 });
    }
    this.flock = null;
    this.flockT = 10;
    for (let i = 0; i < 10; i++) {
      const m = rabbitMesh();
      m.visible = false;
      scene.add(m);
      this.rabbits.push({ m, pos: V(), yaw: 0, active: false, hop: Math.random() * 6, speed: 0, flee: 0 });
    }
  }

  get targets() {
    return [...this.deer, ...this.critters];
  }

  get hostiles() {
    return this.critters.filter((c) => c.alive && c.isPredator && c.state === 'chase');
  }

  // Gunfire: everything nearby bolts.
  gunshot(pos) {
    for (const d of this.deer) if (d.pos.distanceTo(pos) < 130) d.scare(pos);
    for (const c of this.critters) if (c.pos.distanceTo(pos) < 120) c.scare(pos);
    for (const r of this.rabbits) if (r.active && r.pos.distanceTo(pos) < 60) r.flee = 4;
  }

  spawnNear(player) {
    for (let k = 0; k < 30; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = 110 + Math.random() * 120;
      const x = player.x + Math.cos(a) * r;
      const z = player.z + Math.sin(a) * r;
      if (!okGround(x, z) || roadDist(x, z) < 8) continue;
      if (this.critters.length < this.maxCritters && Math.random() < 0.45) {
        const roll = Math.random();
        const kind = roll < 0.45 ? 'wolf' : roll < 0.78 ? 'bison' : 'cougar';
        const pack = kind === 'wolf' ? 2 : kind === 'bison' ? 2 : 1;
        for (let i = 0; i < pack && this.critters.length < this.maxCritters; i++) {
          this.critters.push(new Critter(this.scene, kind, x + (Math.random() - 0.5) * 6, z + (Math.random() - 0.5) * 6));
        }
        return;
      }
      const herd = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < herd && this.deer.length < this.maxDeer; i++) {
        this.deer.push(new Deer(this.scene, x + (Math.random() - 0.5) * 8, z + (Math.random() - 0.5) * 8, i === 0 && Math.random() < 0.5));
      }
      return;
    }
  }

  update(dt, t, player, camPos, playerSpeed = 0) {
    // Deer & critters: keep a few herds/packs around the player, drop far ones.
    this.spawnT -= dt;
    if (this.spawnT <= 0 && (this.deer.filter((d) => d.alive).length < this.maxDeer || this.critters.filter((c) => c.alive).length < this.maxCritters)) {
      this.spawnNear(player);
      this.spawnT = 5;
    }
    this.deer = this.deer.filter((d) => {
      const far = d.pos.distanceTo(player) > 340 || (!d.alive && d.deadT > 90);
      if (far) d.remove();
      return !far;
    });
    for (const d of this.deer) {
      const dist = d.pos.distanceTo(camPos);
      d.root.visible = dist < 180;
      if (dist < 180) d.update(dt, t, player, playerSpeed);
      else if (d.state === 'flee') d.state = 'graze'; // out of sight: let it settle
    }
    this.critters = this.critters.filter((c) => {
      const far = c.pos.distanceTo(player) > 340 || (!c.alive && c.deadT > 90);
      if (far) c.remove();
      return !far;
    });
    for (const c of this.critters) {
      const dist = c.pos.distanceTo(camPos);
      c.root.visible = dist < 180;
      if (dist < 180) c.update(dt, t, player, this.onAttack);
    }

    // Rabbits: hop around near the player, dart off when close.
    for (const r of this.rabbits) {
      if (!r.active || r.pos.distanceTo(player) > 70) {
        const a = Math.random() * Math.PI * 2;
        const rad = 25 + Math.random() * 35;
        const x = player.x + Math.cos(a) * rad;
        const z = player.z + Math.sin(a) * rad;
        if (!okGround(x, z)) continue;
        r.pos.set(x, heightAt(x, z), z);
        r.active = true;
        r.m.visible = true;
        r.yaw = Math.random() * 6.28;
      }
      const d = r.pos.distanceTo(player);
      if (d < 10) r.flee = 2.5;
      r.flee -= dt;
      const fleeing = r.flee > 0;
      if (fleeing) r.yaw = Math.atan2(r.pos.x - player.x, r.pos.z - player.z);
      else if (Math.random() < dt * 0.3) r.yaw += (Math.random() - 0.5) * 2;
      const moving = fleeing || Math.sin(t * 0.7 + r.hop) > 0.4;
      r.speed = THREE.MathUtils.damp(r.speed, fleeing ? 8 : moving ? 1.2 : 0, 6, dt);
      r.pos.x += Math.sin(r.yaw) * r.speed * dt;
      r.pos.z += Math.cos(r.yaw) * r.speed * dt;
      r.hop += dt * (fleeing ? 9 : 5);
      const ground = heightAt(r.pos.x, r.pos.z);
      r.pos.y = ground + (r.speed > 0.2 ? Math.abs(Math.sin(r.hop)) * (fleeing ? 0.35 : 0.15) : 0);
      r.m.position.copy(r.pos);
      r.m.rotation.y = r.yaw;
    }

    // Vultures circling.
    this.vultureCentre.x += Math.sin(t * 0.01) * dt * 2;
    this.vultureCentre.z += Math.cos(t * 0.013) * dt * 2;
    for (const v of this.vultures) {
      v.phase += dt * v.speed;
      const c = this.vultureCentre;
      v.b.position.set(c.x + Math.cos(v.phase) * v.r, heightAt(c.x, c.z) + v.h + Math.sin(v.phase * 2) * 2, c.z + Math.sin(v.phase) * v.r);
      v.b.rotation.set(0, -v.phase, -0.35);
      for (const w of v.b.userData.wings) w.pivot.rotation.z = w.s * (0.12 + Math.sin(t * 0.8 + v.phase) * 0.05);
    }

    // Crow flock passes over every so often.
    this.flockT -= dt;
    if (!this.flock && this.flockT <= 0) {
      const a = Math.random() * Math.PI * 2;
      const start = V(player.x + Math.cos(a) * 160, 0, player.z + Math.sin(a) * 160);
      const dir = V(player.x - start.x, 0, player.z - start.z).normalize();
      this.flock = { pos: start, dir, life: 0 };
      this.crows.forEach((c) => (c.b.visible = true));
    }
    if (this.flock) {
      const f = this.flock;
      f.life += dt;
      f.pos.addScaledVector(f.dir, 14 * dt);
      const base = heightAt(f.pos.x, f.pos.z) + 22;
      for (const c of this.crows) {
        c.b.position.set(f.pos.x + c.off.x + Math.sin(t * 1.3 + c.phase) * 1.5, base + c.off.y + Math.sin(t * 2 + c.phase), f.pos.z + c.off.z);
        c.b.rotation.y = Math.atan2(f.dir.x, f.dir.z);
        for (const w of c.b.userData.wings) w.pivot.rotation.z = w.s * Math.sin(t * 14 + c.phase) * 0.7;
      }
      if (f.life > 24) {
        this.flock = null;
        this.flockT = 30 + Math.random() * 40;
        this.crows.forEach((c) => (c.b.visible = false));
      }
    }
  }
}
