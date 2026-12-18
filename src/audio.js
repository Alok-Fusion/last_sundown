// Wind is procedural; footsteps, hooves and leather use recorded Kenney samples (CC0),
// with procedural fallbacks until they load.
const range = (prefix, n, pad = 1) => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(pad, '0')}.ogg`);
const BANKS = {
  step: range('footstep', 10, 2),
  grassStep: range('footstep_grass_', 5, 3),
  hoofHeavy: range('impactSoft_heavy_', 5, 3),
  hoofSoft: range('impactSoft_medium_', 5, 3),
  creak: ['creak1.ogg', 'creak2.ogg', 'creak3.ogg'],
  cloth: ['cloth1.ogg', 'cloth2.ogg', 'cloth3.ogg', 'cloth4.ogg', 'clothBelt.ogg', 'clothBelt2.ogg'],
  leather: ['dropLeather.ogg', 'handleSmallLeather.ogg'],
};

export class Audio {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.volume = 0.8;
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  async loadSamples() {
    const ctx = this.ctx;
    await Promise.all(
      Object.entries(BANKS).map(async ([bank, files]) => {
        const list = await Promise.all(
          files.map(async (f) => {
            try {
              const res = await fetch(`/sounds/${f}`);
              return await ctx.decodeAudioData(await res.arrayBuffer());
            } catch {
              return null;
            }
          })
        );
        this.buffers[bank] = list.filter(Boolean);
      })
    );
  }

  // Plays a random sample from a bank with slight pitch/volume variation. Returns false if not loaded.
  play(bank, vol = 1, rate = 1, delay = 0) {
    const list = this.buffers[bank];
    if (!this.ctx || !list || !list.length) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = list[Math.floor(Math.random() * list.length)];
    src.playbackRate.value = rate * (0.92 + Math.random() * 0.16);
    const g = this.ctx.createGain();
    g.gain.value = vol * (0.85 + Math.random() * 0.3);
    src.connect(g).connect(this.master);
    src.start(this.ctx.currentTime + delay);
    return true;
  }

  start() {
    if (this.ctx) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // Brown-ish noise: smoother, more like air than hiss.
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    this.noiseBuf = buf;
    const white = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const w = white.getChannelData(0);
    for (let i = 0; i < w.length; i++) w[i] = Math.random() * 2 - 1;
    this.whiteBuf = white;

    // Wind bed.
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.25;
    this.windFilter = bp;
    src.connect(bp).connect(this.windGain).connect(this.master);
    src.start();

    // Rushing air at speed.
    const src2 = ctx.createBufferSource();
    src2.buffer = white;
    src2.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1400;
    hp.Q.value = 0.4;
    this.rushGain = ctx.createGain();
    this.rushGain.gain.value = 0;
    src2.connect(hp).connect(this.rushGain).connect(this.master);
    src2.start();

    this.loadSamples();
    this.reverb(); // build the echo now, not on the first shot

    // Rain: bright filtered noise, faded in by the weather.
    const rs = ctx.createBufferSource();
    rs.buffer = white;
    rs.loop = true;
    const rf = ctx.createBiquadFilter();
    rf.type = 'highpass';
    rf.frequency.value = 900;
    const rf2 = ctx.createBiquadFilter();
    rf2.type = 'lowpass';
    rf2.frequency.value = 6000;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rs.connect(rf).connect(rf2).connect(this.rainGain).connect(this.master);
    rs.start();

    // River flow: low-passed rushing water, faded by distance to the river.
    const rvs = ctx.createBufferSource();
    rvs.buffer = buf;
    rvs.loop = true;
    const rvLp = ctx.createBiquadFilter();
    rvLp.type = 'lowpass';
    rvLp.frequency.value = 780;
    const rvBp = ctx.createBiquadFilter();
    rvBp.type = 'bandpass';
    rvBp.frequency.value = 360;
    rvBp.Q.value = 0.5;
    this.riverGain = ctx.createGain();
    this.riverGain.gain.value = 0;
    rvs.connect(rvLp).connect(this.riverGain).connect(this.master);
    rvs.connect(rvBp).connect(this.riverGain);
    rvs.start();

    // Town murmur: warm low-mid crowd/boardwalk ambience near settlements.
    const tms = ctx.createBufferSource();
    tms.buffer = buf;
    tms.loop = true;
    const tmBp = ctx.createBiquadFilter();
    tmBp.type = 'bandpass';
    tmBp.frequency.value = 410;
    tmBp.Q.value = 1.4;
    this.townGain = ctx.createGain();
    this.townGain.gain.value = 0;
    tms.connect(tmBp).connect(this.townGain).connect(this.master);
    tms.start();

    this.windBoost = 0;
    this.nextBird = 3;
  }

  birdChirp(now) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const notes = 2 + Math.floor(Math.random() * 2);
    const base = 1750 + Math.random() * 900;
    for (let i = 0; i < notes; i++) {
      const t0 = now + i * (0.11 + Math.random() * 0.06);
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(base + i * 140, t0);
      o.frequency.exponentialRampToValueAtTime(base * 0.78, t0 + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.022, t0 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
      o.connect(g).connect(this.master);
      o.start(t0);
      o.stop(t0 + 0.12);
    }
  }

  update(t, speed, envCtx = null) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const gust = 0.5 + 0.5 * Math.sin(t * 0.21) * Math.sin(t * 0.13 + 1.2);
    this.windGain.gain.setTargetAtTime((0.12 + gust * 0.22) * (0.6 + this.windBoost * 0.8) + speed * 0.01, now, 0.4);
    this.windFilter.frequency.setTargetAtTime(300 + gust * 380 + speed * 25, now, 0.5);
    this.rushGain.gain.setTargetAtTime(Math.max(0, speed - 5) * 0.008, now, 0.2);

    if (envCtx) {
      const rd = envCtx.riverDist ?? 999;
      const riverMix = Math.max(0, Math.min(1, 1 - (rd - 8) / 48));
      this.riverGain.gain.setTargetAtTime(riverMix * riverMix * 0.26, now, 0.35);

      const td = envCtx.townDist ?? 999;
      const townMix = Math.max(0, Math.min(1, 1 - (td - 12) / 75));
      const quiet = (1 - (envCtx.dusk ?? 0) * 0.65) * (1 - Math.min(1, (envCtx.rain ?? 0) * 1.5));
      const murmurMod = 0.65 + 0.35 * Math.sin(t * 0.7) * Math.cos(t * 0.43);
      this.townGain.gain.setTargetAtTime(townMix * quiet * murmurMod * 0.09, now, 0.5);

      if (t >= this.nextBird) {
        this.nextBird = t + 5 + Math.random() * 10;
        if (td > 25 && (envCtx.rain ?? 0) < 0.2 && (envCtx.dusk ?? 0) < 0.75) {
          this.birdChirp(now);
        }
      }
    }
  }

  splash(vol = 0.4) {
    if (!this.ctx || !this.whiteBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.whiteBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.1;
    f.frequency.setValueAtTime(1900 + Math.random() * 500, now);
    f.frequency.exponentialRampToValueAtTime(520, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol * 0.42, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    n.connect(f).connect(g).connect(this.master);
    n.start(now, Math.random() * 0.5, 0.21);
  }

  hoof(vol = 0.5, surface = 'dirt') {
    if (!this.ctx) return;
    const surf = surface === true ? 'grass' : surface || 'dirt';
    if (surf === 'water') {
      this.splash(vol * 0.85);
      this.play('hoofSoft', vol * 0.45, 0.72);
      return;
    }
    if (surf === 'wood') {
      const heavy = vol > 0.7;
      this.play(heavy ? 'hoofHeavy' : 'hoofSoft', vol * 0.85, 0.95);
      this.play('creak', vol * 0.35, 1.15, 0.005);
      return;
    }
    if (surf === 'grass') {
      const ok = this.play('hoofSoft', vol * 0.72, 0.82);
      this.play('grassStep', vol * 0.48, 0.9, 0.01);
      if (ok) return;
    }
    if (surf === 'rock') {
      const heavy = vol > 0.7;
      const ok = this.play(heavy ? 'hoofHeavy' : 'hoofSoft', vol * 0.95, heavy ? 1.18 : 1.25);
      this.play('step', vol * 0.42, 1.22, 0.005);
      if (ok) return;
    }
    // Dirt (default): heavy/soft impact + low footstep for grit.
    const heavy = vol > 0.75;
    if (surf === 'dirt' && this.play(heavy ? 'hoofHeavy' : 'hoofSoft', vol * 0.9, heavy ? 0.75 : 0.85)) {
      this.play('step', vol * 0.35, 0.65, 0.01);
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    // Thud.
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime((surf === 'rock' ? 210 : 140) + Math.random() * 30, now);
    o.frequency.exponentialRampToValueAtTime(surf === 'rock' ? 85 : 55, now + 0.09);
    const og = ctx.createGain();
    og.gain.setValueAtTime(vol * (surf === 'grass' ? 0.38 : 0.55), now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    o.connect(og).connect(this.master);
    o.start(now);
    o.stop(now + 0.14);
    // Grit crunch.
    const n = ctx.createBufferSource();
    n.buffer = this.whiteBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = (surf === 'grass' ? 2200 : surf === 'rock' ? 1600 : 900) + Math.random() * 400;
    f.Q.value = surf === 'rock' ? 2.0 : 1.2;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(vol * (surf === 'grass' ? 0.25 : 0.35), now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    n.connect(f).connect(ng).connect(this.master);
    n.start(now, Math.random() * 0.5, 0.1);
  }

  step(vol = 0.25, surface = 'dirt') {
    if (!this.ctx) return;
    const surf = surface === true ? 'grass' : surface || 'dirt';
    if (surf === 'water') {
      this.splash(vol * 0.7);
      return;
    }
    if (surf === 'wood') {
      this.play('step', vol * 1.35, 0.78);
      this.play('creak', vol * 0.22, 1.25, 0.01);
      return;
    }
    if (surf === 'grass' && this.play('grassStep', vol * 1.5)) return;
    if (surf === 'rock' && this.play('step', vol * 1.5, 1.16)) return;
    if (surf === 'dirt' && this.play('step', vol * 1.6)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.whiteBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = (surf === 'grass' ? 2200 : surf === 'rock' ? 1300 : 1600) + Math.random() * 700;
    f.Q.value = surf === 'rock' ? 1.8 : 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol * 0.3, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    n.connect(f).connect(g).connect(this.master);
    n.start(now, Math.random() * 0.5, 0.2);
  }

  // Echoing reverb for gunshots, built from decaying noise (sounds like open canyon).
  reverb() {
    if (this._verb) return this._verb;
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2.4;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / ctx.sampleRate;
        // Early slap echo off the mesas, then a long tail.
        const slap = t > 0.18 && t < 0.24 ? 0.5 : 0;
        d[i] = (Math.random() * 2 - 1) * (Math.exp(-t * 2.4) * 0.5 + slap * Math.exp(-(t - 0.18) * 30));
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const g = ctx.createGain();
    g.gain.value = 0.55;
    conv.connect(g).connect(this.master);
    this._verb = conv;
    return conv;
  }

  // A firearm shot. distance in metres (0 = the player's own gun).
  gunshot(distance = 0, kind = 'revolver') {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + Math.min(0.28, distance / 343);
    const near = Math.max(0.06, 1 - distance / 135);
    const verb = this.reverb();
    const isShotgun = kind === 'shotgun';
    const isSharps = kind === 'sharps';
    const isRifle = kind === 'rifle' || isSharps;
    // Crack.
    const n = ctx.createBufferSource();
    n.buffer = this.whiteBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = (distance > 25 ? 2100 : 6800) * (isShotgun ? 0.58 : isSharps ? 0.85 : 1);
    const ng = ctx.createGain();
    const crackVol = isSharps ? 1.25 : isRifle ? 1.05 : isShotgun ? 1.15 : 0.9;
    const crackDec = isShotgun ? 0.24 : isSharps ? 0.21 : isRifle ? 0.16 : 0.12;
    ng.gain.setValueAtTime(crackVol * near, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + crackDec);
    n.connect(lp).connect(ng);
    ng.connect(this.master);
    ng.connect(verb);
    n.start(now, Math.random() * 0.4, 0.32);
    // Body thump.
    const o = ctx.createOscillator();
    o.type = isSharps ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(isShotgun ? 105 : isSharps ? 145 : isRifle ? 195 : 165, now);
    o.frequency.exponentialRampToValueAtTime(isShotgun ? 28 : isSharps ? 26 : 40, now + (isShotgun || isSharps ? 0.28 : 0.16));
    const og = ctx.createGain();
    og.gain.setValueAtTime((isShotgun || isSharps ? 1.25 : 0.85) * near, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + (isShotgun || isSharps ? 0.29 : 0.2));
    o.connect(og);
    og.connect(this.master);
    og.connect(verb);
    o.start(now);
    o.stop(now + 0.32);
  }

  dryFire() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(1600, now);
    o.frequency.exponentialRampToValueAtTime(520, now + 0.035);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.05);
  }

  impact(vol = 0.35) {
    if (!this.ctx) return;
    this.play('hoofSoft', vol, 1.45);
  }

  whizz() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.whiteBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 6;
    f.frequency.setValueAtTime(5000, now);
    f.frequency.exponentialRampToValueAtTime(1200, now + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.35, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    n.connect(f).connect(g).connect(this.master);
    n.start(now, Math.random() * 0.5, 0.22);
  }

  click() {
    this.play('leather', 0.3, 2.2);
  }

  heartbeat(vol = 0.5) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const [dt, v] of [[0, 1], [0.16, 0.7]]) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(62, now + dt);
      o.frequency.exponentialRampToValueAtTime(38, now + dt + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol * v, now + dt);
      g.gain.exponentialRampToValueAtTime(0.001, now + dt + 0.16);
      o.connect(g).connect(this.master);
      o.start(now + dt);
      o.stop(now + dt + 0.18);
    }
  }

  sting() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const f of [220, 277, 330]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
      o.connect(lp).connect(g).connect(this.master);
      o.start(now);
      o.stop(now + 1.3);
    }
  }

  setWeather(rain, wind) {
    if (!this.ctx) return;
    this.windBoost = wind;
    this.rainGain.gain.setTargetAtTime(rain * 0.22, this.ctx.currentTime, 0.8);
  }

  thunder(vol = 0.8) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(120, now + 3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(vol, now + 0.08);
    g.gain.exponentialRampToValueAtTime(vol * 0.4, now + 0.6);
    g.gain.exponentialRampToValueAtTime(0.001, now + 4.5);
    n.connect(lp).connect(g);
    g.connect(this.master);
    g.connect(this.reverb());
    n.start(now, Math.random() * 0.5, 4.6);
  }

  creak(vol = 0.25) {
    this.play('creak', vol, 0.9 + Math.random() * 0.2);
  }

  mount() {
    this.play('cloth', 0.6);
    this.play('leather', 0.5, 1, 0.12);
    this.play('creak', 0.45, 1, 0.25);
  }

  whistle() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(1800, now);
    o.frequency.linearRampToValueAtTime(2600, now + 0.18);
    o.frequency.linearRampToValueAtTime(2100, now + 0.32);
    o.frequency.setValueAtTime(1900, now + 0.42);
    o.frequency.linearRampToValueAtTime(2700, now + 0.62);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.12, now + 0.04);
    g.gain.setValueAtTime(0.12, now + 0.3);
    g.gain.linearRampToValueAtTime(0.0, now + 0.36);
    g.gain.linearRampToValueAtTime(0.12, now + 0.44);
    g.gain.linearRampToValueAtTime(0.0, now + 0.68);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.7);
  }
}
