// ゲーム全体の確定ルール(クライアントとサーバーで共有)
export const TICK_RATE = 20;
export const MAX_LEVEL = 20;
export const EVOLVE_LEVEL = 10;
export const UNIT_CAP = 50;      // プレイヤーが出せる数
export const ENEMY_CAP = 20;     // ステージの敵の数
// 城強化の「出撃の速さ」。Lv.10で再出撃の待ち時間が半分になる
export const HASTE_MAX = 10;
export const haste = lv => 1 + (lv - 1) / (HASTE_MAX - 1);
export const FIELD = { allyCastle: 100, enemyCastle: 0, allySpawn: 97, enemySpawn: 3, width: 8, knockback: 4 };
export const HIT_RATE = 0.7;
export const ATTACK_TYPES = ['bite', 'physical', 'magic'];
export const ATTACK_NAMES = { bite: '噛む', physical: '物理', magic: '魔法' };
export const DEFAULT_RANGE = { bite: 10, physical: 15, magic: 20 };
export const ATTACK_COOLDOWN = 3;
export const RARITIES = ['C', 'R', 'SR', 'UR'];
export const COST = { C: 50, R: 300, SR: 1200, UR: 3000 };
export const RESPAWN = { C: 2, R: 5, SR: 15, UR: 30 };
export const ATTRS = ['red', 'blue', 'yellow', 'green', 'none'];
export const ATTR_NAMES = { red: '赤', blue: '青', yellow: '黄', green: '緑', none: '無' };
export const ADVANTAGE = { red: 'green', blue: 'red', yellow: 'blue', green: 'yellow' };
export const CHOORU = [{ max: 500, cost: 0 }, { max: 1000, cost: 500 }, { max: 2000, cost: 1000 }, { max: 4000, cost: 2000 }, { max: 5000, cost: 4000 }];
// 城強化の「ちゅ～～る上限」。戦闘中の上限アップが最大のときだけ上乗せする
export const WALLET_MAX = 10;
export const walletBonus = lv => 1000 * (lv - 1);
export const chooruMax = (level, bonus = 0) => CHOORU[level].max + (level === CHOORU.length - 1 ? bonus : 0);
export const CHOORU_REGEN = 0.05;      // 最大量に対する割合/秒
export const CHOORU_START = 100;
// 敵を倒したときに増えるちゅ～～る。対戦は倒した相手の出撃コストの2割
export const KILL_BONUS = { stage: 50, boss: 1000, pvpRate: 0.2 };
export const FORMATION_SIZE = 10;
export const PVP_SECONDS = 300;
export const PVP_PREP_SECONDS = 10;
export const STAGE_MAX_SECONDS = 1200;

export const xpToNext = lv => (lv < 10 ? lv * 1000 : 11000 + (lv - 10) * 2000);
export const attrMultiplier = (a, d) => (ADVANTAGE[a] === d ? 2 : 1);
export const castleHp = lv => 5000 + 500 * (lv - 1);
export const CASTLE_MAX = 50;                                   // 城HPと、ちゅ～～る速度それぞれの上限
export const castleXp = lv => xpToNext(Math.min(lv, 19));       // Lv.20以降は必要XPを固定
export const chooruSpeed = lv => 100 + 5 * (lv - 1);            // 100 が基本の速さ
export const enemyCastleHp = x => 5000 + 100 * x;
export const charStat = (base, lv) => base * (1 + 0.05 * (lv - 1)) * (lv >= EVOLVE_LEVEL ? 1.2 : 1);
export const enemyStat = (base, lv) => base * (1 + 0.02 * (lv - 1));

// 32色パレット。添字0は透明、1〜32が使用色
export const PALETTE = [null,
  '#000000', '#ffffff', '#c2c3c7', '#83769c', '#5f574f', '#3b2314', '#7a4a21', '#ab5236',
  '#d98b45', '#f2b76b', '#ffe0b0', '#fff1d6', '#ff004d', '#c1121f', '#ff7a9c', '#ffc0cb',
  '#ff8c00', '#ffd000', '#fff275', '#00a43a', '#38d65a', '#a7f070', '#065f46', '#1d4ed8',
  '#29adff', '#90e0ff', '#1d2b53', '#7e2aa8', '#b967ff', '#e0bbff', '#00c2b2', '#9ca3af'];

// 乱数(状態を数値1つで保持。再現検証に使う)
export function nextRandom(state) {
  state.rng = (state.rng + 0x6D2B79F5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function weightedPick(items, weightOf, rand) {
  const total = items.reduce((s, i) => s + weightOf(i), 0);
  let r = rand * total;
  for (const i of items) { r -= weightOf(i); if (r < 0) return i; }
  return items[items.length - 1];
}

// http://(非セキュア環境)でも使えるSHA-256
export function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const primes = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
  const frac = x => ((x - Math.floor(x)) * 4294967296) >>> 0;
  const K = primes.map(p => frac(Math.cbrt(p)));
  const H = primes.slice(0, 8).map(p => frac(Math.sqrt(p)));
  const len = ((bytes.length + 8) >> 6) + 1;
  const words = new Uint32Array(len * 16);
  bytes.forEach((b, i) => { words[i >> 2] |= b << (24 - (i % 4) * 8); });
  words[bytes.length >> 2] |= 0x80 << (24 - (bytes.length % 4) * 8);
  words[words.length - 1] = bytes.length * 8;
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  const w = new Uint32Array(64);
  for (let o = 0; o < words.length; o += 16) {
    for (let i = 0; i < 64; i++) {
      w[i] = i < 16 ? words[o + i] : (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10)) + w[i - 7]
        + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 16];
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) >>> 0; });
  }
  return H.map(v => v.toString(16).padStart(8, '0')).join('');
}
