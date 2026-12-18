import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

// Quaternius "LowPoly Animated Animals" horse (CC0). Loaded async; returns the
// scene graph, an animation mixer and its named actions.
export async function loadHorseModel(url = '/models/horse.fbx') {
  const fbx = await new FBXLoader().loadAsync(url);
  const box = new THREE.Box3().setFromObject(fbx);
  const size = box.getSize(new THREE.Vector3());
  const mixer = new THREE.AnimationMixer(fbx);
  const actions = {};
  for (const clip of fbx.animations) actions[clip.name] = mixer.clipAction(clip);
  fbx.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return { root: fbx, mixer, actions, size, clips: fbx.animations.map((c) => `${c.name} ${c.duration.toFixed(2)}s`) };
}
