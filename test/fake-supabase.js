// テスト用の模擬Supabase。DBは本物のPostgreSQL、サーバー処理は本物の handler.js を使い、
// 認証とREST APIの部分だけを模擬する。
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createHandler } from '../supabase/functions/_shared/handler.js';

const DB = `wanko_test_${process.pid}`;
const psqlArgs = db => ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', db];

export function sqlSync(text, db = DB) {
  const r = spawnSync('psql', psqlArgs(db), { input: text, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || String(r.error));
  return r.stdout.trim();
}
export function sql(text, vars = {}) {
  return new Promise((resolve, reject) => {
    const args = [...psqlArgs(DB), ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`])];
    const p = spawn('psql', args);
    let out = '', err = '';
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8'); // 分割された日本語が壊れないように
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => (code ? reject(new Error(err)) : resolve(out.trim())));
    p.stdin.end(text);
  });
}

export function createDatabase() {
  sqlSync(`create database ${DB}`, 'postgres');
  // Supabaseが標準で用意するロール・authスキーマ・既定の権限を再現
  sqlSync(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
    end $$;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const f of fs.readdirSync(dir).sort()) sqlSync(fs.readFileSync(new URL(f, dir), 'utf8'));
}
export const dropDatabase = () => sqlSync(`drop database if exists ${DB} with (force)`, 'postgres');

export async function startFakeSupabase({ prepMs = 500, minRewardSeconds = 1 } = {}) {
  const tokens = new Map(), refresh = new Map();
  const PUB = 'sb_publishable_test', SECRET = 'sb_secret_test';
  const stats = { sync: 0, bytes: 0 };
  let handler;

  const session = async uid => {
    const access_token = crypto.randomBytes(16).toString('hex'), refresh_token = crypto.randomBytes(16).toString('hex');
    tokens.set(access_token, uid); refresh.set(refresh_token, uid);
    return { access_token, refresh_token, expires_in: 3600, user: { id: uid } };
  };
  const rpc = async (role, uid, name, args) => {
    if (!/^w_[a-z_]+$/.test(name)) throw new Error('bad rpc');
    const vars = {}, list = [];
    for (const [k, v] of Object.entries(args)) {
      if (!/^p_[a-z_]+$/.test(k)) throw new Error('bad arg');
      if (v === null || v === undefined) list.push(`${k} => null`);
      else { vars[k] = typeof v === 'object' ? JSON.stringify(v) : String(v); list.push(`${k} => :'${k}'`); }
    }
    const out = await sql(`set role ${role}; set request.jwt.claim.sub = '${uid || ''}'; select public.${name}(${list.join(', ')});`, vars);
    return out ? JSON.parse(out) : null;
  };

  async function route(url, method, headers, body) {
    const u = new URL(url, 'http://x');
    const key = headers.apikey;
    const bearer = (headers.authorization || '').replace('Bearer ', '');
    if (u.pathname === '/functions/v1/game') {
      return handler(new Request('http://x' + url, { method, headers, body: method === 'POST' ? body : undefined }));
    }
    const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    if (key !== PUB && key !== SECRET) return json(401, { message: 'no apikey' });
    if (u.pathname === '/auth/v1/signup') { const uid = crypto.randomUUID(); await sql(`insert into auth.users values ('${uid}')`); return json(200, await session(uid)); }
    if (u.pathname === '/auth/v1/token') { const uid = refresh.get(JSON.parse(body).refresh_token); return uid ? json(200, await session(uid)) : json(400, { msg: 'invalid' }); }
    if (u.pathname === '/auth/v1/user') { const uid = tokens.get(bearer); return uid ? json(200, { id: uid }) : json(401, {}); }
    const role = key === SECRET ? 'service_role' : tokens.has(bearer) ? 'authenticated' : 'anon';
    try {
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const name = u.pathname.split('/').pop();
        const out = await rpc(role, tokens.get(bearer), name, JSON.parse(body));
        if (name === 'w_match_sync') { stats.sync++; stats.bytes += body.length + JSON.stringify(out).length; }
        return json(200, out);
      }
      if (u.pathname === '/rest/v1/content_release') {
        if (method === 'POST') {
          const row = JSON.parse(body);
          // 大きいので引数ではなく標準入力のSQLに埋め込む
          const q = v => `$wanko$${JSON.stringify(v)}$wanko$`;
          await sql(`set role ${role}; insert into public.content_release values (1, ${q(row.manifest)}, ${q(row.texts)}) on conflict (id) do update set manifest = excluded.manifest, texts = excluded.texts;`);
          return new Response(null, { status: 201 });
        }
        const cols = u.searchParams.get('select').split(',').filter(c => ['manifest', 'texts'].includes(c));
        return json(200, JSON.parse(await sql(`set role ${role}; select coalesce(json_agg(t), '[]') from (select ${cols.join(',')} from public.content_release where id = 1) t;`)));
      }
    } catch (e) {
      return json(/permission denied|not a participant|row-level/.test(e.message) ? 403 : 500, { message: e.message });
    }
    return json(404, {});
  }

  const server = http.createServer(async (req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    req.setEncoding('utf8');
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const out = await route(req.url, req.method, req.headers, body);
      res.writeHead(out.status, { ...cors, 'Content-Type': 'application/json' });
      res.end(Buffer.from(await out.arrayBuffer()));
    } catch (e) { console.error(e); res.writeHead(500, cors); res.end('{}'); }
  });
  await new Promise(ok => server.listen(0, ok));
  const url = `http://localhost:${server.address().port}`;
  handler = createHandler({ url, secret: SECRET, publishable: PUB, prepMs, minRewardSeconds });
  return { url, publishable: PUB, secret: SECRET, stats, close: () => { server.closeAllConnections(); server.close(); } };
}
