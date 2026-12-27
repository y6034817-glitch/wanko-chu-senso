// スマホ管理用。管理パスワードを確認してから操作する
import { supabaseStore, stateOf, actionOn } from './game/live.js';

export const ITERATIONS = 100_000;
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
export async function passwordHash(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: ITERATIONS }, key, 256));
}

export function createAdminHandler({ url, secret }) {
  // HTMLファイルを直接開くと Origin が null になる。認証はパスワードだけで、Cookieは使わない
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  const headers = { apikey: secret, 'Content-Type': 'application/json', ...(secret?.startsWith('eyJ') && { Authorization: `Bearer ${secret}` }) };
  const rpc = async name => {
    const res = await fetch(`${url}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: '{}' });
    if (!res.ok) throw new Error(`${name} ${res.status}`);
    return res.json();
  };
  return async req => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return reply(405, { error: 'POSTのみ' });
    try {
      const text = await req.text();
      if (text.length > 10_000) return reply(413, { error: '大きすぎます' });
      const { password, ...body } = JSON.parse(text);
      if (typeof password !== 'string' || !password || password.length > 200) return reply(401, { error: 'パスワードを入力してください' });
      const auth = await rpc('w_admin_begin');
      if (!auth) return reply(401, { error: '管理パスワードが未設定です。PCで admin-password.bat を実行してください' });
      if (auth.locked) return reply(429, { error: '間違いが続いたため、5分間ロックしています' });
      if (await passwordHash(password, auth.salt) !== auth.hash) return reply(401, { error: 'パスワードが違います' });
      await rpc('w_admin_ok');
      const store = await supabaseStore(url, secret);
      return reply(200, body.op === 'state' ? await stateOf(store) : await actionOn(store, body));
    } catch (e) {
      return reply(400, { error: e.message });
    }
  };
}
