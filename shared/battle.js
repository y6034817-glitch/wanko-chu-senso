// 戦闘シミュレーション。side0=左(敵/相手)、side1=右(味方)。DOM非依存・決定的。
import * as R from './rules.js';

const T = R.TICK_RATE;
const ATTACK_TICKS = Math.round(0.6 * T);
const HIT_TICK = Math.round(0.3 * T);

// setup = { seed, mode:'stage'|'pvp', sides:[{castleHp, deck:[unitDef]}], spawner? }
// unitDef = { id, rarity, attr, hp, atk, speed, cooldown, probs, ranges, evolved }
export function createBattle(setup) {
  const b = {
    setup, rng: setup.seed >>> 0, tick: 0, nextUid: 1, units: [], events: [], result: null,
    sides: setup.sides.map(s => ({
      castleHp: s.castleHp, castleMax: s.castleHp, chooru: R.CHOORU_START, level: 0, regen: (s.regen ?? 100) / 100, bonus: s.bonus || 0, haste: s.haste || 1,
      ready: s.deck.map(() => 0),
    })),
    spawnWait: setup.spawner ? Math.round(setup.spawner.interval * T) : 0,
    bossOut: false,
  };
  return b;
}

const countSide = (b, side) => b.units.reduce((n, u) => n + (u.side === side ? 1 : 0), 0);

function addUnit(b, side, def) {
  const u = {
    uid: b.nextUid++, side, def, hp: def.hp, x: side === 1 ? R.FIELD.allySpawn : R.FIELD.enemySpawn,
    cd: 0, atkT: -1, atkType: null, target: null, next: null, moving: true,
  };
  u.next = drawType(b, def);
  b.units.push(u);
  b.events.push({ e: 'spawn', uid: u.uid, side, x: u.x });
}

const drawType = (b, def) => R.weightedPick(R.ATTACK_TYPES, t => def.probs[t] || 0, R.nextRandom(b));

export function command(b, side, cmd) {
  if (b.result !== null) return false;
  const s = b.sides[side];
  if (cmd.type === 'upgrade') {
    const next = R.CHOORU[s.level + 1];
    if (!next || s.chooru < next.cost) return false;
    s.chooru -= next.cost; s.level++;
    return true;
  }
  if (cmd.type === 'spawn') {
    const def = b.setup.sides[side].deck[cmd.idx];
    if (!def) return false;
    const cost = R.COST[def.rarity];
    if (s.chooru < cost || s.ready[cmd.idx] > b.tick || countSide(b, side) >= R.UNIT_CAP) return false;
    s.chooru -= cost;
    s.ready[cmd.idx] = b.tick + Math.round(R.RESPAWN[def.rarity] * T / s.haste);
    addUnit(b, side, def);
    return true;
  }
  return false;
}

function nearest(b, u, range) {
  let best = [], dist = Infinity;
  for (const o of b.units) {
    if (o.side === u.side || o.hp <= 0) continue;
    const d = Math.abs(o.x - u.x);
    if (d > range) continue;
    if (d < dist - 1e-9) { dist = d; best = [o]; } else if (d <= dist + 1e-9) best.push(o);
  }
  if (!best.length) return null;
  return best.length === 1 ? best[0] : best[Math.floor(R.nextRandom(b) * best.length)];
}

const enemyCastleX = side => (side === 1 ? R.FIELD.enemyCastle : R.FIELD.allyCastle);

export function step(b) {
  if (b.result !== null) return b;
  b.tick++;
  for (const s of b.sides) {
    // 回復の速さは上乗せ分に左右されない
    s.chooru = Math.min(R.chooruMax(s.level, s.bonus), s.chooru + R.CHOORU[s.level].max * R.CHOORU_REGEN * s.regen / T);
  }
  const sp = b.setup.spawner;
  if (sp && --b.spawnWait <= 0 && countSide(b, 0) < R.ENEMY_CAP) {
    addUnit(b, 0, R.weightedPick(sp.pool, p => p.weight, R.nextRandom(b)).def);
    b.spawnWait = Math.round(sp.interval * T);
  } // 上限中は spawnWait<=0 のまま保留し、空きができ次第出現
  // ボスは一定時間の経過か、敵城への最初のダメージで1回だけ出現(上限とは別枠)
  if (sp?.boss && !b.bossOut && (b.tick >= sp.boss.tick || b.sides[0].castleHp < b.sides[0].castleMax)) {
    b.bossOut = true;
    addUnit(b, 0, sp.boss.def);
    b.events.push({ e: 'boss', name: sp.boss.name });
  }

  const hits = [];
  for (const u of b.units) {
    if (u.cd > 0) u.cd--;
    u.moving = false;
    if (u.atkT >= 0) {
      u.atkT++;
      if (u.atkT === HIT_TICK) hits.push(u);
      if (u.atkT >= ATTACK_TICKS) { u.atkT = -1; u.next = drawType(b, u.def); }
      continue;
    }
    const range = u.def.ranges[u.next];
    const target = nearest(b, u, range);
    const dir = u.side === 1 ? -1 : 1;
    const castleX = enemyCastleX(u.side);
    const atCastle = Math.abs(castleX - u.x) <= range;
    if (target || atCastle) {
      if (u.cd === 0) {
        u.atkT = 0; u.atkType = u.next; u.target = target ? target.uid : 'castle';
        u.cd = Math.round(u.def.cooldown * T);
        b.events.push({ e: 'attack', uid: u.uid, type: u.atkType });
      }
    } else {
      u.x += dir * u.def.speed / T;
      u.moving = true;
    }
  }

  // 命中処理(同一tickの攻撃は同時に解決)
  const castleDamage = [0, 0];
  const damaged = [];
  for (const u of hits) {
    const hit = R.nextRandom(b) < R.HIT_RATE;
    let target = null;
    if (u.target !== 'castle') {
      target = b.units.find(o => o.uid === u.target);
      // 対象が既に倒れていたら次の対象を検索
      if (!target || target.hp <= 0 || Math.abs(target.x - u.x) > u.def.ranges[u.atkType] + R.FIELD.knockback) {
        target = nearest(b, u, u.def.ranges[u.atkType]);
      }
    }
    if (!target && Math.abs(enemyCastleX(u.side) - u.x) > u.def.ranges[u.atkType] + R.FIELD.knockback) continue;
    if (!hit) continue;
    if (target) {
      // 範囲攻撃を持つ敵は、射程内の相手全員に当たる
      const targets = u.def.area ? b.units.filter(o => o.side !== u.side && o.hp > 0 && Math.abs(o.x - u.x) <= u.def.ranges[u.atkType]) : [target];
      if (!targets.includes(target)) targets.push(target);
      for (const t of targets) {
        const mult = R.attrMultiplier(u.def.attr, t.def.attr);
        damaged.push({ target: t, dmg: Math.floor(u.def.atk * mult), from: u, mult });
      }
    } else {
      const dmg = Math.floor(u.def.atk);
      castleDamage[1 - u.side] += dmg;
      b.events.push({ e: 'castle', side: 1 - u.side, dmg, type: u.atkType, attr: u.def.attr });
    }
  }
  for (const h of damaged) {
    const t = h.target;
    t.hp -= h.dmg;
    const away = t.side === 1 ? 1 : -1;
    t.x = Math.max(R.FIELD.enemySpawn, Math.min(R.FIELD.allySpawn, t.x + away * R.FIELD.knockback * (t.def.knockback ?? 1)));
    b.events.push({ e: 'hit', uid: t.uid, dmg: h.dmg, type: h.from.atkType, attr: h.from.def.attr, x: t.x, weak: h.mult > 1 });
  }
  b.units = b.units.filter(u => {
    if (u.hp > 0) return true;
    const s = b.sides[1 - u.side];
    const bonus = b.setup.mode === 'pvp' ? R.COST[u.def.rarity] * R.KILL_BONUS.pvpRate
      : u.side !== 0 ? 0 : u.def.scale ? R.KILL_BONUS.boss : R.KILL_BONUS.stage;
    const gain = Math.min(bonus, R.chooruMax(s.level, s.bonus) - s.chooru);
    s.chooru += gain;
    b.events.push({ e: 'die', uid: u.uid, x: u.x, side: u.side, gain: Math.floor(gain) });
    return false;
  });
  b.sides.forEach((s, i) => { s.castleHp = Math.max(0, s.castleHp - castleDamage[i]); });

  const [left, right] = b.sides;
  const end = (b.setup.mode === 'pvp' ? R.PVP_SECONDS : R.STAGE_MAX_SECONDS) * T;
  if (left.castleHp <= 0 || right.castleHp <= 0) {
    b.result = left.castleHp <= 0 && right.castleHp <= 0 ? 'draw' : left.castleHp <= 0 ? 1 : 0;
  } else if (b.tick >= end) {
    if (b.setup.mode !== 'pvp') b.result = 0;
    else b.result = left.castleHp === right.castleHp ? 'draw' : right.castleHp > left.castleHp ? 1 : 0;
  }
  return b;
}

// 描画・通信用の軽量スナップショット
export function snapshot(b) {
  return {
    tick: b.tick, result: b.result,
    sides: b.sides.map(s => ({ castleHp: s.castleHp, castleMax: s.castleMax, chooru: Math.floor(s.chooru), level: s.level, bonus: s.bonus, haste: s.haste, ready: s.ready })),
    units: b.units.map(u => ({
      uid: u.uid, side: u.side, id: u.def.id, x: Math.round(u.x * 100) / 100, evolved: !!u.def.evolved,
      ...(u.def.scale && { scale: u.def.scale, hpRate: Math.max(0, u.hp / u.def.hp) }),
      atk: u.atkT >= 0 ? u.atkType : null, atkT: u.atkT, moving: u.moving,
    })),
  };
}

// ステージ戦の操作ログを再現して結果を返す(サーバー検証用)
export function replay(setup, commands, endTick) {
  const b = createBattle(setup);
  const last = Math.min(endTick, R.STAGE_MAX_SECONDS * T);
  let i = 0;
  while (b.result === null && b.tick < last) {
    while (i < commands.length && commands[i].t <= b.tick) { const c = commands[i++]; command(b, c.side ?? 1, c.cmd ?? c); }
    step(b);
    b.events.length = 0;
  }
  return b;
}
