// UPDATE MANAGER: このPC(127.0.0.1)からのみ利用できる管理サーバー
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { getContent, readContentFiles, writeManifest, atomicWrite, ROOT, CONTENT_DIR } from '../server/content.js';
import { serveStatic, sendJson, readJson } from '../server/static.js';
import '../server/env.js';
import { liveState, liveAction } from './live.js';
import { publishContent } from '../tools/publish-content.js';
import { CONTENT_FILES, validateContent } from '../shared/validate.js';

const PORT = Number(process.env.ADMIN_PORT || 3001);
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const routes = [['/shared/', path.join(ROOT, 'shared')], ['/game/shared/', path.join(ROOT, 'shared')], ['/game/', path.join(ROOT, 'public')], ['/', path.join(ROOT, 'admin', 'public')]];

async function api(req, res) {
  try {
    if (req.method === 'GET' && req.url === '/api/content') {
      return sendJson(res, 200, { data: readContentFiles(), manifest: JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'manifest.json'), 'utf8')) });
    }
    if (req.method === 'GET' && req.url === '/api/live') {
      try { return sendJson(res, 200, await liveState()); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && req.url === '/api/live') {
      if (!String(req.headers['content-type']).startsWith('application/json') || req.headers.origin !== `http://${req.headers.host}`) {
        return sendJson(res, 403, { error: '許可されていないリクエストです' });
      }
      try { return sendJson(res, 200, await liveAction(await readJson(req, 10_000))); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && req.url === '/api/publish') {
      if (!String(req.headers['content-type']).startsWith('application/json') || req.headers.origin !== `http://${req.headers.host}`) {
        return sendJson(res, 403, { error: '許可されていないリクエストです' });
      }
      try { return sendJson(res, 200, { version: await publishContent() }); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && req.url === '/api/save') {
      // 他サイトからの書き込み(CSRF)を防ぐ
      if (!String(req.headers['content-type']).startsWith('application/json') || req.headers.origin !== `http://${req.headers.host}`) {
        return sendJson(res, 403, { error: '許可されていないリクエストです' });
      }
      const { data, baseVersion, note } = await readJson(req, 10_000_000);
      const manifest = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'manifest.json'), 'utf8'));
      if (manifest.version !== baseVersion) return sendJson(res, 409, { error: '別の画面で更新されています。再読み込みしてください' });
      const errors = validateContent(data || {});
      if (errors.length) return sendJson(res, 400, { error: errors.slice(0, 8).join('\n') });
      const backup = path.join(CONTENT_DIR, '..', 'backup', `v${manifest.version}`);
      fs.mkdirSync(backup, { recursive: true });
      for (const n of [...CONTENT_FILES, 'manifest']) fs.copyFileSync(path.join(CONTENT_DIR, `${n}.json`), path.join(backup, `${n}.json`));
      for (const n of CONTENT_FILES) atomicWrite(path.join(CONTENT_DIR, `${n}.json`), JSON.stringify(data[n], null, 1));
      return sendJson(res, 200, { manifest: writeManifest(String(note || '管理ページから更新').slice(0, 200)) });
    }
    sendJson(res, 404, { error: 'Not Found' });
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: e.message });
  }
}

getContent();
http.createServer((req, res) => {
  if (!HOSTS.includes(req.headers.host)) { res.writeHead(403); return res.end('localhost only'); }
  if (req.url.startsWith('/api/')) return api(req, res);
  serveStatic(routes, req, res);
}).listen(PORT, '127.0.0.1', () => console.log(`UPDATE MANAGER: http://localhost:${PORT}`));
