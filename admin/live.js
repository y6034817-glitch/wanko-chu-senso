// PCの管理ページ用。.env にSupabaseのsecret keyがあれば本番、なければローカルのDBを操作する。
import crypto from 'node:crypto';
import { migrate, adminEdit } from '../shared/account.js';
import { readContentFiles } from '../server/content.js';
import { PAGE, summary, timelineOf, supabaseStore, stateOf, actionOn } from '../shared/live.js';

async function localStore() {
  const { db } = await import('../server/db.js');
  const run = (q, ...args) => db.prepare(q).run(...args);
  return {
    target: 'このPCのテスト用データ',
    players(q) {
      const C = readContentFiles();
      return db.prepare('SELECT id, tier, save, updated_at AS updatedAt FROM players ORDER BY updated_at DESC').all()
        .map(p => ({ ...p, save: JSON.parse(p.save) })).filter(p => !q || String(p.save.name || '').toLowerCase().includes(q.toLowerCase()))
        .slice(0, PAGE).map(p => summary(p, C));
    },
    editPlayer(id, changes) {
      const C = readContentFiles();
      const row = db.prepare('SELECT tier, save FROM players WHERE id = ?').get(id);
      if (!row) throw new Error('プレイヤーが見つかりません');
      const save = adminEdit({ ...migrate(JSON.parse(row.save), C, id), tier: row.tier }, C, changes);
      run('UPDATE players SET save = ?, tier = ?, updated_at = ? WHERE id = ?', JSON.stringify(save), save.tier, Date.now(), id);
    },
    timeline(from, to) {
      const sessions = db.prepare('SELECT player_id AS p, started_at AS s, last_at AS e, active AS a FROM play_sessions WHERE last_at >= ? AND started_at < ? ORDER BY started_at').all(from, to);
      const ids = new Set(sessions.map(s => s.p));
      const name = id => { const r = db.prepare('SELECT save FROM players WHERE id = ?').get(id); return r ? JSON.parse(r.save).name : ''; };
      const within = q => db.prepare(q).all(from, to);
      return timelineOf({
        sessions, names: Object.fromEntries([...ids].map(id => [id, name(id)])),
        gacha: within('SELECT player_id AS p, created_at AS t, type, result FROM gacha_history WHERE created_at >= ? AND created_at < ? ORDER BY id')
          .filter(g => ids.has(g.p)).map(g => ({ ...g, r: JSON.parse(g.result) })),
        clears: within('SELECT player_id AS p, created_at AS t, stage_id AS stage FROM play_clears WHERE created_at >= ? AND created_at < ? ORDER BY id').filter(c => ids.has(c.p)),
        matches: within('SELECT player_left, player_right, winner, seconds, created_at FROM matches WHERE created_at >= ? AND created_at < ? ORDER BY created_at')
          .flatMap(m => [[m.player_left, m.player_right], [m.player_right, m.player_left]].filter(([p]) => ids.has(p)).map(([p, o]) => (
            { p, t: m.created_at - m.seconds * 1000, vs: name(o), res: !m.winner ? 'draw' : m.winner === p ? 'win' : 'lose' }))),
      }, readContentFiles());
    },
    codes: () => db.prepare(`SELECT hash, hint, memo, used_by AS usedBy, used_at AS usedAt,
      (SELECT json_extract(save, '$.name') FROM players WHERE id = used_by) AS name FROM dpr_codes ORDER BY created_at DESC`).all(),
    addCode: (hash, hint, memo) => run('INSERT INTO dpr_codes (hash, hint, memo, created_at) VALUES (?,?,?,?)', hash, hint, memo, Date.now()),
    revive: hash => run('UPDATE dpr_codes SET used_by = NULL, used_at = NULL WHERE hash = ?', hash),
    remove: hash => run('DELETE FROM dpr_codes WHERE hash = ?', hash),
    gifts: () => db.prepare('SELECT id, cans, message, active, created_at AS createdAt FROM gifts ORDER BY created_at DESC').all(),
    addGift: (cans, message) => run('INSERT INTO gifts (id, cans, message, created_at) VALUES (?,?,?,?)', crypto.randomUUID(), cans, message, Date.now()),
    stopGift: id => run('UPDATE gifts SET active = 0 WHERE id = ?', id),
  };
}

let store;
const getStore = () => (store ||= process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY
  ? supabaseStore(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY) : localStore());

export const liveState = async () => stateOf(await getStore());
export const liveAction = async body => actionOn(await getStore(), body);
