import * as THREE from 'three';
import { Outlaw } from './npc.js';
import { heightAt, slopeAt, townDist } from './terrain.js';

const $ = (id) => document.getElementById(id);
const _away = new THREE.Vector3();
const LAWMAN = { coat: 0x2c2a2e, shirt: 0xb8b0a0, hat: 0x6a5a40, bandana: 0x23345a, longCoat: false };
export const LAW_RADAR_RADIUS = 110;
export const LAW_EVADE_TIME = 18;

// Crime, wanted stars, deputies who hunt you, paying off and bribery.
export class Law {
  constructor({ scene, town, audio }) {
    this.scene = scene;
    this.town = town;
    this.audio = audio;
    this.stars = 0; // 0-3: how hard the law is chasing right now
    this.bounty = 0; // $ on your head (regional, controlled by Dustwater HQ)
    this.lawmen = [];
    this.stationGuards = [];
    this.unseen = 0;
    this.spawnT = 0;
    this.onChange = () => {};
    this.toast = () => {};
    // Station a marshal/deputy at each town's police station, coordinated by Dustwater HQ.
    for (const st of this.town.stations || []) {
      const o = new Outlaw(this.scene, st.pos.x, st.pos.z, { palette: LAWMAN });
      o.isLaw = true;
      o.station = st;
      o.hp = 95;
      this.stationGuards.push(o);
      this.lawmen.push(o);
    }
  }

  nearestStation(pos) {
    let best = null;
    let bestD = Infinity;
    for (const st of this.town.stations || []) {
      const d = st.pos.distanceTo(pos);
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    return best ? { station: best, dist: bestD } : null;
  }

  crime(kind, atPos = null) {
    const add = { shot: [1, 25], kill: [2, 75], lawman: [2, 120] }[kind] || [1, 10];
    const before = this.stars;
    this.stars = Math.min(3, this.stars + add[0]);
    this.bounty += add[1];
    this.unseen = 0;
    const ns = atPos ? this.nearestStation(atPos) : null;
    const where = ns && ns.dist < 140 && !ns.station.hq ? ` (${ns.station.town} wired Dustwater HQ)` : '';
    if (before === 0) this.toast(`<b>WANTED</b> · $${this.bounty} on your head${where}`);
    // Alert local station guards if nearby.
    for (const g of this.stationGuards) {
      if (g.alive && (!atPos || g.pos.distanceTo(atPos) < 120)) {
        g.state = 'combat';
      }
    }
    this.onChange();
  }

  get nearestLawman() {
    return this.nearest?.npc || null;
  }

  // Pay at the Sheriff's office.
  payOff(missions) {
    if (this.bounty <= 0) return 'You owe the law nothing.';
    if (missions.money < this.bounty) return `You need $${this.bounty} to clear your name.`;
    missions.money -= this.bounty;
    const paid = this.bounty;
    this.clear();
    missions.updateMoney();
    this.onChange();
    return `Paid off your $${paid} bounty. Your name is clean.`;
  }

  bribeCost() {
    return Math.round(this.bounty * 1.5 + 20);
  }

  // B near a deputy: pricier, but on the spot.
  bribe(missions, playerPos) {
    if (this.stars === 0 && this.bounty === 0) return null;
    const near = this.lawmen.some((l) => l.alive && l.pos.distanceTo(playerPos) < 25);
    if (!near) return 'Get closer to a deputy to try a bribe.';
    const cost = this.bribeCost();
    if (missions.money < cost) return `The deputy wants $${cost}. You don't have it.`;
    missions.money -= cost;
    this.clear();
    missions.updateMoney();
    this.audio.play('leather', 0.6);
    this.onChange();
    return `The deputy pockets <b>$${cost}</b> and looks the other way.`;
  }

  clear() {
    this.stars = 0;
    this.bounty = 0;
    this.unseen = 0;
    for (const l of this.lawmen) {
      if (l.station) l.state = 'idle';
      else l.leaving = true;
    }
  }

  spawnLawman(near) {
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 55 + Math.random() * 30;
      const x = near.x + Math.cos(a) * r;
      const z = near.z + Math.sin(a) * r;
      if (slopeAt(x, z) > 0.5) continue;
      const o = new Outlaw(this.scene, x, z, { palette: LAWMAN });
      o.isLaw = true;
      o.state = 'combat';
      o.hp = 90;
      o.fireTimer = 2.5 + Math.random() * 2;
      this.lawmen.push(o);
      return o;
    }
    return null;
  }

  update(dt, t, ctx) {
    const me = ctx.player;
    // Coming back to any town with a price on your head gets you recognised by the local police.
    if (this.stars === 0 && this.bounty > 0 && townDist(me.x, me.z) < 5 && !this.recognised) {
      this.recognised = true;
      this.stars = 1;
      const ns = this.nearestStation(me);
      const label = ns ? ns.station.label : 'a deputy';
      this.toast(`${label} recognises you! <kbd>B</kbd> bribe, or pay at any Marshal/Sheriff.`);
      for (const g of this.stationGuards) if (g.alive && g.pos.distanceTo(me) < 90) g.state = 'combat';
    }
    if (townDist(me.x, me.z) > 40) this.recognised = false;

    // Keep enough deputies on your tail (Dustwater HQ dispatches reinforcements).
    const want = this.stars * 2;
    const active = this.lawmen.filter((l) => l.alive && !l.leaving && !l.station);
    this.spawnT -= dt;
    if (active.length < want && this.spawnT <= 0) {
      this.spawnLawman(me);
      this.spawnT = 4;
    }

    let seen = false;
    let best = null;
    for (const l of this.lawmen) {
      const d = l.pos.distanceTo(me);
      if (l.leaving) {
        // Walk off and vanish.
        l.state = 'idle';
        l.leaveT = (l.leaveT || 0) + dt;
        l.r.animate(dt, 1.4, false, t);
        _away.set(l.pos.x - me.x, 0, l.pos.z - me.z).normalize();
        l.pos.addScaledVector(_away, 1.4 * dt);
        l.pos.y = heightAt(l.pos.x, l.pos.z);
        l.root.position.copy(l.pos);
        l.root.rotation.set(0, Math.atan2(_away.x, _away.z), 0);
        continue;
      }
      if (l.station && this.stars === 0 && l.state === 'combat') l.state = 'idle';
      if (l.station && l.state === 'idle') {
        l.r.animate(dt, 0, false, t + l.pos.x);
        l.root.position.copy(l.pos);
        continue;
      }
      l.update(dt, t, ctx);
      if (l.alive && d < LAW_RADAR_RADIUS) seen = true;
      if (l.alive && (!best || d < best.d)) best = { npc: l, d };
    }
    this.nearest = best;
    this.inRadar = seen;
    // Out of radar range long enough: the chase is called off.
    if (this.stars > 0) {
      this.unseen = seen ? 0 : this.unseen + dt;
      if (this.unseen >= LAW_EVADE_TIME) {
        this.stars = 0;
        this.unseen = 0;
        for (const l of this.lawmen) {
          if (l.station) l.state = 'idle';
          else l.leaving = true;
        }
        this.toast(`You escaped the law radar! <b>$${this.bounty}</b> remains on record (Dustwater HQ).`);
        this.onChange();
      }
    }
    // Clean up (station guards respawn at their station after a while).
    this.lawmen = this.lawmen.filter((l) => {
      if (l.station && !l.alive && l.deadT > 60) {
        l.alive = true;
        l.hp = 95;
        l.state = 'idle';
        l.deadT = 0;
        l.pos.copy(l.station.pos);
        l.root.rotation.set(0, 0, 0);
        return true;
      }
      const gone = (!l.station && l.leaving && l.leaveT > 8) || (!l.station && !l.alive && l.deadT > 40);
      if (gone) l.remove();
      return !gone;
    });

    // HUD.
    const el = $('wanted');
    if (this.stars > 0 || this.bounty > 0) {
      el.style.display = 'block';
      const stars = '★'.repeat(this.stars) + '☆'.repeat(3 - this.stars);
      const near = best && best.d < 25;
      let statusLine = '';
      if (this.stars > 0) {
        if (this.inRadar) {
          const distM = best ? Math.round(best.d) : 0;
          statusLine = `<div style="color:#ff9e7a">PURSUED · Leave ${LAW_RADAR_RADIUS}m law radar (${distM}m)</div>`;
        } else {
          const left = Math.max(1, Math.ceil(LAW_EVADE_TIME - this.unseen));
          statusLine = `<div style="color:#a8e6a0">EVADING · Law leaving in ${left}s</div>`;
        }
      }
      el.innerHTML = `<div class="stars">${stars}</div>${statusLine}<div>$${this.bounty} regional bounty (Dustwater HQ)</div><div class="dim">${near ? `<kbd>B</kbd> bribe the deputy ($${this.bribeCost()}) · ` : ''}pay at any Sheriff/Marshal</div>`;
    } else el.style.display = 'none';
  }
}
