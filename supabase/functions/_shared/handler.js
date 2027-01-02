// サーバー側の処理本体。Edge Function(index.ts)とテストの両方から使う。
import * as A from './game/account.js';
import * as R from './game/rules.js';
import { replay } from './game/battle.js';
import { toCommand, fromLog, ordered } from './game/lockstep.js';
import { CONTENT_FILES } from './game/validate.js';

const PVP_XP = { win: 5000, lose: 0, draw: 1000 };
const STALE_MS = 10000;        // 対戦中に同期が途絶えたら切断
const PREP_STALE_MS = 8000;    // 準備中に途絶えたら取消

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const fail = m => { throw new A.GameError(m); };

// env = { url, secret, publishable, prepMs?, minRewardSeconds? }
export function createHandler(env, fetcher = fetch) {
  const headers = { apikey: env.secret, 'Content-Type': 'application/json' };
  if (env.secret.startsWith('eyJ')) headers.Authorization = `Bearer ${env.secret}`; // 旧service_roleキー
  const prepMs = env.prepMs ?? R.PVP_PREP_SECONDS * 1000;
  const minReward = env.minRewardSeconds ?? 30;
  let cache = null;

  const rest = async (path, body) => {
    const res = await fetcher(`${env.url}/rest/v1/${path}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
    if (!res.ok) throw new Error(`database ${path.split('?')[0]} ${res.status} ${await res.text()}`);
    return res.json();
  };
  const rpc = (name, args) => rest(`rpc/${name}`, args);

  async function content() {
    const [head] = await rest('content_release?id=eq.1&select=manifest');
    if (!head) fail('ゲームデータが未公開です(npm run publish-content を実行してください)');
    if (cache?.version !== head.manifest.version) {
      const [row] = await rest('content_release?id=eq.1&select=manifest,texts');
      cache = { version: row.manifest.version, data: Object.fromEntries(CONTENT_FILES.map(n => [n, JSON.parse(row.texts[n])])) };
    }
    return cache.data;
  }

  async function load(id, C) {
    const row = await rpc('w_get_player', { p_id: id });
    if (!row) return null;
    const save = A.migrate(row.save, C, id);
    save.tier = row.tier;
    return { save, version: row.version };
  }
  const must = async (id, C) => (await load(id, C)) || fail('プレイヤーが登録されていません');

  // 読み込み → 変更 → 版番号つきで保存(競合したらやり直す)
  async function mutate(id, C, fn) {
    for (let i = 0; i < 4; i++) {
      const { save, version } = await must(id, C);
      const { result, gacha } = fn(save);
      if (await rpc('w_commit_save', { p_id: id, p_save: save, p_version: version, ...gacha })) return { result, save };
    }
    fail('混み合っています。もう一度お試しください');
  }

  // ---------- 対戦 ----------
  const info = async (m, id, C) => {
    const side = m.left === id ? 0 : 1;
    const other = await must(side ? m.left : m.right, C);
    return { state: 'matched', matchId: m.id, side, starts: m.starts, now: m.now, setup: m.setup, opponent: { name: other.save.name || 'わんこ', tier: other.save.tier } };
  };

  const resultFor = async (m, id, C) => {
    const side = m.left === id ? 0 : 1;
    const { save } = await must(id, C);
    if (m.status === 'cancelled') return { result: { state: 'cancelled' }, save };
    return { result: { state: 'finished', ...m.outcome[side], reason: m.reason }, save };
  };

  // 試合を判定する。leaver は自分から退出した側(0/1)
  async function resolve(m, C, leaver = null) {
    const started = m.now - m.starts;
    if (started < 0) {
      const gone = leaver !== null || m.seen.some(s => m.now - s > PREP_STALE_MS);
      if (gone) await rpc('w_finish_match', { p_match: m.id, p_status: 'cancelled', p_winner: null, p_reason: 'prep', p_outcome: null });
      return gone;
    }
    const tickNow = Math.min(R.PVP_SECONDS * R.TICK_RATE, Math.floor(started * R.TICK_RATE / 1000));
    const maxTick = R.PVP_SECONDS * R.TICK_RATE;
    const log = m.logs || [null, null];
    const switched = m.switchedAt != null;
    const has = s => log[s] != null;
    const both = has(0) && has(1);
    // P2Pの操作はそれぞれ本人の記録を使う。本人の記録がない側だけ、相手の記録で補う
    const commands = () => ordered([0, 1].flatMap(s => {
      const rows = m.cmds.map(toCommand).filter(c => c.side === s);
      const from = l => (l || []).filter(r => r[0] === s).map(fromLog);
      if (switched) return has(s) ? rows : rows.concat(from(log[1 - s]));
      return has(s) ? from(log[s]) : has(1 - s) ? from(log[1 - s]) : rows;
    }));
    // P2Pで決着した場合: 両者の記録がそろうのを10秒まで待つ
    const reported = leaver === null && !switched && (has(0) || has(1));
    if (reported && !both && m.now - m.loggedAt < STALE_MS) return false;
    // 切り替えた直後は、相手の操作がそろうまで待つ
    if (leaver === null && switched && !both && m.now - m.switchedAt < STALE_MS) return false;

    let out = leaver, outTick = reported ? Math.min(maxTick, tickNow + 40) : tickNow;
    if (out === null && !reported) {
      const stale = [0, 1].filter(s => m.now - m.seen[s] > STALE_MS).sort((a, b) => m.seen[a] - m.seen[b]);
      // 開始前から一度も現れない相手は、敗北ではなく試合の取消
      if (stale.length && m.seen[stale[0]] <= m.starts) {
        await rpc('w_finish_match', { p_match: m.id, p_status: 'cancelled', p_winner: null, p_reason: 'prep', p_outcome: null });
        return true;
      }
      if (stale.length) {
        out = stale[0];
        outTick = Math.max(0, Math.min(tickNow, Math.floor((m.seen[out] - m.starts) * R.TICK_RATE / 1000)));
      }
    }
    // 切断より前に決着していれば、その結果を優先する
    const battle = replay(m.setup, commands(), outTick);
    let result = battle.result, reason = tickNow >= R.PVP_SECONDS * R.TICK_RATE ? 'timeup' : 'castle';
    if (result === null) {
      // 決着の報告があるのに再現できない場合は、無効試合にする
      if (reported) {
        await rpc('w_finish_match', { p_match: m.id, p_status: 'cancelled', p_winner: null, p_reason: 'mismatch', p_outcome: null });
        return true;
      }
      if (out === null) return false;
      result = 1 - out;
      reason = 'disconnect';
    }
    const tooShort = reason === 'disconnect' && outTick / R.TICK_RATE < minReward;
    const ids = [m.left, m.right];
    for (let i = 0; i < 4; i++) {
      const players = [await must(ids[0], C), await must(ids[1], C)];
      const outcome = players.map(({ save }, side) => {
        const kind = result === 'draw' ? 'draw' : result === side ? 'win' : 'lose';
        const xp = tooShort ? 0 : PVP_XP[kind];
        const rank = !tooShort && kind === 'win' ? 1 : 0;
        const cans = !tooShort && kind === 'win' ? C.gacha.economy.pvpWinCans : 0;
        save.xp += xp; save.tier += rank; save.cans += cans;
        return { outcome: kind, xp, rank, cans, tooShort };
      });
      const done = await rpc('w_finish_match', {
        p_match: m.id, p_status: 'finished', p_winner: result === 'draw' ? null : ids[result], p_reason: reason, p_outcome: outcome,
        p_left: players[0].save, p_left_version: players[0].version, p_right: players[1].save, p_right_version: players[1].version,
      });
      if (done) return true;
      const again = await rpc('w_get_match', { p_id: ids[0], p_match: m.id });
      if (again.status !== 'active') return true;
    }
    fail('試合結果を保存できませんでした');
  }

  const OPS = {
    async ranking(id, a) {
      const kind = A.RANKING_KINDS.includes(a.kind) ? a.kind : 'tier';
      return { result: await rpc('w_ranking', { p_id: id, p_kind: kind }) };
    },
    async login(id) {
      const C = await content();
      const gifts = await rpc('w_list_gifts', { p_active: true });
      return mutate(id, C, save => ({ result: A.claimLogin(save, C, Date.now(), gifts) }));
    },
    async join(id, a) {
      if (A.isTransferCode(A.cleanCode(a.code))) return OPS.transfer(id, a);
      const C = await content();
      const name = A.cleanName(a.name) || fail(`名前は1〜${A.NAME_MAX}文字で入力してください`);
      if (!await load(id, C)) {
        const save = A.newSave(C, id);
        save.name = name;
        const code = A.cleanCode(a.code);
        if (code) {
          save.dpr = true;
          if (!await rpc('w_create_player_code', { p_id: id, p_save: save, p_hash: R.sha256(code) }) && !await load(id, C)) {
            fail('このコードは使えません(入力ミスか、使用済みです)');
          }
        } else await rpc('w_create_player', { p_id: id, p_save: save });
      }
      return mutate(id, C, save => ({ result: A.setName(save, name) }));
    },
    // 引き継ぎ: コードを発行した人のデータを、今の端末のアカウントへ移す
    async issueTransfer(id) {
      await must(id, await content());
      const code = A.newTransferCode();
      await rpc('w_issue_transfer', { p_id: id, p_hash: R.sha256(code) });
      return { result: { code } };
    },
    async transfer(id, a) {
      const code = A.cleanCode(a.code);
      if (!A.isTransferCode(code) || !await rpc('w_transfer', { p_hash: R.sha256(code), p_new: id })) {
        fail('この引き継ぎコードは使えません(入力ミスか、使用済みです)');
      }
      return OPS.sync(id);
    },
    async deleteAccount(id) {
      await rpc('w_delete_player', { p_id: id });
      return { result: {}, save: null };
    },
    async sync(id) {
      const C = await content();
      const p = await load(id, C);
      return { result: {}, save: p?.save ?? null };
    },
    gacha: async (id, a) => mutate(id, await content(), save => {
      const results = A.pullGacha(save, cache.data, a.type, a.count, random);
      return { result: { results }, gacha: { p_gacha_type: a.type, p_gacha: results } };
    }),
    levelUp: async (id, a) => { const C = await content(); return mutate(id, C, save => ({ result: A.levelUp(save, C, String(a.target)) })); },
    buyXp: async (id, a) => mutate(id, await content(), save => ({ result: A.buyXp(save, a.cans) })),
    setFormation: async (id, a) => mutate(id, await content(), save => ({ result: A.setFormation(save, a.ids) })),
    setSettings: async (id, a) => mutate(id, await content(), save => ({ result: A.setSettings(save, a.settings) })),
    setName: async (id, a) => mutate(id, await content(), save => ({ result: A.setName(save, a.name) })),
    async stageStart(id, a) {
      const C = await content();
      const { save } = await must(id, C);
      const setup = A.stageSetup(save, C, a.stageId, seed());
      const session = crypto.randomUUID();
      await rpc('w_start_stage', { p_id: id, p_session: session, p_setup: setup });
      return { result: { session, setup }, save };
    },
    async stageFinish(id, a) {
      const C = await content();
      if (!/^[0-9a-f-]{36}$/.test(a.session) || !Number.isInteger(a.endTick)) fail('不正な結果です');
      const row = await rpc('w_get_stage', { p_id: id, p_session: a.session });
      if (!row) fail('この試合は無効です(別の端末で開始した可能性があります)');
      if ((a.endTick / R.TICK_RATE) * 1000 > row.elapsed + 5000) fail('試合時間が不正です');
      const { save, version } = await must(id, C);
      const result = A.finishStage(save, C, row.setup, a.commands, a.endTick);
      if (!await rpc('w_finish_stage', { p_id: id, p_session: a.session, p_save: save, p_version: version })) fail('結果を保存できませんでした。もう一度送ってください');
      // 記録に失敗してもクリアは取り消さない
      if (result.win) await rpc('w_log_clear', { p_id: id, p_stage: row.setup.stageId }).catch(e => console.error(e));
      return { result, save };
    },
    async matchJoin(id) {
      const C = await content();
      const { save } = await must(id, C);
      let m = await rpc('w_get_match', { p_id: id });
      if (m && await resolve(m, C)) m = null;
      if (m) return { result: await info(m, id, C), save };
      if (!A.deckOf(save, C).length) fail('編成が空です');
      const { opponent } = await rpc('w_pair', { p_id: id });
      if (opponent) {
        const players = [await must(opponent, C), { save }];
        const setup = { seed: seed(), mode: 'pvp', sides: players.map(p => ({ ...A.castleSide(p.save), deck: A.deckOf(p.save, C) })) };
        const { id: matchId } = await rpc('w_create_match', { p_left: opponent, p_right: id, p_setup: setup, p_prep_ms: prepMs });
        if (matchId) return { result: await info(await rpc('w_get_match', { p_id: id, p_match: matchId }), id, C), save };
      }
      return { result: { state: 'waiting' }, save };
    },
    async matchCancel(id) {
      await rpc('w_cancel_queue', { p_id: id });
      return OPS.sync(id);
    },
    // 決着の確認・結果の受け取り・退出
    async matchFinish(id, a, leave = false) {
      const C = await content();
      if (!/^[0-9a-f-]{36}$/.test(a.matchId)) fail('試合が見つかりません');
      let m = await rpc('w_get_match', { p_id: id, p_match: a.matchId }) || fail('試合が見つかりません');
      if (m.status === 'active') {
        if (!await resolve(m, C, leave ? (m.left === id ? 0 : 1) : null)) return { result: { state: 'pending' }, save: (await must(id, C)).save };
        m = await rpc('w_get_match', { p_id: id, p_match: a.matchId });
      }
      return resultFor(m, id, C);
    },
    matchLeave: (id, a) => OPS.matchFinish(id, a, true),
  };

  return async function handle(req) {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    if (req.method !== 'POST') return reply(405, { error: 'POSTのみ' });
    try {
      const token = (req.headers.get('authorization') || '').replace(/^Bearer /i, '');
      if (!token) return reply(401, { error: '認証が必要です' });
      const auth = await fetcher(`${env.url}/auth/v1/user`, { headers: { apikey: env.publishable, Authorization: `Bearer ${token}` } });
      if (!auth.ok) return reply(401, { error: '認証に失敗しました' });
      const { id } = await auth.json();
      const text = await req.text();
      if (text.length > 500_000) return reply(413, { error: 'データが大きすぎます' });
      const { op, args } = JSON.parse(text);
      if (!Object.hasOwn(OPS, op)) return reply(400, { error: '不明な操作' });
      return reply(200, await OPS[op](id, args || {}));
    } catch (e) {
      if (e instanceof A.GameError) return reply(400, { error: e.message });
      console.error(e);
      return reply(500, { error: 'サーバーエラー' });
    }
  };
}
