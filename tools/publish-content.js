// content/ を Supabase へ公開する: npm run publish-content(.env の secret key を使用)
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import '../server/env.js';
import { CONTENT_DIR, readContentFiles } from '../server/content.js';
import { sha256 } from '../shared/rules.js';
import { CONTENT_FILES, validateContent } from '../shared/validate.js';

export async function publishContent(env = process.env) {
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = env;
  if (!url || !key) throw new Error('.env に SUPABASE_URL と SUPABASE_SECRET_KEY を設定してください');
  const errors = validateContent(readContentFiles());
  if (errors.length) throw new Error(errors.slice(0, 5).join(' / '));
  const read = n => fs.readFileSync(path.join(CONTENT_DIR, `${n}.json`), 'utf8');
  const manifest = JSON.parse(read('manifest'));
  const texts = Object.fromEntries(CONTENT_FILES.map(n => [n, read(n)]));
  if (CONTENT_FILES.some(n => sha256(texts[n]) !== manifest.files[n]?.sha256)) throw new Error('manifestと一致しません。npm run manifest を実行してください');
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/content_release?on_conflict=id`, {
    method: 'POST',
    headers: { apikey: key, ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }), 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ id: 1, manifest, texts }),
  });
  if (!res.ok) throw new Error(`公開に失敗しました ${res.status} ${await res.text()}`);
  return manifest.version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  publishContent().then(v => console.log(`公開しました: v${v}`), e => { console.error(e.message); process.exit(1); });
}
