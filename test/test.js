// ルール・サーバーAPI・対戦通信の自動テスト: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as R from '../shared/rules.js';
import * as A from '../shared/account.js';
import { SUPER_PARTS, SUPER_CHAPTERS, superPartOf } from '../shared/chapters.js';
import { validateContent } from '../shared/validate.js';
import { addSuper } from '../tools/add-super.js';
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
  ['japan', 'world', 'space', 'past_japan', 'past_world'].forEach((c, i) => assert.ok(count(c) >= [47, 64, 10, 47, 64][i], c));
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
  const ids = ['santa', 'yuki'];   // 公開中のイベント設定に左右されないよう、テスト用のイベントを使う
  const content = structuredClone(C);
  content.gacha.rare.events = [{ id: 't', startAt: '2026-12-01T00:00:00+09:00', endAt: '2027-01-15T00:00:00+09:00', ids }];
  const high = list => list.filter(c => c.rarity === 'SR' || c.rarity === 'UR').map(c => c.id);
  const pool = A.gachaPool(content, 'rare', during);
  assert.deepEqual(high(pool).sort(), [...ids].sort());
  assert.ok(pool.some(c => c.rarity === 'C') && pool.some(c => c.rarity === 'R'));
  assert.ok(A.gachaPool(content, 'rare', after).every(c => !ids.includes(c.id)));
  const save = A.newSave(C, 'x');
  save.cans = 1e9;
  const got = Array.from({ length: 200 }, () => A.pullGacha(save, content, 'rare', 10, Math.random, during)).flat();
  const chars = got.filter(r => r.kind === 'char');
  assert.ok(high(chars).every(id => ids.includes(id)));
  const rate = chars.length / got.length;   // 期待値 60%
  assert.ok(rate > 0.55 && rate < 0.65, String(rate));
});

await test('城の2種類の強化', () => {
  const save = A.newSave(C, 'x');
  save.xp = 3_000_000;
  for (let i = 1; i < R.CASTLE_MAX; i++) A.levelUp(save, C, 'chooru');
  assert.equal(3_000_000 - save.xp, 1_115_000);
  assert.throws(() => A.levelUp(save, C, 'chooru'));
  assert.deepEqual(A.castleSide(save), { castleHp: 5000, regen: 345, bonus: 0, haste: 1 });
  const old = A.migrate({ castleLevel: 12, chars: {} }, C, 'y');      // 今までのセーブは体力に反映
  assert.deepEqual(A.castleSide(old), { castleHp: 10500, regen: 100, bonus: 0, haste: 1 });
  const gain = regen => { const b = createBattle({ seed: 1, mode: 'pvp', sides: [{ castleHp: 1, deck: [] }, { castleHp: 1, deck: [], regen }] }); step(b); return b.sides[1].chooru - R.CHOORU_START; };
  assert.ok(Math.abs(gain(345) / gain(100) - 3.45) < 1e-6);
});

await test('超章は900ステージで、章ごとに強さが戻る', () => {
  const base = C.stages.filter(s => !superPartOf(s.chapter));
  const all = addSuper(base, new Set(C.enemies.map(e => e.id)));
  const added = all.slice(base.length);
  assert.equal(added.length, 900);
  assert.equal(addSuper(all, new Set()).length, all.length);          // 2回実行しても増えない
  for (const [chapter] of Object.entries(SUPER_CHAPTERS)) {
    const list = added.filter(s => s.chapter === chapter);
    assert.equal(list.length, 30, chapter);
    assert.equal(new Set(list.map(s => s.name)).size, 30, chapter);
  }
  assert.deepEqual(SUPER_PARTS.map(p => added.find(s => superPartOf(s.chapter) === p.id).enemyLevel.value), [185, 185, 185, 185, 185, 185]);
  assert.equal(added[0].unlock.stageId, 'pw64');
  assert.equal(added.at(-1).chapter, 'x_us');
  assert.deepEqual(validateContent({ ...C, stages: all }), []);
  const save = A.newSave({ ...C, stages: all }, 'x');
  assert.ok(!save.unlocked.includes(added[0].id));
  save.cleared = base.map(s => s.id);
  A.refreshUnlocks(save, { ...C, stages: all });
  assert.ok(save.unlocked.includes(added[0].id) && !save.unlocked.includes(added[150].id));
});

await test('ちゅ～～る上限の強化は、上限アップ最大のときだけ効く', () => {
  const save = A.newSave(C, 'x');
  save.xp = 100000;
  for (let i = 1; i < R.WALLET_MAX; i++) A.levelUp(save, C, 'wallet');
  assert.equal(100000 - save.xp, 45000);
  assert.throws(() => A.levelUp(save, C, 'wallet'));
  const bonus = A.castleSide(save).bonus, last = R.CHOORU.length - 1;
  assert.deepEqual([R.chooruMax(0, bonus), R.chooruMax(last, bonus)], [500, 14000]);
  const b = createBattle({ seed: 1, mode: 'pvp', sides: [{ castleHp: 1, deck: [] }, { castleHp: 1, deck: [], bonus }] });
  b.sides.forEach(s => { s.level = last; s.chooru = 4999; });
  step(b);
  assert.equal(b.sides[0].chooru, 5000);
  assert.ok(Math.abs(b.sides[1].chooru - (4999 + 5000 * R.CHOORU_REGEN / R.TICK_RATE)) < 1e-6);   // 回復の速さは同じ
});

await test('管理ページの編集は指定した項目だけを変える', () => {
  const save = A.newSave(C, 'x');
  const before = save.xp;
  A.adminEdit(save, C, { cans: 5, stage: 3 });
  assert.deepEqual([save.cans, save.xp, A.progressOf(save, C)], [5, before, 3]);
  assert.ok(save.unlocked.includes(A.orderedStages(C)[3].id));
  A.adminEdit(save, C, { stage: 0 });
  assert.deepEqual([save.cleared.length, save.unlocked.length], [0, 1]);
  assert.throws(() => A.adminEdit(save, C, { cans: -1 }));
  A.adminEdit(save, C, { tier: 9 });
  assert.equal(save.tier, 9);
  assert.throws(() => A.adminEdit(save, C, { tier: 0 }));
});

await test('出撃の速さは最大で待ち時間が半分。味方は50体まで', () => {
  const save = A.newSave(C, 'x');
  save.xp = 100000;
  for (let i = 1; i < R.HASTE_MAX; i++) A.levelUp(save, C, 'deploy');
  assert.equal(100000 - save.xp, 45000);
  assert.throws(() => A.levelUp(save, C, 'deploy'));
  assert.equal(A.castleSide(save).haste, 2);
  const deck = [A.unitDef(C.characters.find(c => c.id === save.formation[0]), 1)];
  const b = createBattle({ seed: 1, mode: 'pvp', sides: [{ castleHp: 1e6, deck }, { castleHp: 1e6, deck, haste: 2 }] });
  assert.ok(command(b, 0, { type: 'spawn', idx: 0 }) && command(b, 1, { type: 'spawn', idx: 0 }));
  assert.equal(b.sides[1].ready[0] * 2, b.sides[0].ready[0]);
  let n = 1;
  for (;; n++) { b.sides[0].chooru = 5000; b.sides[0].ready[0] = 0; if (!command(b, 0, { type: 'spawn', idx: 0 })) break; }
  assert.equal(n, R.UNIT_CAP);
});

await test('引き継ぎコードは26文字で、記号は # ; * だけ', () => {
  for (let i = 0; i < 200; i++) {
    const code = A.newTransferCode();
    assert.ok(code.length === 26 && A.isTransferCode(code) && /[#;*]/.test(code));
  }
  assert.ok(!A.isTransferCode('a'.repeat(70)));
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

  await test('タイムライン: 遊んだ時間が管理ページで読める(最終更新は変えない)', async () => {
    const c = await post('/api/register', { name: 'じかん' });
    const before = (await act(c, 'sync')).save;
    assert.equal((await act(c, 'ping', { end: false })).status, 200);
    assert.equal((await act(c, 'ping', { end: true })).status, 200);
    const ap = port + 200;
    const admin = spawn(process.execPath, ['admin/server.js'], { cwd: ROOT, env: { ...process.env, ADMIN_PORT: ap, WANKO_DB: path.join(tmp, 'test.db'), SUPABASE_URL: '', SUPABASE_SECRET_KEY: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await new Promise(ok => admin.stdout.once('data', ok));
      const res = await fetch(`http://localhost:${ap}/api/live`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${ap}` }, body: JSON.stringify({ op: 'timeline', from: Date.now() - 86400000, to: Date.now() + 60000 }) });
      const { players } = await res.json();
      assert.equal(players.find(p => p.name === 'じかん').sessions.length, 1);
    } finally { admin.kill(); }
    assert.deepEqual((await act(c, 'sync')).save, before);
    // スマホ管理のHTMLは公開リポジトリに含めないため、手元にあるときだけ確認する
    const html = path.join(ROOT, 'wanko-admin.html');
    if (fs.existsSync(html)) {
      const source = fs.readFileSync(path.join(ROOT, 'admin/public/timeline.js'), 'utf8').replace('export function', 'function');
      assert.ok(fs.readFileSync(html, 'utf8').replace(/\r/g, '').includes(source.replace(/\r/g, '')), 'wanko-admin.html のタイムラインが古いままです');
    }
  });

  await test('管理ページの保存がゲームに反映される / 外部からの書き込みは拒否', async () => {
    const ap = port + 100;
    const admin = spawn(process.execPath, ['admin/server.js'], { cwd: ROOT, env: { ...process.env, ADMIN_PORT: ap, WANKO_CONTENT: path.join(tmp, 'content') }, stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await new Promise(ok => admin.stdout.once('data', ok));
      const url = `http://localhost:${ap}`;
      const { data, manifest } = await (await fetch(url + '/api/content')).json();
      data.stages.push({ ...data.stages[0], id: 'extra1', number: 99999, name: '追加テスト', unlock: { type: 'open' } });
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
