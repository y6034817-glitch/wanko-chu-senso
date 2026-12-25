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
