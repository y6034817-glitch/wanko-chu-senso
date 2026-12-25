// ガチャ演出「わんこ福引き」: 回す → 玉が出る → 割れる → わんこ登場 → 結果一覧
import { spriteCanvas, imageOf } from './sprite.js';

const RANK = ['C', 'R', 'SR', 'UR'];
const COLORS = ['#dee2e6', '#4dabf7', '#ffd43b', '#ff6bcb'];
const RAINBOW = ['#ff6b6b', '#ffa94d', '#ffe066', '#69db7c', '#4dabf7', '#9775fa', '#f783ac'];

export function playGacha({ results, charOf, root, onDone }) {
  const canvas = document.createElement('canvas');
  const action = document.createElement('button'), skip = document.createElement('button');
  const box = document.createElement('div');
  box.className = 'gfx';
  action.className = 'gfx-action'; skip.className = 'gfx-skip'; skip.textContent = 'スキップ ≫';
  box.append(canvas, skip, action);
  root.replaceChildren(box);
  const g = canvas.getContext('2d');

  const rankOf = r => (r.kind === 'char' ? RANK.indexOf(r.rarity) : 0);
  const best = Math.max(...results.map(rankOf));
  let phase = 'ready', since = performance.now(), index = 0, parts = [], W = 0, H = 0, flash = 0, step = 0;

  const go = p => {
    phase = p; since = performance.now(); step = 0;
    action.hidden = !(p === 'ready' || p === 'ball' || p === 'reveal');
    action.textContent = p === 'ready' ? 'ハンドルを回す!' : p === 'ball' ? 'タップで開ける' : index < results.length - 1 ? 'つぎへ' : '結果を見る';
  };
  const finish = () => { box.remove(); onDone(); };
  const advance = () => {
    const t = (performance.now() - since) / 1000;
    if (phase === 'ready') go('spin');
    else if (phase === 'ball' && t > 0.5) { go('reveal'); flash = 1; burst(rankOf(results[index])); }
    else if (phase === 'reveal' && t > 0.35) { if (++index >= results.length) finish(); else go('ball'); }
  };
  action.onclick = advance; canvas.onclick = advance; skip.onclick = finish;

  function burst(rank) {
    const n = [40, 70, 130, 220][rank];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 7, v = 80 + Math.random() * (220 + rank * 120);
      parts.push({ x: W / 2, y: H * 0.42, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, life: 1 + Math.random() * 1.2,
        color: rank === 3 ? RAINBOW[i % 7] : i % 3 ? COLORS[rank] : '#fff', size: 3 + Math.random() * 6, spin: Math.random() * 7 });
    }
  }

  const circle = (x, y, r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, Math.max(0, r), 0, 7); g.fill(); };
  function text(str, x, y, size, fill = '#fff', edge = '#3b0a45') {
    g.font = `900 ${size}px "Hiragino Maru Gothic ProN",system-ui,sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = size * 0.28; g.strokeStyle = edge; g.strokeText(str, x, y, W - 16);
    g.fillStyle = fill; g.fillText(str, x, y, W - 16);
  }
  function rays(x, y, colors, speed, alpha, time) {
    const R = Math.hypot(W, H);
    g.globalAlpha = alpha;
    for (let i = 0; i < 20; i++) {
      const a = time * speed + i * Math.PI / 10;
      g.fillStyle = colors[i % colors.length];
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, R, a, a + Math.PI / 20); g.fill();
    }
    g.globalAlpha = 1;
  }
  function ball(x, y, r, rank, time) {
    const color = rank === 3 ? RAINBOW[Math.floor(time * 10) % 7] : COLORS[rank];
    const halo = g.createRadialGradient(x, y, r * 0.6, x, y, r * 2.4);
    halo.addColorStop(0, color + 'cc'); halo.addColorStop(1, color + '00');
    circle(x, y, r * 2.4, halo);
    circle(x, y, r, color);
    circle(x + r * 0.15, y + r * 0.2, r * 0.75, '#00000018');
    circle(x - r * 0.32, y - r * 0.38, r * 0.26, '#ffffffdd');
    g.fillStyle = '#ffffffaa'; g.beginPath(); g.ellipse(x, y + r * 0.18, r * 0.2, r * 0.17, 0, 0, 7); g.fill();
    for (const [dx, dy] of [[-0.28, -0.04], [-0.1, -0.2], [0.1, -0.2], [0.28, -0.04]]) circle(x + dx * r, y + dy * r + r * 0.06, r * 0.08, '#ffffffaa');
  }
  // 福引き器(八角形のドラム)
  function drum(x, y, r, angle) {
    g.fillStyle = '#8a5a2b';
    for (const d of [-1, 1]) { g.beginPath(); g.moveTo(x + d * r * 0.1, y); g.lineTo(x + d * r * 1.15, y + r * 1.5); g.lineTo(x + d * r * 0.85, y + r * 1.5); g.fill(); }
    g.fillRect(x - r * 1.3, y + r * 1.48, r * 2.6, r * 0.16);
    g.save(); g.translate(x, y); g.rotate(angle);
    const oct = s => { g.beginPath(); for (let i = 0; i < 8; i++) g.lineTo(Math.cos(i * Math.PI / 4 + 0.39) * s, Math.sin(i * Math.PI / 4 + 0.39) * s); g.closePath(); };
    oct(r); g.fillStyle = '#e03131'; g.fill(); g.lineWidth = r * 0.09; g.strokeStyle = '#ffd43b'; g.stroke();
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#c92a2a' : '#f03e3e'; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(i * Math.PI / 4 + 0.39) * r * 0.92, Math.sin(i * Math.PI / 4 + 0.39) * r * 0.92); g.lineTo(Math.cos((i + 1) * Math.PI / 4 + 0.39) * r * 0.92, Math.sin((i + 1) * Math.PI / 4 + 0.39) * r * 0.92); g.fill(); }
    circle(0, 0, r * 0.45, '#fff3bf'); text('福', 0, 2, r * 0.5, '#e03131', '#fff');
    g.strokeStyle = '#ced4da'; g.lineWidth = r * 0.1; g.beginPath(); g.moveTo(0, 0); g.lineTo(r * 1.05, 0); g.stroke(); circle(r * 1.05, 0, r * 0.12, '#495057');
    g.restore();
  }
  const dog = (c, x, y, s, state, evolved, flip) => {
    g.save(); g.translate(x, y); if (flip) g.scale(-1, 1); g.imageSmoothingEnabled = false;
    g.drawImage(spriteCanvas(imageOf(c, state, evolved)), -s / 2, -s / 2, s, s); g.restore();
  };

  let last = performance.now();
  function frame(now) {
    if (!box.isConnected) return;
    const dt = Math.min(0.05, (now - last) / 1000), t = (now - since) / 1000, time = now / 1000;
    last = now;
    if (canvas.clientWidth !== W || canvas.clientHeight !== H) { W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = W; canvas.height = H; }
    const cx = W / 2, cy = H * 0.42, unit = Math.min(W, H * 0.6);

    const bg = g.createRadialGradient(cx, cy, 10, cx, cy, H * 0.8);
    bg.addColorStop(0, '#7b2ff7'); bg.addColorStop(1, '#14052e');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.save();

    if (phase === 'ready' || phase === 'spin') {
      const hot = phase === 'spin' && best === 3 && t > 1;
      rays(cx, cy, hot ? RAINBOW : ['#ffd43b', '#ff6bcb'], 0.25, hot ? 0.45 : 0.14, time);
      if (phase === 'spin' && best >= 2 && t > 0.7) g.translate((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
      for (let i = 0; i < 14; i++) { // 電飾
        circle((i + 0.5) * W / 14, 14, 6, (Math.floor(time * 4) + i) % 2 ? '#ffe066' : '#ff6b6b');
        circle((i + 0.5) * W / 14, H - 14, 6, (Math.floor(time * 4) + i) % 2 ? '#66d9e8' : '#ffe066');
      }
      const angle = phase === 'spin' ? t * t * 7 : Math.sin(time * 2) * 0.12;
      drum(cx, cy, unit * 0.26, angle);
      const mascot = charOf('shiba') || charOf(results.find(r => r.kind === 'char')?.id);
      if (mascot) dog(mascot, cx + unit * 0.37, cy + unit * 0.27 - Math.abs(Math.sin(time * (phase === 'spin' ? 14 : 3))) * 12, unit * 0.22, 'base', false, false);
      text('わんこ福引き', cx, H * 0.12, unit * 0.11, '#ffe066');
      if (phase === 'spin') {
        for (let i = 0; i < 9; i++) { const a = t * 9 + i * 0.7; circle(cx + Math.cos(a) * unit * 0.4, cy + Math.sin(a) * unit * 0.4, 7, COLORS[i % 3]); }
        if (t > 1.7) { go('ball'); flash = 0.7; }
      }
    } else if (phase === 'ball') {
      const r = results[index], rank = rankOf(r);
      // 高レアは途中で色が昇格する
      const shownRank = rank >= 2 ? Math.min(rank, Math.floor(Math.max(0, t - 0.45) / 0.35) + 1) : rank;
      if (shownRank > step && step > 0) { flash = 0.55; burst(0); }
      step = shownRank;
      rays(cx, cy, shownRank === 3 ? RAINBOW : [COLORS[shownRank]], 0.5, 0.1 + shownRank * 0.08, time);
      const drop = Math.min(1, t / 0.45);
      const bounce = drop < 1 ? drop * drop : 1 - Math.abs(Math.sin((t - 0.45) * 9)) * Math.max(0, 0.18 - (t - 0.45) * 0.3);
      const shakeX = t > 0.6 ? Math.sin(time * 34) * (2 + rank * 2) : 0;
      ball(cx + shakeX, -60 + (cy + 60) * bounce, unit * 0.17, shownRank, time);
      text(`${index + 1} / ${results.length}`, cx, H * 0.1, 22);
      if (shownRank >= 2) text(shownRank === 3 ? '超激アツ!!' : 'チャンス!', cx, H * 0.69, unit * (0.1 + Math.sin(time * 10) * 0.008), COLORS[shownRank]);
    } else {
      const r = results[index], pop = Math.min(1, t / 0.35), scale = 1 + Math.sin(pop * Math.PI) * 0.35;
      if (r.kind === 'xp') {
        rays(cx, cy, ['#ffd43b'], 0.3, 0.25, time);
        for (let i = 0; i < 26; i++) { const y = ((time * (0.35 + (i % 5) * 0.08) + i * 0.137) % 1) * H, x = (i * 97) % W; circle(x, y, 9, '#f59f00'); circle(x, y, 6, '#ffe066'); }
        text('XP GET!', cx, cy - unit * 0.16, unit * 0.16 * scale, '#ffe066', '#7a3e00');
        text(`+${Math.floor(r.xp * Math.min(1, t / 0.6)).toLocaleString('ja-JP')}`, cx, cy + unit * 0.08, unit * 0.17, '#fff', '#7a3e00');
      } else {
        const rank = rankOf(r), c = charOf(r.id), evolved = r.level >= 10;
        rays(cx, cy, rank === 3 ? RAINBOW : [COLORS[rank], '#ffffff'], 0.4, 0.2 + rank * 0.07, time);
        g.fillStyle = '#0005'; g.beginPath(); g.ellipse(cx, cy + unit * 0.27, unit * 0.27, unit * 0.05, 0, 0, 7); g.fill();
        dog(c, cx, cy + Math.sin(time * 3) * 6, unit * 0.56 * pop * scale, t % 1.6 > 1.25 ? ['bite', 'physical', 'magic'][Math.floor(t / 1.6) % 3] : 'base', evolved, false);
        const slide = 1 - (1 - Math.min(1, t / 0.3)) ** 3;
        text('★'.repeat(rank + 1), cx, H * 0.1, unit * 0.09, '#ffe066');
        text(rank === 3 ? 'ULTRA RARE' : rank === 2 ? 'SUPER RARE' : rank === 1 ? 'RARE' : 'COMMON', cx - W * (1 - slide), H * 0.17, unit * 0.085, rank === 3 ? RAINBOW[Math.floor(time * 8) % 7] : COLORS[rank]);
        text(c.name, cx + W * (1 - slide), H * 0.66, unit * 0.095);
        text(r.isNew ? 'NEW!!' : r.extra ? `Lv.20+${r.extra}` : `レベルアップ! Lv.${r.level}${r.evolved ? ' 進化!' : ''}`, cx, H * 0.73, unit * 0.065, r.isNew ? '#ff6b6b' : '#8ce99a');
      }
    }
    g.restore();

    parts = parts.filter(p => (p.life -= dt) > 0);
    for (const p of parts) {
      p.vy += 320 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.spin += dt * 8;
      g.save(); g.translate(p.x, p.y); g.rotate(p.spin); g.globalAlpha = Math.min(1, p.life); g.fillStyle = p.color;
      g.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 + Math.abs(Math.sin(p.spin)) * p.size / 2); g.restore();
    }
    if (flash > 0) { g.fillStyle = `rgba(255,255,255,${flash})`; g.fillRect(0, 0, W, H); flash -= dt * 2.4; }
    requestAnimationFrame(frame);
  }
  go('ready');
  requestAnimationFrame(frame);
}
