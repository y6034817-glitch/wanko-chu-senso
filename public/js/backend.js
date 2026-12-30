// コンテンツ読み込みと、オンライン/オフラインのデータ保存
import * as A from '../shared/account.js';
import { sha256 } from '../shared/rules.js';
import { CONTENT_FILES, validateContent } from '../shared/validate.js';

export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

const getText = async path => {
  const res = await fetch(path.replace(/^\//, ''), { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return res.text();
};

function parseContent(texts) {
  const data = Object.fromEntries(CONTENT_FILES.map(n => [n, JSON.parse(texts[n])]));
  const errors = validateContent(data);
  if (errors.length) throw new Error(errors[0]);
  return data;
}

// cloud を渡すと Supabase に公開されたデータを読む。未指定なら同じサイトの content/
export async function loadContent(progress, cloud) {
  const cached = store.get('wanko.content');
  try {
    const manifest = cloud ? (await cloud.release('manifest')).manifest : JSON.parse(await getText('content/manifest.json'));
    let remote = null;
    progress(1, CONTENT_FILES.length + 1, manifest.version);
    const texts = {};
    let done = 1;
    for (const n of CONTENT_FILES) {
      const hash = manifest.files[n].sha256;
      const same = cached?.manifest.files[n]?.sha256 === hash;
      if (!same && cloud) remote ||= (await cloud.release('texts')).texts;
      texts[n] = same ? cached.texts[n] : cloud ? remote[n] : await getText(`content/${n}.json`);
      if (sha256(texts[n]) !== hash) throw new Error(`${n}.json の整合性エラー`);
      progress(++done, CONTENT_FILES.length + 1, manifest.version);
    }
    const data = parseContent(texts);
    store.set('wanko.content', { manifest, texts });
    return { data, manifest, updated: !!cached && cached.manifest.version !== manifest.version, stale: false };
  } catch (e) {
    if (!cached) throw e;
    return { data: parseContent(cached.texts), manifest: cached.manifest, updated: false, stale: true };
  }
}

export async function onlineBackend(content, askProfile) {
  const post = async (path, body) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const json = await res.json();
    if (!res.ok) throw Object.assign(new Error(json.error), { status: res.status });
    return json;
  };
  let account = store.get('wanko.account');
  if (!account?.token) {
    let r;
    for (let error = '', last = {}; !r;) {
      last = await askProfile(error, last);
      try { r = await post('api/register', last); } catch (e) { if (e.status !== 400) throw e; error = e.message; }
    }
    account = { id: r.id, token: r.token };
    if (!store.set('wanko.account', account)) throw new Error('ブラウザに保存できないためオンライン登録できません');
  }
  const api = {
    online: true, account, save: null,
    async transfer(code) {
      const r = await post('api/register', { code });
      store.set('wanko.account', { id: r.id, token: r.token });
    },
    forget: () => store.set('wanko.account', null),
    ping: end => fetch('api/action', { method: 'POST', keepalive: end, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...account, op: 'ping', args: { end } }) }).catch(() => {}),
    openMatch() {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'join', ...account })));
      return ws;
    },
    async call(op, args) {
      // 二重実行すると困る操作は自動再試行しない
      const tries = op === 'sync' ? 3 : 1;
      for (let i = 1; ; i++) {
        try {
          const r = await post('api/action', { ...account, op, args });
          api.save = r.save;
          return r.result;
        } catch (e) {
          if (e.status || i >= tries) throw e;
          await new Promise(ok => setTimeout(ok, i * 700));
        }
      }
    },
  };
  await api.call('sync');
  return api;
}

export function offlineBackend(content, warn) {
  const raw = store.get('wanko.offline');
  const save = A.migrate(raw, content, raw?.playerId || 'GUEST');
  const sessions = new Map();
  const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const ops = {
    sync: () => ({}),
    gacha: a => ({ results: A.pullGacha(api.save, content, a.type, a.count, () => seed() / 2 ** 32) }),
    levelUp: a => A.levelUp(api.save, content, a.target),
    buyXp: a => A.buyXp(api.save, a.cans),
    setFormation: a => A.setFormation(api.save, a.ids),
    setSettings: a => A.setSettings(api.save, a.settings),
    setName: a => A.setName(api.save, a.name),
    login: () => A.claimLogin(api.save, content),
    stageStart: a => {
      const setup = A.stageSetup(api.save, content, a.stageId, seed());
      sessions.set('s', setup);
      return { session: 's', setup: structuredClone(setup) };
    },
    stageFinish: a => A.finishStage(api.save, content, sessions.get(a.session), a.commands, a.endTick),
  };
  const api = {
    online: false, save,
    forget: () => store.set('wanko.offline', null),
    async call(op, args) {
      if (op === 'deleteAccount') return {};
      const before = structuredClone(api.save);
      try {
        const r = ops[op](args || {});
        if (!store.set('wanko.offline', api.save)) warn('セーブに失敗しました。ブラウザの空き容量や設定を確認してください');
        return r;
      } catch (e) { api.save = before; throw e; }
    },
  };
  store.set('wanko.offline', save);
  return api;
}
