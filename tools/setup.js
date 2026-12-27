// .env を置いて「update.bat」を実行すると、サーバー側の更新をまとめて行う
//  1. 公開中のゲームデータを content/ に取り込む(追加したキャラやイベントを消さないため)
//  2. データベースの更新と Edge Function の配置  3. 超章を追加  4. ゲームデータを公開
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, CONTENT_DIR } from '../server/content.js';
import '../server/env.js';
import { sha256 } from '../shared/rules.js';
import { CONTENT_FILES } from '../shared/validate.js';

const stop = m => { console.error(`\n中止しました: ${m}`); process.exit(1); };
const run = (label, command, args, shell = false) => {
  console.log(`\n=== ${label} ===`);
  if (spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', shell }).status !== 0) stop(`${label}に失敗しました。上の表示を確認してください`);
};

const { SUPABASE_URL: url = '', SUPABASE_SECRET_KEY: key = '' } = process.env;
const ref = url.match(/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/)?.[1];
if (!ref || !key || key.includes('xxxx')) stop('このフォルダに .env を置き、SUPABASE_URL と SUPABASE_SECRET_KEY を確認してください');

console.log('=== 公開中のゲームデータを取り込み ===');
const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/content_release?id=eq.1&select=manifest,texts`, {
  headers: { apikey: key, ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }) },
}).catch(e => stop(`Supabaseに接続できません (${e.message})`));
if (!res.ok) stop(`Supabaseから取得できません (${res.status})。キーを確認してください`);
const [row] = await res.json();
// 公開中のデータが取れないまま初期データで上書きしないように止める
if (!row) stop('公開中のゲームデータがありません');
if (CONTENT_FILES.some(n => sha256(row.texts[n] ?? '') !== row.manifest.files[n]?.sha256)) stop('取得したデータが壊れています');
fs.cpSync(CONTENT_DIR, path.join(ROOT, 'backup', `content-${Date.now()}`), { recursive: true });
for (const n of CONTENT_FILES) fs.writeFileSync(path.join(CONTENT_DIR, `${n}.json`), row.texts[n]);
fs.writeFileSync(path.join(CONTENT_DIR, 'manifest.json'), JSON.stringify(row.manifest, null, 2));
console.log(`v${row.manifest.version} を取り込みました`);

run('データベースの更新', 'npx', ['supabase', 'db', 'push', `--remote=${ref}`], true);
run('サーバー機能の配置', 'npx', ['supabase', 'functions', 'deploy', 'game', '--use-api', `--remote=${ref}`], true);
run('スマホ管理機能の配置', 'npx', ['supabase', 'functions', 'deploy', 'admin', '--use-api', `--remote=${ref}`], true);
run('超章の追加', process.execPath, ['tools/add-super.js']);
run('ゲームデータの公開', process.execPath, ['tools/publish-content.js']);
console.log('\nサーバー側の更新が完了しました。次はGitHubへの反映です。');
