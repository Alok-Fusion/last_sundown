import * as THREE from 'three';
import { heightAt } from './terrain.js';

const $ = (id) => document.getElementById(id);

// High-noon duel. The game hands control of the camera to this while it runs.
// Result: 'alive' (shot the gun hand), 'dead' (shot the chest), 'early', 'lost'.
export class Duel {
  constructor({ camera, audio }) {
    this.camera = camera;
    this.audio = audio;
    this.active = false;
  }

  start(target, playerPos) {
    this.active = true;
    this.target = target;
    this.phase = 'intro';
    this.t = 0;
    this.result = null;
    this.beat = 0;
    this.wait = 1.6 + Math.random() * 2.6;
    this.window = 1.15; // real seconds to land the shot after DRAW
    this.cross = new THREE.Vector2(-140 + Math.random() * 60, 90 + Math.random() * 40); // px from centre
    this.clicked = false;

    // Stand the two 14 m apart on flat-ish ground facing each other.
    const dir = new THREE.Vector3(target.pos.x - playerPos.x, 0, target.pos.z - playerPos.z).normalize();
    this.p = playerPos.clone();
    this.p.y = heightAt(this.p.x, this.p.z);
    const tp = this.p.clone().addScaledVector(dir, 14);
    target.pos.set(tp.x, heightAt(tp.x, tp.z), tp.z);
    target.yaw = Math.atan2(-dir.x, -dir.z);
    target.state = 'duel';
    this.playerYaw = Math.atan2(dir.x, dir.z);
    this.dir = dir;
    this.side = new THREE.Vector3(-dir.z, 0, dir.x);

    $('letterbox').classList.add('show');
    this.say('HIGH NOON', `${target.name || 'The outlaw'} calls you out.`);
    this.audio.sting();
  }

  say(big, small = '') {
    const el = $('duelText');
    el.innerHTML = `<div class="big">${big}</div><div class="small">${small}</div>`;
    el.classList.add('show');
  }

  onMouse(dx, dy) {
    if (this.phase === 'draw') {
      this.cross.x += dx;
      this.cross.y += dy;
    }
  }

  onClick() {
    if (this.phase === 'wait') {
      this.finish('early');
    } else if (this.phase === 'draw' && !this.clicked) {
      this.clicked = true;
      this.audio.gunshot(0);
      const zones = this.zones();
      const c = this.cross;
      const inHand = c.distanceTo(zones.hand.p) < zones.hand.r;
      const inChest = c.distanceTo(zones.chest.p) < zones.chest.r;
      this.finish(inHand ? 'alive' : inChest ? 'dead' : 'lost');
    }
  }

  // Screen-space targets (px from screen centre).
  zones() {
    const w = window.innerWidth / 2;
    const h = window.innerHeight / 2;
    const proj = (v, r) => {
      const a = v.clone().project(this.camera);
      const edge = v.clone().add(this.camera.up.clone().multiplyScalar(r)).project(this.camera);
      return { p: new THREE.Vector2(a.x * w, -a.y * h), r: Math.max(10, Math.abs(edge.y - a.y) * h) };
    };
    const t = this.target.pos;
    const chest = new THREE.Vector3(t.x, t.y + 1.3, t.z);
    // Gun hand: at the outlaw's right hip (his right is our left).
    const hand = new THREE.Vector3(t.x, t.y + 1.0, t.z).addScaledVector(this.side, -0.24);
    return { chest: proj(chest, 0.26), hand: proj(hand, 0.11) };
  }

  finish(result) {
    this.result = result;
    this.phase = 'done';
    this.t = 0;
    const msg = {
      alive: ['DISARMED', 'He drops the iron and raises his hands.'],
      dead: ['DEAD', 'Faster than him. Not by much.'],
      early: ['TOO SOON', 'You moved first. He was ready.'],
      lost: ['TOO SLOW', 'His shot found you first.'],
    }[result];
    this.say(...msg);
    $('duelCross').classList.remove('show');
    $('duelZones').classList.remove('show');
    if (result === 'early' || result === 'lost') this.audio.gunshot(14);
    else if (result === 'alive' || result === 'dead') this.kick = 1.2;
  }

  // Returns the world time scale while running.
  update(realDt, rider, t) {
    this.t += realDt;
    const tgt = this.target;
    const mid = this.p.clone().addScaledVector(this.dir, 7);
    const cam = this.camera;

    if (this.phase === 'intro') {
      // Low side angle, slow dolly.
      const k = this.t / 3;
      cam.position.copy(mid).addScaledVector(this.side, 7 - k * 1.5).add(new THREE.Vector3(0, 1.1 + k * 0.3, 0));
      cam.position.y = Math.max(cam.position.y, heightAt(cam.position.x, cam.position.z) + 0.5);
      cam.lookAt(mid.x, mid.y + 1.3, mid.z);
      cam.fov = 42;
      if (this.t > 3) {
        this.phase = 'wait';
        this.t = 0;
        this.say('WAIT…', 'Click only when you hear DRAW.');
      }
    } else if (this.phase === 'wait') {
      this.overShoulder(0.6 + this.t * 0.08);
      this.beat -= realDt;
      if (this.beat <= 0) {
        this.beat = Math.max(0.45, 0.95 - this.t * 0.12);
        this.audio.heartbeat(0.55);
      }
      if (this.t > this.wait) {
        this.phase = 'draw';
        this.t = 0;
        this.say('DRAW!', 'Gun hand: alive · Chest: dead');
        this.audio.sting();
        $('duelCross').classList.add('show');
        $('duelZones').classList.add('show');
      }
    } else if (this.phase === 'draw') {
      this.overShoulder(1);
      // Slight hand sway.
      this.cross.x += Math.sin(t * 7) * 0.6;
      this.cross.y += Math.cos(t * 5.3) * 0.5;
      if (this.t > this.window) this.finish('lost');
    } else if (this.phase === 'done') {
      this.overShoulder(1);
      if (this.t > 2.2) {
        this.active = false;
        $('letterbox').classList.remove('show');
        $('duelText').classList.remove('show');
      }
    }
    cam.updateProjectionMatrix();

    // Pose the two gunslingers.
    rider.root.position.copy(this.p);
    rider.root.rotation.set(0, this.playerYaw, 0);
    const drawn = this.phase === 'done' || (this.phase === 'draw' && this.t > 0.1);
    rider.animate(realDt, 0, false, t, 0, 0, drawn, 0);
    const outlawDraws = this.phase === 'done' ? this.result !== 'alive' : this.phase === 'draw' && this.t > this.window * 0.55;
    tgt.r.animate(realDt, 0, false, t, 0, 0, outlawDraws && tgt.alive, 0);
    if (this.result === 'alive') tgt.r.surrender();
    if (tgt.alive || this.phase !== 'done') {
      tgt.root.position.copy(tgt.pos);
      tgt.root.rotation.set(0, tgt.yaw, 0);
    }

    // Crosshair and zone markers.
    if (this.phase === 'draw') {
      const cx = $('duelCross');
      const at = (el, x, y) => {
        el.style.left = `calc(50% + ${x}px)`;
        el.style.top = `calc(50% + ${y}px)`;
      };
      at(cx, this.cross.x, this.cross.y);
      const z = this.zones();
      const zc = $('zoneChest');
      const zh = $('zoneHand');
      at(zc, z.chest.p.x, z.chest.p.y);
      zc.style.width = zc.style.height = `${z.chest.r * 2}px`;
      at(zh, z.hand.p.x, z.hand.p.y);
      zh.style.width = zh.style.height = `${z.hand.r * 2}px`;
    }
    return this.phase === 'draw' ? 0.35 : 1;
  }

  overShoulder(k) {
    const cam = this.camera;
    const back = this.p.clone().addScaledVector(this.dir, -2.4 + k * 0.6).addScaledVector(this.side, 0.75);
    back.y = this.p.y + 1.75;
    cam.position.copy(back);
    const look = this.target.pos.clone();
    look.y += 1.25;
    cam.lookAt(look);
    if (this.kick > 0) {
      cam.rotateX(this.kick * 0.025);
      this.kick = Math.max(0, this.kick - 0.08);
    }
    cam.fov = 40 - k * 6;
  }
}
