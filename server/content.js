import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../shared/rules.js';
import { CONTENT_FILES, validateContent } from '../shared/validate.js';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONTENT_DIR = process.env.WANKO_CONTENT || path.join(ROOT, 'content');
const file = n => path.join(CONTENT_DIR, `${n}.json`);

export function atomicWrite(target, text) {
  fs.writeFileSync(`${target}.tmp`, text);
  fs.renameSync(`${target}.tmp`, target);
}

export function readContentFiles() {
  return Object.fromEntries(CONTENT_FILES.map(n => [n, JSON.parse(fs.readFileSync(file(n), 'utf8'))]));
}

export function writeManifest(note) {
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(file('manifest'), 'utf8')); } catch { /* 初回 */ }
  const manifest = {
    version: (prev?.version || 0) + 1,
    updatedAt: new Date().toISOString(),
    files: Object.fromEntries(CONTENT_FILES.map(n => [n, { path: `${n}.json`, sha256: sha256(fs.readFileSync(file(n), 'utf8')) }])),
    changes: [{ version: (prev?.version || 0) + 1, at: new Date().toISOString(), note }, ...(prev?.changes || [])].slice(0, 30),
  };
  atomicWrite(file('manifest'), JSON.stringify(manifest, null, 1));
  return manifest;
}

// 正常に検証できた最新データを保持。壊れた更新は無視して直前の版を使い続ける。
let good = null, stamp = 0;
export function getContent() {
  try {
    const mtime = fs.statSync(file('manifest')).mtimeMs;
    if (good && mtime === stamp) return good;
    const manifest = JSON.parse(fs.readFileSync(file('manifest'), 'utf8'));
    const texts = {}, data = {};
    for (const n of CONTENT_FILES) {
      texts[n] = fs.readFileSync(file(n), 'utf8');
      if (sha256(texts[n]) !== manifest.files[n]?.sha256) throw new Error(`${n}.json がmanifestと不一致 (npm run manifest を実行)`);
      data[n] = JSON.parse(texts[n]);
    }
    const errors = validateContent(data);
    if (errors.length) throw new Error(errors.slice(0, 5).join(' / '));
    good = { manifest, texts, data };
    stamp = mtime;
  } catch (e) {
    console.error('[content]', e.message);
    if (!good) throw e;
  }
  return good;
}
