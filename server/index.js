// ゲームサーバー(本編配信・アカウントAPI・対戦)。管理機能はここには一切含まない。
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import * as A from '../shared/account.js';
import * as R from '../shared/rules.js';
import { getContent, ROOT, CONTENT_DIR } from './content.js';
import './env.js';
import { db, createPlayer, authenticate, loadSave, storeSave, transaction, issueTransfer, useTransfer, deletePlayer, ping } from './db.js';
import { serveStatic, sendJson, readJson } from './static.js';
import { acceptWebSocket } from './ws.js';
import { handleSocket } from './match.js';

const PORT = Number(process.env.PORT || 3000);
const routes = [['/content/', CONTENT_DIR], ['/shared/', path.join(ROOT, 'shared')], ['/', path.join(ROOT, 'public')]];
const created = new Map(); // IPごとのアカウント作成数制限

const OPS = {
  sync: () => ({}),
  ranking: (save, c, a, id) => A.ranking(
    db.prepare('SELECT id, tier, save FROM players ORDER BY created_at, rowid').all().map(r => ({ id: r.id, tier: r.tier, save: JSON.parse(r.save) })),
    id, A.RANKING_KINDS.includes(a.kind) ? a.kind : 'tier'),
  login: (save, c) => A.claimLogin(save, c, Date.now(), db.prepare('SELECT id, cans, message FROM gifts WHERE active = 1').all()),
  gacha: (save, c, a, id) => {
    const results = A.pullGacha(save, c, a.type, a.count, () => crypto.randomInt(0, 2 ** 32) / 2 ** 32);
    const ins = db.prepare('INSERT INTO gacha_history (player_id,type,result,created_at) VALUES (?,?,?,?)');
    for (const r of results) ins.run(id, a.type, JSON.stringify(r), Date.now());
    return { results };
  },
  levelUp: (save, c, a) => A.levelUp(save, c, String(a.target)),
  buyXp: (save, c, a) => A.buyXp(save, a.cans),
  setFormation: (save, c, a) => A.setFormation(save, a.ids),
  setSettings: (save, c, a) => A.setSettings(save, a.settings),
  setName: (save, c, a) => A.setName(save, a.name),
  stageStart: (save, c, a, id) => {
    const setup = A.stageSetup(save, c, a.stageId, crypto.randomBytes(4).readUInt32BE());
    const session = crypto.randomUUID();
    db.prepare('INSERT OR REPLACE INTO stage_sessions VALUES (?,?,?,?)').run(id, session, JSON.stringify(setup), Date.now());
    return { session, setup };
  },
  stageFinish: (save, c, a, id) => {
    const row = db.prepare('SELECT * FROM stage_sessions WHERE player_id=? AND id=?').get(id, String(a.session));
    if (!row) throw new A.GameError('この試合は無効です(別の端末で開始した可能性があります)');
    // 実時間より速い終了報告は拒否
    if ((a.endTick / R.TICK_RATE) * 1000 > Date.now() - row.started_at + 5000) throw new A.GameError('試合時間が不正です');
    db.prepare('DELETE FROM stage_sessions WHERE player_id=?').run(id);
    const setup = JSON.parse(row.setup);
    const result = A.finishStage(save, c, setup, a.commands, a.endTick);
    if (result.win) db.prepare('INSERT INTO play_clears (player_id, stage_id, created_at) VALUES (?,?,?)').run(id, setup.stageId, Date.now());
    return result;
  },
};

async function api(req, res) {
  try {
    if (req.method !== 'POST' || !String(req.headers['content-type']).startsWith('application/json')) return sendJson(res, 405, { error: 'POST JSONのみ' });
    const body = await readJson(req, 500_000);
    const content = getContent().data;
    if (req.url === '/api/register') {
      const ip = req.socket.remoteAddress;
      const rec = created.get(ip);
      const now = Date.now();
      if (rec && now - rec.since < 3600_000) { if (rec.n >= 20) return sendJson(res, 429, { error: 'アカウント作成が多すぎます' }); rec.n++; }
      else created.set(ip, { since: now, n: 1 });
      const code = A.cleanCode(body.code);
      if (A.isTransferCode(code)) return sendJson(res, 200, transaction(() => useTransfer(content, code)));
      const name = A.cleanName(body.name);
      if (!name) return sendJson(res, 400, { error: `名前は1〜${A.NAME_MAX}文字で入力してください` });
      return sendJson(res, 200, transaction(() => createPlayer(content, name, code)));
    }
    if (req.url === '/api/action') {
      if (!authenticate(body.id, body.token)) return sendJson(res, 401, { error: '認証に失敗しました' });
      if (body.op === 'deleteAccount') {
        transaction(() => deletePlayer(body.id));
        return sendJson(res, 200, { result: {}, save: null });
      }
      // セーブは変えない(最終更新の日時もそのまま)
      if (body.op === 'ping') {
        transaction(() => ping(body.id, body.args?.end === true));
        return sendJson(res, 200, { result: true });
      }
      if (body.op === 'issueTransfer') {
        const code = A.newTransferCode();
        transaction(() => issueTransfer(body.id, code));
        return sendJson(res, 200, { result: { code }, save: loadSave(body.id, content) });
      }
      const op = Object.hasOwn(OPS, body.op) && OPS[body.op];
      if (!op) return sendJson(res, 400, { error: '不明な操作' });
      const out = transaction(() => {
        const save = loadSave(body.id, content);
        const result = op(save, content, body.args || {}, body.id);
        storeSave(body.id, save);
        return { result, save };
      });
      return sendJson(res, 200, out);
    }
    sendJson(res, 404, { error: 'Not Found' });
  } catch (e) {
    if (!(e instanceof A.GameError)) console.error(e);
    sendJson(res, e instanceof A.GameError ? 400 : 500, { error: e instanceof A.GameError ? e.message : 'サーバーエラー' });
  }
}

getContent(); // 起動時に検証
// .env に SUPABASE_URL があれば、ローカルからSupabaseへ接続して確認できる
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = process.env;
export const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return api(req, res);
  if (req.url.split('?')[0] === '/config.js' && SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY) {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    return res.end(`window.WANKO_CONFIG = ${JSON.stringify({ supabaseUrl: SUPABASE_URL, supabaseKey: SUPABASE_PUBLISHABLE_KEY })};`);
  }
  serveStatic(routes, req, res);
});
server.on('upgrade', (req, socket) => {
  const origin = req.headers.origin;
  let same = true;
  if (origin) { try { same = new URL(origin).host === req.headers.host; } catch { same = false; } }
  if (req.url !== '/ws' || !same) return socket.destroy();
  const ws = acceptWebSocket(req, socket);
  if (ws) handleSocket(ws);
});
server.listen(PORT, () => console.log(`わんこ中戦争: http://localhost:${PORT}`));
