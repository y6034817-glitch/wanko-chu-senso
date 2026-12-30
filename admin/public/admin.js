import { SUPER_CHAPTERS } from '/shared/chapters.js';
import * as R from '/shared/rules.js';
import { icon } from '/game/js/sprite.js';
import { createTimeline } from './timeline.js';

const app = document.getElementById('app');
let data, manifest, tab = 'updates', draft = null, previewTimer;

function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el[k] = v; else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}
const btn = (t, onclick, cls = '') => h(`button${cls && '.' + cls}`, { type: 'button', onclick }, t);
function toast(msg) { const d = h('div', { style: 'white-space:pre-wrap' }, msg); document.getElementById('toast').append(d); setTimeout(() => d.remove(), 5000); }
const clone = v => structuredClone(v);
const newId = p => `${p}_${Date.now().toString(36)}`;

// obj[key] に直接結びつく入力欄
function field(label, obj, key, type = 'text', options) {
  let el;
  if (type === 'select') {
    el = h('select', null, ...options.map(([v, t]) => h('option', { value: v, selected: String(obj[key] ?? '') === String(v) }, t)));
    el.onchange = () => { obj[key] = el.value; };
  } else if (type === 'textarea') {
    el = h('textarea', null, obj[key] ?? '');
    el.oninput = () => { obj[key] = el.value; };
  } else if (type === 'checkbox') {
    el = h('input', { type, checked: obj[key] !== false });
    el.onchange = () => { obj[key] = el.checked; };
    return h('label', null, el, label);
  } else {
    el = h('input', { type, step: 'any', value: obj[key] ?? '' });
    el.oninput = () => { obj[key] = type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value; };
  }
  return h('label', null, label, el);
}
// ISO日時 <-> datetime-local
function dateField(label, obj, key) {
  const local = obj[key] ? new Date(Date.parse(obj[key]) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  const el = h('input', { type: 'datetime-local', value: local });
  el.oninput = () => { obj[key] = el.value ? new Date(el.value).toISOString() : null; };
  return h('label', null, label, el);
}

async function load() {
  const r = await (await fetch('/api/content')).json();
  data = r.data; manifest = r.manifest; draft = null; render();
}
// 変更を複製に適用してから保存。失敗しても手元のデータは壊れない。
async function save(note, mutate) {
  const next = clone(data);
  mutate(next);
  const res = await fetch('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: next, baseVersion: manifest.version, note }) });
  const r = await res.json();
  if (!res.ok) { toast(r.error); return false; }
  data = next; manifest = r.manifest;
  toast(`保存しました (v${manifest.version})`);
  return true;
}
const upsert = (list, item) => { const i = list.findIndex(x => x.id === item.id); if (i < 0) list.push(item); else list[i] = item; };
function download(name, obj) {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' })), download: name });
  a.click(); URL.revokeObjectURL(a.href);
}

const showTimeline = createTimeline();
function timeline() {
  const box = h('div', null, h('p', null, '読み込み中…'));
  app.append(box);
  showTimeline(async (from, to) => {
    const res = await fetch('/api/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'timeline', from, to }) });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error);
    return r;
  }).then(el => box.replaceChildren(el)).catch(e => box.replaceChildren(h('p', null, e.message)));
}

const TABS = { live: '配布・コード', users: 'ユーザー', timeline: 'タイムライン', updates: 'アップデート', characters: 'キャラクター', enemies: '敵', stages: 'ステージ', planets: '宇宙編管理', gacha: 'ガチャ', json: 'JSON' };
function render() {
  clearInterval(previewTimer);
  app.replaceChildren(h('h1', null, 'UPDATE MANAGER'), h('p', { style: 'text-align:center' }, `コンテンツ v${manifest.version}`),
    h('.row.center', null, btn('Supabaseへ公開', async () => {
      if (!confirm('保存済みのデータを公開中のゲームに反映しますか?')) return;
      const res = await fetch('/api/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const r = await res.json();
      toast(res.ok ? `公開しました (v${r.version})` : r.error);
    }, 'blue')),
    h('.row.center', null, ...Object.entries(TABS).map(([k, t]) => btn(t, () => { tab = k; draft = null; render(); }, k === tab ? 'sel' : ''))));
  ({ live, users, timeline, updates, characters: () => unitTab('characters'), enemies: () => unitTab('enemies'), stages, planets, gacha, json })[tab]();
}
function listCard(items, label, onPick, onNew, extra) {
  return h('.card', null, h('.row', null, btn('+ 新規作成', onNew, 'main'), extra), h('.list', null, ...items.map(x => btn(label(x), () => onPick(x), draft?.id === x.id ? 'sel' : ''))));
}
const edit = x => { draft = clone(x); render(); };

function updates() {
  app.append(listCard(data.updates, u => `${u.published ? '' : '(非公開) '}v${u.version} ${u.name}`, edit,
    () => edit({ id: newId('u'), name: '', version: '', startAt: new Date().toISOString(), endAt: null, published: false, notice: '', changes: '' })));
  if (!draft) return;
  const d = draft;
  app.append(h('.card', null, h('.form', null, field('アップデート名', d, 'name'), field('バージョン', d, 'version'), dateField('実装予定日時', d, 'startAt'), dateField('終了予定日時', d, 'endAt')),
    field('お知らせ文章', d, 'notice', 'textarea'), field('更新内容', d, 'changes', 'textarea'), field('公開する', d, 'published', 'checkbox'),
    h('.row', null, btn('保存', async () => { if (await save(`お知らせ: ${d.name}`, n => upsert(n.updates, d))) render(); }, 'blue'),
      btn('削除', async () => { if (confirm('削除しますか?') && await save('お知らせ削除', n => { n.updates = n.updates.filter(x => x.id !== d.id); })) { draft = null; render(); } }))));
}

// ---------- キャラクター/敵エディタ ----------
const STATES = { base: '基本', bite: '噛む', physical: '物理', magic: '魔法' };
let color = 13, state = 'base', evo = false;
function unitTab(kind) {
  const isChar = kind === 'characters';
  const blank = () => ({ id: newId(isChar ? 'c' : 'e'), name: '', attr: 'none', ...(isChar && { rarity: 'C', description: '' }), hp: 260, atk: 70, speed: 7, cooldown: 3,
    attackProbs: { bite: 34, physical: 33, magic: 33 }, ranges: { ...R.DEFAULT_RANGE }, images: { base: {}, bite: {}, physical: {}, magic: {} }, published: false });
  app.append(listCard(data[kind], x => h('span', null, icon(x), h('div', null, x.name)), edit, () => edit(blank())));
  app.querySelectorAll('.list canvas').forEach(c => { c.style.width = c.style.height = '40px'; });
  if (!draft) return;
  const d = draft;
  d.images ||= {}; for (const s in STATES) d.images[s] ||= {};
  d.ranges ||= { ...R.DEFAULT_RANGE };
  if (!isChar || !d.evolvedImages) evo = false;
  const pics = () => (evo ? d.evolvedImages : d.images);
  const exists = data[kind].some(x => x.id === d.id);
  const membership = { normal: data.gacha.normal.pool.includes(d.id), rare: exists ? data.gacha.rare.pool.includes(d.id) : true };

  const preview = h('.row.center.checker', null);
  const anim = h('.row.center.checker', null);
  const drawPreview = () => preview.replaceChildren(...Object.keys(STATES).map(s => h('div', { style: 'text-align:center' }, icon(d, s, evo), h('div', null, STATES[s]))));
  let frame = 0;
  previewTimer = setInterval(() => { const s = ['base', 'base', 'bite', 'base', 'physical', 'base', 'magic'][frame++ % 7]; anim.replaceChildren(icon(d, s, evo)); }, 450);

  const grid = h('.pix.checker', null);
  const paint = (cell, x, z) => {
    const key = `${x},${z}`;
    if (color) pics()[state][key] = color; else delete pics()[state][key];
    cell.style.background = color ? R.PALETTE[color] : 'transparent';
    drawPreview();
  };
  let down = false;
  const drawGrid = () => {
    grid.replaceChildren();
    for (let z = 1; z <= 8; z++) for (let x = 1; x <= 8; x++) {
      const c = pics()[state][`${x},${z}`];
      const cell = h('i', { style: c ? `background:${R.PALETTE[c]}` : '' });
      cell.dataset.x = x; cell.dataset.z = z;
      grid.append(cell);
    }
  };
  const paintAt = e => { const el = document.elementFromPoint(e.clientX, e.clientY); if (el?.parentNode === grid) paint(el, el.dataset.x, el.dataset.z); };
  grid.onpointerdown = e => { down = true; grid.setPointerCapture(e.pointerId); paintAt(e); };
  grid.onpointermove = e => down && paintAt(e);
  grid.onpointerup = () => { down = false; };

  const pal = h('.pal', null);
  const drawPal = () => pal.replaceChildren(...R.PALETTE.map((c, i) => h(`i${i === color ? '.sel' : ''}${i ? '' : '.checker'}`, { title: i ? `色${i}` : '透明(0)', style: i ? `background:${c}` : '', onclick: () => { color = i; drawPal(); } })));
  const stateRow = h('.row', null);
  const drawStates = () => stateRow.replaceChildren(...Object.keys(STATES).map(s => btn(STATES[s], () => { state = s; drawStates(); drawGrid(); drawText(); }, s === state ? 'sel' : '')),
    btn('基本をコピー', () => { pics()[state] = clone(pics().base); drawGrid(); drawPreview(); drawText(); }),
    btn('左右反転', () => { pics()[state] = Object.fromEntries(Object.entries(pics()[state]).map(([k, v]) => { const [x, z] = k.split(','); return [`${9 - x},${z}`, v]; })); drawGrid(); drawPreview(); }),
    isChar && btn(evo ? '進化後を編集中' : '進化後画像を編集', () => { d.evolvedImages ||= clone(d.images); evo = !evo; drawStates(); drawGrid(); drawPreview(); drawText(); }, evo ? 'sel' : ''),
    isChar && d.evolvedImages && btn('進化後画像を削除', () => { delete d.evolvedImages; evo = false; drawStates(); drawGrid(); drawPreview(); drawText(); }));
  // 「X,Z:C」形式の入出力
  const text = h('textarea', { style: 'font-family:monospace' });
  const drawText = () => { text.value = Object.entries(pics()[state]).map(([k, v]) => `${k}:${v}`).join('\n'); };
  const applyText = () => {
    const out = {};
    for (const line of text.value.split(/\s+/).filter(Boolean)) {
      const m = line.match(/^([1-8]),([1-8]):(\d+)$/);
      if (!m || +m[3] > 32) return toast(`形式エラー: ${line}`);
      if (+m[3]) out[`${m[1]},${m[2]}`] = +m[3];
    }
    pics()[state] = out; drawGrid(); drawPreview();
  };

  const attrs = R.ATTRS.map(a => [a, R.ATTR_NAMES[a]]);
  const commit = async () => {
    for (const s in STATES) if (!Object.keys(d.images[s]).length) return toast(`${STATES[s]}画像が空です`);
    if (d.evolvedImages) for (const s in STATES) if (!Object.keys(d.evolvedImages[s] || {}).length) return toast(`進化後の${STATES[s]}画像が空です`);
    const ok = await save(`${isChar ? 'キャラ' : '敵'}: ${d.name}`, n => {
      upsert(n[kind], d);
      if (isChar) for (const t of ['normal', 'rare']) {
        const pool = new Set(n.gacha[t].pool);
        if (membership[t]) pool.add(d.id); else pool.delete(d.id);
        n.gacha[t].pool = [...pool];
      }
    });
    if (ok) render();
  };

  app.append(h('.card', null, h('h2', null, `ドット絵(8×8・32色) ${d.id}`), stateRow,
    h('.row', { style: 'align-items:flex-start' }, grid, h('div', null, pal)),
    h('details', null, h('summary', null, '座標データ X,Z:C を編集'), text, btn('反映', applyText)),
    h('h2', null, 'プレビュー'), preview, anim),
  h('.card', null, h('.form', null, field('名前', d, 'name'), isChar && field('レアリティ', d, 'rarity', 'select', R.RARITIES.map(r => [r, r])),
    field('属性', d, 'attr', 'select', attrs), field('HP', d, 'hp', 'number'), field('攻撃力', d, 'atk', 'number'), field('移動速度', d, 'speed', 'number'),
    field('攻撃クールタイム(秒)', d, 'cooldown', 'number'),
    ...R.ATTACK_TYPES.map(t => field(`${R.ATTACK_NAMES[t]}の確率`, d.attackProbs, t, 'number')),
    ...R.ATTACK_TYPES.map(t => field(`${R.ATTACK_NAMES[t]}の範囲`, d.ranges, t, 'number'))),
    isChar && h('p', null, `出撃コストはレアリティで決まります: ${R.RARITIES.map(r => `${r}=${R.COST[r]}`).join(' / ')}`),
    isChar && field('説明', d, 'description', 'textarea'),
    isChar && h('div', null, field('ノーマルガチャに追加', membership, 'normal', 'checkbox'), field('レアガチャに追加', membership, 'rare', 'checkbox')),
    field('公開状態', d, 'published', 'checkbox'),
    h('.row', null, btn('実装(保存)', commit, 'main'),
      exists && btn('複製', () => { draft = { ...clone(d), id: newId(isChar ? 'c' : 'e'), name: `${d.name}のコピー`, published: false }; render(); }),
      btn('JSON出力', () => download(`${d.id}.json`, d)),
      exists && btn('削除', async () => {
        if (!confirm('削除しますか?(所持データは残ります。非公開化も検討してください)')) return;
        if (await save(`削除: ${d.name}`, n => {
          n[kind] = n[kind].filter(x => x.id !== d.id);
          for (const t of ['normal', 'rare']) { n.gacha[t].pool = n.gacha[t].pool.filter(i => i !== d.id); for (const ev of n.gacha[t].events || []) ev.ids = ev.ids.filter(i => i !== d.id); }
        })) { draft = null; render(); }
      }))));
  drawStates(); drawGrid(); drawPal(); drawPreview(); drawText();
}

// ---------- ステージ ----------
const CHAPTERS = [['japan', '日本編'], ['world', '世界編'], ['space', '宇宙編'], ['past_japan', '過去・日本編'], ['past_world', '過去・世界編'], ...Object.entries(SUPER_CHAPTERS).map(([k, v]) => [k, `超・${v}`])];
const DECOS = ['mountain', 'city', 'sea', 'temple', 'forest', 'desert', 'space'].map(v => [v, v]);
const FX = ['', 'leaf', 'sakura', 'snow', 'rain', 'sand', 'bubble', 'star'].map(v => [v, v || 'なし']);
let chapterFilter = 'japan';
const nextNumber = () => Math.max(0, ...data.stages.map(s => s.number)) + 1;
const blankStage = (chapter, extra = {}) => ({ id: newId('st'), chapter, number: nextNumber(), name: '', background: { sky: ['#8fd0ff', '#eef9ff'], ground: '#7bbf5a', deco: 'mountain', fx: '' },
  enemies: data.enemies.slice(0, 5).map((e, i) => ({ id: e.id, weight: [50, 20, 15, 10, 5][i] })), enemyLevel: { mode: 'auto' }, castleHp: null, reward: { xp: null }, unlock: { type: 'previous' }, published: false, ...extra });

function backgroundForm(bg) {
  bg.sky ||= ['#8fd0ff', '#eef9ff'];
  return h('.form', null, field('空(上)', bg.sky, 0, 'color'), field('空(下)', bg.sky, 1, 'color'), field('地面/星の色', bg, 'ground', 'color'),
    field('背景の装飾', bg, 'deco', 'select', DECOS), field('演出', bg, 'fx', 'select', FX));
}
function stageForm() {
  const d = draft;
  d.reward ||= { xp: null }; d.unlock ||= { type: 'previous' }; d.enemyLevel ||= { mode: 'auto' };
  const weights = Object.fromEntries(data.enemies.map(e => [e.id, d.enemies.find(x => x.id === e.id)?.weight || 0]));
  const chapters = [...new Set([...CHAPTERS.map(c => c[0]), ...data.stages.map(s => s.chapter)])].map(c => [c, Object.fromEntries(CHAPTERS)[c] || c]);
  app.append(h('.card', null, h('.form', null, field('章', d, 'chapter', 'select', chapters), field('ステージ名', d, 'name'), field('ステージ番号', d, 'number', 'number'),
    field('ボス', d, 'boss', 'select', [['', 'なし'], ...data.enemies.map(e => [e.id, e.name])]), field('敵城HP(空欄=5000+100×番号)', d, 'castleHp', 'number'), field('勝利XP(空欄=番号×1000)', d.reward, 'xp', 'number'),
    field('出現間隔(秒・空欄=3)', d, 'spawnInterval', 'number'),
    field('敵レベル', d.enemyLevel, 'mode', 'select', [['auto', '自動(クリア数+1)'], ['bonus', '自動+値'], ['fixed', '固定']]), field('敵レベルの値', d.enemyLevel, 'value', 'number'),
    field('解放条件', d.unlock, 'type', 'select', [['previous', '前の番号をクリア'], ['stage', '指定ステージをクリア'], ['open', '最初から']]),
    field('指定ステージ', d.unlock, 'stageId', 'select', [['', '-'], ...data.stages.map(s => [s.id, `${s.number}. ${s.name}`])])),
    h('h2', null, '背景'), backgroundForm(d.background ||= {}),
    h('h2', null, '敵構成と出現確率(重み)'), h('.form', null, ...data.enemies.map(e => field(e.name, weights, e.id, 'number'))),
    field('公開状態', d, 'published', 'checkbox'),
    h('.row', null, btn('保存', async () => {
      d.enemies = Object.entries(weights).filter(([, w]) => w > 0).map(([id, weight]) => ({ id, weight }));
      if (d.spawnInterval != null && !(d.spawnInterval >= 0.5)) return toast('出現間隔は0.5秒以上にしてください');
      if (await save(`ステージ: ${d.name}`, n => upsert(n.stages, d))) render();
    }, 'blue'), btn('削除', async () => { if (confirm('削除しますか?') && await save('ステージ削除', n => { n.stages = n.stages.filter(x => x.id !== d.id); })) { draft = null; render(); } }))));
}
function stages() {
  app.append(h('.row.center', null, ...CHAPTERS.map(([k, t]) => btn(t, () => { chapterFilter = k; draft = null; render(); }, k === chapterFilter ? 'sel' : ''))),
    listCard(data.stages.filter(s => s.chapter === chapterFilter), s => `${s.published ? '' : '(非公開) '}${s.number}. ${s.name}`, edit, () => edit(blankStage(chapterFilter))));
  if (draft) stageForm();
}

// ---------- 宇宙編 ----------
function planets() {
  app.append(listCard(data.planets, p => `${p.published ? '' : '(非公開) '}${p.name}(${p.kind === 'satellite' ? '衛星' : '惑星'})`, edit,
    () => edit({ id: newId('pl'), name: '', kind: 'planet', color: '#8888ff', background: { sky: ['#05071f', '#2b2360'], ground: '#8888ff', deco: 'space', fx: 'star' }, published: false })));
  if (!draft) return;
  if (draft.chapter) return stageForm();
  const d = draft, own = data.stages.filter(s => s.planetId === d.id);
  app.append(h('.card', null, h('.form', null, field('名前', d, 'name'), field('種類', d, 'kind', 'select', [['planet', '惑星'], ['satellite', '衛星']])),
    h('h2', null, '背景'), backgroundForm(d.background), field('公開状態(ステージにも反映)', d, 'published', 'checkbox'),
    h('.row', null, btn('保存', async () => {
      d.color = d.background.ground;
      if (await save(`惑星・衛星: ${d.name}`, n => {
        upsert(n.planets, d);
        // 名前・背景・公開状態をこの星のステージへ反映
        const linked = n.stages.filter(s => s.planetId === d.id);
        linked.forEach((s, i) => { s.name = i ? `${d.name} ${i + 1}` : d.name; s.background = clone(d.background); s.published = d.published; });
      })) render();
    }, 'blue')),
    h('h2', null, 'この星のステージ(敵設定はステージで行います)'),
    h('.row', null, ...own.map(s => btn(`${s.number}. ${s.name}`, () => edit(s))),
      data.planets.some(p => p.id === d.id) && btn('+ ステージ追加', () => edit(blankStage('space', { planetId: d.id, name: own.length ? `${d.name} ${own.length + 1}` : d.name, background: clone(d.background) }))))));
}

// ---------- ガチャ ----------
function gacha() {
  draft ||= clone(data.gacha);
  const d = draft;
  const picker = (ids) => h('.list', null, ...data.characters.map(c => {
    const box = h('input', { type: 'checkbox', checked: ids.includes(c.id) });
    box.onchange = () => { const i = ids.indexOf(c.id); if (box.checked && i < 0) ids.push(c.id); if (!box.checked && i >= 0) ids.splice(i, 1); };
    return h('label', null, box, `${c.name}(${c.rarity})`);
  }));
  const section = t => {
    const g = d[t];
    g.events ||= [];
    return h('.card', null, h('h2', null, g.name), h('.form', null, field('1回の価格', g, 'cost', 'number'),
      ...R.RARITIES.map(r => field(`${r} の確率(%)`, g.rates, r, 'number')),
      field('XP最小', g.xp, 'min', 'number'), field('XP最大', g.xp, 'max', 'number'), field('XPの偏り(大=低XPが出やすい)', g.xp, 'bias', 'number'), field('XPの刻み', g.xp, 'step', 'number')),
      h('h2', null, '常設の排出キャラ'), picker(g.pool),
      h('h2', null, '期間限定イベント'), ...g.events.map((ev, i) => h('.card', null, h('.form', null, field('イベント名', ev, 'name'), dateField('開始', ev, 'startAt'), dateField('終了', ev, 'endAt')),
        picker(ev.ids), btn('イベント削除', () => { g.events.splice(i, 1); render(); }))),
      btn('+ イベント追加', () => { g.events.push({ id: newId('ev'), name: '新イベント', startAt: new Date().toISOString(), endAt: null, ids: [] }); render(); }));
  };
  app.append(section('normal'), section('rare'), h('.card', null, h('h2', null, '全体設定'), h('.form', null, field('XPが当たる割合(0〜1)', d, 'xpChance', 'number'),
    field('初期わんこ缶', d.economy, 'startCans', 'number'), field('初期XP', d.economy, 'startXp', 'number'), field('初回クリア報酬の缶', d.economy, 'firstClearCans', 'number'),
    field('再クリア報酬の缶', d.economy, 'replayClearCans', 'number'), field('対戦勝利の缶', d.economy, 'pvpWinCans', 'number'))),
    h('.row.center', null, btn('ガチャ設定を保存', async () => {
      for (const t of ['normal', 'rare']) if (Math.abs(R.RARITIES.reduce((s, r) => s + d[t].rates[r], 0) - 100) > 1e-6) return toast(`${d[t].name}の確率の合計を100%にしてください`);
      if (await save('ガチャ設定', n => { n.gacha = d; })) { draft = null; render(); }
    }, 'main')));
}

// ---------- 配布・DPRコード ----------
let issued = [];
function live() {
  const box = h('div', null, h('p', null, '読み込み中…'));
  app.append(box);
  const call = async body => {
    const res = await fetch('/api/live', body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error);
    return r;
  };
  const act = async (body, message) => {
    try { const r = await call(body); if (r.issued) issued = r.issued; toast(message); render(); } catch (e) { toast(e.message); }
  };
  call().then(({ target, codes, gifts }) => {
    const form = { cans: 100, message: '', count: 1, memo: '' };
    const eco = clone(data.gacha.economy);
    eco.loginCans ??= 75; eco.dprLoginCans ??= 2000;
    box.replaceChildren(
      h('p', { style: 'text-align:center' }, h('b', null, `操作先: ${target}`)),
      h('.card', null, h('h2', null, 'わんこ缶を配布(1人1回、次のログイン時)'),
        h('.form', null, field('缶の数', form, 'cans', 'number'), field('メッセージ', form, 'message')),
        btn('配布する', () => confirm(`全員にわんこ缶${form.cans}個を配布しますか?`) && act({ op: 'gift', cans: form.cans, message: form.message }, '配布を開始しました'), 'main'),
        ...gifts.map(g => h('p', null, `${g.active ? '配布中' : '停止'}: ${g.cans}缶 ${g.message} `, g.active ? btn('停止', () => act({ op: 'stopGift', id: g.id }, '停止しました')) : null))),
      h('.card', null, h('h2', null, 'DPRコード'),
        h('.form', null, field('発行する数', form, 'count', 'number'), field('メモ(渡す相手など)', form, 'memo')),
        btn('発行', () => act({ op: 'issue', count: form.count, memo: form.memo }, '発行しました'), 'blue'),
        issued.length ? h('div', null, h('p', null, h('b', null, '新しいコード(この画面を離れると二度と表示できません)')),
          h('textarea', { rows: Math.min(12, issued.length * 2 + 1), readonly: true, style: 'font-family:monospace' }, issued.join('\n'))) : null,
        ...codes.map(c => h('p', null, `${c.hint} ${c.memo} — ${c.usedBy ? `使用済み(${c.name || c.usedBy})` : '未使用'} `,
          c.usedBy ? btn('復活', () => confirm('このコードをもう一度使えるようにしますか?') && act({ op: 'revive', hash: c.hash }, '復活しました')) : null,
          btn('削除', () => confirm('このコードを削除しますか?') && act({ op: 'delete', hash: c.hash }, '削除しました'))))),
      h('.card', null, h('h2', null, 'ログインボーナスの量'), h('.form', null, field('通常(1日)', eco, 'loginCans', 'number'), field('DPR(1日)', eco, 'dprLoginCans', 'number')),
        btn('保存', async () => { if (await save('ログインボーナス', n => { n.gacha.economy = eco; })) render(); }, 'main'),
        h('p', null, '保存後、公開中のゲームへ反映するには「Supabaseへ公開」を押してください。')));
  }).catch(e => box.replaceChildren(h('p', null, e.message)));
}

// ---------- ユーザー編集 ----------
let userQuery = '';
function users() {
  const list = h('div');
  const call = async body => {
    const res = await fetch('/api/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error);
    return r;
  };
  const card = p => {
    const inputs = {};
    const input = (key, label) => {
      inputs[key] = h('input', { type: 'number', min: 0, step: 1, value: p[key] });
      return h('label', null, `${label} `, inputs[key]);
    };
    return h('.card', null,
      h('p', null, h('b', null, p.name), ` TIER ${p.tier} / 最終更新 ${new Date(p.updatedAt).toLocaleString('ja-JP')} / ID ${p.id.slice(0, 8)}`),
      h('.form', null, input('tier', 'TIER'), input('cans', 'わんこ缶'), input('xp', 'XP'), input('stage', '何番のステージまでクリア')),
      btn('変更を保存', async () => {
        // 書き換えた項目だけを送る
        const changes = {};
        for (const k of ['tier', 'cans', 'xp', 'stage']) if (inputs[k].value !== '' && Number(inputs[k].value) !== p[k]) changes[k] = Number(inputs[k].value);
        if (!Object.keys(changes).length) return toast('変更がありません');
        const names = { tier: 'TIER', cans: 'わんこ缶', xp: 'XP', stage: 'クリア番号' };
        if (!confirm(`${p.name} を変更しますか?\n${Object.entries(changes).map(([k, v]) => `${names[k]}: ${p[k]} → ${v}`).join('\n')}`)) return;
        try { await call({ op: 'editPlayer', id: p.id, ...changes }); toast('保存しました(相手は再読み込みで反映)'); search(); } catch (e) { toast(e.message); }
      }, 'main'));
  };
  const search = async () => {
    list.replaceChildren(h('p', null, '読み込み中…'));
    try {
      const { players } = await call({ op: 'players', q: userQuery });
      list.replaceChildren(...(players.length ? players.map(card) : [h('p', null, '該当するユーザーがいません')]));
    } catch (e) { list.replaceChildren(h('p', null, e.message)); }
  };
  const q = h('input', { type: 'search', placeholder: '名前で検索', value: userQuery });
  q.onkeydown = e => { if (e.key === 'Enter') { userQuery = q.value.trim(); search(); } };
  app.append(h('.card', null, h('h2', null, 'ユーザー編集'), h('p', null, '最近遊んだ順に30人まで表示します。'),
    h('.row', null, q, btn('検索', () => { userQuery = q.value.trim(); search(); }, 'blue'))), list);
  search();
}

// ---------- JSON 書き出し/読み込み ----------
function json() {
  const names = Object.keys(data);
  const input = h('input', { type: 'file', accept: '.json' });
  input.onchange = async () => {
    const f = input.files[0];
    const name = names.find(n => f.name === `${n}.json`);
    if (!name) return toast(`ファイル名は ${names.join('/')}.json にしてください`);
    let value;
    try { value = JSON.parse(await f.text()); } catch { return toast('JSONの形式が不正です'); }
    if (confirm(`${name}.json を置き換えますか?`) && await save(`${name}.json を読み込み`, n => { n[name] = value; })) render();
  };
  app.append(h('.card', null, h('h2', null, '書き出し(公開サーバーへ反映する場合はこれをコピー)'),
    h('.row', null, ...names.map(n => btn(`${n}.json`, () => download(`${n}.json`, data[n]))), btn('manifest.json', () => download('manifest.json', manifest))),
    h('h2', null, '読み込み'), input),
  h('.card', null, h('h2', null, '更新履歴'), ...manifest.changes.map(c => h('p', null, `v${c.version} ${new Date(c.at).toLocaleString('ja-JP')} ${c.note}`))));
}

load();
