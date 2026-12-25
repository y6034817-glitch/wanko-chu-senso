// 初期コンテンツ生成。管理ページでの編集を上書きするため、再実行には --force が必要。
import fs from 'node:fs';
import { writeManifest } from '../server/content.js';

const dir = new URL('../content/', import.meta.url);
if (fs.existsSync(new URL('characters.json', dir)) && !process.argv.includes('--force')) {
  console.log('content/ は作成済みです。初期化する場合は --force'); process.exit(0);
}

// 8x8 左向きドット絵。B=体 D=耳/模様 E=目 N=鼻 W=白 A=首輪 .=透明
const SHAPES = {
  shiba: ['.D.D....', '.BBB....', 'BEBB...B', 'NWWB...B', '.WAABBBB', '..BWWWBB', '..BBBBBB', '..B.B.B.'],
  bulldog: ['........', 'DBBBD...', 'BEBBB...', 'WNWBB..B', 'WWWABBBB', '.BBWWBBB', '.BBBBBBB', '.BB...BB'],
  poodle: ['.WWW....', 'WBBBW...', 'WEBDD.WW', 'NBBDD.W.', '..AABBB.', '..WBBBW.', '..WW.WW.', '..B...B.'],
  dachs: ['........', '........', '.BDD....', 'BEBDD..B', 'NBBDD..B', '.AABBBBB', '..BWWBBB', '..B..B.B'],
  husky: ['D..D....', 'DDDD....', 'DEWD...D', 'NWWW..DD', '.WAADDDW', '..WWBDDD', '..WWBBBD', '..W.W.W.'],
  king: ['A.A.A...', 'AAAAA...', 'DBBBD...', 'BEBBD..B', 'NWWBD..B', '.WAABBBB', '..WWBBBB', '..B.B.B.'],
};
function sprite(shape, col, state) {
  const g = SHAPES[shape].map(r => r.split(''));
  const map = { B: col[0], D: col[1], W: col[2] ?? 2, A: col[3] ?? 13, E: 1, N: 1 };
  const px = {};
  g.forEach((row, z) => row.forEach((ch, x) => { if (ch !== '.') px[`${x + 1},${z + 1}`] = map[ch]; }));
  const put = (x, z, c) => { px[`${x},${z}`] = c; };
  if (state === 'bite') { put(1, 5, 13); put(2, 5, 13); put(1, 6, 2); put(2, 6, map.B); put(1, 4, 2); }
  if (state === 'physical') { put(1, 6, map.W); put(1, 7, map.W); put(2, 6, map.B); put(2, 7, 19); put(1, 8, 19); }
  if (state === 'magic') { [[8, 1], [7, 2], [1, 7], [2, 8], [6, 1]].forEach(([x, z], i) => put(x, z, i % 2 ? 26 : 30)); put(1, 6, 19); }
  return px;
}
const images = (shape, col) => Object.fromEntries(['base', 'bite', 'physical', 'magic'].map(s => [s, sprite(shape, col, s)]));
const probs = (bite, physical, magic) => ({ bite, physical, magic });

const HP = { C: 260, R: 1200, SR: 4600, UR: 11000 };
const ATK = { C: 70, R: 300, SR: 1150, UR: 3000 };
const C = (id, name, rarity, attr, shape, col, p, speed, hpK, atkK, description) => ({
  id, name, rarity, attr, hp: Math.round(HP[rarity] * hpK), atk: Math.round(ATK[rarity] * atkK), speed,
  cooldown: 3, attackProbs: p, ranges: { bite: 10, physical: 15, magic: 20 }, images: images(shape, col),
  description, published: true,
});
const characters = [
  C('shiba', 'まめしば', 'C', 'none', 'shiba', [10, 8, 12], probs(60, 30, 10), 7, 1, 1, '元気いっぱいの豆柴。まずはこの子から。'),
  C('bull', 'ぶるどっく', 'C', 'green', 'bulldog', [3, 5, 2, 24], probs(30, 60, 10), 5, 1.5, 0.8, 'どっしり構える壁役。'),
  C('dachs', 'ダックス', 'C', 'red', 'dachs', [8, 7, 11], probs(70, 20, 10), 9, 0.8, 1.15, '短い足で全力疾走。'),
  C('toy', 'トイプー', 'C', 'blue', 'poodle', [9, 8, 11, 26], probs(10, 30, 60), 6, 0.85, 1.1, 'もこもこから放つ小さな魔法。'),
  C('kiiro', 'ひよこ犬', 'C', 'yellow', 'shiba', [19, 18, 20, 26], probs(34, 33, 33), 8, 1, 1, '黄色い毛並みがまぶしい。'),
  C('husky', 'ハスキー', 'R', 'blue', 'husky', [32, 28, 2], probs(40, 40, 20), 7, 1, 1, '氷のような瞳の切り込み隊長。'),
  C('akashiba', '火消し柴', 'R', 'red', 'shiba', [13, 14, 12, 19], probs(30, 50, 20), 7, 1.1, 1, '江戸っ子気質の熱血柴。'),
  C('mori', '森の番犬', 'R', 'green', 'husky', [21, 24, 23], probs(20, 60, 20), 5, 1.4, 0.85, '森を守る頼れる盾。'),
  C('kaminari', 'ビリビリプー', 'R', 'yellow', 'poodle', [19, 17, 20, 25], probs(10, 20, 70), 6, 0.8, 1.2, '静電気をためこんでいる。'),
  C('knight', '騎士わんこ', 'SR', 'none', 'bulldog', [32, 28, 3, 19], probs(20, 70, 10), 5, 1.3, 0.9, '鎧をまとった忠義の騎士。'),
  C('wizard', '魔導プードル', 'SR', 'blue', 'poodle', [29, 28, 31, 19], probs(5, 15, 80), 5, 0.8, 1.25, '古代魔法を操る賢者。'),
  C('ninja', '忍者ダックス', 'SR', 'green', 'dachs', [28, 1, 5, 21], probs(40, 50, 10), 11, 0.85, 1.1, '影から影へ駆け抜ける。'),
  C('tora', '虎柄わんこ', 'SR', 'yellow', 'shiba', [18, 6, 12], probs(70, 20, 10), 8, 1, 1.1, '自分を虎だと思っている。'),
  C('king', 'わんこ大王', 'UR', 'red', 'king', [10, 8, 12, 19], probs(20, 40, 40), 5, 1.15, 1, '全わんこの頂点に立つ王。'),
  C('seiken', '聖犬ルミナ', 'UR', 'yellow', 'king', [2, 20, 12, 19], probs(10, 20, 70), 6, 0.9, 1.2, '光をまとう伝説の聖犬。'),
  C('fenrir', 'フェンリル', 'UR', 'blue', 'husky', [27, 28, 27, 13], probs(70, 20, 10), 8, 1, 1.15, '北の果てから来た大狼。'),
  C('santa', 'サンタ柴', 'SR', 'red', 'king', [10, 8, 2, 13], probs(30, 30, 40), 7, 1.1, 1.1, '冬の期間限定。贈り物は肉球パンチ。'),
  C('yuki', '雪の女王犬', 'UR', 'blue', 'poodle', [27, 26, 2, 30], probs(5, 15, 80), 5, 1, 1.2, '冬の期間限定。吹雪を呼ぶ。'),
];
const E = (id, name, attr, shape, col, hp, atk, speed, p) => ({
  id, name, attr, hp, atk, speed, cooldown: 3, attackProbs: p, ranges: { bite: 10, physical: 15, magic: 20 }, images: images(shape, col), published: true,
});
const enemies = [
  E('e1', 'のらねこ丸', 'none', 'bulldog', [32, 5, 3, 1], 130, 25, 5, probs(60, 30, 10)),
  E('e2', 'みずたまコウモリ', 'blue', 'husky', [26, 25, 27, 28], 180, 34, 6, probs(20, 30, 50)),
  E('e3', 'くさかげトカゲ', 'green', 'dachs', [22, 24, 23, 21], 260, 42, 4.5, probs(50, 40, 10)),
  E('e4', 'いなずまイタチ', 'yellow', 'shiba', [19, 17, 20, 1], 230, 55, 8, probs(30, 30, 40)),
  E('e5', 'ほのお鬼', 'red', 'king', [14, 6, 16, 1], 600, 120, 3.5, probs(20, 60, 20)),
];
const mix = w => enemies.map((e, i) => ({ id: e.id, weight: w[i] }));
const BASE = [50, 20, 15, 10, 5];

const stages = [];
let n = 0;
const add = (chapter, id, name, background, weights, extra = {}) => stages.push({
  id, chapter, number: ++n, name, background, enemies: mix(weights), enemyLevel: { mode: 'auto' },
  castleHp: null, reward: { xp: null }, unlock: { type: 'previous' }, published: true, ...extra,
});
const bg = (sky1, sky2, ground, deco, fx) => ({ sky: [sky1, sky2], ground, deco, fx });
const SKIES = [['#7ec8ff', '#e8f7ff'], ['#ffb37a', '#ffe9c9'], ['#9bb8ff', '#f3e8ff'], ['#69d2c8', '#eafff8']];
const JP = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ');
const CITY = ['東京都', '神奈川県', '大阪府', '愛知県', '埼玉県', '千葉県', '兵庫県', '福岡県'];
const SEA = ['沖縄県', '長崎県', '高知県', '和歌山県', '島根県', '鳥取県', '三重県', '茨城県', '香川県', '愛媛県', '徳島県', '宮崎県'];
const SNOW = ['北海道', '青森県', '秋田県', '山形県', '新潟県'];
JP.forEach((name, i) => {
  const deco = CITY.includes(name) ? 'city' : SEA.includes(name) ? 'sea' : ['京都府', '奈良県'].includes(name) ? 'temple' : 'mountain';
  const fx = SNOW.includes(name) ? 'snow' : ['京都府', '奈良県'].includes(name) ? 'sakura' : SEA.includes(name) ? 'bubble' : 'leaf';
  add('japan', `jp${String(i + 1).padStart(2, '0')}`, name, bg(...SKIES[i % 4], SNOW.includes(name) ? '#dbe7f3' : '#7bbf5a', deco, fx), BASE);
});

// 世界編 64か国(アジア16・欧州18・アフリカ13・北米7・南米6・オセアニア4)
const WORLD = [
  ['韓国 中国 モンゴル ベトナム タイ フィリピン マレーシア シンガポール インドネシア インド ネパール パキスタン アラブ首長国連邦 サウジアラビア イラン トルコ', [45, 15, 20, 12, 8], bg('#ffcf8a', '#fff3dc', '#b9a05b', 'temple', 'sakura')],
  ['ロシア フィンランド スウェーデン ノルウェー デンマーク ポーランド ドイツ オランダ ベルギー フランス イギリス アイルランド スペイン ポルトガル イタリア スイス オーストリア ギリシャ', [40, 30, 10, 15, 5], bg('#a9c8ff', '#eef4ff', '#86b06c', 'city', 'leaf')],
  ['エジプト モロッコ アルジェリア チュニジア セネガル ガーナ ナイジェリア カメルーン エチオピア ケニア タンザニア マダガスカル 南アフリカ', [35, 10, 15, 30, 10], bg('#ffb05c', '#ffe7b0', '#d9a95a', 'desert', 'sand')],
  ['カナダ アメリカ メキシコ グアテマラ キューバ ジャマイカ パナマ', [35, 20, 20, 10, 15], bg('#6ec6ff', '#dff4ff', '#8fae62', 'mountain', 'leaf')],
  ['コロンビア エクアドル ペルー ブラジル チリ アルゼンチン', [30, 20, 35, 10, 5], bg('#63d0a8', '#e2ffe9', '#3f8f4f', 'forest', 'rain')],
  ['オーストラリア ニュージーランド フィジー パプアニューギニア', [30, 35, 15, 10, 10], bg('#59c4ff', '#d9fbff', '#d8c27a', 'sea', 'bubble')],
];
let w = 0;
for (const [names, weights, back] of WORLD) for (const name of names.split(' ')) add('world', `w${String(++w).padStart(2, '0')}`, name, back, weights);

const PLANETS = [
  ['moon', '月', 'satellite', '#9a9aa8', [40, 25, 5, 20, 10]], ['mercury', '水星', 'planet', '#8d7b6b', [20, 10, 10, 30, 30]],
  ['venus', '金星', 'planet', '#d9a441', [20, 5, 10, 25, 40]], ['mars', '火星', 'planet', '#b5533c', [25, 10, 10, 15, 40]],
  ['jupiter', '木星', 'planet', '#c99b72', [20, 20, 15, 30, 15]], ['europa', 'エウロパ', 'satellite', '#b9d7e8', [15, 55, 10, 10, 10]],
  ['saturn', '土星', 'planet', '#d8c58a', [20, 15, 20, 30, 15]], ['titan', 'タイタン', 'satellite', '#b08a3a', [15, 15, 40, 15, 15]],
  ['uranus', '天王星', 'planet', '#8fd8d8', [15, 35, 20, 15, 15]], ['neptune', '海王星', 'planet', '#4a6fd6', [10, 40, 15, 15, 20]],
];
const planets = PLANETS.map(([id, name, kind, color]) => ({ id, name, kind, color, background: bg('#05071f', '#2b2360', color, 'space', 'star'), published: true }));
for (const [id, name, , color, weights] of PLANETS) add('space', `sp_${id}`, name, bg('#05071f', '#2b2360', color, 'space', 'star'), weights, { planetId: id });

const xp = (min, max) => ({ min, max, bias: 4, step: 100 });
const limited = ['santa', 'yuki'];
const normalIds = characters.map(c => c.id).filter(i => !limited.includes(i) && i !== 'fenrir');
const gacha = {
  xpChance: 0.4,
  normal: { name: 'ノーマルガチャ', cost: 50, rates: { C: 75, R: 15, SR: 9, UR: 1 }, xp: xp(100, 30000), pool: normalIds, events: [] },
  rare: { name: 'レアガチャ', cost: 150, rates: { C: 50, R: 35, SR: 12, UR: 3 }, xp: xp(1000, 100000), pool: [...normalIds, 'fenrir'],
    events: [{ id: 'winter2026', name: '冬の限定わんこ', startAt: '2026-12-01T00:00:00+09:00', endAt: '2027-01-15T23:59:59+09:00', ids: limited }] },
  economy: { startCans: 1500, startXp: 0, starters: ['shiba', 'bull', 'dachs'], firstClearCans: 100, replayClearCans: 10, pvpWinCans: 50 },
};
const updates = [{ id: 'u100', name: '正式リリース', version: '1.0.0', startAt: '2026-12-23T00:00:00+09:00', endAt: null, published: true,
  notice: 'わんこ中戦争へようこそ!', changes: '日本編47・世界編64・宇宙編10ステージを収録。冬の限定わんこ開催中。' }];

fs.mkdirSync(dir, { recursive: true });
for (const [k, v] of Object.entries({ characters, enemies, stages, gacha, planets, updates })) {
  fs.writeFileSync(new URL(`${k}.json`, dir), JSON.stringify(v, null, 1));
}
writeManifest('初期コンテンツ');
console.log(`characters=${characters.length} stages=${stages.length} planets=${planets.length}`);
