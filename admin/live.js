// DPRコードと配布の管理。.env にSupabaseのsecret keyがあれば本番、なければローカルのDBを操作する。
import crypto from 'node:crypto';
import { sha256 } from '../shared/rules.js';
import { cleanCode, CODE_LENGTH } from '../shared/account.js';

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export const newCode = () => Array.from({ length: CODE_LENGTH }, () => CHARS[crypto.randomInt(CHARS.length)]).join('');

async function supabaseStore(url, key) {
  const headers = { apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }) };
  const rpc = async (name, args = {}) => {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
    if (!res.ok) throw new Error(`Supabaseの操作に失敗しました ${res.status} ${await res.text()}\n(npx supabase db push を実行しましたか?)`);
    return res.json();
  };
  return {
    target: 'Supabase(公開中のゲーム)',
    codes: () => rpc('w_list_codes'),
    addCode: (hash, hint, memo) => rpc('w_add_code', { p_hash: hash, p_hint: hint, p_memo: memo }),
    revive: hash => rpc('w_revive_code', { p_hash: hash }),
    remove: hash => rpc('w_delete_code', { p_hash: hash }),
    gifts: () => rpc('w_list_gifts', { p_active: false }),
    addGift: (cans, message) => rpc('w_add_gift', { p_cans: cans, p_message: message }),
    stopGift: id => rpc('w_stop_gift', { p_id: id }),
  };
}

async function localStore() {
  const { db } = await import('../server/db.js');
  const run = (q, ...args) => db.prepare(q).run(...args);
  return {
    target: 'このPCのテスト用データ',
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

export async function liveState() {
  const s = await getStore();
  return { target: s.target, codes: await s.codes(), gifts: await s.gifts() };
}

export async function liveAction({ op, ...a }) {
  const s = await getStore();
  if (op === 'issue') {
    const count = Number(a.count);
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('発行数は1〜100です');
    const issued = [];
    for (let i = 0; i < count; i++) {
      const code = cleanCode(newCode());
      await s.addCode(sha256(code), `${code.slice(0, 6)}…`, String(a.memo || '').slice(0, 100));
      issued.push(code);
    }
    return { issued };
  }
  if (op === 'revive') await s.revive(String(a.hash));
  else if (op === 'delete') await s.remove(String(a.hash));
  else if (op === 'gift') {
    const cans = Number(a.cans);
    if (!Number.isInteger(cans) || cans < 1 || cans > 1_000_000) throw new Error('缶の数は1〜1,000,000の整数です');
    await s.addGift(cans, String(a.message || '').slice(0, 100));
  } else if (op === 'stopGift') await s.stopGift(String(a.id));
  else throw new Error('不明な操作');
  return {};
}
