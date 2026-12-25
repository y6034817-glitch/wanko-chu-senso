// 8×8・32色ドット絵の描画(壊れたデータは代替画像)
import { PALETTE } from '../shared/rules.js';

const cache = new WeakMap();
const FALLBACK = {};
for (let x = 1; x <= 8; x++) for (let z = 1; z <= 8; z++) if ((x + z) % 2) FALLBACK[`${x},${z}`] = 29;

export function spriteCanvas(pixels) {
  const valid = pixels && typeof pixels === 'object'
    && Object.entries(pixels).every(([k, c]) => /^[1-8],[1-8]$/.test(k) && Number.isInteger(c) && c >= 0 && c <= 32)
    && Object.values(pixels).some(c => c > 0);
  const src = valid ? pixels : FALLBACK;
  let cv = cache.get(src);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = cv.height = 8;
  const g = cv.getContext('2d');
  for (const [k, c] of Object.entries(src)) {
    if (!c) continue;
    const [x, z] = k.split(',').map(Number);
    g.fillStyle = PALETTE[c];
    g.fillRect(x - 1, z - 1, 1, 1);
  }
  cache.set(src, cv);
  return cv;
}

export function imageOf(c, state = 'base', evolved = false) {
  const set = (evolved && c?.evolvedImages) || c?.images;
  return set?.[state] || set?.base;
}

// 表示用にコピーしたcanvasを返す
export function icon(c, state, evolved) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(spriteCanvas(imageOf(c, state, evolved)), 0, 0, 64, 64);
  return cv;
}
