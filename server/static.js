import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.mp3': 'audio/mpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// routes: [[URL接頭辞, ディレクトリ]]
export function serveStatic(routes, req, res) {
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { url = '/__bad'; }
  if (url === '/') url = '/index.html';
  for (const [prefix, dir] of routes) {
    if (!url.startsWith(prefix)) continue;
    const full = path.resolve(dir, '.' + path.posix.normalize('/' + url.slice(prefix.length)));
    if (!full.startsWith(path.resolve(dir) + path.sep) || !TYPES[path.extname(full)] || !fs.existsSync(full)) break;
    res.writeHead(200, { 'Content-Type': `${TYPES[path.extname(full)]}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    return res.end(fs.readFileSync(full));
  }
  res.writeHead(404); res.end('Not Found');
}

export function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

export function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('データが大きすぎます')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('JSONが不正です')); } });
    req.on('error', reject);
  });
}
