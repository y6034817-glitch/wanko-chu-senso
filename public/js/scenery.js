// 背景の手続き描画。静止レイヤー(空・遠景・中景・地面)と、動くレイヤー(雲・粒子など)に分ける。

const rng = seed => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
export const seedOf = text => [...String(text)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483646, 7) + 1;
export const GROUND = 0.76;

const rgb = hex => { const n = parseInt(String(hex).slice(1), 16) || 0; return [n >> 16, (n >> 8) & 255, n & 255]; };
export const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };

const gradient = (g, y0, y1, ...stops) => {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c));
  return gr;
};
const poly = (g, pts, fill) => { g.fillStyle = fill; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
const circle = (g, x, y, r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, Math.max(0, r), 0, 7); g.fill(); };
const rect = (g, x, y, w, h, fill) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
const glow = (g, x, y, r, color) => {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, color); gr.addColorStop(1, color.slice(0, 7) + '00');
  circle(g, x, y, r, gr);
};

function ridge(g, W, base, height, color, rand, step, jag) {
  const pts = [[0, base]];
  for (let x = -step; x <= W + step; x += step) pts.push([x + rand() * step * 0.5, base - height * (1 - jag + rand() * jag)]);
  pts.push([W, base]);
  poly(g, pts, color);
}
function peaks(g, W, base, H, color, rand, snow) {
  for (let i = 0; i < 5; i++) {
    const x = (i + rand() * 0.8) * W / 4.5, h = H * (0.2 + rand() * 0.22), w = h * (1 + rand() * 0.6);
    poly(g, [[x - w, base], [x, base - h], [x + w, base]], color);
    poly(g, [[x, base - h], [x + w, base], [x + w * 0.25, base]], '#00000018');
    if (snow) poly(g, [[x - w * 0.3, base - h * 0.7], [x, base - h], [x + w * 0.3, base - h * 0.7], [x + w * 0.1, base - h * 0.74], [x, base - h * 0.65], [x - w * 0.12, base - h * 0.75]], '#ffffffdd');
  }
}
function pine(g, x, base, s, color) {
  rect(g, x - s * 0.06, base - s * 0.2, s * 0.12, s * 0.2, '#5c3a21');
  for (let i = 0; i < 3; i++) poly(g, [[x - s * (0.34 - i * 0.07), base - s * (0.14 + i * 0.24)], [x, base - s * (0.55 + i * 0.22)], [x + s * (0.34 - i * 0.07), base - s * (0.14 + i * 0.24)]], color);
}
function bush(g, x, base, s, color) {
  rect(g, x - s * 0.05, base - s * 0.5, s * 0.1, s * 0.5, '#6b4426');
  for (const [dx, dy, r] of [[0, 0.72, 0.28], [-0.22, 0.55, 0.2], [0.22, 0.55, 0.2]]) circle(g, x + dx * s, base - dy * s, r * s, color);
}
function pagoda(g, x, base, s, color) {
  for (let i = 0; i < 4; i++) {
    const w = s * (0.34 - i * 0.05), y = base - i * s * 0.22;
    rect(g, x - w * 0.55, y - s * 0.18, w * 1.1, s * 0.18, color);
    poly(g, [[x - w * 1.25, y - s * 0.15], [x - w * 0.6, y - s * 0.24], [x + w * 0.6, y - s * 0.24], [x + w * 1.25, y - s * 0.15]], mix(color, '#000000', 0.25));
  }
  rect(g, x - 1, base - s * 1.08, 2, s * 0.2, color);
}
function torii(g, x, base, s) {
  const red = '#c2361f';
  rect(g, x - s * 0.35, base - s * 0.8, s * 0.09, s * 0.8, red); rect(g, x + s * 0.26, base - s * 0.8, s * 0.09, s * 0.8, red);
  poly(g, [[x - s * 0.55, base - s * 0.92], [x + s * 0.55, base - s * 0.92], [x + s * 0.48, base - s * 0.8], [x - s * 0.48, base - s * 0.8]], '#7f1d1d');
  rect(g, x - s * 0.42, base - s * 0.66, s * 0.84, s * 0.07, red);
}
function towers(g, W, base, H, color, rand, lit) {
  for (let x = -5; x < W;) {
    const w = 18 + rand() * 30, h = H * (0.1 + rand() * 0.3);
    rect(g, x, base - h, w, h, color);
    if (rand() < 0.35) rect(g, x + w / 2 - 1, base - h - 10, 2, 10, color);
    for (let yy = base - h + 5; yy < base - 6; yy += 9) for (let xx = x + 4; xx < x + w - 5; xx += 8) if (rand() < 0.45) rect(g, xx, yy, 3, 4, lit);
    x += w + 2;
  }
}
function palm(g, x, base, s) {
  g.strokeStyle = '#8b5a2b'; g.lineWidth = s * 0.08; g.beginPath(); g.moveTo(x, base); g.quadraticCurveTo(x + s * 0.2, base - s * 0.5, x + s * 0.1, base - s * 0.85); g.stroke();
  g.strokeStyle = '#2f9e44'; g.lineWidth = s * 0.07;
  for (const [dx, dy] of [[-0.4, 0.05], [-0.28, -0.2], [0.05, -0.28], [0.34, -0.12], [0.4, 0.12]]) {
    g.beginPath(); g.moveTo(x + s * 0.1, base - s * 0.85); g.quadraticCurveTo(x + s * (0.1 + dx * 0.6), base - s * (1.0 - dy * 0.2), x + s * (0.1 + dx), base - s * (0.85 - dy)); g.stroke();
  }
}

export function paintStatic(g, W, H, bg, seed) {
  const rand = rng(seed || 1);
  const deco = bg.deco || 'mountain', space = deco === 'space';
  const top = bg.sky?.[0] || '#8fd0ff', low = bg.sky?.[1] || '#eef9ff', ground = bg.ground || '#7bbf5a';
  const gy = H * GROUND;
  rect(g, 0, 0, W, H, gradient(g, 0, gy, mix(top, '#1b2a6b', space ? 0 : 0.18), top, low));

  if (space) {
    for (let i = 0; i < 4; i++) glow(g, rand() * W, rand() * gy * 0.8, W * (0.18 + rand() * 0.2), ['#7c3aed55', '#2563eb44', '#db277744', '#0d948844'][i]);
    for (let i = 0; i < 160; i++) rect(g, rand() * W, rand() * gy, rand() < 0.08 ? 2 : 1, rand() < 0.08 ? 2 : 1, rand() < 0.2 ? '#ffe8a3' : '#ffffffcc');
    const px = W * (0.55 + rand() * 0.25), py = H * 0.24, r = H * (0.1 + rand() * 0.06);
    glow(g, px, py, r * 1.9, mix(ground, '#ffffff', 0.3) + '66');
    g.save(); g.beginPath(); g.arc(px, py, r, 0, 7); g.clip();
    rect(g, px - r, py - r, r * 2, r * 2, ground);
    for (let i = 0; i < 6; i++) rect(g, px - r, py - r + rand() * r * 2, r * 2, 2 + rand() * r * 0.2, rand() < 0.5 ? '#ffffff30' : '#00000025');
    glow(g, px + r * 0.7, py + r * 0.6, r * 1.7, '#000000cc');
    g.restore();
    if (rand() < 0.6) { g.strokeStyle = '#ffffff77'; g.lineWidth = 3; g.beginPath(); g.ellipse(px, py, r * 1.7, r * 0.35, -0.3, 0, 7); g.stroke(); }
  } else {
    const sx = W * (0.15 + rand() * 0.7), sy = H * (0.14 + rand() * 0.1);
    glow(g, sx, sy, H * 0.3, '#fff7c2cc'); circle(g, sx, sy, H * 0.055, '#fffbe6');
    for (let i = 0; i < 5; i++) poly(g, [[sx, sy], [sx + (i - 2.5) * W * 0.22, gy], [sx + (i - 2.1) * W * 0.22, gy]], '#ffffff10');
  }

  const far = mix(low, mix(ground, '#2b3a67', 0.55), 0.38), mid = mix(low, mix(ground, '#1f3d2b', 0.45), 0.66);
  if (space) {
    ridge(g, W, gy, H * 0.2, mix(ground, '#05071f', 0.65), rand, W / 9, 0.6);
    ridge(g, W, gy, H * 0.11, mix(ground, '#05071f', 0.4), rand, W / 14, 0.7);
    for (let i = 0; i < 3; i++) { // 観測ドーム
      const x = W * (0.2 + i * 0.3 + rand() * 0.1), r = H * (0.03 + rand() * 0.03);
      circle(g, x, gy, r, '#9be7ff55'); rect(g, x - r, gy - 3, r * 2, 3, '#cbd5e1'); rect(g, x - 1, gy - r - 8, 2, 8, '#cbd5e1'); circle(g, x, gy - r - 9, 2.5, '#ff6b6b');
    }
  } else if (deco === 'city') {
    ridge(g, W, gy, H * 0.16, far, rand, W / 7, 0.5);
    towers(g, W, gy, H, mix(far, '#334155', 0.45), rand, '#ffffff44');
    towers(g, W, gy, H * 0.65, mix(mid, '#1e293b', 0.55), rand, '#ffe066cc');
  } else if (deco === 'desert') {
    ridge(g, W, gy, H * 0.2, mix(low, ground, 0.45), rand, W / 5, 0.6);
    const x = W * (0.3 + rand() * 0.4);
    for (const [dx, s] of [[0, 1], [H * 0.25, 0.62]]) {
      poly(g, [[x + dx - H * 0.24 * s, gy], [x + dx, gy - H * 0.27 * s], [x + dx + H * 0.24 * s, gy]], mix(ground, '#8a5a2b', 0.25));
      poly(g, [[x + dx, gy - H * 0.27 * s], [x + dx + H * 0.24 * s, gy], [x + dx + H * 0.05 * s, gy]], '#00000030');
    }
    ridge(g, W, gy, H * 0.07, mix(ground, '#b7793a', 0.35), rand, W / 6, 0.8);
  } else if (deco === 'sea') {
    ridge(g, W, gy - H * 0.14, H * 0.07, far, rand, W / 6, 1);
    rect(g, 0, gy - H * 0.15, W, H * 0.15, gradient(g, gy - H * 0.15, gy, '#1971c2', '#4dd4e8'));
    for (let i = 0; i < 60; i++) rect(g, rand() * W, gy - H * 0.14 + rand() * H * 0.12, 6 + rand() * 18, 1, '#ffffff88');
    const lx = W * (0.62 + rand() * 0.2), ly = gy - H * 0.12;
    poly(g, [[lx - 9, ly], [lx - 5, ly - H * 0.17], [lx + 5, ly - H * 0.17], [lx + 9, ly]], '#fff');
    rect(g, lx - 7, ly - H * 0.1, 14, H * 0.03, '#e03131'); rect(g, lx - 6, ly - H * 0.2, 12, H * 0.03, '#ffd43b');
    palm(g, W * 0.2, gy, H * 0.22); palm(g, W * 0.84, gy, H * 0.17);
  } else {
    peaks(g, W, gy, H, far, rand, deco === 'mountain' || bg.fx === 'snow');
    ridge(g, W, gy, H * 0.15, mix(far, mid, 0.6), rand, W / 7, 0.6);
    ridge(g, W, gy, H * 0.08, mid, rand, W / 9, 0.7);
    if (deco === 'temple') { pagoda(g, W * (0.3 + rand() * 0.1), gy, H * 0.3, '#8a3b2e'); torii(g, W * (0.68 + rand() * 0.08), gy, H * 0.16); }
    const trees = deco === 'forest' ? 34 : 14;
    for (let i = 0; i < trees; i++) {
      const x = rand() * W, s = H * (0.07 + rand() * (deco === 'forest' ? 0.2 : 0.09));
      const leaf = bg.fx === 'sakura' ? (rand() < 0.5 ? '#f783ac' : '#faa2c1') : bg.fx === 'snow' ? '#5c7c8a' : mix(mid, '#14532d', 0.35 + rand() * 0.4);
      (bg.fx === 'sakura' ? bush : pine)(g, x, gy, s, leaf);
      if (bg.fx === 'snow') circle(g, x, gy - s * 0.95, s * 0.09, '#fff');
    }
  }

  // 地面
  rect(g, 0, gy, W, H - gy, gradient(g, gy, H, mix(ground, '#ffffff', 0.15), ground, mix(ground, '#3b2314', 0.55)));
  rect(g, 0, gy, W, 3, mix(ground, '#ffffff', 0.45)); rect(g, 0, gy + 3, W, 3, '#00000022');
  poly(g, [[0, gy + (H - gy) * 0.3], [W, gy + (H - gy) * 0.22], [W, gy + (H - gy) * 0.55], [0, gy + (H - gy) * 0.66]], '#ffe8c030');
  for (let i = 0; i < 90; i++) {
    const x = rand() * W, y = gy + 8 + rand() * (H - gy - 10), r = rand();
    if (space) circle(g, x, y, 1 + r * 4, '#00000030');
    else if (r < 0.55) { rect(g, x, y, 1.5, -5 * r - 2, mix(ground, '#14532d', 0.4)); rect(g, x + 3, y, 1.5, -4, mix(ground, '#ffffff', 0.3)); }
    else if (r < 0.65 && bg.fx !== 'snow' && deco !== 'desert') circle(g, x, y, 2, ['#fff', '#ffd43b', '#ff8787'][i % 3]);
    else circle(g, x, y, r * 2.5, '#00000025');
  }
}

export function paintMoving(g, W, H, bg, seed, time) {
  const rand = rng((seed || 1) + 99), gy = H * GROUND, space = bg.deco === 'space';
  if (!space) for (let i = 0; i < 6; i++) {
    const s = H * (0.025 + rand() * 0.035), y = H * (0.06 + rand() * 0.3), speed = 3 + rand() * 9;
    const x = ((rand() * W + time * speed) % (W + s * 10)) - s * 5;
    for (const [dx, dy, r] of [[0, 0, 1.4], [1.5, 0.3, 1], [-1.6, 0.35, 0.95], [0.3, 0.5, 1.2]]) circle(g, x + dx * s, y + dy * s, r * s, '#ffffff99');
  }
  else { // 流れ星
    const p = (time * 0.35 + rand()) % 3;
    if (p < 0.5) { g.strokeStyle = `rgba(255,255,255,${1 - p * 2})`; g.lineWidth = 2; const x = W * (0.9 - p), y = H * (0.05 + p * 0.5); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 45, y - 22); g.stroke(); }
  }
  if (bg.deco === 'sea') for (let i = 0; i < 18; i++) rect(g, (rand() * W + Math.sin(time * 1.5 + i) * 12), gy - H * 0.13 + rand() * H * 0.11, 14 * (0.5 + 0.5 * Math.sin(time * 3 + i * 2)), 2, '#ffffffbb');
  const fx = bg.fx || (space ? 'star' : '');
  if (!fx) return;
  const color = { snow: '#ffffff', sakura: '#ffb3c9', leaf: '#c0eb75', rain: '#d0ebffaa', sand: '#f3d29a', star: '#ffffff', bubble: '#ffffffaa' }[fx] || '#fff';
  for (let i = 0; i < 40; i++) {
    const a = rand(), b = rand(), k = 0.5 + rand();
    if (fx === 'star') { const s = Math.max(0, Math.sin(time * 2 * k + i)) * 3; rect(g, a * W - s, b * gy, s * 2, 1, color); rect(g, a * W, b * gy - s, 1, s * 2, color); continue; }
    const fall = fx === 'bubble' ? -1 : 1, v = fx === 'rain' ? 1.4 : 0.07 * k;
    const y = ((((b + time * v * fall) % 1) + 1) % 1) * H * 0.9;
    const x = (((a * W + (fx === 'rain' ? -time * 60 : time * (fx === 'sand' ? 90 : 14) + Math.sin(time * 2 + i) * 10)) % W) + W) % W;
    if (fx === 'rain') rect(g, x, y, 1.5, 11, color);
    else if (fx === 'snow') circle(g, x, y, 1 + k * 1.5, color);
    else if (fx === 'bubble') { g.strokeStyle = color; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 2 + k * 2, 0, 7); g.stroke(); }
    else if (fx === 'sand') rect(g, x, y, 5 * k, 1.5, color);
    else { g.save(); g.translate(x, y); g.rotate(time * 2 * k + i); g.fillStyle = color; g.beginPath(); g.ellipse(0, 0, 4, 2.2, 0, 0, 7); g.fill(); g.restore(); }
  }
}

export function drawCastle(g, x, base, s, own, shake, time) {
  const dx = shake > 0 ? Math.sin(time * 55) * shake * 6 : 0;
  const wall = own ? '#f2c078' : '#9585ad', dark = own ? '#c88a46' : '#665781', roof = own ? '#e8590c' : '#5f3dc4';
  g.fillStyle = '#00000033'; g.beginPath(); g.ellipse(x, base + 3, s * 0.8, s * 0.12, 0, 0, 7); g.fill();
  x += dx;
  const tower = (tx, w, h) => {
    rect(g, tx - w / 2, base - h, w, h, gradient(g, base - h, base, wall, dark));
    rect(g, tx + w * 0.2, base - h, w * 0.3, h, '#00000022');
    for (let i = 0; i < 3; i++) rect(g, tx - w / 2 + i * w * 0.38, base - h - w * 0.2, w * 0.24, w * 0.22, wall);
  };
  tower(x - s * 0.42, s * 0.4, s * 1.25); tower(x + s * 0.42, s * 0.4, s * 1.25); tower(x, s * 0.72, s * 1.05);
  for (const tx of [x - s * 0.42, x + s * 0.42]) {
    poly(g, [[tx - s * 0.27, base - s * 1.3], [tx, base - s * 1.72], [tx + s * 0.27, base - s * 1.3]], roof);
    rect(g, tx - s * 0.05, base - s, s * 0.1, s * 0.18, '#3b2314');
  }
  for (let row = 0; row < 6; row++) for (let i = 0; i < 4; i++) rect(g, x - s * 0.34 + i * s * 0.18 + (row % 2) * s * 0.08, base - s * 0.95 + row * s * 0.15, s * 0.1, 1.5, '#00000030');
  g.fillStyle = '#3b2314'; g.beginPath(); g.moveTo(x - s * 0.18, base); g.lineTo(x - s * 0.18, base - s * 0.3); g.arc(x, base - s * 0.3, s * 0.18, Math.PI, 0); g.lineTo(x + s * 0.18, base); g.fill();
  circle(g, x, base - s * 0.72, s * 0.11, '#fff3bf'); circle(g, x, base - s * 0.7, s * 0.045, dark);
  for (const [ox, oy] of [[-0.06, -0.77], [0, -0.79], [0.06, -0.77]]) circle(g, x + ox * s, base + oy * s, s * 0.022, dark);
  rect(g, x - 1, base - s * 1.62, 2, s * 0.55, '#5c3a21');
  const wave = i => Math.sin(time * 5 + i) * s * 0.04;
  const dir = own ? -1 : 1;
  poly(g, [[x, base - s * 1.62], [x + dir * s * 0.2, base - s * 1.6 + wave(1)], [x + dir * s * 0.4, base - s * 1.54 + wave(2)], [x + dir * s * 0.2, base - s * 1.43 + wave(1)], [x, base - s * 1.42]], own ? '#ff922b' : '#be4bdb');
}
