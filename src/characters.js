import * as THREE from 'three';
export { buildHuman as buildRider } from './human.js';

// Placeholder rider and horse, built from primitives with proper PBR materials.
// They will be swapped for scanned/rigged models; the controllers only rely on
// the pivots exposed here (legs, arms, saddle anchor), so the swap is contained.

function capsule(r, len, mat, segs = 12) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, segs), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function pivot(parent, x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

// ---------------------------------------------------------------- rider
// Old primitive rider, kept as a fallback. The game uses the sculpted, skinned human.
export function buildBlockRider(opts = {}) {
  const c = { skin: 0xb07a5a, shirt: 0x8a7a62, coat: 0x4a3324, pants: 0x3b3a36, hat: 0x2b241f, bandana: 0x7a1f1a, ...opts };
  const skin = new THREE.MeshStandardMaterial({ color: c.skin, roughness: 0.6 });
  const shirt = new THREE.MeshStandardMaterial({ color: c.shirt, roughness: 0.85 });
  const coat = new THREE.MeshStandardMaterial({ color: c.coat, roughness: 0.7, side: THREE.DoubleSide });
  const pants = new THREE.MeshStandardMaterial({ color: c.pants, roughness: 0.9 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.55 });
  const felt = new THREE.MeshStandardMaterial({ color: c.hat, roughness: 0.9 });
  const red = new THREE.MeshStandardMaterial({ color: c.bandana, roughness: 0.8 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.35, metalness: 0.9 });

  const root = new THREE.Group();
  const body = pivot(root, 0, 0, 0); // bobs while walking

  const hips = pivot(body, 0, 0.95, 0);
  const torso = capsule(0.16, 0.36, shirt);
  torso.position.y = 0.32;
  torso.scale.set(1.05, 1, 0.78);
  hips.add(torso);

  // Long duster coat hanging from the shoulders.
  const duster = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 0.95, 18, 1, true), coat);
  duster.position.y = 0.08;
  duster.scale.z = 0.8;
  duster.castShadow = true;
  hips.add(duster);
  const shoulders = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.2, 0.36, 18), coat);
  shoulders.position.y = 0.38;
  shoulders.scale.z = 0.8;
  shoulders.castShadow = true;
  hips.add(shoulders);

  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.025, 6, 24), leather);
  belt.rotation.x = Math.PI / 2;
  belt.scale.y = 0.78;
  belt.position.y = 0.04;
  hips.add(belt);
  const holster = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.1), leather);
  holster.position.set(0.21, -0.06, 0.02);
  hips.add(holster);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.08, 0.05), steel);
  grip.position.set(0.21, 0.07, 0.03);
  grip.rotation.x = -0.4;
  hips.add(grip);

  const neck = capsule(0.055, 0.08, skin);
  neck.position.y = 0.66;
  hips.add(neck);
  const bandana = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.025, 6, 16), red);
  bandana.rotation.x = Math.PI / 2;
  bandana.position.y = 0.62;
  hips.add(bandana);

  const head = pivot(hips, 0, 0.8, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 16), skin);
  skull.scale.set(0.92, 1.08, 1);
  skull.castShadow = true;
  head.add(skull);
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 10), skin);
  jaw.position.set(0, -0.05, 0.03);
  head.add(jaw);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.014, 32), felt);
  brim.position.y = 0.075;
  brim.scale.z = 0.88;
  brim.castShadow = true;
  head.add(brim);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.115, 0.13, 20), felt);
  crown.position.y = 0.14;
  crown.scale.z = 0.85;
  crown.castShadow = true;
  head.add(crown);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.117, 0.117, 0.025, 20, 1, true), leather);
  band.position.y = 0.09;
  band.scale.z = 0.85;
  head.add(band);

  function leg(side) {
    const hip = pivot(hips, side * 0.095, 0, 0);
    const thigh = capsule(0.07, 0.34, pants);
    thigh.position.y = -0.22;
    hip.add(thigh);
    const knee = pivot(hip, 0, -0.44, 0);
    const shin = capsule(0.058, 0.34, pants);
    shin.position.y = -0.2;
    knee.add(shin);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.25), leather);
    boot.position.set(0, -0.44, 0.05);
    boot.castShadow = true;
    knee.add(boot);
    const shaft = capsule(0.064, 0.14, leather);
    shaft.position.y = -0.33;
    knee.add(shaft);
    return { hip, knee };
  }

  function arm(side) {
    const sh = pivot(hips, side * 0.23, 0.5, 0);
    const upper = capsule(0.055, 0.22, coat);
    upper.position.y = -0.15;
    sh.add(upper);
    const elbow = pivot(sh, 0, -0.3, 0);
    const fore = capsule(0.048, 0.2, coat);
    fore.position.y = -0.13;
    elbow.add(fore);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), leather);
    hand.position.y = -0.28;
    elbow.add(hand);
    return { sh, elbow };
  }

  const legs = { L: leg(1), R: leg(-1) };
  const arms = { L: arm(1), R: arm(-1) };

  // Revolver in the right hand, shown while aiming.
  const gun = new THREE.Group();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 8), steel);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0, 0.1);
  gun.add(barrel);
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.05, 10), steel);
  cyl.rotation.x = Math.PI / 2;
  cyl.position.set(0, 0.008, 0.0);
  gun.add(cyl);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.09, 0.04), leather);
  handle.position.set(0, -0.045, -0.035);
  handle.rotation.x = -0.35;
  gun.add(handle);
  gun.position.set(0, -0.3, 0.02);
  gun.rotation.x = Math.PI / 2; // barrel along the forearm
  gun.visible = false;
  arms.R.elbow.add(gun);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0, 0.21);
  gun.add(muzzle);
  grip.visible = true;

  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  let phase = 0;
  // Right arm raised to aim; pitch follows where the gun points.
  function applyAim(aim, aimPitch) {
    gun.visible = aim;
    grip.visible = !aim;
    if (!aim) return;
    arms.R.sh.rotation.set(-Math.PI / 2 - aimPitch, 0, -0.12);
    arms.R.elbow.rotation.set(0, 0, 0);
  }
  return {
    root,
    head,
    muzzle,
    // speed in m/s; mounted pose overrides the walk cycle.
    animate(dt, speed, mounted, t, ridePhase = 0, rideBounce = 0, aim = false, aimPitch = 0) {
      this._aim = aim;
      if (mounted) {
        hips.position.y = 0;
        body.position.y = rideBounce;
        for (const [k, s] of [['L', 1], ['R', -1]]) {
          legs[k].hip.rotation.set(-1.35, 0, s * 0.42);
          legs[k].knee.rotation.set(1.45, 0, 0);
          arms[k].sh.rotation.set(-0.75, 0, s * 0.12);
          arms[k].elbow.rotation.set(-0.7, 0, 0);
        }
        hips.rotation.x = 0.08 + Math.sin(ridePhase * Math.PI * 2) * 0.03;
        duster.scale.y = 0.6;
        duster.position.y = 0.22;
        applyAim(aim, aimPitch);
        return;
      }
      duster.scale.y = 1;
      duster.position.y = 0.08;
      hips.position.y = 0.95;
      const run = THREE.MathUtils.clamp((speed - 1.8) / 3, 0, 1);
      const prevFloor = Math.floor(phase);
      phase += dt * (speed > 0.05 ? 1.6 + speed * 0.9 : 0);
      const stepped = speed > 0.25 && Math.floor(phase) !== prevFloor;
      const amp = Math.min(speed / 1.5, 1) * (0.5 + run * 0.35);
      const s = Math.sin(phase * Math.PI);
      const c = Math.cos(phase * Math.PI);
      legs.L.hip.rotation.set(-s * amp, 0, 0.02);
      legs.R.hip.rotation.set(s * amp, 0, -0.02);
      legs.L.knee.rotation.set(Math.max(0, c) * amp * (1.2 + run), 0, 0);
      legs.R.knee.rotation.set(Math.max(0, -c) * amp * (1.2 + run), 0, 0);
      const breathe = Math.sin(t * 1.6) * 0.015;
      arms.L.sh.rotation.set(s * amp * 0.8 + breathe, 0, 0.1);
      arms.R.sh.rotation.set(-s * amp * 0.8 + breathe, 0, -0.1);
      arms.L.elbow.rotation.set(-0.25 - run * 0.9, 0, 0);
      arms.R.elbow.rotation.set(-0.25 - run * 0.9, 0, 0);
      body.position.y = Math.abs(c) * amp * 0.05 - amp * 0.02;
      hips.rotation.x = -run * 0.18;
      applyAim(aim, aimPitch);
      return { stepped, phase };
    },
    // Hands up (surrender) pose.
    surrender() {
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        arms[k].sh.rotation.set(-Math.PI + 0.2, 0, s * 0.3);
        arms[k].elbow.rotation.set(-0.5, 0, 0);
      }
      gun.visible = false;
    },
    // Lying across a saddle, or sitting by a fire.
    sit() {
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        legs[k].hip.rotation.set(-1.45, 0, s * 0.25);
        legs[k].knee.rotation.set(1.6, 0, 0);
        arms[k].sh.rotation.set(-0.5, 0, s * 0.15);
        arms[k].elbow.rotation.set(-0.9, 0, 0);
      }
      hips.position.y = 0.42;
    },
  };
}

// ---------------------------------------------------------------- horse
const GAITS = {
  // leg phase offsets: LF, RF, LH, RH ; duty = fraction of cycle a hoof is on the ground
  stand: { offs: [0, 0, 0, 0], duty: 1, freq: 0, amp: 0, knee: 0, rock: 0, bob: 0 },
  walk: { offs: [0.25, 0.75, 0.0, 0.5], duty: 0.65, freq: 0.95, amp: 0.32, knee: 0.9, rock: 0.015, bob: 0.02 },
  trot: { offs: [0.0, 0.5, 0.5, 0.0], duty: 0.45, freq: 1.45, amp: 0.42, knee: 1.25, rock: 0.02, bob: 0.06 },
  canter: { offs: [0.6, 0.3, 0.3, 0.0], duty: 0.4, freq: 1.75, amp: 0.55, knee: 1.35, rock: 0.07, bob: 0.08 },
  gallop: { offs: [0.6, 0.5, 0.1, 0.0], duty: 0.3, freq: 2.25, amp: 0.7, knee: 1.5, rock: 0.09, bob: 0.1 },
};
export const GAIT_SPEEDS = { stand: 0, walk: 1.8, trot: 4.2, canter: 7.5, gallop: 13 };
const ORDER = ['stand', 'walk', 'trot', 'canter', 'gallop'];

export function buildHorse() {
  const coatMat = new THREE.MeshPhysicalMaterial({
    color: 0x5a3220,
    roughness: 0.5,
    sheen: 0.6,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(0.75, 0.5, 0.35),
  });
  const dark = new THREE.MeshPhysicalMaterial({ color: 0x1a120e, roughness: 0.55, sheen: 0.4, sheenColor: new THREE.Color(0.3, 0.25, 0.2) });
  const hair = new THREE.MeshStandardMaterial({ color: 0x15100c, roughness: 0.75 });
  const hoofMat = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.6 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.5 });
  const blanket = new THREE.MeshStandardMaterial({ color: 0x7a3b2a, roughness: 0.95 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9a8a6a, roughness: 0.3, metalness: 0.9 });

  const root = new THREE.Group();
  const body = pivot(root, 0, 0, 0); // pitches and bobs with the gait

  const barrel = capsule(0.37, 0.95, coatMat, 20);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 1.27, -0.02);
  barrel.scale.set(0.92, 1, 1.12);
  body.add(barrel);
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.39, 24, 18), coatMat);
  chest.position.set(0, 1.27, 0.55);
  chest.scale.set(0.85, 1.05, 0.95);
  body.add(chest);
  const rump = new THREE.Mesh(new THREE.SphereGeometry(0.41, 24, 18), coatMat);
  rump.position.set(0, 1.33, -0.6);
  rump.scale.set(0.95, 1, 1);
  body.add(rump);

  // Neck and head.
  const neckPivot = pivot(body, 0, 1.42, 0.72);
  neckPivot.rotation.x = 0.85;
  const neck = capsule(0.19, 0.55, coatMat, 16);
  neck.position.y = 0.34;
  neck.scale.set(0.75, 1, 1.15);
  neckPivot.add(neck);
  const mane = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.75, 0.12), hair);
  mane.position.set(0, 0.33, -0.17);
  mane.castShadow = true;
  neckPivot.add(mane);
  const headPivot = pivot(neckPivot, 0, 0.72, 0);
  headPivot.rotation.x = 1.25;
  const skull = capsule(0.12, 0.36, coatMat, 14);
  skull.position.y = 0.24;
  skull.scale.set(0.85, 1, 1.05);
  headPivot.add(skull);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), dark);
  muzzle.position.set(0, 0.5, 0.01);
  muzzle.scale.set(0.9, 0.8, 1);
  headPivot.add(muzzle);
  for (const s of [1, -1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.14, 8), coatMat);
    ear.position.set(s * 0.06, 0.0, -0.1);
    ear.rotation.x = -2.0;
    headPivot.add(ear);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), new THREE.MeshStandardMaterial({ color: 0x050403, roughness: 0.1 }));
    eye.position.set(s * 0.1, 0.12, 0.02);
    headPivot.add(eye);
  }
  const bridle = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.012, 6, 20), leather);
  bridle.position.set(0, 0.36, 0);
  bridle.rotation.x = Math.PI / 2;
  headPivot.add(bridle);

  // Tail.
  const tailPivot = pivot(body, 0, 1.5, -0.98);
  tailPivot.rotation.x = 0.45;
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.85, 10), hair);
  tail.rotation.x = Math.PI;
  tail.position.y = -0.4;
  tail.castShadow = true;
  tailPivot.add(tail);

  // Saddle.
  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.62), blanket);
  pad.position.set(0, 1.66, 0.02);
  pad.rotation.x = 0.03;
  body.add(pad);
  const seat = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.3, 4, 12), leather);
  seat.rotation.x = Math.PI / 2;
  seat.scale.set(1, 1, 0.35);
  seat.position.set(0, 1.71, 0.0);
  body.add(seat);
  const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.025, 0.1, 8), leather);
  horn.position.set(0, 1.8, 0.24);
  body.add(horn);
  for (const s of [1, -1]) {
    const fender = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.45, 0.18), leather);
    fender.position.set(s * 0.33, 1.42, 0.05);
    body.add(fender);
    const stirrup = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 6, 12), metal);
    stirrup.position.set(s * 0.34, 1.15, 0.05);
    body.add(stirrup);
  }
  const saddleAnchor = pivot(body, 0, 1.72, -0.02);

  // Legs: upper pivots at shoulder/hip, lower at knee/hock.
  function leg(x, z, front) {
    const top = pivot(body, x, 1.02, z);
    const upper = capsule(front ? 0.085 : 0.11, 0.32, coatMat, 12);
    upper.position.y = -0.22;
    top.add(upper);
    const joint = pivot(top, 0, -0.48, front ? 0.0 : -0.04);
    const lower = capsule(0.05, 0.34, dark, 10);
    lower.position.y = -0.2;
    joint.add(lower);
    const fetlock = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), dark);
    fetlock.position.y = -0.4;
    joint.add(fetlock);
    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.08, 12), hoofMat);
    hoof.position.set(0, -0.48, 0.015);
    hoof.castShadow = true;
    joint.add(hoof);
    return { top, joint, front };
  }
  const legs = [
    leg(0.16, 0.56, true), // LF
    leg(-0.16, 0.56, true), // RF
    leg(0.17, -0.62, false), // LH
    leg(-0.17, -0.62, false), // RH
  ];

  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  let phase = 0;
  const lastLegPhase = [0, 0, 0, 0];

  function legAngles(g, p, front) {
    if (g.freq === 0) return [0, 0];
    let a;
    let k;
    if (p < g.duty) {
      const t = p / g.duty; // planted: sweep forward -> back
      a = THREE.MathUtils.lerp(-g.amp, g.amp, t);
      k = 0;
    } else {
      const t = (p - g.duty) / (1 - g.duty); // swing: lift and bring forward
      a = THREE.MathUtils.lerp(g.amp, -g.amp, 0.5 - 0.5 * Math.cos(t * Math.PI));
      k = Math.sin(t * Math.PI) * g.knee;
    }
    // Hind hocks fold the opposite way to front knees.
    return [a, front ? k : -k * 0.6];
  }

  return {
    root,
    saddleAnchor,
    headPivot,
    neckPivot,
    // Returns hoof-strike volumes this frame (for audio).
    animate(dt, speed, t, turnRate = 0) {
      // Pick the two gaits bracketing this speed and blend them.
      let i = 0;
      while (i < ORDER.length - 2 && speed > GAIT_SPEEDS[ORDER[i + 1]]) i++;
      const a = ORDER[i];
      const b = ORDER[i + 1];
      const w = THREE.MathUtils.clamp((speed - GAIT_SPEEDS[a]) / (GAIT_SPEEDS[b] - GAIT_SPEEDS[a]), 0, 1);
      const gA = GAITS[a];
      const gB = GAITS[b];
      // Use the dominant gait's footfall pattern; blend amplitude so it eases in.
      const g = w < 0.5 ? gA : gB;
      const freq = THREE.MathUtils.lerp(gA.freq || gB.freq, gB.freq, w);
      const ampScale = a === 'stand' ? w : 1;
      phase = (phase + dt * freq) % 1;

      const strikes = [];
      legs.forEach((L, li) => {
        const p = (phase + g.offs[li]) % 1;
        const [ang, knee] = legAngles({ ...g, amp: g.amp * ampScale }, p, L.front);
        L.top.rotation.x = THREE.MathUtils.damp(L.top.rotation.x, ang, 25, dt);
        L.joint.rotation.x = THREE.MathUtils.damp(L.joint.rotation.x, knee, 25, dt);
        if (g.freq > 0 && lastLegPhase[li] > 0.8 && p < 0.2 && ampScale > 0.2) strikes.push(0.4 + speed / 15);
        lastLegPhase[li] = p;
      });

      const rock = THREE.MathUtils.lerp(gA.rock, gB.rock, w) * ampScale;
      const bob = THREE.MathUtils.lerp(gA.bob, gB.bob, w) * ampScale;
      body.rotation.x = Math.sin(phase * Math.PI * 2) * rock;
      body.position.y = -Math.abs(Math.sin(phase * Math.PI * 2)) * bob;
      body.rotation.z = THREE.MathUtils.damp(body.rotation.z, -turnRate * 0.06 * Math.min(speed / 6, 1), 6, dt);

      // Neck nods at the walk, stretches forward at speed; idle grazing sway.
      const stretch = THREE.MathUtils.clamp(speed / 13, 0, 1);
      const idle = speed < 0.2 ? Math.sin(t * 0.4) * 0.05 : 0;
      neckPivot.rotation.x = 0.85 + stretch * 0.35 + Math.sin(phase * Math.PI * 4) * 0.04 * ampScale + idle;
      headPivot.rotation.x = 1.25 - stretch * 0.45;
      tailPivot.rotation.x = 0.45 + stretch * 0.6 + Math.sin(t * 1.3) * 0.05;
      tailPivot.rotation.z = Math.sin(t * 0.9) * 0.12 * (1 - stretch);

      return { strikes, phase, bounce: body.position.y };
    },
  };
}

// ---------------------------------------------------------------- model horse
// Wraps the rigged Quaternius horse (see horseModel.js) behind the same
// interface as buildHorse(): root, saddleAnchor, animate().
const CLIP_SPEED = { 'Armature|WalkSlow': 1.32, 'Armature|Run': 3.5 };

export function buildModelHorse(model) {
  const root = new THREE.Group();
  const s = 2.25 / 690; // FBX units -> metres (head height ~2.25 m)
  model.root.scale.setScalar(s);
  root.add(model.root);

  // Recolour: bay coat with a soft sheen, black points.
  model.root.traverse((o) => {
    if (!o.isMesh) return;
    const swap = (m) =>
      m.color && m.color.getHex() === 0x050505
        ? new THREE.MeshStandardMaterial({ color: 0x0e0b09, roughness: 0.7 })
        : new THREE.MeshPhysicalMaterial({
            color: 0x4a2614,
            roughness: 0.5,
            sheen: 0.6,
            sheenRoughness: 0.45,
            sheenColor: new THREE.Color(0.75, 0.5, 0.35),
          });
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });

  // Saddle, sized for this horse, following the torso bone.
  const leather = new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.5 });
  const blanket = new THREE.MeshStandardMaterial({ color: 0x7a3b2a, roughness: 0.95 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9a8a6a, roughness: 0.3, metalness: 0.9 });
  const saddle = new THREE.Group();
  const add = (mesh, x, y, z) => {
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    saddle.add(mesh);
    return mesh;
  };
  add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.55), blanket), 0, 0.0, 0);
  const seat = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.26, 4, 12), leather), 0, 0.05, 0);
  seat.rotation.x = Math.PI / 2;
  seat.scale.set(1, 1, 0.35);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.1, 8), leather), 0, 0.13, 0.21);
  for (const side of [1, -1]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.42, 0.16), leather), side * 0.27, -0.22, 0.02);
    add(new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 6, 12), metal), side * 0.28, -0.47, 0.02);
  }
  root.add(saddle);
  const saddleAnchor = pivot(saddle, 0, 0.06, -0.02);

  const torso = model.root.getObjectByName('Torso');
  const _t = new THREE.Vector3();
  const BACK = 0.27; // torso bone to top of the back

  const actions = model.actions;
  let current = actions['Armature|Idle'];
  current.play();
  let strikeTimer = 0;

  function pick(speed) {
    if (speed < 0.15) return 'Armature|Idle';
    if (speed < 3.2) return 'Armature|WalkSlow';
    return 'Armature|Run';
  }

  return {
    root,
    saddleAnchor,
    animate(dt, speed, t, turnRate = 0) {
      const name = pick(speed);
      const next = actions[name];
      if (next !== current) {
        next.reset().play();
        current.crossFadeTo(next, 0.35, false);
        current = next;
      }
      const natural = CLIP_SPEED[name];
      current.timeScale = natural ? THREE.MathUtils.clamp(speed / natural, 0.5, 1.9) : 1;
      model.mixer.update(dt);

      // Saddle rides on the torso bone.
      root.updateMatrixWorld(true);
      torso.getWorldPosition(_t);
      root.worldToLocal(_t);
      saddle.position.set(_t.x, _t.y + BACK, _t.z);
      saddle.rotation.z = THREE.MathUtils.damp(saddle.rotation.z, -turnRate * 0.05 * Math.min(speed / 6, 1), 6, dt);

      // Hoofbeats: four per cycle of the playing clip.
      const strikes = [];
      if (natural) {
        const cycle = name === 'Armature|Run' ? 0.833 : 1.0;
        strikeTimer += dt * current.timeScale;
        const every = cycle / 4;
        while (strikeTimer > every) {
          strikeTimer -= every;
          strikes.push(0.4 + speed / 15);
        }
      }
      const bounce = _t.y - 1.28;
      return { strikes, phase: (t * current.timeScale) % 1, bounce };
    },
  };
}
