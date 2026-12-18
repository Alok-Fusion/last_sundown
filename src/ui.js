import { heightAt, mesaMask, forestMask, riverDist, townDist, SETTLEMENTS } from './terrain.js';
import { ROADS, BRIDGES } from './roads.js';
import { WEAPONS } from './combat.js';
import { SHOPS } from './shop.js';

const $ = (id) => document.getElementById(id);
const SPAN = 1500; // metres shown edge to edge
const RES = 420; // map texture size

// Parchment world map (M) and the info panel (i).
export class UI {
  constructor(game) {
    this.g = game; // getters supplied by main
    this.mapOpen = false;
    this.infoOpen = false;
    this.base = null;
    $('infoBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleInfo();
    });
    $('info').addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (t?.dataset.act === 'autoaim') {
        this.g.toggleAutoAim();
        this.renderInfo();
      }
      if (t?.dataset.act === 'close') this.toggleInfo(false);
    });
  }

  get open() {
    return this.mapOpen || this.infoOpen;
  }

  toggleMap(v = !this.mapOpen) {
    this.mapOpen = v;
    if (v) this.infoOpen = false;
    $('info').classList.toggle('show', this.infoOpen);
    $('mapWrap').classList.toggle('show', v);
    if (v) {
      if (!this.base) this.buildBase();
      this.drawMap();
    }
  }

  toggleInfo(v = !this.infoOpen) {
    this.infoOpen = v;
    if (v) this.mapOpen = false;
    $('mapWrap').classList.toggle('show', this.mapOpen);
    $('info').classList.toggle('show', v);
    if (v) this.renderInfo();
  }

  // ---- map
  toPx(x, z) {
    return [((x + SPAN / 2) / SPAN) * RES, ((z + SPAN / 2) / SPAN) * RES];
  }

  buildBase() {
    const c = document.createElement('canvas');
    c.width = c.height = RES;
    const g = c.getContext('2d');
    const img = g.createImageData(RES, RES);
    const step = SPAN / RES;
    const H = new Float32Array((RES + 1) * (RES + 1));
    for (let j = 0; j <= RES; j++) for (let i = 0; i <= RES; i++) H[j * (RES + 1) + i] = heightAt(-SPAN / 2 + i * step, -SPAN / 2 + j * step);
    for (let j = 0; j < RES; j++) {
      for (let i = 0; i < RES; i++) {
        const x = -SPAN / 2 + i * step;
        const z = -SPAN / 2 + j * step;
        const h = H[j * (RES + 1) + i];
        const hx = H[j * (RES + 1) + i + 1] - h;
        const hz = H[(j + 1) * (RES + 1) + i] - h;
        const shade = Math.max(0.55, Math.min(1.25, 1 - (hx + hz) * 0.06)); // light from the north-west
        // Parchment base.
        let r = 222, gg = 200, b = 160;
        const mesa = mesaMask(x, z);
        if (mesa > 0.3 || h > 40) [r, gg, b] = [196, 140, 104];
        if (forestMask(x, z) > 0.35) [r, gg, b] = [150, 160, 110];
        const rd = riverDist(x, z);
        if (rd < 10) [r, gg, b] = [96, 128, 150];
        else if (rd < 30) [r, gg, b] = [184, 186, 140];
        if (townDist(x, z) < 1) [r, gg, b] = [205, 182, 140];
        // Contour lines every 15 m.
        const contour = Math.abs(((h % 15) + 15) % 15 - 7.5) > 7.0 ? 0.82 : 1;
        const k = (i + j * RES) * 4;
        img.data[k] = r * shade * contour;
        img.data[k + 1] = gg * shade * contour;
        img.data[k + 2] = b * shade * contour;
        img.data[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    // Dirt roads, then bridges.
    g.strokeStyle = 'rgba(120,84,52,0.85)';
    g.lineWidth = 2.2;
    g.setLineDash([5, 3]);
    for (const road of ROADS) {
      g.beginPath();
      road.forEach(([x, z], i) => {
        const [px, pz] = this.toPx(x, z);
        if (i) g.lineTo(px, pz);
        else g.moveTo(px, pz);
      });
      g.stroke();
    }
    g.setLineDash([]);
    g.strokeStyle = '#3a2414';
    g.lineWidth = 4;
    for (const b of BRIDGES) {
      const [x0, z0] = this.toPx(b.x - b.dx * b.half, b.z - b.dz * b.half);
      const [x1, z1] = this.toPx(b.x + b.dx * b.half, b.z + b.dz * b.half);
      g.beginPath();
      g.moveTo(x0, z0);
      g.lineTo(x1, z1);
      g.stroke();
    }
    // Buildings.
    g.fillStyle = 'rgba(70,45,28,0.9)';
    for (const col of this.g.town().colliders) {
      const [x0, z0] = this.toPx(col.minX, col.minZ);
      const [x1, z1] = this.toPx(col.maxX, col.maxZ);
      g.fillRect(x0, z0, Math.max(1, x1 - x0), Math.max(1, z1 - z0));
    }
    this.base = c;
  }

  drawMap() {
    const cv = $('map');
    const size = Math.min(window.innerWidth, window.innerHeight) * 0.84;
    cv.width = cv.height = Math.round(size * devicePixelRatio);
    cv.style.width = cv.style.height = `${size}px`;
    const g = cv.getContext('2d');
    const s = cv.width / RES;
    g.drawImage(this.base, 0, 0, cv.width, cv.height);
    const P = (v) => this.toPx(v.x, v.z).map((n) => n * s);
    const label = (text, x, y, color = '#3a2414', size2 = 12) => {
      g.font = `${size2 * devicePixelRatio}px Georgia, serif`;
      g.fillStyle = 'rgba(240,226,196,0.85)';
      const w = g.measureText(text).width;
      g.fillRect(x - w / 2 - 3, y - 13 * devicePixelRatio, w + 6, 16 * devicePixelRatio);
      g.fillStyle = color;
      g.textAlign = 'center';
      g.fillText(text, x, y);
    };
    // Shops.
    const town = this.g.town();
    for (const name of Object.keys(SHOPS)) {
      const f = town.fronts[name];
      if (!f) continue;
      const [x, y] = P(f);
      g.fillStyle = '#6a3a1a';
      g.beginPath();
      g.arc(x, y, 3 * devicePixelRatio, 0, 7);
      g.fill();
    }
    label('DUSTWATER', ...P({ x: 0, z: -150 }), '#3a2414', 13);
    for (const st of SETTLEMENTS) label(st.name.toUpperCase(), ...P({ x: st.x, z: st.z - 60 }), '#3a2414', 12);
    // Quest-givers with something to say.
    for (const p of Object.values(this.g.quests().people)) {
      if (!p.badge.visible) continue;
      const [x, y] = P(p.pos);
      label('!', x, y - 4, '#a86a10', 14);
    }
    // Bounty search area.
    const m = this.g.missions();
    if (m.state === 'hunt' && m.searchMarker) {
      const [x, y] = P(m.searchMarker);
      g.strokeStyle = 'rgba(150,30,20,0.85)';
      g.lineWidth = 2 * devicePixelRatio;
      g.beginPath();
      g.arc(x, y, (60 / SPAN) * RES * s, 0, 7);
      g.stroke();
      label(`Bounty: ${m.bounty.short}`, x, y - (60 / SPAN) * RES * s - 6, '#7a1a10');
    }
    // Quest objective.
    const qm = this.g.quests().marker();
    if (qm) {
      const [x, y] = P(qm.pos);
      g.fillStyle = '#c08a20';
      g.save();
      g.translate(x, y);
      g.rotate(Math.PI / 4);
      g.fillRect(-6 * devicePixelRatio, -6 * devicePixelRatio, 12 * devicePixelRatio, 12 * devicePixelRatio);
      g.restore();
      label(qm.label, x, y - 12 * devicePixelRatio, '#6a4a10');
    }
    // Deputies & law radar.
    const law = this.g.law();
    for (const l of law.lawmen) {
      if (!l.alive || l.leaving) continue;
      const [x, y] = P(l.pos);
      if (law.stars > 0 && (!l.station || l.state === 'combat')) {
        g.fillStyle = 'rgba(180,35,20,0.09)';
        g.strokeStyle = 'rgba(180,35,20,0.4)';
        g.lineWidth = 1.5 * devicePixelRatio;
        g.beginPath();
        g.arc(x, y, (110 / SPAN) * RES * s, 0, 7);
        g.fill();
        g.stroke();
      }
      g.fillStyle = '#b02010';
      g.beginPath();
      g.arc(x, y, 3.5 * devicePixelRatio, 0, 7);
      g.fill();
    }
    // Horse and player.
    const [hx, hy] = P(this.g.horsePos());
    g.fillStyle = '#5a3a20';
    g.beginPath();
    g.arc(hx, hy, 4 * devicePixelRatio, 0, 7);
    g.fill();
    label('Horse', hx, hy - 8 * devicePixelRatio, '#5a3a20', 11);
    const me = this.g.playerPos();
    const [px, py] = P(me);
    const yaw = this.g.playerYaw();
    g.save();
    g.translate(px, py);
    g.rotate(-yaw + Math.PI);
    g.fillStyle = '#1a1a1a';
    g.beginPath();
    g.moveTo(0, -10 * devicePixelRatio);
    g.lineTo(6 * devicePixelRatio, 7 * devicePixelRatio);
    g.lineTo(0, 3 * devicePixelRatio);
    g.lineTo(-6 * devicePixelRatio, 7 * devicePixelRatio);
    g.closePath();
    g.fill();
    g.restore();
    // Compass.
    g.fillStyle = '#3a2414';
    g.font = `bold ${16 * devicePixelRatio}px Georgia, serif`;
    g.textAlign = 'center';
    g.fillText('N', cv.width - 26 * devicePixelRatio, 28 * devicePixelRatio);
    g.fillText('↑', cv.width - 26 * devicePixelRatio, 46 * devicePixelRatio);
  }

  // ---- info panel
  renderInfo() {
    const q = this.g.quests();
    const m = this.g.missions();
    const law = this.g.law();
    const st = this.g.state();
    const combat = this.g.combat();
    const story = q.list().filter((x) => x.story);
    const side = q.list().filter((x) => !x.story);
    const row = (x) =>
      `<li class="${x.done ? 'done' : x.active ? 'active' : x.locked ? 'locked' : ''}">${x.done ? '✓' : x.active ? '▸' : x.locked ? '·' : '!'} ${x.title.replace(/^(Chapter \d|Side) · /, '')} <span>${x.done ? 'done' : x.active ? 'in progress' : x.locked ? 'locked' : `ask ${x.giver}`}</span></li>`;
    const weapons = ['revolver', 'rifle', 'shotgun', 'sharps']
      .filter((w) => w !== 'sharps' || st.owned.includes('w_sharps'))
      .map((w) => `<li class="${combat.weapon === w ? 'active' : ''}"><kbd>${['revolver', 'rifle', 'shotgun', 'sharps'].indexOf(w) + 1}</kbd> ${WEAPONS[w].name} <span>${combat.ammoBy[w]}/${WEAPONS[w].mag}</span></li>`)
      .join('');
    const upgrades = Object.values(SHOPS)
      .flatMap((s) => s.items)
      .filter((it) => !it.kind && st.owned.includes(it.id))
      .map((it) => it.name);
    $('info').innerHTML = `
      <div class="head"><h2>Journal</h2><span data-act="close">✕</span></div>
      <div class="cols">
        <div>
          <h3>Story</h3><ul>${story.map(row).join('')}</ul>
          <h3>Odd jobs</h3><ul>${side.map(row).join('')}</ul>
          <h3>Bounty board</h3><p>${m.state === 'idle' ? 'No bounty taken. The board is outside the Sheriff’s office.' : `Hunting <b>${m.bounty?.name || ''}</b>`}<br>${m.claimed} bounties claimed · <b>$${m.money}</b></p>
          <h3>The law</h3><p>${law.stars || law.bounty ? `${'★'.repeat(law.stars)}${'☆'.repeat(3 - law.stars)} · $${law.bounty} on your head. Pay at the Sheriff, or <kbd>B</kbd> to bribe a nearby deputy ($${law.bribeCost()}).` : 'Your name is clean.'}</p>
        </div>
        <div>
          <h3>Arsenal</h3><ul>${weapons}</ul>
          <h3>Upgrades</h3><p>${upgrades.length ? upgrades.join(' · ') : 'None yet. Visit the Gunsmith, Doctor and Livery Stable.'}</p>
          <h3>Settings</h3><p><span class="toggle" data-act="autoaim">Auto-aim: <b>${st.autoAim ? 'ON' : 'OFF'}</b></span> <span class="dim">(click or <kbd>T</kbd>)</span></p>
          <h3>Controls</h3>
          <p class="keys">
            <kbd>WASD</kbd> move · <kbd>Shift</kbd> run / gallop · <kbd>C</kbd> pace · <kbd>E</kbd> talk / interact / mount · <kbd>H</kbd> whistle<br>
            <kbd>RMB</kbd>/<kbd>F</kbd> aim · <kbd>Click</kbd> shoot · <kbd>R</kbd> reload · <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd><kbd>4</kbd> weapons · hold <kbd>Q</kbd> Steady Hand<br>
            <kbd>M</kbd> map · <kbd>I</kbd> journal · <kbd>B</kbd> bribe · <kbd>T</kbd> auto-aim · <kbd>K</kbd> weather · <kbd>[ ]</kbd> time
          </p>
        </div>
      </div>`;
  }

  update() {
    if (this.mapOpen) this.drawMap();
  }
}
