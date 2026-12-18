import * as THREE from 'three';
import { heightAt } from './terrain.js';
import { raycastNpcs } from './npc.js';

const $ = (id) => document.getElementById(id);

function flashTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,240,200,1)');
  grd.addColorStop(0.3, 'rgba(255,180,80,0.8)');
  grd.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Weapon stats. dmg/head per pellet; spread in radians when aiming, hip when not; vel in m/s.
export const WEAPONS = {
  revolver: { name: 'Revolver', mag: 6, dmg: 55, head: 200, rate: 0.32, reload: 1.6, spread: 0.004, hip: 0.05, pellets: 1, range: 300, fov: 42, flash: 0.55, vel: 240, drop: 9.8, drag: 0.25, recoilPitch: 0.028, sway: 0.0035, sound: 'revolver' },
  rifle: { name: 'Lever-Action Rifle', mag: 10, dmg: 95, head: 250, rate: 0.75, reload: 2.6, spread: 0.0012, hip: 0.07, pellets: 1, range: 450, fov: 26, flash: 0.7, vel: 420, drop: 9.8, drag: 0.12, recoilPitch: 0.042, sway: 0.0045, sound: 'rifle' },
  shotgun: { name: 'Double-Barrel Shotgun', mag: 2, dmg: 24, head: 40, rate: 0.45, reload: 2.2, spread: 0.072, hip: 0.11, pellets: 9, range: 65, fov: 46, flash: 1.0, vel: 210, drop: 9.8, drag: 0.9, recoilPitch: 0.065, sway: 0.003, sound: 'shotgun' },
  sharps: { name: 'Sharps Buffalo Rifle', mag: 1, dmg: 165, head: 350, rate: 0.9, reload: 1.75, spread: 0.0005, hip: 0.08, pellets: 1, range: 600, fov: 19, flash: 0.85, vel: 520, drop: 9.8, drag: 0.08, recoilPitch: 0.058, sway: 0.005, sound: 'sharps' },
};

export class Combat {
  constructor({ scene, camera, audio, dust }) {
    this.scene = scene;
    this.camera = camera;
    this.audio = audio;
    this.dust = dust;
    this.weapon = 'revolver';
    this.ammoBy = { revolver: 6, rifle: 10, shotgun: 2, sharps: 1 };
    this.dmgMul = 1;
    this.reloadT = 0;
    this.cooldown = 0;
    this.health = 100;
    this.maxHealth = 100;
    this.reloadTime = 1.6;
    this.bodyDmg = 55;
    this.steadyDrain = 0.22;
    this.regenDelay = 3;
    this.regenRate = 18;
    this.spreadMul = 1;
    this.lastHurt = -99;
    this.steady = 1; // Steady Hand meter
    this.steadyOn = false;
    this.marks = [];
    this.queue = [];
    this.queueT = 0;
    this.kick = 0;
    this.shake = 0;
    this.hitstopT = 0;
    this.dmgAngle = 0;
    this.dmgAlpha = 0;
    this.time = 0;
    this.flashes = [];
    this.tracers = [];
    this.projectiles = [];
    this.onHit = null;
    this.recoilPitch = 0;
    const tex = flashTexture();
    this.flashMat = new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.tracerMat = new THREE.LineBasicMaterial({ color: 0xffe2a8, transparent: true, opacity: 0.7 });
    this.markEls = [];
    this._dir = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._proj = new THREE.Vector3();
  }

  get W() {
    return WEAPONS[this.weapon];
  }
  get ammo() {
    return this.ammoBy[this.weapon];
  }
  set ammo(v) {
    this.ammoBy[this.weapon] = v;
  }
  get maxAmmo() {
    return this.W.mag;
  }

  setWeapon(id) {
    if (!WEAPONS[id] || id === this.weapon) return false;
    this.weapon = id;
    this.reloadT = 0;
    this.cooldown = 0.25;
    this.audio.click();
    return true;
  }

  reset() {
    for (const k of Object.keys(this.ammoBy)) this.ammoBy[k] = WEAPONS[k].mag;
    this.health = this.maxHealth;
    this.reloadT = 0;
    this.steadyOn = false;
    this.marks = [];
    this.queue = [];
    for (const pr of this.projectiles) {
      if (pr.line) {
        this.scene.remove(pr.line);
        pr.line.geometry.dispose();
        pr.line.material.dispose();
      }
    }
    this.projectiles = [];
  }

  reload() {
    if (this.reloadT > 0 || this.ammo === this.maxAmmo) return;
    this.reloadT = this.W.reload * (this.reloadTime / 1.6);
    this.reloadMax = this.reloadT;
    this.audio.click();
  }

  muzzleFlash(pos, size = 0.6) {
    const s = new THREE.Sprite(this.flashMat);
    s.position.copy(pos);
    s.scale.setScalar(size * (0.8 + Math.random() * 0.4));
    this.scene.add(s);
    this.flashes.push({ s, t: 0.06 });
    if (this.dust) {
      this.camera.getWorldDirection(this._dir);
      const puffs = size > 0.8 ? 4 : 2;
      for (let i = 0; i < puffs; i++) {
        this.dust.emit(pos.x, pos.y - 0.05, pos.z, this._dir.x * (1.2 + Math.random()), this._dir.z * (1.2 + Math.random()), 0.45 * size);
      }
    }
  }

  tracer(a, b) {
    const g = new THREE.BufferGeometry().setFromPoints([a, b]);
    const l = new THREE.Line(g, this.tracerMat.clone());
    this.scene.add(l);
    this.tracers.push({ l, t: 0.09 });
  }

  // Where a ray from the camera first meets the ground (coarse march).
  groundHit(origin, dir, maxDist) {
    const p = new THREE.Vector3();
    for (let d = 1; d < maxDist; d += 1.5) {
      p.copy(origin).addScaledVector(dir, d);
      if (p.y < heightAt(p.x, p.z)) return d;
    }
    return Infinity;
  }

  aimRay(spread) {
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    if (spread > 0) {
      dir.x += (Math.random() - 0.5) * spread;
      dir.y += (Math.random() - 0.5) * spread;
      dir.z += (Math.random() - 0.5) * spread;
      dir.normalize();
    }
    return { origin, dir };
  }

  // Fire once. forced = { npc, part } for Steady Hand shots (guaranteed hit).
  fire(npcs, muzzle, spread, forced = null) {
    if (this.reloadT > 0 || this.cooldown > 0) return null;
    if (this.ammo <= 0) {
      this.audio.dryFire?.();
      this.reload();
      return null;
    }
    const W = this.W;
    this.ammo--;
    this.cooldown = forced ? 0 : W.rate;
    this.audio.gunshot(0, W.sound);
    this.muzzleFlash(muzzle, W.flash);
    this.kick = W.pellets > 1 ? 1.85 : (W.sound === 'rifle' || W.sound === 'sharps') ? 1.45 : 1.05;
    this.shake = Math.max(this.shake, W.pellets > 1 ? 0.45 : (W.sound === 'rifle' || W.sound === 'sharps') ? 0.32 : 0.18);
    this.recoilPitch += W.recoilPitch * (forced ? 0.4 : 1);

    // Steady Hand shots are deliberate, so they always drop a man.
    if (forced && forced.npc.alive) {
      const s = forced.npc.hitSpheres().find((h) => h.part === forced.part) || forced.npc.hitSpheres()[1];
      this.tracer(muzzle.clone(), s.c.clone());
      const killed = forced.npc.hit(forced.part, 150);
      if (killed) {
        this.steady = Math.min(1, this.steady + 0.2);
        this.hitstopT = 0.035;
        this.shake = Math.max(this.shake, 0.35);
      }
      hitMarker(true);
      const res = { npc: forced.npc, part: forced.part, killed };
      this.onHit?.(res);
      if (this.ammo === 0) setTimeout(() => this.reload(), 250);
      return res;
    }

    // Spawn physical ballistic projectiles with muzzle velocity, air drag, and gravity drop.
    for (let p = 0; p < W.pellets; p++) {
      const { origin, dir } = this.aimRay(spread * this.spreadMul);
      const vel = dir.clone().multiplyScalar(W.vel * (W.pellets > 1 ? 0.92 + Math.random() * 0.16 : 1));
      let line = null;
      if (p < 3) {
        const g = new THREE.BufferGeometry().setFromPoints([muzzle, origin]);
        line = new THREE.Line(g, this.tracerMat.clone());
        this.scene.add(line);
      }
      this.projectiles.push({
        pos: origin,
        prev: origin.clone(),
        vel,
        w: W,
        dmgMul: this.dmgMul,
        dist: 0,
        life: W.range / W.vel + 0.15,
        line,
      });
    }
    if (this.ammo === 0) setTimeout(() => this.reload(), 250);
    return null;
  }

  damage(amount, fromPos = null) {
    this.health -= amount;
    this.lastHurt = this.time;
    this.shake = Math.max(this.shake, 0.45);
    const h = $('hurt');
    h.style.transition = 'none';
    h.style.opacity = '0.9';
    requestAnimationFrame(() => {
      h.style.transition = 'opacity 0.8s';
      h.style.opacity = String(Math.max(0, (this.maxHealth - this.health) / 140));
    });
    if (fromPos) {
      this.camera.getWorldDirection(this._fwd);
      const dx = fromPos.x - this.camera.position.x;
      const dz = fromPos.z - this.camera.position.z;
      const angToSrc = Math.atan2(dx, dz);
      const camYaw = Math.atan2(this._fwd.x, this._fwd.z);
      this.dmgAngle = camYaw - angToSrc;
      this.dmgAlpha = 1;
    }
  }

  // Steady Hand: Q while aiming. Returns the world time-scale to use.
  updateSteady(realDt, wantSteady, aiming) {
    if (wantSteady && aiming && !this.steadyOn && this.steady > 0.15 && this.queue.length === 0 && this.ammo > 0) {
      this.steadyOn = true;
      this.marks = [];
      this.audio.heartbeat(0.4);
    }
    if (this.steadyOn) {
      this.steady -= realDt * this.steadyDrain;
      if (!wantSteady || !aiming || this.steady <= 0 || this.marks.length >= this.ammo) {
        this.steady = Math.max(0, this.steady);
        this.steadyOn = false;
        this.queue = this.marks.slice();
        this.marks = [];
        this.queueT = 0.05;
      }
    }
    return this.steadyOn ? 0.25 : 1;
  }

  mark(npcs) {
    const { origin, dir } = this.aimRay(0);
    const h = raycastNpcs(npcs, origin, dir, 300);
    if (h && this.marks.length < this.ammo) {
      this.marks.push({ npc: h.npc, part: h.part });
      this.audio.click();
    }
  }

  update(realDt, worldDt, { npcs, muzzle }) {
    this.time += realDt;
    this.cooldown -= realDt;
    if (this.reloadT > 0) {
      this.reloadT -= worldDt;
      if (this.reloadT <= 0) {
        this.ammo = this.maxAmmo;
        this.audio.click();
      }
    }
    // Fire queued Steady Hand shots in quick succession.
    if (this.queue.length) {
      this.queueT -= realDt;
      if (this.queueT <= 0) {
        const m = this.queue.shift();
        this.cooldown = 0;
        this.fire(npcs, muzzle, 0, m);
        this.queueT = 0.13;
      }
    }
    if (this.time - this.lastHurt > this.regenDelay && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + realDt * this.regenRate);
      $('hurt').style.opacity = String(Math.max(0, (this.maxHealth - this.health) / 140));
    }
    if (!this.steadyOn) this.steady = Math.min(1, this.steady + realDt * 0.015);
    this.kick = THREE.MathUtils.damp(this.kick, 0, 14, realDt);
    this.shake = THREE.MathUtils.damp(this.shake, 0, 16, realDt);
    if (this.hitstopT > 0) this.hitstopT = Math.max(0, this.hitstopT - realDt);
    const dmgEl = $('dmgDir');
    if (dmgEl) {
      this.dmgAlpha = Math.max(0, this.dmgAlpha - realDt * 1.25);
      dmgEl.style.opacity = String(this.dmgAlpha);
      if (this.dmgAlpha > 0.01) dmgEl.style.transform = `translate(-50%, -50%) rotate(${this.dmgAngle}rad)`;
    }

    for (const f of this.flashes) f.t -= realDt;
    this.flashes = this.flashes.filter((f) => (f.t > 0 ? true : (this.scene.remove(f.s), false)));
    for (const tr of this.tracers) {
      tr.t -= realDt;
      tr.l.material.opacity = Math.max(0, tr.t / 0.09) * 0.7;
    }
    this.tracers = this.tracers.filter((tr) => (tr.t > 0 ? true : (this.scene.remove(tr.l), tr.l.geometry.dispose(), tr.l.material.dispose(), false)));

    // Step ballistic projectiles (drag + gravity + swept NPC & terrain collision).
    if (this.projectiles.length) {
      const alive = [];
      for (const pr of this.projectiles) {
        pr.life -= worldDt;
        if (pr.life <= 0 || pr.dist >= pr.w.range) {
          if (pr.line) {
            this.scene.remove(pr.line);
            pr.line.geometry.dispose();
            pr.line.material.dispose();
          }
          continue;
        }
        pr.prev.copy(pr.pos);
        const dragK = Math.exp(-pr.w.drag * worldDt);
        pr.vel.multiplyScalar(dragK);
        pr.vel.y -= pr.w.drop * worldDt;
        pr.pos.addScaledVector(pr.vel, worldDt);

        this._dir.copy(pr.pos).sub(pr.prev);
        const stepDist = this._dir.length();
        let hitDone = false;
        if (stepDist > 1e-4) {
          this._dir.divideScalar(stepDist);
          const h = raycastNpcs(npcs, pr.prev, this._dir, stepDist);
          const totalDist = pr.dist + (h ? h.dist : stepDist);
          if (h) {
            const fall = pr.w.pellets > 1 ? THREE.MathUtils.clamp(1 - (totalDist - 12) / 40, 0.15, 1) : THREE.MathUtils.clamp(1 - (totalDist - 80) / 350, 0.55, 1);
            const base = h.part === 'head' ? pr.w.head : h.part === 'legs' ? pr.w.dmg * 0.65 : pr.w.dmg;
            const killed = h.npc.alive && h.npc.hit(h.part, base * pr.dmgMul * fall);
            h.killed = killed;
            if (killed) {
              this.steady = Math.min(1, this.steady + 0.2);
              this.hitstopT = 0.035;
              this.shake = Math.max(this.shake, 0.35);
            } else if (h.part === 'head') {
              this.hitstopT = 0.025;
            }
            hitMarker(h.part === 'head' || killed);
            this.audio.impact?.(h.part === 'head' ? 0.45 : 0.3);
            this.onHit?.(h);
            hitDone = true;
          } else {
            const gy = heightAt(pr.pos.x, pr.pos.z);
            if (pr.pos.y <= gy) {
              for (let i = 0; i < 4; i++) this.dust.emit(pr.pos.x, gy, pr.pos.z, 0, 0, 0.55);
              hitDone = true;
            }
          }
          pr.dist = totalDist;
        }
        if (hitDone) {
          if (pr.line) {
            this.scene.remove(pr.line);
            pr.line.geometry.dispose();
            pr.line.material.dispose();
          }
        } else {
          if (pr.line) {
            const arr = pr.line.geometry.attributes.position.array;
            arr[0] = pr.prev.x; arr[1] = pr.prev.y; arr[2] = pr.prev.z;
            arr[3] = pr.pos.x; arr[4] = pr.pos.y; arr[5] = pr.pos.z;
            pr.line.geometry.attributes.position.needsUpdate = true;
          }
          alive.push(pr);
        }
      }
      this.projectiles = alive;
    }

    this.drawMarks();
  }

  drawMarks() {
    const host = $('marks');
    const all = this.steadyOn ? this.marks : this.queue;
    while (this.markEls.length < all.length) {
      const el = document.createElement('div');
      el.className = 'mark';
      host.appendChild(el);
      this.markEls.push(el);
    }
    this.markEls.forEach((el, i) => {
      const m = all[i];
      if (!m) {
        el.style.display = 'none';
        return;
      }
      const s = m.npc.hitSpheres().find((h) => h.part === m.part) || m.npc.hitSpheres()[1];
      const p = this._proj.copy(s.c).project(this.camera);
      el.style.display = p.z < 1 ? 'block' : 'none';
      el.style.left = `${(p.x * 0.5 + 0.5) * 100}%`;
      el.style.top = `${(-p.y * 0.5 + 0.5) * 100}%`;
    });
  }
}

function hitMarker(big) {
  const el = $('hitmarker');
  el.classList.remove('show', 'big');
  void el.offsetWidth;
  el.classList.add('show');
  if (big) el.classList.add('big');
}
