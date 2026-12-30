// Supabase接続: 匿名アカウント、Edge Function、1秒同期の対戦
import { createLockstep } from '../shared/lockstep.js';
import { store } from './backend.js';

const SESSION = 'wanko.cloud';
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

export function createCloud({ supabaseUrl, supabaseKey }) {
  const url = supabaseUrl.replace(/\/$/, '');
  const request = async (path, { body, token, keepalive } = {}) => {
    const res = await fetch(url + path, {
      method: body ? 'POST' : 'GET', keepalive,
      headers: { apikey: supabaseKey, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body), signal: keepalive ? undefined : AbortSignal.timeout(20000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || json.msg || json.message || `通信エラー ${res.status}`), { status: res.status });
    return json;
  };

  const keep = s => {
    const session = { access: s.access_token, refresh: s.refresh_token, expires: Date.now() + s.expires_in * 1000 };
    if (!store.set(SESSION, session)) throw new Error('ブラウザに保存できないためオンライン登録できません');
    return session;
  };
  let refreshing = null;
  async function token() {
    let s = store.get(SESSION);
    if (!s) return null;
    if (s.expires - Date.now() < 60000) {
      refreshing ||= request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh } })
        .then(keep).finally(() => { refreshing = null; });
      try { s = await refreshing; } catch (e) {
        const other = store.get(SESSION);             // 別のタブが先に更新した場合
        if (other && other.refresh !== s.refresh) return other.access;
        throw Object.assign(e, { status: e.status && e.status < 500 ? 401 : e.status });
      }
    }
    return s.access;
  }

  return {
    hasSession: () => !!store.get(SESSION),
    forget: () => store.set(SESSION, null),
    signUp: async () => keep(await request('/auth/v1/signup', { body: { data: {} } })),
    fn: async (op, args, opts) => request('/functions/v1/game', { body: { op, args }, token: await token(), ...opts }),
    rpc: async (name, args, opts) => request(`/rest/v1/rpc/${name}`, { body: args, token: await token(), ...opts }),
    async release(columns) {
      const [row] = await request(`/rest/v1/content_release?id=eq.1&select=${columns}`);
      if (!row) throw new Error('ゲームデータが未公開です');
      return row;
    },
  };
}

export async function cloudBackend(cloud, askProfile) {
  const api = {
    online: true, cloud: true, save: null,
    async call(op, args) {
      const tries = op === 'sync' ? 3 : 1;
      for (let i = 1; ; i++) {
        try {
          const r = await cloud.fn(op, args);
          if (r.save) api.save = r.save;
          // ほかの端末へ引き継がれた後は、登録画面に戻る
          else if (op === 'sync' && api.save) location.reload();
          return r.result;
        } catch (e) {
          if (e.status || i >= tries) throw e;
          await sleep(i * 700);
        }
      }
    },
    openMatch: () => matchSocket(cloud, api),
    // 遊んだ時間の記録。失敗しても遊びには影響させない
    ping: end => cloud.rpc('w_ping', { p_end: end }, { keepalive: end }).catch(() => {}),
    transfer: code => api.call('transfer', { code }),
    forget: () => {},
  };
  if (cloud.hasSession()) await api.call('sync');
  for (let error = '', last = {}; !api.save;) {
    last = await askProfile(error, last);
    if (!cloud.hasSession()) await cloud.signUp();
    try { await api.call('join', last); } catch (e) { if (e.status !== 400) throw e; error = e.message; }
  }
  return api;
}

// 既存の対戦画面がそのまま使えるように、WebSocketと同じ形で振る舞う
function matchSocket(cloud, api) {
  let closed = false, matchId = null, ended = false, loop = null, frame = null, rtt = 0;
  let queue = [], batch = null, batchNo = Math.floor(Date.now() / 1000) % 1000000000;
  const sock = {
    readyState: 1,
    send(text) {
      const m = JSON.parse(text);
      if (m.type === 'ping') return emit({ type: 'pong', t: Date.now() - rtt });
      if (m.type === 'cmd') {
        const c = m.cmd.type === 'spawn' ? ['spawn', m.cmd.idx] : ['upgrade'];
        if (queue.length < 6 && !queue.some(q => q[0] === c[0] && q[1] === c[1])) queue.push(c);
      }
    },
    close() {
      if (closed) return;
      shutdown();
      // 自分から抜けた場合はサーバーへ通知(試合中なら敗北)
      if (!ended) cloud.fn(matchId ? 'matchLeave' : 'matchCancel', { matchId }, { keepalive: true }).catch(() => {});
    },
  };
  const emit = data => sock.onmessage?.({ data: JSON.stringify(data) });
  const shutdown = () => {
    closed = true; sock.readyState = 3;
    clearTimeout(loop); clearInterval(frame);
    removeEventListener('pagehide', sock.close);
  };
  const drop = () => { if (!closed) { shutdown(); sock.onclose?.(); } };
  addEventListener('pagehide', sock.close);

  async function start() {
    try {
      let joined;
      for (let first = true; ; first = false) {
        joined = await api.call('matchJoin');
        if (closed) {   // 検索中にキャンセルした直後にマッチした場合
          if (joined.state === 'matched') cloud.fn('matchLeave', { matchId: joined.matchId }).catch(() => {});
          else cloud.fn('matchCancel', {}).catch(() => {});
          return;
        }
        if (joined.state === 'matched') break;
        if (first) emit({ type: 'waiting' });
        await sleep(2000);
      }
      play(joined);
    } catch (e) {
      if (!closed) { emit({ type: 'error', message: e.message }); drop(); }
    }
  }

  function play({ matchId: id, side, starts, now, setup, opponent }) {
    matchId = id;
    const sim = createLockstep(setup);
    let offset = now - Date.now(), lastOk = Date.now(), lastFinish = 0, pending = [];
    const serverTick = () => Math.floor((Date.now() + offset - starts) / 50);
    emit({ type: 'matched', side, prepSeconds: Math.max(0, (starts - now) / 1000), deck: setup.sides[side].deck, opponent });

    const flushState = () => {
      const b = sim.battle;
      if (b.tick < 1) return;
      emit({ type: 'state', events: pending.splice(0), state: {
        tick: b.tick, result: b.result,
        sides: b.sides.map(s => ({ castleHp: s.castleHp, castleMax: s.castleMax, chooru: Math.floor(s.chooru), level: s.level, bonus: s.bonus, haste: s.haste, ready: s.ready })),
        units: b.units.map(u => ({ uid: u.uid, side: u.side, id: u.def.id, x: u.x, evolved: !!u.def.evolved, atk: u.atkT >= 0 ? u.atkType : null, atkT: u.atkT, moving: u.moving })),
      } });
    };

    const finish = async () => {
      if (ended || closed || Date.now() - lastFinish < 1000) return;
      lastFinish = Date.now();
      const r = await api.call('matchFinish', { matchId });
      if (closed || r.state === 'pending') return;
      ended = true;
      if (r.state === 'cancelled') { emit({ type: 'cancelled' }); return shutdown(); }
      pending.push(...sim.advance(Math.max(serverTick(), 0)));
      flushState();
      emit({ ...r, type: 'end', state: { tick: sim.battle.tick, result: sim.battle.result, sides: sim.battle.sides, units: [] }, events: [], save: api.save });
      shutdown();
    };

    frame = setInterval(() => {
      pending.push(...sim.advance(serverTick()));
      if (pending.length > 200) pending.splice(0, pending.length - 200);
      flushState();
    }, 50);

    // 1秒ごとの静的な同期(送る: 操作 / 受け取る: 差分の操作と状態)
    const sync = async () => {
      if (closed) return;
      const sentAt = Date.now();
      // 届いたと確認できるまで、同じ番号で送り直す
      if (!batch && queue.length) batch = { no: ++batchNo, cmds: queue.splice(0) };
      try {
        const r = await cloud.rpc('w_match_sync', { p_match: matchId, p_after: sim.lastSeq, p_cmds: batch?.cmds || [], p_batch: batch?.no || 0 });
        if (r.accepted) batch = null;
        const got = Date.now();
        rtt = got - sentAt; lastOk = got;
        offset = r.now + rtt / 2 - got;
        sim.add(r.cmds);
        if (r.status !== 'active' || sim.battle.result !== null || r.idle > 10000) await finish();
      } catch (e) {
        if (Date.now() - lastOk > 10000) return drop();
      }
      if (!closed) loop = setTimeout(sync, Math.max(100, 1000 - (Date.now() - sentAt)));
    };
    sync();
  }

  queueMicrotask(() => { sock.onopen?.(); start(); });
  return sock;
}
