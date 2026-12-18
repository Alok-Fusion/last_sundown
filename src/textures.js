import * as THREE from 'three';

// Photoscanned PBR sets from Poly Haven (CC0). 2K JPGs in public/textures/<name>/{diff,nor,rough}.jpg
const MAX_RES = { low: 512, med: 1024, high: 2048 };
let currentQuality = 'high';
const cache = new Map();
const listeners = new Map();
const pending = new Set();

export function getTextureQuality() {
  return currentQuality;
}

export function onSetUpdate(name, fn) {
  let list = listeners.get(name);
  if (!list) listeners.set(name, (list = new Set()));
  list.add(fn);
  if (cache.has(name)) fn(cache.get(name).set);
  return () => list.delete(fn);
}

export function whenTexturesReady() {
  if (!pending.size) return Promise.resolve();
  return Promise.all([...pending]);
}

function releaseBitmapSource(tex) {
  const src = tex.image;
  if (!src) return;
  if (typeof src.close === 'function') {
    src.close();
  } else if (typeof src.getContext === 'function') {
    src.width = 0;
    src.height = 0;
  } else if ('src' in src) {
    src.onload = null;
    src.onerror = null;
    src.removeAttribute?.('src');
  }
  tex.image = null;
  tex.onUpdate = null;
}

function loadTextureInto(tex, name, file, tokenRef, targetToken) {
  const url = `/textures/${name}/${file}.jpg`;
  const job = (async () => {
    let bmp = null;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
      if (tokenRef.token !== targetToken) {
        bmp.close();
        return;
      }
      const maxDim = MAX_RES[currentQuality] ?? 2048;
      const longest = Math.max(bmp.width, bmp.height);
      if (longest > maxDim) {
        const scale = maxDim / longest;
        const w = Math.max(1, Math.round(bmp.width * scale));
        const h = Math.max(1, Math.round(bmp.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bmp, 0, 0, w, h);
        bmp.close();
        bmp = null;
        if (tokenRef.token !== targetToken) {
          canvas.width = 0;
          canvas.height = 0;
          return;
        }
        tex.image = canvas;
        tex.onUpdate = () => releaseBitmapSource(tex);
        tex.needsUpdate = true;
      } else {
        const flipped = await createImageBitmap(bmp, { imageOrientation: 'flipY', colorSpaceConversion: 'none' });
        bmp.close();
        bmp = null;
        if (tokenRef.token !== targetToken) {
          flipped.close();
          return;
        }
        tex.image = flipped;
        tex.onUpdate = () => releaseBitmapSource(tex);
        tex.needsUpdate = true;
      }
    } catch (err) {
      if (bmp) bmp.close();
      console.warn(`Failed to load texture ${url}:`, err);
    }
  })();
  pending.add(job);
  job.finally(() => pending.delete(job));
}

function makeTexture(srgb, anisotropy) {
  const t = new THREE.Texture();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

export function setTextureQuality(quality) {
  const next = MAX_RES[quality] ? quality : 'high';
  if (next === currentQuality) return;
  const prevRes = MAX_RES[currentQuality];
  currentQuality = next;
  if (MAX_RES[next] === prevRes) return;

  for (const [name, entry] of cache.entries()) {
    entry.token += 1;
    const tok = entry.token;
    const oldSet = entry.set;
    const nextSet = {
      d: makeTexture(true, entry.anisotropy),
      n: makeTexture(false, entry.anisotropy),
      r: makeTexture(false, entry.anisotropy),
    };
    entry.set = nextSet;
    loadTextureInto(nextSet.d, name, 'diff', entry, tok);
    loadTextureInto(nextSet.n, name, 'nor', entry, tok);
    loadTextureInto(nextSet.r, name, 'rough', entry, tok);

    oldSet.d.dispose();
    oldSet.n.dispose();
    oldSet.r.dispose();
    releaseBitmapSource(oldSet.d);
    releaseBitmapSource(oldSet.n);
    releaseBitmapSource(oldSet.r);

    const fns = listeners.get(name);
    if (fns) for (const fn of fns) fn(nextSet);
  }
}

export function loadSet(name, anisotropy = 4) {
  if (cache.has(name)) return cache.get(name).set;
  const entry = {
    anisotropy,
    token: 1,
    set: {
      d: makeTexture(true, anisotropy),
      n: makeTexture(false, anisotropy),
      r: makeTexture(false, anisotropy),
    },
  };
  cache.set(name, entry);
  loadTextureInto(entry.set.d, name, 'diff', entry, entry.token);
  loadTextureInto(entry.set.n, name, 'nor', entry, entry.token);
  loadTextureInto(entry.set.r, name, 'rough', entry, entry.token);
  return entry.set;
}

// Average linear colour of each diffuse map: dividing by it keeps the scanned
// detail but lets our own colour grading decide the hue and brightness.
export const MEAN = {
  sand_03: [0.151, 0.117, 0.075],
  red_sandstone_wall: [0.274, 0.211, 0.151],
  cliff_side: [0.204, 0.084, 0.027],
  mud_cracked_dry_03: [0.633, 0.404, 0.224],
};

export const meanVec = (name) => new THREE.Vector3(...MEAN[name]);

export const GLSL_TRIPLANAR = /* glsl */ `
vec3 lsUnpackN(vec3 t) { return t * 2.0 - 1.0; }

// Triplanar albedo (or any colour map) in world space.
vec3 lsTriColor(sampler2D tex, vec3 p, vec3 w, float scale) {
  return texture2D(tex, p.zy * scale).rgb * w.x
       + texture2D(tex, p.xz * scale).rgb * w.y
       + texture2D(tex, p.xy * scale).rgb * w.z;
}
float lsTriRough(sampler2D tex, vec3 p, vec3 w, float scale) {
  return texture2D(tex, p.zy * scale).g * w.x
       + texture2D(tex, p.xz * scale).g * w.y
       + texture2D(tex, p.xy * scale).g * w.z;
}
// Triplanar normal map, whiteout blend (Ben Golus), returns a world-space normal.
vec3 lsTriNormal(sampler2D tex, vec3 p, vec3 n, vec3 w, float scale) {
  vec3 tx = lsUnpackN(texture2D(tex, p.zy * scale).rgb);
  vec3 ty = lsUnpackN(texture2D(tex, p.xz * scale).rgb);
  vec3 tz = lsUnpackN(texture2D(tex, p.xy * scale).rgb);
  vec3 s = sign(n);
  tx.x *= s.x; ty.x *= s.y; tz.x *= -s.z;
  tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
  ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
  tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
  return normalize(tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z);
}
vec3 lsTriWeights(vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  return w / (w.x + w.y + w.z);
}
// Planar ground normal for uv = (x, -z): tangent +X, bitangent -Z.
vec3 lsGroundNormal(vec3 t, vec3 n) {
  vec3 tn = lsUnpackN(t);
  return normalize(vec3(1.0, 0.0, 0.0) * tn.x + vec3(0.0, 0.0, -1.0) * tn.y + n * tn.z);
}
`;
