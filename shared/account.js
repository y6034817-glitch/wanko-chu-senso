// プレイヤーデータ操作。オンライン時はサーバー、オフライン時はブラウザで実行する。
import * as R from './rules.js';
import { replay } from './battle.js';

export const SAVE_VERSION = 1;
export class GameError extends Error {}
const fail = m => { throw new GameError(m); };
// __proto__ などの組み込み名を所持キャラと誤認しない
const owns = (save, id) => typeof id === 'string' && Object.hasOwn(save.chars, id);

export const published = list => list.filter(x => x.published !== false);

export function newSave(content, playerId) {
  const eco = content.gacha.economy;
  const save = {
    version: SAVE_VERSION, playerId, tier: 1, xp: eco.startXp, cans: eco.startCans,
    chars: {}, castleLevel: 1, chooruLevel: 1, walletLevel: 1, deployLevel: 1, formation: [], unlocked: [], cleared: [], gachaHistory: [],
    settings: { reduceFx: false },
  };
  for (const id of eco.starters) if (content.characters.some(c => c.id === id)) {
    save.chars[id] = { level: 1, extra: 0 };
    save.formation.push(id);
  }
  return refreshUnlocks(save, content);
}

// 旧形式や欠けた項目を補完(未知の項目は保持して互換性を保つ)
export function migrate(save, content, playerId) {
  const base = newSave(content, playerId);
  if (!save || typeof save !== 'object') return base;
  const out = { ...base, ...save, version: SAVE_VERSION };
  out.chars = save.chars && typeof save.chars === 'object' ? save.chars : base.chars;
  out.settings = { ...base.settings, ...save.settings };
  for (const k of ['formation', 'unlocked', 'cleared', 'gachaHistory']) if (!Array.isArray(out[k])) out[k] = base[k];
  return refreshUnlocks(out, content);
}

export const orderedStages = content => published(content.stages).slice().sort((a, b) => a.number - b.number);

export function refreshUnlocks(save, content) {
  const stages = orderedStages(content);
  const cleared = new Set(save.cleared), open = new Set(save.unlocked);
  stages.forEach((s, i) => {
    const u = s.unlock || { type: 'previous' };
    const ok = u.type === 'open' || i === 0 || cleared.has(s.id)
      || (u.type === 'stage' ? cleared.has(u.stageId) : u.type === 'previous' && cleared.has(stages[i - 1].id));
    if (ok) open.add(s.id);
  });
  save.unlocked = [...open];
  return save;
}

export const isEvolved = level => level >= R.EVOLVE_LEVEL;

export function unitDef(c, level) {
  return {
    id: c.id, rarity: c.rarity, attr: c.attr, hp: R.charStat(c.hp, level), atk: R.charStat(c.atk, level),
    speed: c.speed, cooldown: c.cooldown ?? R.ATTACK_COOLDOWN, probs: c.attackProbs,
    ranges: { ...R.DEFAULT_RANGE, ...c.ranges }, evolved: isEvolved(level),
  };
}

export const deckOf = (save, content) => save.formation
  .map(id => content.characters.find(c => c.id === id && owns(save, id)))
  .filter(Boolean)
  .map(c => unitDef(c, save.chars[c.id].level));

export const enemyLevelFor = (save, stage) => {
  const auto = save.cleared.length + 1;
  const cfg = stage.enemyLevel || {};
  return cfg.mode === 'fixed' ? cfg.value : auto + (cfg.mode === 'bonus' ? cfg.value : 0);
};

export const castleSide = save => ({ castleHp: R.castleHp(save.castleLevel), regen: R.chooruSpeed(save.chooruLevel || 1), bonus: R.walletBonus(save.walletLevel || 1), haste: R.haste(save.deployLevel || 1) });

export function stageSetup(save, content, stageId, seed) {
  const stage = orderedStages(content).find(s => s.id === stageId) || fail('ステージが見つかりません');
  if (!save.unlocked.includes(stageId)) fail('このステージは未解放です');
  const deck = deckOf(save, content);
  if (!deck.length) fail('編成にキャラクターがいません');
  const level = enemyLevelFor(save, stage);
  const enemyDef = base => ({
    ...unitDef({ ...base, rarity: 'C' }, 1), hp: R.enemyStat(base.hp, level), atk: R.enemyStat(base.atk, level),
  });
  const pool = stage.enemies.map(e => {
    const base = content.enemies.find(x => x.id === e.id);
    return base && e.weight > 0 && { weight: e.weight, def: enemyDef(base) };
  }).filter(Boolean);
  const bossBase = stage.boss && content.enemies.find(x => x.id === stage.boss);
  const boss = bossBase && {
    name: bossBase.name, tick: (bossBase.appearSeconds ?? 30) * R.TICK_RATE,
    def: { ...enemyDef(bossBase), area: !!bossBase.area, knockback: bossBase.knockback ?? 1, scale: bossBase.scale ?? 2 },
  };
  if (!pool.length) fail('このステージの敵データが不正です');
  return {
    seed, mode: 'stage', stageId, enemyLevel: level,
    sides: [{ castleHp: stage.castleHp ?? R.enemyCastleHp(stage.number), deck: [] }, { ...castleSide(save), deck }],
    spawner: { interval: stage.spawnInterval ?? 3, pool, ...(boss && { boss }) },
  };
}

export function finishStage(save, content, setup, commands, endTick) {
  if (!Array.isArray(commands) || commands.length > 5000) fail('操作ログが不正です');
  const clean = commands.filter(c => c && Number.isInteger(c.t)).sort((a, b) => a.t - b.t);
  const b = replay(setup, clean, endTick | 0);
  const stage = content.stages.find(s => s.id === setup.stageId) || fail('ステージが見つかりません');
  if (b.result !== 1) return { win: false, xp: 0, cans: 0 };
  const first = !save.cleared.includes(stage.id);
  const xp = stage.reward?.xp ?? stage.number * 1000;
  const eco = content.gacha.economy;
  const cans = first ? stage.reward?.cans ?? eco.firstClearCans : eco.replayClearCans;
  save.xp += xp; save.cans += cans; save.tier += 1;
  if (first) save.cleared.push(stage.id);
  refreshUnlocks(save, content);
  return { win: true, xp, cans, first };
}

function gainCharacter(save, id) {
  const own = save.chars[id];
  if (!own) { save.chars[id] = { level: 1, extra: 0 }; return { isNew: true, level: 1, extra: 0 }; }
  const before = own.level;
  if (own.level < R.MAX_LEVEL) own.level++; else own.extra++;
  return { isNew: false, level: own.level, extra: own.extra, evolved: before < R.EVOLVE_LEVEL && isEvolved(own.level) };
}

const eventActive = (ev, now) => (!ev.startAt || now >= Date.parse(ev.startAt)) && (!ev.endAt || now <= Date.parse(ev.endAt));

// レアガチャは期間限定の開催中、限定キャラがいるレアリティは限定だけにし、空くレアリティは常設で埋める
export function limitedPool(content, type, now) {
  if (type !== 'rare') return [];
  const ids = new Set((content.gacha.rare.events || []).filter(ev => eventActive(ev, now)).flatMap(ev => ev.ids));
  return published(content.characters).filter(c => ids.has(c.id));
}

export function gachaPool(content, type, now) {
  const g = content.gacha[type];
  const ids = new Set(g.pool);
  for (const ev of g.events || []) {
    if (eventActive(ev, now)) ev.ids.forEach(i => ids.add(i));
    else ev.ids.forEach(i => ids.delete(i));
  }
  const limited = limitedPool(content, type, now);
  const taken = new Set(limited.map(c => c.rarity));
  return published(content.characters).filter(c => ids.has(c.id) && (!taken.has(c.rarity) || limited.includes(c)));
}

export function pullGacha(save, content, type, count, rand = Math.random, now = Date.now()) {
  if (!['normal', 'rare'].includes(type) || ![1, 10].includes(count)) fail('ガチャの指定が不正です');
  const g = content.gacha[type];
  const price = g.cost * count;
  if (save.cans < price) fail('わんこ缶が足りません');
  const pool = gachaPool(content, type, now);
  if (!pool.length) fail('排出キャラクターがありません');
  save.cans -= price;
  const results = [];
  for (let i = 0; i < count; i++) {
    if (rand() < content.gacha.xpChance) {
      const { min, max, bias, step } = g.xp;
      const xp = Math.min(max, Math.max(min, Math.round((min + (max - min) * rand() ** bias) / step) * step));
      save.xp += xp;
      results.push({ kind: 'xp', xp });
      continue;
    }
    // 排出対象がいないレアリティは抽選から除く
    const rarities = R.RARITIES.filter(r => pool.some(c => c.rarity === r));
    const rarity = R.weightedPick(rarities, r => g.rates[r], rand());
    const list = pool.filter(c => c.rarity === rarity);
    const c = list[Math.floor(rand() * list.length)];
    results.push({ kind: 'char', id: c.id, rarity, ...gainCharacter(save, c.id) });
  }
  save.gachaHistory = [...save.gachaHistory, ...results.map(r => ({ at: now, type, ...r }))].slice(-100);
  return results;
}

export function levelUp(save, content, target) {
  const key = target === 'castle' ? 'castleLevel' : target === 'chooru' ? 'chooruLevel' : target === 'wallet' ? 'walletLevel' : target === 'deploy' ? 'deployLevel' : null;
  const obj = key ? null : (owns(save, target) ? save.chars[target] : fail('未所持のキャラクターです'));
  const lv = obj ? obj.level : save[key] || 1;
  if (lv >= (obj ? R.MAX_LEVEL : target === 'wallet' ? R.WALLET_MAX : target === 'deploy' ? R.HASTE_MAX : R.CASTLE_MAX)) fail('最大レベルです');
  const cost = obj ? R.xpToNext(lv) : R.castleXp(lv);
  if (save.xp < cost) fail('XPが足りません');
  save.xp -= cost;
  if (obj) obj.level++; else save[key] = lv + 1;
  return { level: lv + 1, evolved: !!obj && lv + 1 === R.EVOLVE_LEVEL };
}

export function buyXp(save, cans) {
  if (!Number.isInteger(cans) || cans <= 0 || cans % 10) fail('わんこ缶は10個単位で指定してください');
  if (save.cans < cans) fail('わんこ缶が足りません');
  save.cans -= cans;
  save.xp += cans * 100;
  return { xp: cans * 100 };
}

export function setFormation(save, ids) {
  if (!Array.isArray(ids)) fail('編成が不正です');
  const list = [...new Set(ids)].filter(id => owns(save, id));
  if (!list.length || list.length > R.FORMATION_SIZE) fail(`編成は1〜${R.FORMATION_SIZE}体です`);
  save.formation = list;
  return {};
}

export function setSettings(save, s) {
  save.settings = { reduceFx: !!s?.reduceFx };
  return {};
}

export const NAME_MAX = 12;
export function cleanName(value) {
  const name = String(value ?? '').replace(/[\p{C}]/gu, '').trim();
  return name && [...name].length <= NAME_MAX ? name : null;
}
export function setName(save, value) {
  save.name = cleanName(value) || fail(`名前は1〜${NAME_MAX}文字で入力してください`);
  return {};
}

// ---------- ログインボーナス・配布・DPRコード ----------
export const CODE_LENGTH = 70;
export const cleanCode = value => String(value ?? '').normalize('NFKC').replace(/\s/g, '');

// 引き継ぎコード: 26文字。見間違えやすい文字は使わず、記号は # ; *
export const TRANSFER_LENGTH = 26;
const TRANSFER_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789#;*';
export const isTransferCode = code => code.length === TRANSFER_LENGTH && /^[A-Za-z0-9#;*]+$/.test(code);
export function newTransferCode() {
  let code = '';
  do {
    code = '';
    while (code.length < TRANSFER_LENGTH) {
      const [n] = crypto.getRandomValues(new Uint8Array(1));
      if (n < 256 - (256 % TRANSFER_CHARS.length)) code += TRANSFER_CHARS[n % TRANSFER_CHARS.length];
    }
  } while (!/[#;*]/.test(code));
  return code;
}
export const jstDate = now => new Date(now + 9 * 3600_000).toISOString().slice(0, 10);   // 日本時間の0時で切り替え

export function claimLogin(save, content, now = Date.now(), gifts = []) {
  const eco = content.gacha.economy;
  const date = jstDate(now);
  let bonus = 0;
  if (!save.loginDate || date > save.loginDate) {      // 端末の時計を戻しても二重に受け取れない
    bonus = save.dpr ? eco.dprLoginCans ?? 2000 : eco.loginCans ?? 75;
    save.loginDate = date;
    save.loginDays = (save.loginDays || 0) + 1;
  }
  const claimed = new Set(save.claimedGifts || []);
  const got = gifts.filter(g => !claimed.has(g.id)).map(g => ({ cans: g.cans, message: g.message }));
  gifts.forEach(g => claimed.add(g.id));
  save.claimedGifts = [...claimed];
  save.cans += bonus + got.reduce((n, g) => n + g.cans, 0);
  return { bonus, gifts: got, days: save.loginDays };
}

// ランキング。同じ値は同じ順位。players は登録が古い順に渡す
export const RANKING_KINDS = ['tier', 'cleared'];
export function ranking(players, meId, kind) {
  const list = players.filter(p => p.save.name)
    .map(p => ({ id: p.id, name: p.save.name, tier: p.tier, cleared: p.save.cleared?.length || 0 }))
    .sort((a, b) => b[kind] - a[kind]);
  list.forEach((p, i) => { p.rank = i && list[i - 1][kind] === p[kind] ? list[i - 1].rank : i + 1; });
  const view = ({ id, ...p }) => p;
  const mine = list.find(p => p.id === meId);
  return { top: list.slice(0, 50).map(p => ({ ...view(p), me: p.id === meId })), me: mine ? view(mine) : null, total: list.length };
}

// 管理ページからの編集。指定された項目だけを変える。stage は「この番号までクリア済み」(報酬は配らない)
export function adminEdit(save, content, { cans, xp, stage, tier }) {
  const whole = (v, name) => (Number.isInteger(v) && v >= 0 && v <= 1e9 ? v : fail(`${name}は0以上の整数で入力してください`));
  if (cans !== undefined) save.cans = whole(cans, 'わんこ缶');
  if (xp !== undefined) save.xp = whole(xp, 'XP');
  if (tier !== undefined) save.tier = whole(tier, 'TIER') || fail('TIERは1以上で入力してください');
  if (stage !== undefined) {
    whole(stage, 'ステージ番号');
    save.cleared = orderedStages(content).filter(s => s.number <= stage).map(s => s.id);
    save.unlocked = [];
    refreshUnlocks(save, content);
  }
  return save;
}
// クリア済みの中でいちばん大きいステージ番号
export function progressOf(save, content) {
  const cleared = new Set(save.cleared);
  return orderedStages(content).reduce((n, s) => (cleared.has(s.id) ? Math.max(n, s.number) : n), 0);
}
