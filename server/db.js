import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './content.js';
import { migrate, newSave, GameError } from '../shared/account.js';

const dbPath = process.env.WANKO_DB || path.join(ROOT, 'data', 'wanko.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode=WAL');
db.exec(fs.readFileSync(path.join(ROOT, 'server', 'schema.sql'), 'utf8'));

const hash = t => crypto.createHash('sha256').update(t).digest('hex');

export function createPlayer(content, name, code) {
  const id = 'P' + crypto.randomBytes(6).toString('hex').toUpperCase();
  const token = crypto.randomBytes(24).toString('hex');
  const save = newSave(content, id);
  save.name = name;
  if (code) {
    const used = db.prepare('UPDATE dpr_codes SET used_by = ?, used_at = ? WHERE hash = ? AND used_by IS NULL').run(id, new Date().toISOString(), hash(code));
    if (!used.changes) throw new GameError('このコードは使えません(入力ミスか、使用済みです)');
    save.dpr = true;
  }
  const now = Date.now();
  db.prepare('INSERT INTO players VALUES (?,?,?,?,?,?)').run(id, hash(token), save.tier, JSON.stringify(save), now, now);
  return { id, token, save };
}

export function authenticate(id, token) {
  if (typeof id !== 'string' || typeof token !== 'string') return false;
  const row = db.prepare('SELECT token_hash FROM players WHERE id=?').get(id);
  return !!row && crypto.timingSafeEqual(Buffer.from(row.token_hash), Buffer.from(hash(token)));
}

export function loadSave(id, content) {
  const row = db.prepare('SELECT save, tier FROM players WHERE id=?').get(id);
  const save = migrate(JSON.parse(row.save), content, id);
  save.tier = row.tier;
  return save;
}

export function storeSave(id, save) {
  db.prepare('UPDATE players SET save=?, tier=?, updated_at=? WHERE id=?').run(JSON.stringify(save), save.tier, Date.now(), id);
}

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function issueTransfer(id, code) {
  db.prepare('INSERT INTO transfer_codes VALUES (?,?) ON CONFLICT(player_id) DO UPDATE SET hash = excluded.hash').run(id, hash(code));
}
// このPC版はアカウントIDを変えず、合言葉(token)だけを差し替える。元の端末は認証できなくなる
export function useTransfer(content, code) {
  const row = db.prepare('SELECT player_id FROM transfer_codes WHERE hash = ?').get(hash(code));
  if (!row) throw new GameError('この引き継ぎコードは使えません(入力ミスか、使用済みです)');
  const id = row.player_id, token = crypto.randomBytes(24).toString('hex');
  db.prepare('UPDATE players SET token_hash = ? WHERE id = ?').run(hash(token), id);
  db.prepare('DELETE FROM transfer_codes WHERE player_id = ?').run(id);
  return { id, token, save: loadSave(id, content) };
}
export function deletePlayer(id) {
  for (const t of ['stage_sessions', 'gacha_history', 'transfer_codes', 'play_sessions', 'play_clears']) db.prepare(`DELETE FROM ${t} WHERE player_id = ?`).run(id);
  db.prepare('DELETE FROM players WHERE id = ?').run(id);
}

// Supabaseの w_ping と同じ記録のしかた
export function ping(id, end, now = Date.now()) {
  const v = db.prepare('SELECT * FROM play_sessions WHERE player_id = ? AND last_at > ? ORDER BY last_at DESC LIMIT 1').get(id, now - 180000);
  if (v) {
    db.prepare('UPDATE play_sessions SET last_at = ?, active = ?, paused = ? WHERE id = ?').run(
      end && v.paused ? v.last_at : now, v.active + (v.paused ? 0 : Math.min(Math.round((now - v.last_at) / 1000), 90)), end ? 1 : 0, v.id);
  } else if (!end) {
    db.prepare('INSERT INTO play_sessions (player_id, started_at, last_at) VALUES (?,?,?)').run(id, now, now);
    db.prepare('DELETE FROM play_sessions WHERE last_at < ?').run(now - 30 * 86400000);
    db.prepare('DELETE FROM play_clears WHERE created_at < ?').run(now - 30 * 86400000);
  }
}
