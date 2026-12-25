// shared/ を Edge Function 用にコピー(shared/ を変更したら実行して再デプロイ)
import fs from 'node:fs';
const from = new URL('../shared/', import.meta.url), to = new URL('../supabase/functions/_shared/game/', import.meta.url);
fs.mkdirSync(to, { recursive: true });
for (const f of fs.readdirSync(from)) fs.copyFileSync(new URL(f, from), new URL(f, to));
console.log('supabase/functions/_shared/game を更新しました');
