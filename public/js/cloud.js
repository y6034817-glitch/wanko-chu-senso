// Supabase接続: 匿名アカウント、Edge Function、対戦(P2P、だめならサーバー経由)
import { createLockstep } from '../shared/lockstep.js';
import { connectPeer } from './p2p.js';
import { store } from './backend.js';

const SESSION = 'wanko.cloud';
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

export function createCloud({ supabaseUrl, supabaseKey, peer }) {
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
    peer, // 接続の準備に使うサーバー(空ならPeerJSの公開サーバー)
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

// 既存の対戦画面がそのまま使えるように、WebSocketと同じ形で振る舞う。
// 操作はまずP2P(端末どうし)で送り合い、つながらないときはサーバー経由(1秒同期)にする。
const BEAT = 200;   // 直接通信では0.2秒ごとに時計と操作の数を確かめる
const NOTICE = {
  p2p: '⚡ 直接通信で対戦します',
  server: '⚠ 直接通信できませんでした。サーバー経由で対戦します(操作の反映が少し遅くなります)',
  switched: '⚠ 通信方式を切り替えます(サーバー経由になります)',
};
function matchSocket(cloud, api) {
  let closed = false, matchId = null, ended = false, loop = null, frame = null, rtt = 0;
  let queue = [], queuedAt = 0, sendMs = null, batch = null, batchNo = Math.floor(Date.now() / 1000) % 1000000000;
  let link = null, mode = 'connecting', sendP2P = () => {};
  const sock = {
    readyState: 1,
    send(text) {
      const m = JSON.parse(text);
      // 画面の表示用。直接通信は片道の時間、サーバー経由は押してから送れるまでの時間
      if (m.type === 'ping') {
        if (mode === 'p2p') return emit({ type: 'pong', mode, ms: rtt ? Math.round(rtt / 2) : null });
        return emit({ type: 'pong', mode, ms: sendMs ?? (rtt ? 500 + rtt : null) });
      }
      if (m.type === 'cmd') {
        const c = m.cmd.type === 'spawn' ? ['spawn', m.cmd.idx] : ['upgrade'];
        if (mode === 'p2p') return sendP2P(c);
        if (queue.length < 6 && !queue.some(q => q[0] === c[0] && q[1] === c[1])) {
          if (!queue.length) queuedAt = Date.now();
          queue.push(c);
        }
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
    clearTimeout(loop); clearInterval(frame); link?.close();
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
    let uploaded = true, endAt = 0;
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
      if (closed || ended || r.state === 'pending') return;
      ended = true;
      if (r.state === 'cancelled') { emit({ type: 'cancelled' }); return shutdown(); }
      pending.push(...sim.advance(Math.max(serverTick(), 0)));
      flushState();
      emit({ ...r, type: 'end', state: { tick: sim.battle.tick, result: sim.battle.result, sides: sim.battle.sides, units: [] }, events: [], save: api.save });
      shutdown();
    };

    const submit = change => cloud.rpc('w_match_submit', { p_match: matchId, p_log: sim.log(), p_switch: change });

    // ---------- 直接通信 ----------
    // サーバー経由へ切り替える。相手は接続が切れたことで気づき、同じように切り替える
    const useServer = () => {
      if (closed || mode === 'db') return;
      const notice = mode === 'p2p' ? NOTICE.switched : NOTICE.server;
      mode = 'db';
      uploaded = false;
      rtt = 0;
      link?.close(); link = null;
      clearTimeout(loop);
      lastOk = Date.now();
      if (!endAt) emit({ type: 'notice', text: notice });   // 決着後は知らせない
      sync();
    };
    // 決着: 操作の記録を送って、サーバーに確認してもらう
    const report = async () => {
      if (closed || ended || mode !== 'p2p') return;
      try {
        if (!endAt) endAt = Date.now();
        await submit(false);
        if (mode === 'p2p') await finish();
        lastOk = Date.now();
      } catch (e) {
        if (Date.now() - lastOk > 30000) return drop();
      }
      if (!closed && !ended && mode === 'p2p') loop = setTimeout(report, 1000);
    };
    async function connect() {
      let heard = Date.now(), watch = null;
      try {
        link = await connectPeer(cloud.peer, matchId, side, () => Date.now() + offset);
      } catch (e) {
        console.warn('P2P:', e.message);
        return useServer();
      }
      if (closed || mode !== 'connecting') return link.close();
      if (link.now) offset = link.now - Date.now(); // 2台の時計を合わせる
      mode = 'p2p';
      rtt = 0;
      // 押した瞬間に実行する。相手には届いた時点で、同じ時刻にさかのぼって反映される
      const add = c => {
        const tick = Math.max(serverTick(), sim.battle.tick);
        if (tick < 0 || tick >= 6000 || sim.battle.result !== null) return;
        const row = [side, tick, c[0], c[1] ?? null];
        sim.addLog([row]);
        link.send({ k: 'cmd', row });
        pending.push(...sim.advance(tick + 1));
        flushState();
      };
      sendP2P = add;
      queue.splice(0).forEach(add);
      const rows = s => sim.log().filter(r => r[0] === s);
      // 相手の側の操作だけを受け付ける
      const receive = r => {
        if (Array.isArray(r) && r[0] === 1 - side && Number.isInteger(r[1]) && r[1] >= 0 && r[1] < 6000
          && (r[2] === 'upgrade' || (r[2] === 'spawn' && Number.isInteger(r[3])))) sim.addLog([r]);
      };
      link.onmessage = msg => {
        heard = Date.now();
        if (msg?.k === 'cmd') { receive(msg.row); pending.push(...sim.advance(serverTick())); flushState(); }
        else if (msg?.k === 'hb') {
          if (Number.isFinite(msg.t)) link.send({ k: 'hr', t: msg.t, now: Date.now() + offset });
          if (msg.n > rows(1 - side).length) link.send({ k: 'need' });   // 抜けている操作を送り直してもらう
        } else if (msg?.k === 'need') link.send({ k: 'all', rows: rows(side) });
        else if (msg?.k === 'all' && Array.isArray(msg.rows)) msg.rows.forEach(receive);
        else if (msg?.k === 'hr') {
          const took = Date.now() - msg.t;   // 往復の時間
          rtt = rtt ? rtt * 0.7 + took * 0.3 : Math.max(took, 1);
          // 片方の時計に合わせる。ずれは少しずつ直して、画面が飛ばないようにする
          if (side === 1 && took < 1000 && Number.isFinite(msg.now)) offset += (msg.now + took / 2 - Date.now() - offset) * 0.2;
        }
      };
      link.onclose = () => { if (!ended) useServer(); };
      emit({ type: 'notice', text: NOTICE.p2p, direct: true });
      // 生存確認もかねる。3.5秒何も届かなければ切り替える
      let last = Date.now();
      watch = setInterval(() => {
        if (closed || mode !== 'p2p') return clearInterval(watch);
        link.send({ k: 'hb', t: Date.now(), n: rows(side).length });
        if (Date.now() - last > 3000) heard = Date.now(); // 自分の画面が止まっていた直後は待つ
        last = Date.now();
        if (Date.now() - heard > 3500) useServer();
      }, BEAT);
    }

    frame = setInterval(() => {
      pending.push(...sim.advance(serverTick()));
      if (pending.length > 200) pending.splice(0, pending.length - 200);
      flushState();
      // 決着してから1秒待ち(遅れて届く操作を受け取る)、記録を送る
      if (mode === 'p2p' && !endAt && (sim.battle.result !== null || serverTick() >= 6000)) {
        endAt = Date.now() + 1000;
        loop = setTimeout(() => {
          if (sim.battle.result !== null || serverTick() >= 6000) report();
          else endAt = 0;
        }, 1000);
      }
    }, 50);

    // ---------- サーバー経由 ----------
    // 1秒ごとの静的な同期(送る: 操作 / 受け取る: 差分の操作と状態)
    async function sync() {
      if (closed) return;
      const sentAt = Date.now();
      try {
        if (!uploaded) { await submit(true); uploaded = true; }
        // 届いたと確認できるまで、同じ番号で送り直す
        if (!batch && queue.length) batch = { no: ++batchNo, cmds: queue.splice(0), at: queuedAt };
        const r = await cloud.rpc('w_match_sync', { p_match: matchId, p_after: sim.lastSeq, p_cmds: batch?.cmds || [], p_batch: batch?.no || 0 });
        const got = Date.now();
        if (r.accepted && batch) { sendMs = got - batch.at; batch = null; }
        rtt = got - sentAt; lastOk = got;
        offset = r.now + rtt / 2 - got;
        sim.add(r.cmds);
        if (r.status !== 'active' || sim.battle.result !== null || r.idle > 10000) await finish();
      } catch (e) {
        if (Date.now() - lastOk > 10000) return drop();
      }
      if (!closed) loop = setTimeout(sync, Math.max(100, 1000 - (Date.now() - sentAt)));
    }
    connect();
  }

  queueMicrotask(() => { sock.onopen?.(); start(); });
  return sock;
}
