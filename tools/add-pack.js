// 追加パック「わんこ職人組」12体。既存のcontent(管理ページでの編集)を残して追加する。再実行しても重複しない。
import fs from 'node:fs';
import path from 'node:path';
import { CONTENT_DIR, atomicWrite, readContentFiles, writeManifest } from '../server/content.js';
import { validateContent } from '../shared/validate.js';

// 8x8 左向き。文字ごとの色は各キャラの colors で指定。 .=透明
const PACK = [
  // id, 名前, レア, 属性, HP, 攻撃, 速度, [噛,物,魔], 魔法範囲, 色, 絵, 説明
  ['post', 'ゆうびんわんこ', 'C', 'red', 200, 65, 12, [30, 60, 10], 20, { B: 10, D: 7, A: 13, C: 2, E: 1 },
    ['.AAA....', 'AAAAA...', '.EBBD...', 'EBBBD..B', '.BBBBBBB', '..CCABBB', '..CCBBBB', '..B..B..'], '手紙を届けるため今日も全力疾走。'],
  ['pan', 'パン屋ポメ', 'C', 'yellow', 280, 70, 6, [50, 30, 20], 20, { B: 11, D: 9, A: 2, C: 10, E: 1 },
    ['.AA.....', 'AAAA....', '.BBBB...', 'EBEBB.BB', '.BBBBBBB', 'CCCAABBB', '.BBAABB.', '..B..B..'], '焼きたてのパンをいつも抱えている。'],
  ['kotatsu', 'こたつ犬', 'C', 'none', 560, 40, 3, [70, 20, 10], 20, { B: 10, D: 7, A: 14, C: 17, E: 1 },
    ['........', '.DD.....', 'DBBB....', 'BEBB.CC.', 'EBBBCCCC', 'AAAAAAAA', 'ACAACAAA', '.D....D.'], 'こたつごと進むので、とてもしぶとい。'],
  ['kasa', 'かさコーギー', 'C', 'blue', 320, 60, 7, [20, 50, 30], 20, { B: 9, D: 7, A: 25, C: 2, E: 1 },
    ['..AAAAA.', '.AAAAAAA', 'D.D..C..', 'BBB..C..', 'EBBBCC.B', 'CCBBBBBB', '.CCBBBBB', '..B...B.'], '雨の日が大好きな短足さん。'],
  ['diver', 'ダイバーレトリバー', 'R', 'blue', 1400, 270, 6, [40, 20, 40], 22, { B: 10, D: 9, A: 18, C: 27, E: 1 },
    ['.AAAA...', 'ACCCCA..', 'ACECCAAA', 'ACCCCAAA', '.AAAABAA', '..BBBBBB', '..BBBBB.', '.CC..CC.'], '深い海からやってきた潜水の名人。'],
  ['niwa', '庭師テリア', 'R', 'green', 1350, 300, 7, [20, 65, 15], 20, { B: 12, D: 7, A: 21, C: 3, E: 1 },
    ['..AAA...', '.AAAAA..', 'DBBBD...', 'BEBBD..W', 'EBBBD.WB', 'C.AAABBB', '.CAAABBB', 'C.B..B.B'], '大きなはさみで何でも整える。'],
  ['hanabi', '花火職人しば', 'R', 'red', 900, 420, 6, [10, 20, 70], 28, { B: 9, D: 8, A: 1, C: 18, E: 1 },
    ['.D.D..C.', '.AAA.CWC', 'BEBB..C.', 'WWWB..A.', '.WWBBBAB', '..AAAABB', '..BBBBBB', '..B.B.B.'], '遠くから大輪の花火を打ち上げる。'],
  ['denki', '電気工事チワワ', 'R', 'yellow', 1000, 330, 9, [30, 30, 40], 22, { B: 11, D: 9, A: 19, C: 26, E: 1 },
    ['D....D..', 'DAAAAD..', 'AAAAAA..', 'BEBBEB.B', '.BEBB..B', '..CABBBB', '..CCCCB.', '..B..B..'], '安全第一。ビリッと素早く仕事する。'],
  ['star', '星読みボルゾイ', 'SR', 'none', 3600, 1350, 5, [5, 10, 85], 32, { B: 2, D: 3, A: 28, C: 19, E: 1 },
    ['...A...C', '..AA....', '.AAAA.C.', 'BBEBB...', 'E..BBD..', '...AAABB', '..AAAABD', '..B..B.B'], '星の動きから敵の居場所を読む。'],
  ['kaji', '鍛冶屋マスティフ', 'SR', 'red', 7200, 850, 4, [30, 65, 5], 20, { B: 8, D: 7, A: 5, C: 17, E: 1 },
    ['.....AAA', '.DBBDAAA', 'DBBBBDC.', 'BEBBBBC.', 'DDDBBBCB', 'EDDAAABB', '.BBAAABB', '.BB..BB.'], '鍛えた体と大きな槌が自慢。'],
  ['todai', '灯台守バーナード', 'UR', 'yellow', 16000, 2400, 4, [20, 30, 50], 30, { B: 2, D: 8, A: 25, C: 19, E: 1 },
    ['.AAA....', 'DDDDD...', 'DEBDD...', 'BBBBD..D', 'EWWWAADB', 'CCWWWDDB', 'CCWWBBBB', '.DB..BD.'], '嵐の夜も仲間の道を照らし続ける。'],
  ['tokei', '時守りの老犬', 'UR', 'none', 10000, 3400, 5, [10, 20, 70], 30, { B: 3, D: 4, A: 29, C: 19, E: 1 },
    ['..CCC...', '.DDDDD..', 'DEDDBD..', 'BBBBDCCC', 'EWWWACWC', '.WWAACCC', '..WAAAAB', '..AB.AB.'], '大時計を背負い、時を見守る賢者。'],
];

function sprite(grid, colors, state) {
  const map = { W: 2, ...colors };
  const px = {};
  grid.forEach((row, z) => [...row].forEach((ch, x) => { if (ch !== '.') px[`${x + 1},${z + 1}`] = map[ch]; }));
  const put = (list, c) => list.forEach(([x, z]) => { px[`${x},${z}`] = c; });
  if (state === 'bite') { put([[1, 5], [2, 5], [3, 5]], 13); put([[1, 4], [1, 6]], 2); put([[2, 6], [3, 6]], map.B); }
  if (state === 'physical') { put([[2, 6], [2, 7]], map.B); put([[1, 6], [1, 7]], 2); put([[1, 5], [1, 8], [2, 8]], 19); }
  if (state === 'magic') { put([[1, 1], [2, 2], [1, 7]], map.C ?? 19); put([[2, 1], [1, 2], [2, 8], [8, 1]], 30); }
  return px;
}

const characters = PACK.map(([id, name, rarity, attr, hp, atk, speed, [bite, physical, magic], reach, colors, grid, description]) => ({
  id: `shokunin_${id}`, name, rarity, attr, hp, atk, speed, cooldown: 3, attackProbs: { bite, physical, magic },
  ranges: { bite: 10, physical: 15, magic: reach }, description, published: true,
  images: Object.fromEntries(['base', 'bite', 'physical', 'magic'].map(s => [s, sprite(grid, colors, s)])),
}));

const data = readContentFiles();
const added = characters.filter(c => !data.characters.some(x => x.id === c.id));
if (!added.length) { console.log('追加済みです'); process.exit(0); }
data.characters.push(...added);
for (const t of ['normal', 'rare']) data.gacha[t].pool = [...new Set([...data.gacha[t].pool, ...added.map(c => c.id)])];
data.updates.push({ id: 'u110', name: 'わんこ職人組 登場', version: '1.1.0', startAt: new Date().toISOString(), endAt: null, published: true,
  notice: '新キャラ12体がガチャに登場!', changes: 'C4・R4・SR2・UR2の職人わんこを追加しました。' });

const errors = validateContent(data);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
for (const n of ['characters', 'gacha', 'updates']) atomicWrite(path.join(CONTENT_DIR, `${n}.json`), JSON.stringify(data[n], null, 1));
writeManifest('追加パック: わんこ職人組12体');
console.log(`${added.length}体を追加しました`);
