// 静的サイト(GitHub Pagesなど)用に dist/ を作る: npm run build
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import '../server/env.js';

const at = p => fileURLToPath(new URL(`../${p}`, import.meta.url));
const url = process.env.SUPABASE_URL || '', key = process.env.SUPABASE_PUBLISHABLE_KEY || '';
const isSecret = k => k.startsWith('sb_secret_') || (k.startsWith('eyJ') && Buffer.from(k.split('.')[1] || '', 'base64').toString().includes('service_role'));
if (isSecret(key)) { console.error('公開用の設定に secret key が指定されています。publishable key を使ってください'); process.exit(1); }
if (process.env.REQUIRE_SUPABASE && (!url || !key)) { console.error('SUPABASE_URL と SUPABASE_PUBLISHABLE_KEY が未設定です'); process.exit(1); }

const dist = at('dist');
fs.mkdirSync(dist, { recursive: true });
for (const [from, to] of [['public', 'dist'], ['shared', 'dist/shared'], ['content', 'dist/content']]) fs.cpSync(at(from), at(to), { recursive: true });
fs.writeFileSync(at('dist/config.js'), `window.WANKO_CONFIG = ${JSON.stringify({ supabaseUrl: url, supabaseKey: key })};\n`);
console.log(`dist/ を作成しました(${url ? 'Supabase接続あり' : 'Supabase未設定: オフライン専用'})`);
