import * as THREE from 'three';
import { buildRider } from './characters.js';
import { heightAt, slopeAt } from './terrain.js';

const LOOKS = [
  { coat: 0x3a2e26, shirt: 0x6a5a48, hat: 0x2a201a, bandana: 0x22252a },
  { coat: 0x51402f, shirt: 0x8a6e4e, hat: 0x4a3a2a, bandana: 0x6a1e18 },
  { coat: 0x2c2a26, shirt: 0x5a4e40, hat: 0x1e1a16, bandana: 0x3a3a2a },
  { coat: 0x5e4a36, shirt: 0x9a8a6a, hat: 0x3a3028, bandana: 0x2e3e2a },
];

const _v = new THREE.Vector3();

// An outlaw. Hit volumes are simple spheres (head, chest, hips, legs).
export class Outlaw {
  constructor(scene, x, z, { isTarget = false, look = 0, palette: pal = null } = {}) {
    const palette = pal || (isTarget ? { coat: 0x1c1816, shirt: 0x5a1e18, hat: 0x0f0d0c, bandana: 0x9a1a14 } : LOOKS[look % LOOKS.length]);
    this.r = buildRider(palette);
    this.root = this.r.root;
    scene.add(this.root);
    this.scene = scene;
    this.pos = new THREE.Vector3(x, heightAt(x, z), z);
    this.yaw = Math.random() * Math.PI * 2;
    this.hp = isTarget ? 140 : 100;
    this.isTarget = isTarget;
    this.state = 'idle'; // idle | combat | holdout | duel | surrendered | dead
    this.sitting = Math.random() < 0.5 && !isTarget;
    this.fireTimer = 1 + Math.random() * 2;
    this.strafe = Math.random() < 0.5 ? 1 : -1;
    this.strafeTimer = 2;
    this.speed = 0;
    this.flinch = 0;
    this.deadT = 0;
    this.aimPitch = 0;
    this.home = new THREE.Vector3(x, 0, z);
    this.patrolTarget = new THREE.Vector3(x, 0, z);
    this.patrolWait = 1 + Math.random() * 3;
    this.alive = true;
    this.root.position.copy(this.pos);
  }

  get headPos() {
    return _v.set(this.pos.x, this.pos.y + 1.76, this.pos.z);
  }

  hitSpheres() {
    const p = this.pos;
    const sitDrop = this.sitting && this.state === 'idle' ? -0.5 : 0;
    return [
      { part: 'head', c: new THREE.Vector3(p.x, p.y + 1.76 + sitDrop, p.z), r: 0.15 },
      { part: 'body', c: new THREE.Vector3(p.x, p.y + 1.32 + sitDrop, p.z), r: 0.27 },
      { part: 'body', c: new THREE.Vector3(p.x, p.y + 0.98 + sitDrop, p.z), r: 0.24 },
      { part: 'legs', c: new THREE.Vector3(p.x, p.y + 0.5, p.z), r: 0.2 },
    ];
  }

  alert() {
    if (this.state === 'idle' || this.state === 'raid') {
      this.state = this.isTarget ? 'holdout' : 'combat';
      this.sitting = false;
      this.fireTimer = 1.6 + Math.random() * 1.6; // a beat to react before they shoot
    }
  }

  hit(part, dmg) {
    if (!this.alive) return false;
    this.hp -= dmg;
    this.flinch = 0.25;
    this.alert();
    if (this.hp <= 0) {
      this.alive = false;
      this.state = 'dead';
      this.deadT = 0;
      this.fallDir = Math.random() < 0.5 ? 1 : -1;
      return true;
    }
    return false;
  }

  surrender() {
    this.state = 'surrendered';
    this.alive = true;
  }

  // ctx: { player (Vector3 at feet), shoot(npc, hit, dist), dt }
  update(dt, t, ctx) {
    const toP = _v.set(ctx.player.x - this.pos.x, 0, ctx.player.z - this.pos.z);
    const dist = toP.length();

    if (this.state === 'dead') {
      this.deadT += dt;
      const k = Math.min(1, this.deadT / 0.45);
      const e = k * k;
      this.root.rotation.set(-e * 1.5, this.yaw, e * 0.2 * this.fallDir, 'YXZ');
      this.root.position.set(this.pos.x, this.pos.y + e * 0.18, this.pos.z);
      return;
    }

    if (this.state === 'duel') return; // the duel poses this outlaw

    if (this.state === 'idle') {
      if (dist < 34 || ctx.alarm) this.alert();
      if (this.sitting) {
        this.yaw += Math.sin(t * 0.3 + this.home.x) * dt * 0.2;
        this.r.animate(dt, 0, false, t, 0, 0, false);
        this.r.sit();
        this.root.position.set(this.pos.x, this.pos.y - 0.5, this.pos.z);
        this.root.rotation.set(0, this.yaw, 0);
        return;
      }
      // Standing outlaws patrol slowly around their camp and pause to keep watch.
      const pdx = this.patrolTarget.x - this.pos.x;
      const pdz = this.patrolTarget.z - this.pos.z;
      const pdist = Math.hypot(pdx, pdz);
      if (pdist < 0.5) {
        this.speed = THREE.MathUtils.damp(this.speed, 0, 6, dt);
        this.patrolWait -= dt;
        this.yaw += Math.sin(t * 0.4 + this.home.z) * dt * 0.25;
        if (this.patrolWait <= 0) {
          const ang = Math.random() * Math.PI * 2;
          const rad = 1.5 + Math.random() * 3.5;
          this.patrolTarget.set(this.home.x + Math.cos(ang) * rad, 0, this.home.z + Math.sin(ang) * rad);
          this.patrolWait = 2 + Math.random() * 4;
        }
      } else {
        const wantYaw = Math.atan2(pdx, pdz);
        this.yaw += wrap(wantYaw - this.yaw) * Math.min(1, dt * 4);
        this.speed = THREE.MathUtils.damp(this.speed, 1.05, 5, dt);
        const nx = this.pos.x + Math.sin(this.yaw) * this.speed * dt;
        const nz = this.pos.z + Math.cos(this.yaw) * this.speed * dt;
        if (slopeAt(nx, nz) < 0.65) {
          this.pos.x = nx;
          this.pos.z = nz;
        } else {
          this.patrolTarget.copy(this.pos);
        }
        this.pos.y = heightAt(this.pos.x, this.pos.z);
      }
      this.r.animate(dt, this.speed, false, t, 0, 0, false);
      this.root.position.copy(this.pos);
      this.root.rotation.set(0, this.yaw, 0);
      return;
    }

    if (this.state === 'raid') {
      const target = this.raidTarget || this.home;
      const rdx = target.x - this.pos.x;
      const rdz = target.z - this.pos.z;
      const rdist = Math.hypot(rdx, rdz);
      if (rdist > 3.2) {
        const wantYaw = Math.atan2(rdx, rdz);
        this.yaw += wrap(wantYaw - this.yaw) * Math.min(1, dt * 5);
        this.speed = THREE.MathUtils.damp(this.speed, 4.1, 6, dt);
        const nx = this.pos.x + Math.sin(this.yaw) * this.speed * dt;
        const nz = this.pos.z + Math.cos(this.yaw) * this.speed * dt;
        if (slopeAt(nx, nz) < 0.75) {
          this.pos.x = nx;
          this.pos.z = nz;
        }
        this.pos.y = heightAt(this.pos.x, this.pos.z);
      } else {
        this.speed = THREE.MathUtils.damp(this.speed, 0, 6, dt);
        this.yaw += Math.sin(t * 1.2 + this.home.x) * dt * 1.1;
        this.patrolWait -= dt;
        if (this.patrolWait <= 0 && this.raidSpots?.length) {
          const pick = this.raidSpots[Math.floor(Math.random() * this.raidSpots.length)];
          this.raidTarget = pick;
          this.patrolWait = 4 + Math.random() * 5;
        }
      }
      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = 2.6 + Math.random() * 3.0;
        ctx.raidShoot?.(this, dist);
      }
      this.r.animate(dt, this.speed, false, t, 0, 0, true, 0.35);
      this.root.position.copy(this.pos);
      this.root.rotation.set(0, this.yaw, 0);
      return;
    }

    if (this.state === 'surrendered') {
      const want = Math.atan2(toP.x, toP.z);
      this.yaw += wrap(want - this.yaw) * Math.min(1, dt * 4);
      this.r.animate(dt, 0, false, t);
      this.r.surrender();
      this.root.position.copy(this.pos);
      this.root.rotation.set(0, this.yaw, 0);
      return;
    }

    // Face the player.
    const want = Math.atan2(toP.x, toP.z);
    this.yaw += wrap(want - this.yaw) * Math.min(1, dt * 6);

    let moveX = 0;
    let moveZ = 0;
    if (this.state === 'combat') {
      // Hold a mid range and strafe so they're not sitting ducks.
      const nx = toP.x / (dist || 1);
      const nz = toP.z / (dist || 1);
      let fwd = 0;
      if (dist > 26) fwd = 1;
      else if (dist < 9) fwd = -0.7;
      this.strafeTimer -= dt;
      if (this.strafeTimer < 0) {
        this.strafe = -this.strafe;
        this.strafeTimer = 1.5 + Math.random() * 2.5;
      }
      moveX = nx * fwd + -nz * this.strafe * 0.6;
      moveZ = nz * fwd + nx * this.strafe * 0.6;
    }
    const len = Math.hypot(moveX, moveZ);
    const target = this.state === 'combat' && len > 0 ? 2.6 : 0;
    this.speed = THREE.MathUtils.damp(this.speed, target, 5, dt);
    if (len > 0) {
      const nx = this.pos.x + (moveX / len) * this.speed * dt;
      const nz = this.pos.z + (moveZ / len) * this.speed * dt;
      if (slopeAt(nx, nz) < 0.7) {
        this.pos.x = nx;
        this.pos.z = nz;
      }
    }
    this.pos.y = heightAt(this.pos.x, this.pos.z);

    // Shooting.
    const shooting = this.state === 'combat' || (this.state === 'holdout' && dist < 40);
    if (shooting && this.flinch <= 0) {
      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = 2.0 + Math.random() * 2.2;
        ctx.shoot(this, dist);
      }
    }
    this.flinch -= dt;
    this.aimPitch = Math.atan2((ctx.playerHeadY ?? ctx.player.y + 1.5) - (this.pos.y + 1.45), dist);

    this.r.animate(dt, this.speed, false, t, 0, 0, shooting, this.aimPitch);
    this.root.position.copy(this.pos);
    this.root.rotation.set(this.flinch > 0 ? -0.15 : 0, this.yaw, 0);
  }

  muzzleWorld(out) {
    return this.r.muzzle.getWorldPosition(out);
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

function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// Ray vs spheres. Returns { npc, part, dist } for the nearest hit, or null.
export function raycastNpcs(npcs, origin, dir, maxDist = 250) {
  let best = null;
  for (const n of npcs) {
    if (!n.alive && n.state !== 'surrendered') continue;
    for (const s of n.hitSpheres()) {
      const oc = origin.clone().sub(s.c);
      const b = oc.dot(dir);
      const c = oc.lengthSq() - s.r * s.r;
      const h = b * b - c;
      if (h < 0) continue;
      const d = -b - Math.sqrt(h);
      if (d > 0 && d < maxDist && (!best || d < best.dist)) best = { npc: n, part: s.part, dist: d };
    }
  }
  return best;
}
