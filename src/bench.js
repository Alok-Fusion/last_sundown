// Dev-only benchmark: open the game with ?bench=1. It lets the real game loop run, flies to
// set spots and records real frame intervals and CPU time per frame, then posts a JSON report
// to the dev server (.shots/bench.json). Compare frame time with CPU time: if frames are much
// slower than the CPU work, the GPU is the bottleneck.
export async function runBench(L) {
  try {
    return await runBenchInner(L);
  } catch (err) {
    await fetch('/__bench', { method: 'POST', body: JSON.stringify({ error: String((err && err.stack) || err) }, null, 2) });
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function sample(L, frames = 150) {
  return new Promise((resolve) => {
    const gaps = [];
    const cpu = [];
    let last = performance.now();
    const step = () => {
      const now = performance.now();
      gaps.push(now - last);
      cpu.push(L.perf.cpu);
      last = now;
      if (gaps.length < frames) requestAnimationFrame(step);
      else {
        gaps.shift();
        const sorted = [...gaps].sort((a, b) => a - b);
        const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
        resolve({
          fps: +(1000 / avg).toFixed(1),
          avgMs: +avg.toFixed(1),
          p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
          cpuMs: +(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(1),
          calls: L.renderer.info.render.calls,
          mem: {
            geo: L.renderer.info.memory.geometries,
            tex: L.renderer.info.memory.textures,
          },
          heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
        });
      }
    };
    requestAnimationFrame(step);
  });
}

async function runBenchInner(L) {
  const T = await import('./terrain.js');
  const gl = L.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const setWeather = (n) => {
    L.weather.set(n);
    Object.assign(L.weather.cur, L.weather.target);
  };
  const report = { gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '?', quality: L.quality, size: [innerWidth, innerHeight, devicePixelRatio, L.renderer.getPixelRatio()], spots: {} };
  document.getElementById('overlay').click();
  let edge = [300, 300];
  for (let i = 0; i < 8000; i++) {
    const x = (Math.random() - 0.5) * 1000;
    const z = (Math.random() - 0.5) * 1000;
    if (T.forestMask(x, z) < 0.05 && T.forestMask(x + 45, z) > 0.6 && T.riverDist(x, z) > 30 && T.mesaMask(x, z) < 0.01) {
      edge = [x, z];
      break;
    }
  }
  const spots = [
    ['dustwater', () => { L.player.pos.set(2, 0, 30); L.cam.yaw = 0; L.cam.pitch = 0.06; }],
    ['crossStreet', () => { L.player.pos.set(-60, 0, 50); L.cam.yaw = -Math.PI / 2; L.cam.pitch = 0.06; }],
    ['copperPass', () => { L.player.pos.set(-311, 0, -270); L.cam.yaw = 0; L.cam.pitch = 0.06; }],
    ['hollowRock', () => { L.player.pos.set(392, 0, 0); L.cam.yaw = -Math.PI / 2; L.cam.pitch = 0.06; }],
    ['forest', () => { L.player.pos.set(edge[0], 0, edge[1]); L.cam.yaw = -Math.PI / 2 + 0.25; L.cam.pitch = 0.06; }],
    ['river', () => { L.player.pos.set(T.arroyoCenter(-60) - 14, 0, -60); L.cam.yaw = -Math.PI / 2 + 0.3; L.cam.pitch = 0.15; }],
    ['mesas', () => { L.player.pos.set(-200, 0, -300); L.cam.yaw = 2.4; L.cam.pitch = 0.05; }],
  ];
  L.cam.zoom = 1.4;
  L.setRatio(1);
  for (const w of ['clear', 'storm']) {
    setWeather(w);
    for (const [name, place] of spots) {
      if (w === 'storm' && name !== 'dustwater' && name !== 'forest') continue;
      place();
      await wait(1200);
      report.spots[`${name}-${w}`] = await sample(L);
    }
  }
  setWeather('clear');
  // What does each feature cost in town?
  const prof = {};
  spots[0][1]();
  await wait(1000);
  prof.base = await sample(L);
  L.direct = true;
  await wait(400);
  prof.noPost = await sample(L);
  L.direct = false;
  L.sun().castShadow = false;
  await wait(800);
  prof.noShadows = await sample(L);
  L.sun().castShadow = true;
  L.setRatio(0.6);
  await wait(600);
  prof.lowRes = await sample(L);
  L.setRatio(1);
  report.townProfile = prof;
  await fetch('/__bench', { method: 'POST', body: JSON.stringify(report, null, 2) });
  document.title = 'BENCH DONE';
  return report;
}
