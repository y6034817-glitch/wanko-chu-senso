// 対戦の同期計算: 両端末がサーバーの決めた時刻で操作を実行し、同じ戦闘を再現する
import { createBattle, command, step } from './battle.js';

export const toCommand = ([seq, side, tick, type, idx]) => ({ seq, side, t: tick, cmd: { type, idx } });

export function createLockstep(setup) {
  let b = createBattle(setup), list = [], next = 0;
  const run = target => {
    const events = [];
    while (b.result === null && b.tick < target) {
      while (next < list.length && list[next].t <= b.tick) { const c = list[next++]; command(b, c.side, c.cmd); }
      step(b);
      events.push(...b.events.splice(0));
    }
    return events;
  };
  return {
    get battle() { return b; },
    get lastSeq() { return list.reduce((m, c) => Math.max(m, c.seq), 0); },
    add(rows) {
      const known = new Set(list.map(c => c.seq));
      const fresh = rows.map(toCommand).filter(c => !known.has(c.seq));
      if (!fresh.length) return;
      list = [...list, ...fresh].sort((x, y) => x.t - y.t || x.seq - y.seq);
      // 通信遅延で過去の操作が届いたら、最初から計算し直す
      if (fresh.some(c => c.t < b.tick)) { const now = b.tick; b = createBattle(setup); next = 0; run(now); }
    },
    advance: run,
  };
}
