// Supabase構成の結合テスト: npm run test:db
// PostgreSQL(データベースを作成できるユーザー)と psql が必要。接続先は PGHOST / PGUSER などで指定。
import assert from 'node:assert/strict';
import { sql, sqlSync, createDatabase, dropDatabase, startFakeSupabase } from './fake-supabase.js';
import { publishContent } from '../tools/publish-content.js';
import { createLockstep } from '../shared/lockstep.js';
import { passwordHash } from '../supabase/functions/_shared/admin.js';

try { sqlSync('select 1', 'postgres'); } catch (e) {
  console.error('PostgreSQLに接続できないため実行できません:\n' + e.message);
  process.exit(1);
}
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('OK', name); };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

createDatabase();
const sb = await startFakeSupabase();
try {
  const http = async (path, { key = sb.publishable, token, body } = {}) => {
    const res = await fetch(sb.url + path, { method: body ? 'POST' : 'GET', headers: { apikey: key, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  };
  const player = async name => {
    const s = (await http('/auth/v1/signup', { body: { data: {} } })).json;
    const p = {
      uid: s.user.id, token: s.access_token,
      fn: (op, args) => http('/functions/v1/game', { token: s.access_token, body: { op, args } }),
      rpc: (n, args) => http(`/rest/v1/rpc/${n}`, { token: s.access_token, body: args }),
    };
    if (name) assert.equal((await p.fn('join', { name })).status, 200);
    return p;
  };
  await publishContent({ SUPABASE_URL: sb.url, SUPABASE_SECRET_KEY: sb.secret });

  const a = await player('まめ'), b = await player('ぽち');
  const save = async p => (await p.fn('sync')).json.save;

  await test('名前だけで登録できる(13文字は拒否)', async () => {
    assert.equal((await save(a)).name, 'まめ');
    const x = await player();
    assert.equal((await x.fn('join', { name: 'あ'.repeat(13) })).status, 400);
    assert.equal((await x.fn('sync')).json.save, null);
    assert.equal((await http('/functions/v1/game', { token: 'forged', body: { op: 'sync' } })).status, 401);
  });

  await test('DPRコードは1回だけ使え、管理者が復活できる', async () => {
    const { liveAction, liveState } = await import('../admin/live.js');
    process.env.SUPABASE_URL = sb.url; process.env.SUPABASE_SECRET_KEY = sb.secret;
    const [code] = (await liveAction({ op: 'issue', count: 1, memo: 'テスト' })).issued;
    assert.equal(code.length, 70);
    const x = await player(), y = await player();
    const both = await Promise.all([x, y].map(p => p.fn('join', { name: 'でぃー', code })));
    assert.deepEqual(both.map(r => r.status).sort(), [200, 400]);      // 同時でも1人だけ
    const winner = both[0].status === 200 ? x : y, loser = winner === x ? y : x;
    assert.equal((await save(winner)).dpr, true);
    assert.equal(await save(loser), null);
    const bonus = (await winner.fn('login')).json.result;
    assert.equal(bonus.bonus, 2000);
    assert.equal((await winner.fn('login')).json.result.bonus, 0);
    const { hash } = (await liveState()).codes[0];
    await liveAction({ op: 'revive', hash });
    assert.equal((await loser.fn('join', { name: 'ふたり', code })).status, 200);
    assert.equal((await winner.rpc('w_list_codes', {})).status, 403);    // ブラウザからは操作できない
    assert.equal((await winner.rpc('w_add_gift', { p_cans: 99, p_message: 'x' })).status, 403);
  });

  await test('管理者の配布は1人1回だけ', async () => {
    const { liveAction } = await import('../admin/live.js');
    await liveAction({ op: 'gift', cans: 300, message: 'お年玉' });
    const x = await player('はな');
    const first = (await x.fn('login')).json;
    assert.deepEqual([first.result.bonus, first.result.gifts[0].cans, first.save.cans], [75, 300, 1875]);
    const again = (await x.fn('login')).json;
    assert.deepEqual([again.result.bonus, again.result.gifts.length, again.save.cans], [0, 0, 1875]);
  });

  await test('ランキング: 順位と自分の位置。名前以外の情報は出さない', async () => {
    const x = await player('いちい');
    await sql(`update public.players set tier = 50 where id = '${x.uid}'`);
    const r = (await x.fn('ranking', { kind: 'tier' })).json.result;
    assert.deepEqual([r.me.rank, r.top[0].name, r.top[0].me], [1, 'いちい', true]);
    assert.deepEqual(Object.keys(r.top[0]).sort(), ['cleared', 'me', 'name', 'rank', 'tier']);
    assert.equal((await x.fn('ranking', { kind: 'cleared' })).json.result.me.rank, 1);   // 全員0は同率1位
    assert.equal((await x.rpc('w_ranking', { p_id: x.uid, p_kind: 'tier' })).status, 403);
  });

  await test('RLS: 他人のデータは見えず、ブラウザからは書き換えられない', async () => {
    const as = async (role, uid, q) => { try { return await sql(`set role ${role}; set request.jwt.claim.sub='${uid}'; ${q}`); } catch (e) { return 'DENIED ' + e.message; } };
    assert.equal(await as('authenticated', a.uid, 'select count(*) from public.players'), '1');
    assert.equal(await as('authenticated', a.uid, `select count(*) from public.players where id='${b.uid}'`), '0');
    for (const q of [
      "update public.players set tier=999", "insert into public.stage_sessions values (gen_random_uuid(), gen_random_uuid(), '{}')",
      "select * from public.matches", "update public.content_release set texts='{}'",
      `select public.w_commit_save('${a.uid}', '{"tier":999}', 1)`, `select public.w_get_player('${b.uid}')`,
      "select public.w_finish_match(gen_random_uuid(), 'finished', null, 'x', null)",
    ]) assert.match(await as('authenticated', a.uid, q), /DENIED.*permission denied/s, q);
    assert.match(await as('anon', '', 'select * from public.players'), /DENIED/);
  });

  await test('ガチャ: 同時に連打しても缶の計算が崩れない', async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () => a.fn('gacha', { type: 'normal', count: 1 })));
    const ok = results.filter(r => r.status === 200).length;
    assert.ok(ok >= 1);
    assert.equal((await save(a)).cans, 1500 - 50 * ok);
    assert.equal(await sql(`select count(*) from public.gacha_history where player_id='${a.uid}'`), String(ok));
  });

  await test('ステージ: 早すぎる結果と二重送信を拒否', async () => {
    const s = (await a.fn('stageStart', { stageId: 'jp01' })).json.result;
    assert.equal((await a.fn('stageFinish', { session: s.session, commands: [], endTick: 20000 })).status, 400);
    assert.equal((await a.fn('stageFinish', { session: s.session, commands: [], endTick: 10 })).json.result.win, false);
    assert.equal((await a.fn('stageFinish', { session: s.session, commands: [], endTick: 10 })).status, 400);
    assert.equal((await save(a)).tier, 1);
  });

  const match = async (p, q) => {
    assert.equal((await p.fn('matchJoin')).json.result.state, 'waiting');
    const second = (await q.fn('matchJoin')).json.result;
    assert.equal(second.state, 'matched');
    const first = (await p.fn('matchJoin')).json.result;
    assert.equal(first.matchId, second.matchId);
    return [first, second];
  };

  await test('対戦: マッチ → 1秒同期 → 両者の戦闘が一致 → 退出で相手の勝利(報酬は1回)', async () => {
    const [ma, mb] = await match(a, b);
    assert.deepEqual([ma.side, mb.side, mb.opponent.name], [0, 1, 'まめ']);
    const c = await player('よそ者');
    assert.equal((await c.rpc('w_match_sync', { p_match: ma.matchId })).status, 403);
    await sleep(1600);
    const simA = createLockstep(ma.setup), simB = createLockstep(mb.setup);
    let r = (await a.rpc('w_match_sync', { p_match: ma.matchId, p_after: 0, p_cmds: [['spawn', 0], ['bad'], ['spawn', 99]], p_batch: 1 })).json;
    assert.equal(r.cmds.length, 1);                       // 不正な操作は捨てる
    r = (await a.rpc('w_match_sync', { p_match: ma.matchId, p_after: 1, p_cmds: [['spawn', 1]], p_batch: 2 })).json;
    assert.deepEqual([r.cmds.length, r.accepted], [0, false]);   // 連続送信は保留
    await sleep(700);
    r = (await a.rpc('w_match_sync', { p_match: ma.matchId, p_after: 1, p_cmds: [['spawn', 1]], p_batch: 2 })).json;
    assert.deepEqual([r.cmds.length, r.accepted], [1, true]);    // 送り直しは通る
    await sleep(700);
    r = (await a.rpc('w_match_sync', { p_match: ma.matchId, p_after: 2, p_cmds: [['spawn', 1]], p_batch: 2 })).json;
    assert.deepEqual([r.cmds.length, r.accepted], [0, true]);    // 同じ番号は二重実行しない
    const rb = (await b.rpc('w_match_sync', { p_match: ma.matchId, p_after: 0, p_cmds: [['spawn', 0]] })).json;
    const ra = (await a.rpc('w_match_sync', { p_match: ma.matchId, p_after: 0 })).json;
    assert.deepEqual(ra.cmds, rb.cmds);
    simA.add(ra.cmds); simB.add(rb.cmds); simA.advance(200); simB.advance(200);
    assert.deepEqual(simA.battle.units.map(u => [u.side, u.x, u.hp]), simB.battle.units.map(u => [u.side, u.x, u.hp]));
    assert.equal((await a.fn('matchFinish', { matchId: ma.matchId })).json.result.state, 'pending');
    const before = await save(b);
    const lose = (await a.fn('matchLeave', { matchId: ma.matchId })).json.result;
    assert.equal(lose.outcome, 'lose');
    const win = (await b.fn('matchFinish', { matchId: ma.matchId })).json;
    await b.fn('matchFinish', { matchId: ma.matchId });
    assert.deepEqual([win.result.outcome, win.result.reason], ['win', 'disconnect']);
    const after = await save(b);
    assert.deepEqual([after.tier - before.tier, after.xp - before.xp], [1, 5000]);
  });

  await test('対戦: 同期が途絶えた側が敗北', async () => {
    const [ma] = await match(a, b);
    await sql(`update public.matches set starts_at = clock_timestamp() - interval '60 seconds', left_seen = clock_timestamp() - interval '20 seconds', right_seen = clock_timestamp() where id='${ma.matchId}'`);
    const r = (await b.fn('matchFinish', { matchId: ma.matchId })).json.result;
    assert.deepEqual([r.outcome, r.reason], ['win', 'disconnect']);
  });

  await test('対戦: 5分経過で城HPが同じなら引き分け(両者 +1000XP)', async () => {
    const [ma] = await match(a, b);
    const xa = (await save(a)).xp, xb = (await save(b)).xp;
    await sql(`update public.matches set starts_at = clock_timestamp() - interval '301 seconds', left_seen = clock_timestamp(), right_seen = clock_timestamp() where id='${ma.matchId}'`);
    assert.equal((await a.fn('matchFinish', { matchId: ma.matchId })).json.result.outcome, 'draw');
    assert.equal((await save(a)).xp - xa, 1000);
    assert.equal((await save(b)).xp - xb, 1000);
  });

  await test('対戦: 城を破壊した側の勝利をサーバーが判定', async () => {
    const [ma] = await match(a, b);
    await sql(`update public.matches set setup = jsonb_set(setup, '{sides,0,castleHp}', '1'), starts_at = clock_timestamp() - interval '60 seconds' where id='${ma.matchId}';
      insert into public.match_commands values ('${ma.matchId}', 1, 1, 5, 'spawn', 0);`);
    const r = (await b.fn('matchFinish', { matchId: ma.matchId })).json.result;
    assert.deepEqual([r.outcome, r.reason], ['win', 'castle']);
  });

  await test('対戦: 一度も現れない相手は取消', async () => {
    const [ma] = await match(a, b);
    await sql(`update public.matches set starts_at = clock_timestamp() - interval '12 seconds', left_seen = clock_timestamp() - interval '22 seconds', right_seen = clock_timestamp() where id='${ma.matchId}'`);
    assert.equal((await b.fn('matchFinish', { matchId: ma.matchId })).json.result.state, 'cancelled');
  });

  await test('対戦: 操作の上限はプレイヤーごと', async () => {
    const [ma] = await match(a, b);
    await sql(`update public.matches set starts_at = clock_timestamp() - interval '5 seconds', cmd_count = 1500 where id='${ma.matchId}';
      insert into public.match_commands select '${ma.matchId}', g, 0, 10, 'upgrade', null from generate_series(1, 1500) g;`);
    const full = (await a.rpc('w_match_sync', { p_match: ma.matchId, p_after: 1500, p_cmds: [['upgrade']], p_batch: 1 })).json;
    assert.equal(full.cmds.length, 0);
    const other = (await b.rpc('w_match_sync', { p_match: ma.matchId, p_after: 1500, p_cmds: [['spawn', 0]], p_batch: 1 })).json;
    assert.equal(other.cmds.length, 1);
    await a.fn('matchLeave', { matchId: ma.matchId });
  });

  await test('対戦: 準備中の離脱は取消(報酬なし)', async () => {
    const [ma] = await match(a, b);
    assert.equal((await a.fn('matchLeave', { matchId: ma.matchId })).json.result.state, 'cancelled');
  });

  await test('引き継ぎ: コードは1回だけ。データは移り、元の端末には残らない。消去もできる', async () => {
    const id = n => `00000000-0000-4000-8000-00000000000${n}`;
    sqlSync(`insert into auth.users values ('${id(1)}'), ('${id(2)}');
      insert into public.players (id, tier, save) values ('${id(1)}', 4, '{"name":"ひきつぎ","cans":123}')`);
    const run = q => sqlSync(`set role service_role; select public.${q};`);
    run(`w_issue_transfer('${id(1)}', 'old')`);
    run(`w_issue_transfer('${id(1)}', 'h1')`);
    assert.equal(run(`w_transfer('old', '${id(2)}')`), 'false');
    assert.equal(run(`w_transfer('h1', '${id(1)}')`), 'false');
    assert.equal(run(`w_transfer('h1', '${id(2)}')`), 'true');
    assert.equal(run(`w_transfer('h1', '${id(2)}')`), 'false');
    assert.equal(sqlSync(`select id || ':' || tier || ':' || (save ->> 'cans') from public.players where save ->> 'name' = 'ひきつぎ'`), `${id(2)}:4:123`);
    for (const q of ['public.w_transfer(\'x\', gen_random_uuid())', `public.w_delete_player('${id(2)}')`]) {
      assert.throws(() => sqlSync(`set role authenticated; select ${q};`), /permission denied/);
    }
    run(`w_delete_player('${id(2)}')`);
    assert.equal(sqlSync(`select count(*) from public.players where save ->> 'name' = 'ひきつぎ'`), '0');
  });

  await test('引き継ぎと消去: サーバー機能を通しても動く', async () => {
    const x = await player('うつる'), y = await player();
    const { code } = (await x.fn('issueTransfer')).json.result;
    assert.equal(code.length, 26);
    const moved = await y.fn('join', { name: '', code });
    assert.equal(moved.status, 200);
    assert.deepEqual([moved.json.save.name, moved.json.save.playerId], ['うつる', y.uid]);
    assert.equal((await x.fn('sync')).json.save, null);
    assert.equal((await x.fn('join', { name: '', code })).status, 400);
    assert.equal((await y.fn('deleteAccount')).status, 200);
    assert.equal((await y.fn('sync')).json.save, null);
    assert.equal((await y.fn('join', { name: 'また' })).status, 200);
  });

  await test('スマホ管理: 5回間違えるとロックし、ブラウザからは認証情報もお知らせの下書きも触れない', async () => {
    const hash = await passwordHash('correct-horse-123', 'salt');
    sqlSync(`insert into public.admin_auth (salt, hash) values ('salt', '${hash}')`);
    const begin = () => JSON.parse(sqlSync('set role service_role; select public.w_admin_begin();'));
    assert.equal(begin().hash, hash);
    sqlSync('set role service_role; select public.w_admin_ok();');
    for (let i = 0; i < 5; i++) assert.equal(begin().salt, 'salt');
    assert.equal(begin().locked, true);
    sqlSync(`insert into public.notices (title, published) values ('公開', true), ('下書き', false)`);
    assert.equal(sqlSync('set role anon; select title from public.notices;'), '公開');
    for (const q of ['select * from public.admin_auth', 'select public.w_admin_begin()', 'select public.w_admin_ok()', "insert into public.notices (title) values ('x')"]) {
      assert.throws(() => sqlSync(`set role anon; ${q};`), /permission denied/);
    }
  });
  await test('タイムライン: 3分で回を分け、裏にある時間は数えず、引き継いでも残る', async () => {
    const x = await player('じかん'), y = await player();
    const ping = async end => assert.equal((await x.rpc('w_ping', { p_end: end })).status, 200);
    const rows = () => sqlSync(`select active || ':' || paused from public.play_sessions where player_id = '${x.uid}' order by id`);
    const ago = sec => sqlSync(`update public.play_sessions set started_at = started_at - interval '${sec} seconds', last_at = last_at - interval '${sec} seconds' where player_id = '${x.uid}'`);
    await ping(false); ago(60); await ping(false);
    assert.equal(rows(), '60:false');
    await ping(true); ago(120); await ping(false);        // 裏にあった2分は数えない
    assert.equal(rows(), '60:false');
    ago(200); await ping(false);
    assert.equal(rows(), '60:false\n0:false');
    sqlSync(`select public.w_log_clear('${x.uid}', 'jp01')`);
    await x.fn('gacha', { type: 'normal', count: 1 });
    const { code } = (await x.fn('issueTransfer')).json.result;
    assert.equal((await y.fn('join', { name: '', code })).status, 200);
    const { liveAction } = await import('../admin/live.js');
    const { players } = await liveAction({ op: 'timeline', from: Date.now() - 86400000, to: Date.now() + 60000 });
    const p = players.find(p => p.id === y.uid);
    assert.equal(p.name, 'じかん');
    assert.equal(p.sessions.length, 2);
    assert.ok(p.events.some(e => e.text === 'ステージクリア: 北海道'));
    for (const q of ['select * from public.play_sessions', 'select * from public.play_clears', 'select public.w_timeline(now(), now())', "select public.w_log_clear(gen_random_uuid(), 'x')"]) {
      assert.throws(() => sqlSync(`set role authenticated; ${q};`), /permission denied/);
    }
    sqlSync(`update public.play_sessions set last_at = now() - interval '31 days', started_at = now() - interval '31 days'`);
    assert.equal((await a.rpc('w_ping', { p_end: false })).status, 200);
    assert.equal(sqlSync('select count(*) from public.play_sessions'), '1');
  });
  await test('対戦(P2P): 両者の記録で判定し、本人の記録が優先される', async () => {
    const [ma] = await match(a, b);
    const c = await player('ほかの人');
    assert.equal((await c.rpc('w_match_submit', { p_match: ma.matchId, p_log: [] })).status, 403);
    await sql(`update public.matches set starts_at = clock_timestamp() - interval '301 seconds' where id='${ma.matchId}'`);
    assert.equal((await a.rpc('w_match_submit', { p_match: ma.matchId, p_log: [] })).json.status, 'active');
    assert.equal((await a.fn('matchFinish', { matchId: ma.matchId })).json.result.state, 'pending');   // 相手の記録を待つ
    await b.rpc('w_match_submit', { p_match: ma.matchId, p_log: [] });
    const r = (await a.fn('matchFinish', { matchId: ma.matchId })).json.result;
    assert.deepEqual([r.state, r.outcome, r.reason], ['finished', 'draw', 'timeup']);
    assert.equal(sqlSync(`select count(*) from public.matches where id='${ma.matchId}' and left_log is null and right_log is null`), '1');
  });

  await test('対戦(P2P): 片方の記録だけでも10秒後に判定する', async () => {
    const [ma] = await match(a, b);
    await sql(`update public.matches set starts_at = clock_timestamp() - interval '301 seconds' where id='${ma.matchId}'`);
    await a.rpc('w_match_submit', { p_match: ma.matchId, p_log: [[0, 10, 'spawn', 0]] });
    await sql(`update public.matches set logged_at = clock_timestamp() - interval '11 seconds' where id='${ma.matchId}'`);
    assert.equal((await a.fn('matchFinish', { matchId: ma.matchId })).json.result.state, 'finished');
  });

  await test('対戦(P2P): サーバー経由への切り替えで自分の操作が引き継がれ、相手が戻らなければ勝ち', async () => {
    const [ma] = await match(a, b);
    await sql(`update public.matches set starts_at = clock_timestamp() - interval '60 seconds' where id='${ma.matchId}'`);
    const log = [[0, 100, 'spawn', 0], [1, 120, 'spawn', 0], [0, 99999, 'spawn', 1]];
    await a.rpc('w_match_submit', { p_match: ma.matchId, p_log: log, p_switch: true });
    await a.rpc('w_match_submit', { p_match: ma.matchId, p_log: log, p_switch: true });
    const r = (await a.rpc('w_match_sync', { p_match: ma.matchId })).json;
    assert.deepEqual([r.cmds.map(c => [c[1], c[2]]), r.idle < 10000], [[[0, 100]], true]);   // 自分の分だけ、1回だけ
    assert.equal((await a.fn('matchFinish', { matchId: ma.matchId })).json.result.state, 'pending');
    await sql(`update public.matches set switched_at = switched_at - interval '20 seconds', right_seen = right_seen - interval '20 seconds' where id='${ma.matchId}'`);
    await a.rpc('w_match_sync', { p_match: ma.matchId });
    const end = (await a.fn('matchFinish', { matchId: ma.matchId })).json.result;
    assert.deepEqual([end.outcome, end.reason], ['win', 'disconnect']);
  });
} finally {
  sb.close();
  dropDatabase();
}
console.log(`\n${passed} tests passed`);
