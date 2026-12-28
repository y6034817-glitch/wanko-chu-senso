// 戦闘画面のCanvas描画と演出
import { spriteCanvas, imageOf } from './sprite.js';
import { paintStatic, paintMoving, drawCastle, GROUND } from './scenery.js';

const ATTR_COLOR = { red: '#ff4d4d', blue: '#3b9cff', yellow: '#ffd000', green: '#38d65a', none: '#ffffff' };
const MAX_FX = 120;

export function createArena(canvas, { content, background, seed, mySide, reduceFx }) {
  const g = canvas.getContext('2d');
  const defs = new Map([...content.enemies.map(e => [`0:${e.id}`, e]), ...content.characters.map(c => [`1:${c.id}`, c])]);
  const shown = new Map();   // uid -> 表示位置など
  let fx = [], banner = null, shake = [0, 0], W = 0, H = 0, bgCache = null, last = performance.now();

  const flip = side => mySide === 0 ? 1 - side : side;          // 画面上の陣営(1=右の自分)
  const vx = x => (mySide === 0 ? 100 - x : x);
  const px = x => W * 0.07 + (vx(x) / 100) * W * 0.86;
  const size = () => Math.max(26, Math.min(64, W * 0.86 * 0.085));
  const groundY = () => H * (GROUND + 0.04);
  const bg = background || { sky: ['#8fd0ff', '#eef9ff'], ground: '#7bbf5a', deco: 'mountain' };

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || (w === W && h === H)) return;
    W = w; H = h;
    canvas.width = w * dpr; canvas.height = h * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    bgCache = drawBackground(dpr);
  }

  function drawBackground(dpr) {
    const c = document.createElement('canvas');
    c.width = W * dpr; c.height = H * dpr;
    const b = c.getContext('2d');
    b.scale(dpr, dpr);
    paintStatic(b, W, H, bg, seed);
    return c;
  }

  const push = f => { if (!reduceFx && fx.length < MAX_FX) fx.push({ t: 0, ...f }); };

  function addEvents(events) {
    for (const ev of events) {
      if (ev.e === 'boss') banner = { text: `ボス出現! ${ev.name}`, t: 2.5 };
      if (ev.e === 'hit') {
        const u = shown.get(ev.uid);
        const x = px(ev.x), y = groundY() - size() / 2;
        push({ kind: ev.type, x, y, color: ATTR_COLOR[ev.attr], life: 0.35 });
        push({ kind: 'text', x, y: y - size() / 2, text: String(ev.dmg), color: ev.weak ? '#ffd000' : '#fff', life: 0.7 });
        if (u) u.hurt = 0.2;
      }
      if (ev.e === 'die') {
        push({ kind: 'soul', x: px(ev.x), y: groundY() - size() / 2, life: 1.1 });
        // 自分が得たちゅ～～るだけ表示
        if (ev.gain > 0 && flip(ev.side) === 0) push({ kind: 'text', x: px(ev.x), y: groundY() - size() * 1.6, text: `+${ev.gain}`, color: '#8ce99a', life: 0.9 });
      }
      if (ev.e === 'castle') {
        const s = flip(ev.side);
        shake[s] = reduceFx ? 0 : 1;
        push({ kind: 'text', x: s ? W * 0.93 : W * 0.07, y: groundY() - size() * 2, text: String(ev.dmg), color: '#ff6b6b', life: 0.8 });
      }
    }
  }

  function draw(state) {
    resize();
    if (!bgCache) return;
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    g.imageSmoothingEnabled = false;
    g.drawImage(bgCache, 0, 0, W, H);
    const time = now / 1000;
    if (!reduceFx) paintMoving(g, W, H, bg, seed, time);
    shake = shake.map(v => Math.max(0, v - dt * 3));
    drawCastle(g, W * 0.065, groundY(), size() * 1.35, false, shake[0], reduceFx ? 0 : time);
    drawCastle(g, W * 0.935, groundY(), size() * 1.35, true, shake[1], reduceFx ? 0 : time);

    const alive = new Set();
    const s = size();
    for (const u of state.units) {
      alive.add(u.uid);
      let v = shown.get(u.uid);
      if (!v) shown.set(u.uid, v = { x: u.x, born: 0, hurt: 0 });
      v.x += (u.x - v.x) * Math.min(1, dt * 14);
      v.born += dt; v.hurt = Math.max(0, v.hurt - dt);
      const side = flip(u.side);
      const def = defs.get(`${u.side === 1 || state.pvp ? 1 : 0}:${u.id}`);
      const phase = u.atk ? u.atkT / 12 : 0;
      const lunge = u.atk ? Math.sin(phase * Math.PI) * s * 0.3 * (side ? -1 : 1) : 0;
      const bob = u.moving && !reduceFx ? Math.abs(Math.sin(now / 110 + u.uid)) * s * 0.12 : 0;
      const jump = v.born < 0.4 && !reduceFx ? Math.sin(v.born / 0.4 * Math.PI) * s * 0.6 : 0;
      const us = s * (u.scale || 1);              // ボスは大きく描く
      const x = px(v.x) + lunge, y = groundY() + (u.uid % 4) * 5 - us - bob - jump;
      g.save();
      g.translate(x, y + us / 2);
      if (side === 0) g.scale(-1, 1);               // 元画像は左向き
      if (v.hurt > 0) g.rotate(v.hurt * 1.6);
      if (u.evolved) { g.shadowColor = '#ffd000'; g.shadowBlur = reduceFx || state.units.length > 30 ? 0 : 10; }
      g.drawImage(spriteCanvas(imageOf(def, u.atk || 'base', u.evolved)), -us / 2, -us / 2, us, us);
      g.restore();
      // 影と、敵味方を示す足元の輪
      g.fillStyle = '#00000030';
      g.beginPath(); g.ellipse(x, groundY() + (u.uid % 4) * 5 + 2, us * 0.38, us * 0.09, 0, 0, 7); g.fill();
      g.fillStyle = side ? '#1971c2aa' : '#c92a2aaa';
      g.fillRect(x - us / 5, groundY() + (u.uid % 4) * 5 + 2, us * 0.4, 3);
      if (u.scale) {                              // ボスのHPゲージ(画面外にはみ出さない)
        const w = us, bx = Math.max(4, Math.min(W - w - 4, x - w / 2)), by = Math.max(4, y - 10);
        g.fillStyle = '#000a'; g.fillRect(bx, by, w, 7);
        g.fillStyle = '#ff3b3b'; g.fillRect(bx + 1, by + 1, (w - 2) * u.hpRate, 5);
      }
    }
    for (const id of shown.keys()) if (!alive.has(id)) shown.delete(id);

    fx = fx.filter(f => (f.t += dt) < f.life);
    for (const f of fx) {
      const p = f.t / f.life;
      g.globalAlpha = 1 - p;
      g.strokeStyle = g.fillStyle = f.color || '#fff';
      g.lineWidth = 3;
      if (f.kind === 'text') { g.font = 'bold 15px sans-serif'; g.textAlign = 'center'; g.lineWidth = 3; g.strokeStyle = '#000a'; g.strokeText(f.text, f.x, f.y - p * 22); g.fillText(f.text, f.x, f.y - p * 22); }
      else if (f.kind === 'bite') for (const d of [-1, 1]) { g.beginPath(); for (let i = 0; i < 5; i++) g.lineTo(f.x - 14 + i * 7, f.y + d * (14 * (1 - p)) + (i % 2 ? d * -7 : 0)); g.stroke(); }
      else if (f.kind === 'physical') for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.beginPath(); g.moveTo(f.x + Math.cos(a) * 8, f.y + Math.sin(a) * 8); g.lineTo(f.x + Math.cos(a) * (14 + p * 18), f.y + Math.sin(a) * (14 + p * 18)); g.stroke(); }
      else if (f.kind === 'magic') { g.beginPath(); g.arc(f.x, f.y, 6 + p * 24, 0, 7); g.stroke(); for (let i = 0; i < 5; i++) g.fillRect(f.x + Math.cos(i * 1.26 + p * 5) * 20, f.y + Math.sin(i * 1.26 + p * 5) * 20, 4, 4); }
      else if (f.kind === 'soul') { const y = f.y - p * H * 0.35, x = f.x + Math.sin(p * 9) * 6; g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, s * 0.2, 0, 7); g.fill(); g.fillRect(x - 3, y + s * 0.15, 6, s * 0.2); g.fillStyle = '#333'; g.fillRect(x - 4, y - 2, 2, 3); g.fillRect(x + 2, y - 2, 2, 3); }
      g.globalAlpha = 1;
    }
    if (banner && (banner.t -= dt) > 0) {
      g.font = `bold ${Math.min(24, W * 0.055)}px sans-serif`; g.textAlign = 'center';
      g.fillStyle = '#7a0b0bdd'; g.fillRect(0, H * 0.12, W, 38);
      g.fillStyle = '#ffe066'; g.fillText(banner.text, W / 2, H * 0.12 + 27);
    }
  }
  return { draw, addEvents };
}
