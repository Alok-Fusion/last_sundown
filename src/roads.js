import * as THREE from 'three';

// Dirt roads: smooth curves through hand-placed waypoints, sampled into short segments.
// A coarse grid makes "distance to the nearest road" cheap enough to use in terrain height.
const WAYPOINTS = [
  // Dustwater, Cross Street west end -> Copper Pass (north-west).
  [[-128, 50], [-175, 10], [-215, -70], [-245, -160], [-280, -240], [-311, -270]],
  // Dustwater, Cross Street east end -> over the river -> Hollow Rock (east).
  [[128, 50], [180, 44], [236, 40], [300, 28], [370, 12], [428, 0]],
  // Dustwater, Main Street end -> south, across the south river, into the hills.
  [[0, 128], [-10, 210], [-30, 300], [-55, 400], [-70, 480], [-85, 570], [-60, 640]],
  // Copper Pass -> Redwood Crossing -> Hollow Rock (north loop).
  [[-311, -350], [-200, -420], [-60, -460], [80, -420], [190, -360], [260, -330], [350, -200], [420, -60], [440, -36]],
  // Dustwater west -> Mesa Wells (south-west).
  [[-128, 50], [-200, 110], [-280, 175], [-355, 225], [-405, 255]],
  // Mesa Wells -> Copper Pass (west frontier trail).
  [[-420, 220], [-415, 110], [-395, -20], [-365, -160], [-325, -270]],
];

export const ROADS = WAYPOINTS.map((pts) => {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
  const n = Math.ceil(curve.getLength() / 6);
  return curve.getSpacedPoints(n).map((p) => [p.x, p.z]);
});

const CELL = 40;
const grid = new Map();
const segs = [];
for (const road of ROADS) {
  for (let i = 0; i < road.length - 1; i++) {
    const [ax, az] = road[i];
    const [bx, bz] = road[i + 1];
    const idx = segs.length;
    segs.push([ax, az, bx, bz]);
    const minX = Math.floor((Math.min(ax, bx) - 12) / CELL);
    const maxX = Math.floor((Math.max(ax, bx) + 12) / CELL);
    const minZ = Math.floor((Math.min(az, bz) - 12) / CELL);
    const maxZ = Math.floor((Math.max(az, bz) + 12) / CELL);
    for (let gx = minX; gx <= maxX; gx++) {
      for (let gz = minZ; gz <= maxZ; gz++) {
        const key = gx * 10007 + gz;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(idx);
      }
    }
  }
}

// Distance (m) to the nearest road centreline; Infinity if none within ~12 m of the cell.
export function roadDist(x, z) {
  const list = grid.get(Math.floor(x / CELL) * 10007 + Math.floor(z / CELL));
  if (!list) return Infinity;
  let best = Infinity;
  for (const i of list) {
    const [ax, az, bx, bz] = segs[i];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (d < best) best = d;
  }
  return best;
}

// Bridges are filled in once the world knows where roads meet rivers.
export const BRIDGES = [];

// Deck height if (x, z) is on a bridge, else -Infinity.
export function bridgeHeight(x, z) {
  for (const b of BRIDGES) {
    const lx = x - b.x;
    const lz = z - b.z;
    const along = lx * b.dx + lz * b.dz;
    const across = -lx * b.dz + lz * b.dx;
    if (Math.abs(along) < b.half && Math.abs(across) < 2.8) return b.y;
  }
  return -Infinity;
}
