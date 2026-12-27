// スマホ管理のパスワードを設定する(admin-password.bat から実行)。保存するのはハッシュだけ
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import '../server/env.js';
import { passwordHash } from '../supabase/functions/_shared/admin.js';

const stop = m => { console.error(`\n中止しました: ${m}`); process.exit(1); };
const { SUPABASE_URL: url = '', SUPABASE_SECRET_KEY: key = '' } = process.env;
if (!url || !key) stop('このフォルダに .env を置いてください');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('スマホ管理のパスワードを決めます(半角で12文字以上。入力した文字は画面に表示されます)');
const password = await rl.question('パスワード: ');
if (password.length < 12) stop('12文字以上にしてください');
if (/[^\x21-\x7e]/.test(password)) stop('半角の英数字と記号だけにしてください(空白は使えません)');
if (password !== await rl.question('もう一度: ')) stop('2回の入力が違います');
rl.close();

const salt = crypto.randomBytes(16).toString('hex');
const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/admin_auth`, {
  method: 'POST',
  headers: { apikey: key, ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }), 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
  body: JSON.stringify({ id: 1, salt, hash: await passwordHash(password, salt), fails: 0, locked_until: null }),
});
if (!res.ok) stop(`保存できませんでした (${res.status})。先に update.bat を実行してください`);
console.log('\nパスワードを設定しました');
