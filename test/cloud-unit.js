// Supabase構成の単体テスト(データベース不要)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as A from '../shared/account.js';
import * as R from '../shared/rules.js';
import { replay } from '../shared/battle.js';
import { createLockstep, toCommand } from '../shared/lockstep.js';
import { getContent, ROOT } from '../server/content.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('OK', name); };
const C = getContent().data;
const deck = ids => ids.map(id => A.unitDef(C.characters.find(c => c.id === id), 5));
const setup = { seed: 42, mode: 'pvp', sides: [{ castleHp: 5000, deck: deck(['shiba', 'bull', 'dachs']) }, { castleHp: 5000, deck: deck(['shiba', 'bull', 'dachs']) }] };
const rows = [];
for (let t = 40, seq = 1; t < 3000; t += 45) rows.push([seq, seq % 2, t, 'spawn', seq++ % 3]);

test('名前は12文字まで', () => {
  assert.equal(A.cleanName(' わんこ '), 'わんこ');
  assert.equal(A.cleanName('あ'.repeat(12)).length, 12);
  assert.equal(A.cleanName('あ'.repeat(13)), null);
  assert.equal(A.cleanName('  \u0000 '), null);
});

test('組み込み名のIDは拒否する', () => {
  const save = A.newSave(C, 'T');
  save.xp = 1e6;
  assert.throws(() => A.levelUp(save, C, '__proto__'));
  assert.equal(Object.prototype.level, undefined);
  assert.throws(() => A.setFormation(save, ['constructor']));
});

test('同期計算: 操作が遅れて届いてもサーバー判定と一致する', () => {
  const late = createLockstep(setup);
  for (let tick = 20, i = 0; tick <= 3600; tick += 20) {
    late.advance(tick);
    const batch = [];
    while (i < rows.length && rows[i][2] < tick - 15) batch.push(rows[i++]); // 時刻を過ぎてから届く
    late.add(batch);
  }
  late.add(rows);
  late.advance(3600);
  const server = replay(setup, rows.map(toCommand), 3600);
  assert.equal(late.battle.tick, server.tick);
  assert.deepEqual(late.battle.sides, server.sides);
  assert.deepEqual(late.battle.units.map(u => [u.uid, u.x, u.hp]), server.units.map(u => [u.uid, u.x, u.hp]));
});

test('5分戦の再計算がEdge FunctionのCPU制限(2秒)に十分収まる', () => {
  const many = [];
  for (let t = 1, seq = 1; t < 5990; t += 5) many.push([seq, seq % 2, t, 'spawn', seq++ % 3]);
  const tank = { ...setup, sides: setup.sides.map(s => ({ ...s, castleHp: 1e9 })) };
  const start = performance.now();
  replay(tank, many.map(toCommand), R.PVP_SECONDS * R.TICK_RATE);
  const ms = performance.now() - start;
  console.log(`   ${Math.round(ms)}ms`);
  assert.ok(ms < 1000);
});

test('Edge Function用の共有コードが最新(古ければ npm run sync-shared)', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'shared'))) {
    assert.equal(fs.readFileSync(path.join(ROOT, 'supabase/functions/_shared/game', f), 'utf8'), fs.readFileSync(path.join(ROOT, 'shared', f), 'utf8'), f);
  }
});

test('秘密鍵がソースに含まれていない', () => {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (['node_modules', 'data', 'backup', 'dist', '.git', '.env'].includes(e.name)) return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
  for (const file of walk(ROOT)) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/sb_secret_(?!x+\b)[A-Za-z0-9_-]{12,}/.test(text), file);
    assert.ok(!/eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\./.test(text), file);
  }
});

test('公開ビルドは secret key を拒否する', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/build.js', import.meta.url))], {
    env: { ...process.env, WANKO_NO_ENV: '1', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_secret_' + 'x' },
  });
  assert.equal(r.status, 1);
});
console.log(`\n${passed} tests passed`);
