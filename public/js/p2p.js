// 端末どうしの直接通信(WebRTC)。接続の準備だけ PeerJS のサーバーを使う。
// 中継サーバー(TURN)は使わないので、回線によってはつながらない(その場合はサーバー経由で対戦する)。
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
const TIMEOUT = 8000;
let library = null;

// 対戦するときだけ読み込む
const load = () => library ||= new Promise((ok, ng) => {
  const s = document.createElement('script');
  s.src = 'vendor/peerjs.min.js';
  s.onload = () => ok(window.Peer);
  s.onerror = () => { library = null; s.remove(); ng(new Error('PeerJSを読み込めません')); };
  document.head.append(s);
});

// side 0 は待ち、side 1 がつなぎに行く。お互いに届くことを確認できたら成功
export async function connectPeer(options, matchId, side, now) {
  const Peer = await load();
  const name = s => `wanko-${matchId}-${s}`;
  return new Promise((ok, ng) => {
    const peer = new Peer(name(side), { config: ICE, ...options });
    let conn = null, done = false, retry = null;
    const link = {
      now: 0, onmessage: null, onclose: null,
      send: m => { if (conn?.open) conn.send(m); },
      close: () => { link.onclose = null; clearTimeout(retry); peer.destroy(); },
    };
    const fail = e => { if (done) return; done = true; clearTimeout(timer); link.close(); ng(e); };
    const ready = () => { done = true; clearTimeout(timer); ok(link); };
    const timer = setTimeout(() => fail(new Error('接続の時間切れ')), TIMEOUT);
    const use = c => {
      conn = c;
      c.on('open', () => { if (side === 0) c.send({ k: 'hello', now: now() }); });
      c.on('data', m => {
        if (done) return link.onmessage?.(m);
        if (side === 1 && m?.k === 'hello') { link.now = m.now; c.send({ k: 'ack' }); ready(); }
        else if (side === 0 && m?.k === 'ack') ready();
      });
      const closed = () => (done ? link.onclose?.() : fail(new Error('接続が切れました')));
      c.on('close', closed);
      c.on('error', closed);
      c.on('iceStateChanged', s => { if (s === 'failed' || s === 'disconnected') closed(); });
    };
    const dial = () => use(peer.connect(name(0), { reliable: true, serialization: 'json' }));
    peer.on('open', () => { if (side === 1 && !conn) dial(); });
    peer.on('connection', c => { if (side === 0 && c.peer === name(1) && !conn) use(c); else c.close(); });
    peer.on('error', e => {
      // 相手がまだ準備中なら、少し待ってもう一度
      if (side === 1 && e.type === 'peer-unavailable' && !done) retry = setTimeout(dial, 500);
      else fail(e); // 接続できた後に起きても、直接通信はそのまま続く
    });
  });
}
