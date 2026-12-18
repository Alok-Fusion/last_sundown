// Upgrades sold in Dustwater's shops, and the shop window UI.
const $ = (id) => document.getElementById(id);

export const LOOKS = {
  look_default: { coat: 0x4a3324, shirt: 0x8a7a62, hat: 0x2b241f, bandana: 0x7a1f1a },
  look_black: { coat: 0x1c1a19, shirt: 0x8a8a88, hat: 0x121010, bandana: 0x2a2a2a },
  look_cavalry: { coat: 0x2a3550, shirt: 0xb8a878, hat: 0x3a3328, bandana: 0xb09040 },
  look_tan: { coat: 0x8a6a44, shirt: 0x6a7a6a, hat: 0x5a4632, bandana: 0x6a1a14 },
  look_gambler: { coat: 0x3a1418, shirt: 0xd8d0c0, hat: 0x161212, bandana: 0x1a1a1a, longCoat: false },
};
export const COATS = { coat_bay: 0x4a2412, coat_black: 0x1a1412, coat_grey: 0x8a8680, coat_palomino: 0xb08840, coat_chestnut: 0x6a2e14 };

export const SHOPS = {
  GUNSMITH: {
    title: 'Gunsmith',
    line: '“Good iron keeps a man breathing.”',
    items: [
      { id: 'w_rifle', name: 'Lever-Action Rifle', desc: '10 rounds, long range, zoom (key 2)', price: 250, kind: 'weapon' },
      { id: 'w_shotgun', name: 'Double-Barrel Shotgun', desc: '2 shells, 9 pellets, brutal up close (key 3)', price: 200, kind: 'weapon' },
      { id: 'barrel', name: 'Rifled Barrels', desc: '40% tighter grouping on every gun', price: 120 },
      { id: 'loader', name: 'Speed Loader', desc: 'Reload about 45% faster', price: 90 },
      { id: 'rounds', name: 'Heavy Rounds', desc: 'Every gun hits 40% harder', price: 150 },
      { id: 'focus', name: 'Marksman Focus', desc: 'Steady Hand lasts 40% longer', price: 130 },
      { id: 'ammo_box', name: 'Cartridge & Oil', desc: 'Refill all weapons & Steady Hand', price: 15, repeatable: true },
    ],
  },
  DOCTOR: {
    title: 'Doctor',
    line: '“Sit still. This will sting.”',
    items: [
      { id: 'tonic', name: 'Iron Tonic', desc: 'Max health 100 → 130', price: 100 },
      { id: 'salve', name: 'Field Salve', desc: 'Start healing sooner, twice as fast', price: 80 },
      { id: 'bandage', name: 'Rest & Bandages', desc: 'Restore full health immediately', price: 15, repeatable: true },
    ],
  },
  'LIVERY STABLE': {
    title: 'Livery Stable',
    line: '“Treat her right and she’ll outrun the wind.”',
    items: [
      { id: 'bloodline', name: 'Mustang Training', desc: 'Gallop stamina lasts 50% longer', price: 140 },
      { id: 'shoes', name: 'Racing Shoes', desc: 'Gallop top speed 13 → 15 m/s', price: 160 },
      { id: 'oats', name: 'Oats & Brush', desc: 'Restore horse stamina & catch breath', price: 15, repeatable: true },
      { id: 'coat_black', name: 'Black Stallion', desc: 'Change your horse’s coat', price: 60, kind: 'coat' },
      { id: 'coat_grey', name: 'Dapple Grey', desc: 'Change your horse’s coat', price: 60, kind: 'coat' },
      { id: 'coat_palomino', name: 'Palomino', desc: 'Change your horse’s coat', price: 80, kind: 'coat' },
      { id: 'coat_chestnut', name: 'Chestnut', desc: 'Change your horse’s coat', price: 50, kind: 'coat' },
      { id: 'coat_bay', name: 'Bay (your first horse)', desc: 'Change your horse’s coat', price: 0, kind: 'coat' },
    ],
  },
  TAILOR: {
    title: 'Tailor',
    line: '“A man is judged by his coat before his gun.”',
    items: [
      { id: 'look_black', name: 'Undertaker Black', desc: 'Black duster, grey shirt', price: 40, kind: 'look' },
      { id: 'look_cavalry', name: 'Cavalry Blue', desc: 'Blue coat, gold bandana', price: 55, kind: 'look' },
      { id: 'look_tan', name: 'Trail Tan', desc: 'Light canvas duster', price: 35, kind: 'look' },
      { id: 'look_gambler', name: 'Riverboat Gambler', desc: 'Short claret coat, white shirt', price: 70, kind: 'look' },
      { id: 'look_default', name: 'Weathered Brown', desc: 'Your old trail clothes', price: 0, kind: 'look' },
    ],
  },
};

// Opens a shop window; buy(item) / equip(item) callbacks handle the effects.
export class Shop {
  constructor({ getState, buy, equip, audio }) {
    this.getState = getState;
    this.buyFn = buy;
    this.equipFn = equip;
    this.audio = audio;
    this.open = null;
    $('shop').addEventListener('click', (e) => {
      const row = e.target.closest('[data-i]');
      if (row) this.choose(Number(row.dataset.i));
    });
  }

  show(name) {
    this.open = name;
    this.render();
    $('shop').classList.add('show');
    this.audio.play('leather', 0.4);
  }

  close() {
    this.open = null;
    $('shop').classList.remove('show');
  }

  owned(item) {
    if (item.repeatable) return false;
    const st = this.getState();
    return item.price === 0 || st.owned.includes(item.id);
  }

  equipped(item) {
    const st = this.getState();
    return (item.kind === 'look' && st.look === item.id) || (item.kind === 'coat' && st.coat === item.id) || (item.kind === 'weapon' && st.weapon === item.id.slice(2));
  }

  render() {
    const shop = SHOPS[this.open];
    const st = this.getState();
    const rows = shop.items
      .map((it, i) => {
        const own = this.owned(it);
        const eq = this.equipped(it);
        let tag = `$${it.price}`;
        if (eq) tag = 'Equipped';
        else if (own && it.kind) tag = 'Owned · equip';
        else if (own) tag = 'Owned';
        const cls = eq || (own && !it.kind) ? 'own' : st.money < it.price ? 'poor' : '';
        return `<div class="item ${cls}" data-i="${i}"><kbd>${i + 1}</kbd><div class="txt"><b>${it.name}</b><span>${it.desc}</span></div><div class="price">${tag}</div></div>`;
      })
      .join('');
    $('shop').innerHTML = `<h2>${shop.title}</h2><div class="line">${shop.line}</div>${rows}<div class="foot">Your purse: <b>$${st.money}</b> &nbsp;·&nbsp; <kbd>1</kbd>–<kbd>${shop.items.length}</kbd> buy / equip &nbsp; <kbd>X</kbd> leave</div>`;
  }

  // Returns a message for the toast.
  choose(i) {
    if (!this.open) return null;
    const it = SHOPS[this.open].items[i];
    if (!it) return null;
    const st = this.getState();
    let msg;
    if (this.owned(it)) {
      if (it.kind && !this.equipped(it)) {
        this.equipFn(it);
        msg = `${it.name} equipped.`;
      } else msg = `You already own the ${it.name}.`;
    } else if (st.money < it.price) {
      msg = `Not enough money for the ${it.name} ($${it.price}).`;
      this.audio.play('cloth', 0.3);
    } else {
      this.buyFn(it);
      if (it.kind) this.equipFn(it);
      msg = `Bought: <b>${it.name}</b> for $${it.price}.`;
      this.audio.play('leather', 0.6);
    }
    this.render();
    return msg;
  }
}
