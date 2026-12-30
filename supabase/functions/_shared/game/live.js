// 配布・コード・ユーザー・お知らせの管理操作。PCの管理ページとスマホ用の管理機能で共通
import { sha256 } from './rules.js';
import { cleanCode, CODE_LENGTH, migrate, adminEdit, progressOf } from './account.js';
import { CONTENT_FILES } from './validate.js';

export const PAGE = 30;
export const summary = (p, C) => {
  const save = migrate(p.save, C, p.id);
  return { id: p.id, name: save.name || '(名前なし)', tier: p.tier, cans: save.cans, xp: save.xp, stage: progressOf(save, C), updatedAt: p.updatedAt };
};

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export const newCode = () => {
  let code = '';
  while (code.length < CODE_LENGTH) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    if (n < 256 - (256 % CHARS.length)) code += CHARS[n % CHARS.length];
  }
  return code;
};

export async function supabaseStore(url, key) {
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
  const write = async (method, path, body) => {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, { method, headers: { ...headers, Prefer: 'return=minimal' }, ...(body && { body: JSON.stringify(body) }) });
    if (!res.ok) throw new Error(`Supabaseの保存に失敗しました ${res.status}`);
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
    notices: () => rest('notices?select=id,title,notice,changes,published,createdAt:created_at&order=created_at.desc'),
    saveNotice: (id, row) => write(id ? 'PATCH' : 'POST', id ? `notices?id=eq.${id}` : 'notices', row),
    deleteNotice: id => write('DELETE', `notices?id=eq.${id}`),
    async timeline(from, to) {
      const raw = await rpc('w_timeline', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() });
      return timelineOf(raw, await published());
    },
  };
}

// 記録を、管理画面で表示する形(1人ずつの時間帯と出来事)にまとめる
export function timelineOf(raw, C) {
  const players = new Map();
  const of = id => players.get(id) || players.set(id, { id, name: raw.names[id] || '(名前なし)', sessions: [], events: [] }).get(id);
  for (const s of raw.sessions) of(s.p).sessions.push({ start: s.s, end: s.e, active: s.a });
  const charName = id => C.characters.find(c => c.id === id)?.name || id;
  const pulls = new Map(); // 10連は1件にまとめる
  for (const g of raw.gacha) {
    const key = `${g.p} ${g.t} ${g.type}`;
    if (!pulls.has(key)) pulls.set(key, { p: g.p, at: g.t, type: g.type, items: [] });
    pulls.get(key).items.push(g.r.kind === 'xp' ? `XP ${g.r.xp}` : `${g.r.rarity} ${charName(g.r.id)}`);
  }
  for (const g of pulls.values()) of(g.p).events.push({ at: g.at, text: `${g.type === 'rare' ? 'レア' : 'ノーマル'}ガチャ ${g.items.length}回: ${g.items.join('、')}` });
  for (const c of raw.clears) of(c.p).events.push({ at: c.t, text: `ステージクリア: ${C.stages.find(s => s.id === c.stage)?.name || c.stage}` });
  const RESULT = { win: '勝ち', lose: '負け', draw: '引き分け' };
  for (const m of raw.matches) of(m.p).events.push({ at: m.t, text: `対戦 vs ${m.vs || '(名前なし)'}: ${RESULT[m.res]}` });
  for (const p of players.values()) p.events.sort((a, b) => a.at - b.at);
  return [...players.values()].filter(p => p.sessions.length);
}

export async function stateOf(s) {
  return { target: s.target, codes: await s.codes(), gifts: await s.gifts() };
}

export async function actionOn(s, { op, ...a }) {
  if (op === 'players') return { players: await s.players(String(a.q || '').replace(/[*%(),]/g, '').slice(0, 12)) };
  if (op === 'timeline') {
    const from = Number(a.from), to = Number(a.to);
    if (!(from > 0 && to > from && to - from <= 40 * 86400000)) throw new Error('期間の指定が不正です');
    return { players: await s.timeline(from, to) };
  }
  if (op === 'editPlayer') {
    const changes = Object.fromEntries(['tier', 'cans', 'xp', 'stage'].filter(k => a[k] !== undefined).map(k => [k, a[k]]));
    await s.editPlayer(String(a.id).replace(/[^a-zA-Z0-9-]/g, ''), changes);
    return {};
  }
  if (op.endsWith('Notice') || op === 'notices') {
    if (!s.notices) throw new Error('お知らせの追加はスマホ管理で行います');
    const id = String(a.id || '').replace(/[^a-f0-9-]/g, '');
    if (op === 'notices') return { notices: await s.notices() };
    if (op === 'deleteNotice') { if (!id) throw new Error('お知らせが指定されていません'); await s.deleteNotice(id); return {}; }
    if (op === 'saveNotice') {
      const text = (v, max) => String(v || '').trim().slice(0, max);
      const row = { title: text(a.title, 60), notice: text(a.notice, 200), changes: text(a.changes, 2000), published: a.published === true };
      if (!row.title) throw new Error('タイトルを入力してください');
      await s.saveNotice(id, row);
      return {};
    }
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
