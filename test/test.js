// ルール・サーバーAPI・対戦通信の自動テスト: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as R from '../shared/rules.js';
import * as A from '../shared/account.js';
import { createBattle, command, step, replay } from '../shared/battle.js';
import { getContent, ROOT } from '../server/content.js';
import crypto from 'node:crypto';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('OK', name); };
const C = getContent().data;

await test('仕様の数値', () => {
  assert.equal([...Array(19)].reduce((s, _, i) => s + R.xpToNext(i + 1), 0), 45000 + 200000);
  assert.equal(R.xpToNext(19), 29000);
  assert.equal(R.castleHp(20), 14500);
  assert.equal(R.enemyCastleHp(47), 9700);
  assert.equal(Math.round(R.charStat(100, 9)), 140);
  assert.equal(Math.round(R.charStat(100, 20)), 234);   // 195% × 進化1.2
  assert.equal(Math.round(R.enemyStat(100, 50)), 198);
  assert.equal(R.attrMultiplier('red', 'green'), 2);
  assert.equal(R.attrMultiplier('green', 'red'), 1);
  assert.equal(R.sha256('わんこ'.repeat(50)), crypto.createHash('sha256').update('わんこ'.repeat(50)).digest('hex'));
});

await test('ステージ数', () => {
  const count = c => C.stages.filter(s => s.chapter === c).length;
  assert.deepEqual([count('japan'), count('world'), count('space'), count('past_japan'), count('past_world')], [47, 64, 10, 47, 64]);
});

await test('ログインボーナスは日本時間の1日1回', () => {
  const save = A.newSave(C, 'x'), start = save.cans;
  const day = Date.parse('2026-12-25T23:59:00+09:00');
  assert.equal(A.claimLogin(save, C, day).bonus, 75);
  assert.equal(A.claimLogin(save, C, day + 30_000).bonus, 0);
  assert.equal(A.claimLogin(save, C, day + 120_000).bonus, 75);
  assert.equal(A.claimLogin(save, C, day).bonus, 0);          // 時計を戻しても増えない
  assert.equal(save.cans, start + 150);
});

await test('ランキングの同順位と表示項目', () => {
  const p = (id, tier) => ({ id, tier, save: { name: id, cleared: [] } });
  const r = A.ranking([p('a', 2), p('b', 5), p('c', 5)], 'a', 'tier');
  assert.deepEqual(r.top.map(x => [x.name, x.rank]), [['b', 1], ['c', 1], ['a', 3]]);
  assert.equal(r.me.rank, 3);
  assert.ok(!('id' in r.top[0]));
});

await test('敵を倒すとちゅ～～るが増える', () => {
  const save = A.newSave(C, 'x');
  const b = createBattle(A.stageSetup(save, C, A.orderedStages(C)[0].id, 1));
  command(b, 1, { type: 'spawn', idx: 0 });
  while (!b.units.some(u => u.side === 0)) step(b);
  b.units.find(u => u.side === 0).hp = 0;
  b.events.length = 0;
  const before = b.sides[1].chooru;
  step(b);
  const die = b.events.find(e => e.e === 'die');
  assert.equal(die.gain, R.KILL_BONUS.stage);
  assert.ok(b.sides[1].chooru >= before + R.KILL_BONUS.stage);
});

await test('限定開催中はSR・URが限定だけ、C・Rは常設', () => {
  const during = Date.parse('2026-12-26T12:00:00+09:00'), after = Date.parse('2027-02-01T00:00:00+09:00');
  const ids = C.gacha.rare.events[0].ids;
  const high = list => list.filter(c => c.rarity === 'SR' || c.rarity === 'UR').map(c => c.id);
  const pool = A.gachaPool(C, 'rare', during);
  assert.deepEqual(high(pool).sort(), [...ids].sort());
  assert.ok(pool.some(c => c.rarity === 'C') && pool.some(c => c.rarity === 'R'));
  assert.ok(A.gachaPool(C, 'rare', after).every(c => !ids.includes(c.id)));
  const save = A.newSave(C, 'x');
  save.cans = 1e9;
  const got = Array.from({ length: 200 }, () => A.pullGacha(save, C, 'rare', 10, Math.random, during)).flat();
  const chars = got.filter(r => r.kind === 'char');
  assert.ok(high(chars).every(id => ids.includes(id)));
  const rate = chars.length / got.length;   // 期待値 60%
  assert.ok(rate > 0.55 && rate < 0.65, String(rate));
});

await test('全ドット絵が8×8・32色の範囲内', () => {
  for (const u of [...C.characters, ...C.enemies]) for (const s of ['base', ...R.ATTACK_TYPES]) {
    const px = Object.entries(u.images[s]);
    assert.ok(px.length > 0, `${u.id} ${s}`);
    for (const [k, c] of px) assert.ok(/^[1-8],[1-8]$/.test(k) && c >= 1 && c <= 32, `${u.id} ${s} ${k}:${c}`);
  }
});

await test('戦闘の再現と上限', () => {
  const save = A.newSave(C, 'T');
  const setup = A.stageSetup(save, C, 'jp01', 123);
  const b = createBattle(setup), log = [];
  let maxEnemy = 0;
  while (b.result === null) {
    if (b.tick % 10 === 0) for (let idx = 2; idx >= 0; idx--) if (command(b, 1, { type: 'spawn', idx })) log.push({ type: 'spawn', idx, t: b.tick });
    step(b);
    maxEnemy = Math.max(maxEnemy, b.units.filter(u => u.side === 0).length);
  }
  assert.ok(maxEnemy <= 20);
  const again = replay(setup, log, b.tick);
  assert.equal(again.result, b.result);
  assert.deepEqual(again.sides.map(s => s.castleHp), b.sides.map(s => s.castleHp));
  console.log(`   ステージ1(初期編成・Cのみ連打): ${b.result === 1 ? '勝利' : '敗北'} ${b.tick / 20}秒`);
});

await test('ガチャと重複', () => {
  const save = A.newSave(C, 'T');
  save.cans = 1e7;
  let seed = 1;
  const rand = () => R.nextRandom({ get rng() { return seed; }, set rng(v) { seed = v; } });
  let xp = 0, n = 0;
  for (let i = 0; i < 1000; i++) for (const r of A.pullGacha(save, C, 'normal', 10, rand)) { n++; if (r.kind === 'xp') { xp++; assert.ok(r.xp >= 100 && r.xp <= 30000); } }
  assert.ok(Math.abs(xp / n - 0.4) < 0.02);
  assert.ok(save.chars.shiba.level === 20 && save.chars.shiba.extra > 0);
  assert.throws(() => A.buyXp(save, 15));
});

// ----- サーバー結合テスト -----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wanko-'));
const port = 3900 + Math.floor(Math.random() * 90);
fs.cpSync(path.join(ROOT, 'content'), path.join(tmp, 'content'), { recursive: true });
const server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: port, WANKO_DB: path.join(tmp, 'test.db'), WANKO_PREP_MS: '200', WANKO_MIN_REWARD_SECONDS: '1', WANKO_CONTENT: path.join(tmp, 'content') }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(ok => server.stdout.once('data', ok));
const base = `http://localhost:${port}`;
const post = async (url, body) => { const r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };

try {
  const a = await post('/api/register', { name: 'てすと' }), b = await post('/api/register', { name: 'てすと' });
  const act = (p, op, args) => post('/api/action', { id: p.id, token: p.token, op, args });

  await test('認証・ガチャ・不正なステージ結果の拒否', async () => {
    assert.equal((await post('/api/action', { id: a.id, token: 'x', op: 'sync' })).status, 401);
    const g = await act(a, 'gacha', { type: 'normal', count: 10 });
    assert.equal(g.result.results.length, 10);
    assert.equal(g.save.cans, 1000);
    const s = await act(a, 'stageStart', { stageId: 'jp01' });
    assert.equal((await act(a, 'stageFinish', { session: s.result.session, commands: [], endTick: 20000 })).status, 400);
    const lose = await act(a, 'stageFinish', { session: s.result.session, commands: [], endTick: 10 });
    assert.equal(lose.result.win, false);
    assert.equal(lose.save.tier, 1);
    assert.equal((await act(a, 'stageStart', { stageId: 'jp02' })).status, 400);
    assert.equal((await fetch(base + '/../server/db.js')).status, 404);
    assert.equal((await fetch(base + '/api/save', { method: 'POST' })).status, 405);
  });

  const connect = p => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    const inbox = [];
    ws.onmessage = e => inbox.push(JSON.parse(e.data));
    ws.onopen = () => ws.send(JSON.stringify({ type: 'join', id: p.id, token: p.token }));
    const until = async type => { for (let i = 0; i < 300; i++) { const m = inbox.find(x => x.type === type); if (m) return m; await new Promise(ok => setTimeout(ok, 20)); } throw new Error(`timeout ${type}`); };
    return { ws, inbox, until };
  };

  await test('対戦: マッチ→出撃→切断で相手の勝利', async () => {
    const p1 = connect(a);
    await p1.until('waiting');
    const p2 = connect(b);
    await p1.until('matched'); await p2.until('matched');
    await p1.until('state');
    p1.ws.send(JSON.stringify({ type: 'cmd', cmd: { type: 'spawn', idx: 0 } }));
    await new Promise(ok => setTimeout(ok, 1600));
    assert.ok(p2.inbox.filter(m => m.type === 'state').at(-1).state.units.some(u => u.side === 0));
    p1.ws.close();
    const end = await p2.until('end');
    assert.deepEqual([end.outcome, end.xp, end.rank], ['win', 5000, 1]);
    assert.equal((await act(b, 'sync')).save.tier, 2);
    assert.equal((await act(a, 'sync')).save.tier, 1);
    p2.ws.close();
  });

  await test('管理ページの保存がゲームに反映される / 外部からの書き込みは拒否', async () => {
    const ap = port + 100;
    const admin = spawn(process.execPath, ['admin/server.js'], { cwd: ROOT, env: { ...process.env, ADMIN_PORT: ap, WANKO_CONTENT: path.join(tmp, 'content') }, stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await new Promise(ok => admin.stdout.once('data', ok));
      const url = `http://localhost:${ap}`;
      const { data, manifest } = await (await fetch(url + '/api/content')).json();
      data.stages.push({ ...data.stages[0], id: 'extra1', number: 999, name: '追加テスト', unlock: { type: 'open' } });
      const send = origin => fetch(url + '/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ data, baseVersion: manifest.version }) });
      assert.equal((await send('http://evil.example')).status, 403);
      assert.equal((await send(url)).status, 200);
      assert.equal((await send(url)).status, 409);
      const c = await post('/api/register', { name: 'てすと' });
      assert.ok(c.save.unlocked.includes('extra1'));
      assert.equal((await act(c, 'stageStart', { stageId: 'extra1' })).status, 200);
    } finally { admin.kill(); }
  });
} finally {
  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${passed} tests passed`);
