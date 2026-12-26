// DPRコードと配布の管理。.env にSupabaseのsecret keyがあれば本番、なければローカルのDBを操作する。
import crypto from 'node:crypto';
import { sha256 } from '../shared/rules.js';
import { cleanCode, CODE_LENGTH, migrate, adminEdit, progressOf } from '../shared/account.js';
import { readContentFiles } from '../server/content.js';
import { CONTENT_FILES } from '../shared/validate.js';

const PAGE = 30;
const summary = (p, C) => {
  const save = migrate(p.save, C, p.id);
  return { id: p.id, name: save.name || '(名前なし)', tier: p.tier, cans: save.cans, xp: save.xp, stage: progressOf(save, C), updatedAt: p.updatedAt };
};

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export const newCode = () => Array.from({ length: CODE_LENGTH }, () => CHARS[crypto.randomInt(CHARS.length)]).join('');

async function supabaseStore(url, key) {
  const headers = { apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }) };
  const rpc = async (name, args = {}) => {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
    if (!res.ok) throw new Error(`Supabaseの操作に失敗しました ${res.status} ${await res.text()}\n(npx supabase db push を実行しましたか?)`);
    return res.json();
  };
  const rest = async path => {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, { headers });
    if (!res.ok) throw new Error(`Supabaseの読み込みに失敗しました ${res.status}`);
    return res.json();
  };
  // ステージ番号は公開中のデータで数える
  const published = async () => {
    const [row] = await rest('content_release?id=eq.1&select=texts');
    if (!row) throw new Error('ゲームデータが未公開です');
    return Object.fromEntries(CONTENT_FILES.map(n => [n, JSON.parse(row.texts[n])]));
  };
  return {
    target: 'Supabase(公開中のゲーム)',
    async players(q) {
      const filter = q ? `&save->>name=ilike.${encodeURIComponent(`*${q}*`)}` : '';
      const rows = await rest(`players?select=id,tier,save,updatedAt:updated_at&order=updated_at.desc&limit=${PAGE}${filter}`);
      const C = await published();
      return rows.map(p => summary(p, C));
    },
    async editPlayer(id, changes) {
      const C = await published();
      for (let i = 0; i < 4; i++) {
        const row = await rpc('w_get_player', { p_id: id });
        if (!row) throw new Error('プレイヤーが見つかりません');
        const save = adminEdit({ ...migrate(row.save, C, id), tier: row.tier }, C, changes);
        if (await rpc('w_commit_save', { p_id: id, p_save: save, p_version: row.version })) return;
      }
      throw new Error('相手がプレイ中のため保存できませんでした。もう一度お試しください');
    },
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
      run('UPDATE players SET save = ?, updated_at = ? WHERE id = ?', JSON.stringify(save), Date.now(), id);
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

export async function liveState() {
  const s = await getStore();
  return { target: s.target, codes: await s.codes(), gifts: await s.gifts() };
}

export async function liveAction({ op, ...a }) {
  const s = await getStore();
  if (op === 'players') return { players: await s.players(String(a.q || '').replace(/[*%(),]/g, '').slice(0, 12)) };
  if (op === 'editPlayer') {
    const changes = Object.fromEntries(['cans', 'xp', 'stage'].filter(k => a[k] !== undefined).map(k => [k, a[k]]));
    await s.editPlayer(String(a.id).replace(/[^a-zA-Z0-9-]/g, ''), changes);
    return {};
  }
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
