// 対戦の同期計算: 両端末がサーバーの決めた時刻で操作を実行し、同じ戦闘を再現する
import { createBattle, command, step } from './battle.js';

export const toCommand = ([seq, side, tick, type, idx]) => ({ seq, side, t: tick, cmd: { type, idx } });

// 記録の1件 [side, tick, type, idx]
export const fromLog = ([side, tick, type, idx]) => ({ seq: 0, side, t: tick, cmd: { type, idx } });
const key = c => `${c.side},${c.t},${c.cmd.type},${c.cmd.idx ?? ''}`;
// どの端末・サーバーでも同じ順番で実行する(P2Pでは通し番号がないため)
const order = (x, y) => x.t - y.t || x.side - y.side || String(x.cmd.type).localeCompare(y.cmd.type) || (x.cmd.idx ?? 0) - (y.cmd.idx ?? 0);
export const ordered = list => [...new Map(list.map(c => [key(c), c])).values()].sort(order);

// 途中経過の写し(setup と unit の定義は変わらないので共有する)
const copy = b => ({ ...b, units: b.units.map(u => ({ ...u })), sides: b.sides.map(s => ({ ...s, ready: [...s.ready] })), events: [] });
const SAVE_EVERY = 20; // 1秒ごと

export function createLockstep(setup) {
  let b = createBattle(setup), list = [], next = 0, seen = 0;
  const saved = [copy(b)];
  const run = target => {
    const events = [];
    while (b.result === null && b.tick < target) {
      while (next < list.length && list[next].t <= b.tick) { const c = list[next++]; command(b, c.side, c.cmd); }
      step(b);
      events.push(...b.events.splice(0));
      if (b.tick % SAVE_EVERY === 0 && saved.at(-1).tick < b.tick) saved.push(copy(b));
    }
    return events;
  };
  const merge = commands => {
    const known = new Set(list.map(key));
    const fresh = ordered(commands).filter(c => !known.has(key(c)));
    if (!fresh.length) return;
    list = [...list, ...fresh].sort(order);
    // 通信遅延で過去の操作が届いたら、その直前の途中経過から計算し直す
    const first = fresh[0].t; // fresh は時刻順
    if (first < b.tick) {
      const now = b.tick;
      while (saved.length > 1 && saved.at(-1).tick > first) saved.pop();
      b = copy(saved.at(-1));
      next = list.findIndex(c => c.t >= b.tick);
      run(now);
    }
  };
  return {
    get battle() { return b; },
    get lastSeq() { return seen; },
    // 今わかっている操作すべて(記録の形)
    log: () => list.map(c => [c.side, c.t, c.cmd.type, c.cmd.idx ?? null]),
    add(rows) {
      for (const r of rows) seen = Math.max(seen, r[0]);
      merge(rows.map(toCommand));
    },
    addLog: rows => merge(rows.map(fromLog)),
    advance: run,
  };
}
