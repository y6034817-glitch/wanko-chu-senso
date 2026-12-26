// コンテンツJSONの検証。問題点の配列を返す(空なら正常)。
import * as R from './rules.js';

export const CONTENT_FILES = ['characters', 'enemies', 'stages', 'gacha', 'planets', 'updates'];

const num = (v, min = 0, max = 1e9) => Number.isFinite(v) && v >= min && v <= max;
const str = v => typeof v === 'string' && v.length > 0 && v.length <= 2000;
const safeId = v => typeof v === 'string' && /^[a-z0-9_-]{1,40}$/i.test(v);

function units(list, name, isChar, err) {
  const seen = new Set();
  for (const c of list) {
    const at = `${name}:${c?.id}`;
    if (!c || !safeId(c.id) || seen.has(c.id)) { err.push(`${at} IDが不正または重複`); continue; }
    seen.add(c.id);
    if (!str(c.name)) err.push(`${at} 名前がありません`);
    if (!R.ATTRS.includes(c.attr)) err.push(`${at} 属性が不正`);
    if (isChar && !R.RARITIES.includes(c.rarity)) err.push(`${at} レアリティが不正`);
    if (!num(c.hp, 1) || !num(c.atk, 0) || !num(c.speed, 0.1, 100)) err.push(`${at} HP/攻撃力/速度が不正`);
    if (c.cooldown !== undefined && !num(c.cooldown, 0.7, 60)) err.push(`${at} クールタイムが不正`);
    const p = c.attackProbs;
    if (!p || !R.ATTACK_TYPES.every(t => num(p[t] ?? 0)) || !R.ATTACK_TYPES.some(t => p[t] > 0)) err.push(`${at} 攻撃確率が不正`);
    if (c.ranges && !Object.values(c.ranges).every(v => num(v, 1, 100))) err.push(`${at} 攻撃範囲が不正`);
    // 画像の破損は描画側で代替表示するため、ここでは止めない
  }
}

export function validateContent(c) {
  const err = [];
  for (const k of ['characters', 'enemies', 'stages', 'planets', 'updates']) if (!Array.isArray(c[k])) err.push(`${k}.json は配列である必要があります`);
  if (err.length) return err;
  units(c.characters, 'characters', true, err);
  units(c.enemies, 'enemies', false, err);
  const ids = new Set(), numbers = new Set();
  for (const s of c.stages) {
    const at = `stages:${s?.id}`;
    if (!s || !safeId(s.id) || ids.has(s.id)) { err.push(`${at} IDが不正または重複`); continue; }
    ids.add(s.id);
    if (!str(s.name) || !str(s.chapter)) err.push(`${at} 名前/章がありません`);
    if (!Number.isInteger(s.number) || s.number < 1 || numbers.has(s.number)) err.push(`${at} ステージ番号が不正または重複`);
    numbers.add(s.number);
    if (!Array.isArray(s.enemies) || !s.enemies.some(e => e.weight > 0 && c.enemies.some(x => x.id === e.id))) err.push(`${at} 敵構成が不正`);
    if (s.boss && !c.enemies.some(x => x.id === s.boss)) err.push(`${at} ボスが不正`);
    if (s.castleHp != null && !num(s.castleHp, 1)) err.push(`${at} 敵城HPが不正`);
    if (s.reward?.cans != null && !num(s.reward.cans)) err.push(`${at} 報酬の缶が不正`);
    if (s.reward?.xp != null && !num(s.reward.xp)) err.push(`${at} 報酬が不正`);
    if (s.enemyLevel && s.enemyLevel.mode !== 'auto' && !num(s.enemyLevel.value, s.enemyLevel.mode === 'fixed' ? 1 : 0)) err.push(`${at} 敵レベルが不正`);
  }
  if (!c.stages.some(s => s?.published !== false)) err.push('公開ステージがありません');
  const g = c.gacha;
  for (const t of ['normal', 'rare']) {
    const x = g?.[t];
    if (!x || !num(x.cost, 1) || !Array.isArray(x.pool) || !R.RARITIES.every(r => num(x.rates?.[r]))
      || !x.xp || !num(x.xp.min, 1) || !num(x.xp.max, x.xp.min) || !num(x.xp.bias, 0.1, 20) || !num(x.xp.step, 1)) err.push(`gacha.${t} が不正`);
  }
  if (!num(g?.xpChance, 0, 1) || !Array.isArray(g?.economy?.starters)) err.push('gacha の xpChance / economy が不正');
  return err;
}
