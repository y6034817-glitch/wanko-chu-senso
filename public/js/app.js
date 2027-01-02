import * as R from '../shared/rules.js';
import * as A from '../shared/account.js';
import { createBattle, command, step, snapshot } from '../shared/battle.js';
import { SUPER_PARTS, SUPER_CHAPTERS, superPartOf } from '../shared/chapters.js';
import { loadContent, onlineBackend, offlineBackend, store } from './backend.js';
import { createCloud, cloudBackend } from './cloud.js';
import { icon } from './sprite.js';
import { createArena } from './arena.js';
import { playGacha } from './gachafx.js';
import { loadBgm, bgmEnabled, setBgm, startWarning } from './bgm.js';
import { paintStatic, paintMoving, drawCastle, seedOf, GROUND } from './scenery.js';
import { spriteCanvas, imageOf } from './sprite.js';

const app = document.getElementById('app'), overlay = document.getElementById('overlay');
let info, C, be, cleanup = null;
const S = () => be.save;
const char = id => C.characters.find(c => c.id === id);
const fmt = n => Math.floor(n).toLocaleString('ja-JP');

// ---------- 小道具 ----------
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
const btn = (label, onclick, cls = '', disabled = false) => h(`button${cls && '.' + cls}`, { type: 'button', onclick, disabled }, label);
function toast(msg) {
  const d = h('div', null, msg);
  document.getElementById('toast').append(d);
  setTimeout(() => d.remove(), 3200);
}
const close = () => overlay.replaceChildren();
const modal = (...kids) => overlay.replaceChildren(h('.modal', null, ...kids));
let busy = false;
let wantedFormation = null, formationSaving = null;
function saveFormation(ids) {
  const confirmed = S().formation;
  wantedFormation = ids;
  S().formation = ids;
  formationSaving ||= (async () => {
    let good = confirmed;
    try {
      while (wantedFormation) {
        const next = wantedFormation;
        wantedFormation = null;
        await be.call('setFormation', { ids: next });
        good = next;
        if (wantedFormation) S().formation = wantedFormation;   // 保存中にまた動かした分
      }
    } catch (e) {
      wantedFormation = null;
      S().formation = good;
      toast('編成を保存できませんでした');
      if (be.online) await be.call('sync').catch(() => {});
      if (app.querySelector('.tray')) update(characters);
    } finally { formationSaving = null; }
  })();
}
async function act(op, args) {
  await formationSaving;
  if (busy) return null;
  busy = true;
  try { return await be.call(op, args); }
  catch (e) {
    toast(e.status || e instanceof A.GameError ? e.message : '通信に失敗しました。もう一度お試しください');
    if (be.online) be.call('sync').catch(() => {});
    return null;
  } finally { busy = false; }
}
function countUp(el, to) {
  if (S().settings.reduceFx) { el.textContent = fmt(to); return el; }
  const start = performance.now();
  const tick = now => { const p = Math.min(1, (now - start) / 700); el.textContent = fmt(to * p); if (p < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return el;
}
const who = () => S().name || S().playerId;
const resources = () => h('.res', null, h('span', null, `TIER ${S().tier}`), h('span', null, `XP ${fmt(S().xp)}`), h('span', null, can(fmt(S().cans))));
// わんこ缶はアイコンで表す
const can = text => h('span.can-amount', null, h('img.can', { src: 'icons/can.png', alt: '缶', draggable: 'false' }), text);
const attrTag = a => h(`span.tag.a-${a}`, null, R.ATTR_NAMES[a]);

// 線画アイコン(自作SVG)
const ICONS = {
  stage: 'M5 21V3m0 1h13l-3 4 3 4H5', pvp: 'M4 4l11 11m-2 4l6-6M20 4L9 15m2 4l-6-6M5 19l2-2m12 2l-2-2',
  form: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', grow: 'M12 20V5m-6 6l6-6 6 6M5 21h14',
  gacha: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 9v6', castle: 'M4 21V7h3v3h3V7h4v3h3V7h3v14zM10 21v-5h4v5',
  rank: 'M7 4h10v5a5 5 0 01-10 0V4zM7 6H4v2a3 3 0 003 3m10-5h3v2a3 3 0 01-3 3M12 14v4m-4 3h8l-1-3H9z',
  shop: 'M13 2L5 14h6l-1 8 9-12h-6z', gear: 'M4 7h10m4 0h2M4 17h4m4 0h8M16 5v4M10 15v4',
};
function svg(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name]}"/></svg>`;
  return t.content.firstChild;
}
const tile = (name, title, sub, onclick, cls) => h(`button.tile.${cls}`, { type: 'button', onclick }, h('span.ic', null, svg(name)), h('b', null, title), h('small', null, sub));

// メイン画面の動く風景
function hero() {
  const cv = h('canvas.hero');
  const bg = { sky: ['#4facfe', '#ffe3c2'], ground: '#74c365', deco: 'temple', fx: 'sakura' };
  let layer, raf, W = 0, H = 0;
  const still = S().settings.reduceFx;
  const frame = now => {
    const g = cv.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.clientWidth && cv.clientWidth !== W) {
      W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
      layer = document.createElement('canvas'); layer.width = cv.width; layer.height = cv.height;
      const l = layer.getContext('2d'); l.scale(dpr, dpr); paintStatic(l, W, H, bg, 2026);
    }
    if (layer) {
      const t = still ? 1 : now / 1000, gy = H * (GROUND + 0.1);
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = false;
      g.drawImage(layer, 0, 0, W, H);
      paintMoving(g, W, H, bg, 2026, t);
      drawCastle(g, W * 0.86, gy - 6, H * 0.27, true, 0, t);
      S().formation.slice(0, 5).forEach((id, i) => {
        const s = 40, x = W * 0.66 - i * (W * 0.135), y = gy - s - Math.abs(Math.sin(t * 5 + i)) * 7 + (i % 2) * 7;
        g.fillStyle = '#0003'; g.beginPath(); g.ellipse(x + s / 2, gy + (i % 2) * 7 + 1, s * 0.4, 4, 0, 0, 7); g.fill();
        g.save(); g.translate(x + s, y); g.scale(-1, 1); g.drawImage(spriteCanvas(imageOf(char(id), 'base', A.isEvolved(S().chars[id]?.level))), 0, 0, s, s); g.restore();
      });
    }
    if (!still || !layer) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  cleanup = () => cancelAnimationFrame(raf);
  return h('.herobox', null, cv, h('h1.logo', null, 'わんこ中戦争'));
}

function show(render) {
  cleanup?.(); cleanup = null; close();
  document.body.classList.remove('battle');
  document.body.classList.toggle('lowfx', !!be?.save.settings.reduceFx);
  app.replaceChildren();
  app.style.animation = 'none'; void app.offsetWidth; app.style.animation = '';
  render();
  scrollTo(0, 0);
}
// 同じ画面の描き直し: 出現アニメーションもスクロール位置の移動もさせない
function update(render) {
  const y = scrollY;
  cleanup?.(); cleanup = null;
  app.style.animation = 'none';
  document.body.classList.toggle('lowfx', !!be?.save.settings.reduceFx);
  app.replaceChildren();
  render();
  scrollTo(0, y);
}
// 開いているポップアップの中身だけを描き直す
function repaint(open) {
  const top = overlay.firstElementChild?.scrollTop || 0;
  open();
  const box = overlay.firstElementChild;
  if (box) { box.classList.add('still'); box.scrollTop = top; }
}
// 戻るボタンと所持品は、スクロールしても上に残る
const header = title => [h('.topbar', null, h('.row', null, btn('← もどる', () => show(main), 'back'), h('h2.grow', null, title)), resources())];
const respawnText = c => `${Math.round(R.RESPAWN[c.rarity] / R.haste(S().deployLevel || 1) * 10) / 10}秒`;

// ---------- Reading画面 ----------
const TIPS = ['赤は緑に、青は赤に強い!', '黄は青に、緑は黄に強い!', 'ちゅ～～るの最大量を上げると回復も速くなる。',
  '同じわんこが出るとレベルアップ!', 'Lv.10になるとわんこは進化する。', '城を育てると城HPが増える。',
  '安いわんこを壁にして、強いわんこを守ろう。', 'ステージは何度でも無料で挑戦できる。'];

// ロード画面。ゲージは実際の読み込みの進み具合を表す。
function loadingScreen() {
  const bar = h('i', { style: 'width:0%' }), percent = h('b', null, '0%'), note = h('p', null, 'よみこみ中…');
  const tip = h('p.tip', null, `ヒント: ${TIPS[Math.floor(Math.random() * TIPS.length)]}`);
  const root = h('.loading', null, h('h1', null, 'わんこ中戦争'),
    h('.card', { style: 'text-align:center' }, note, h('.bar', null, bar), percent, tip));
  app.replaceChildren(root);
  // 全体を「ゲームデータ・BGM・セーブデータ」に分け、それぞれの完了分を合計する
  const parts = { data: [0, 0.4], audio: [0, 0.4], save: [0, 0.2] };
  const update = (key, ratio, label) => {
    parts[key][0] = Math.max(parts[key][0], Math.min(1, ratio));
    const p = Object.values(parts).reduce((sum, [done, weight]) => sum + done * weight, 0);
    bar.style.width = `${p * 100}%`; percent.textContent = `${Math.floor(p * 100 + 1e-6)}%`;
    if (label) note.textContent = label;
  };
  return { update, note, card: root.lastChild };
}

// 初めて遊ぶときの登録。コードは空欄でよい
function askProfile(error = '', last = {}, withCode = true) {
  return new Promise(resolve => {
    const name = h('input.name', { maxlength: 24, placeholder: 'なまえ', value: last.name || '' });
    const code = withCode && h('textarea.code', { rows: 3, placeholder: '持っている人だけ入力', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }, last.code || '');
    const submit = () => {
      const entered = code ? A.cleanCode(code.value) : '';
      // 引き継ぎコードなら名前は不要(元の名前が戻る)
      if (A.isTransferCode(entered)) { close(); return resolve({ name: '', code: entered }); }
      const value = A.cleanName(name.value);
      if (!value) return toast(`名前は1〜${A.NAME_MAX}文字で入力してください`);
      close(); resolve({ name: value, code: entered });
    };
    modal(h('h2', null, 'はじめまして!'), error && h('p.error', null, error),
      h('p', null, `プレイヤー名(${A.NAME_MAX}文字まで)`), name,
      code && h('p', null, '特殊コード・引き継ぎコード(任意)'), code,
      code && h('p', null, h('small', null, 'データを引き継ぐ方は引き継ぎコードを入力してください(名前の入力は不要です)')),
      h('.row.center', null, btn('はじめる', submit, 'main')));
  });
}

// ログインボーナスと配布を受け取って知らせる
let claiming = false;
async function claimLogin() {
  if (claiming) return;
  claiming = true;
  try {
    const r = await be.call('login');
    if (!r.bonus && !r.gifts.length) return;
    update(main);
    modal(h('h2', null, 'ログインボーナス'),
      r.bonus > 0 && h('.big.hop', null, can(`+${fmt(r.bonus)}`)),
      r.bonus > 0 && h('p', { style: 'text-align:center' }, `${S().dpr ? 'DPRモード / ' : ''}通算 ${r.days}日目`),
      ...r.gifts.map(g => h('.card', null, h('b', null, 'プレゼント: ', can(`+${fmt(g.cans)}`)), g.message && h('p', null, g.message))),
      h('.row.center', null, btn('受け取る', close, 'main')));
  } catch { toast('ログインボーナスを受け取れませんでした。通信を確認してください'); }
  finally { claiming = false; }
}

// 名前の変更
function askName(current = '', cancel) {
  return new Promise(resolve => {
    const input = h('input.name', { maxlength: 24, placeholder: 'なまえ', value: current });
    const submit = () => {
      const name = A.cleanName(input.value);
      if (!name) return toast(`名前は1〜${A.NAME_MAX}文字で入力してください`);
      close(); resolve(name);
    };
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) submit(); };
    modal(h('h2', null, 'プレイヤー名'), h('p', null, `${A.NAME_MAX}文字までで入力してください`), input,
      h('.row.center', null, btn('決定', submit, 'main'), cancel && btn('やめる', cancel)));
    input.focus();
  });
}

async function reading(mode = store.get('wanko.mode') || 'online') {
  cleanup?.(); cleanup = null;
  const screen = loadingScreen();
  try {
    const audio = loadBgm(r => screen.update('audio', r));
    const config = window.WANKO_CONFIG || {};
    const cloud = mode === 'online' && config.supabaseUrl && config.supabaseKey ? createCloud(config) : null;
    info = await loadContent((done, total) => screen.update('data', done / total, 'ゲームデータを読み込み中…'), cloud);
    C = info.data;
    if (cloud) C.updates = [...C.updates, ...await loadNotices(config)].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    screen.update('data', 1, 'セーブデータを読み込み中…');
    if (cloud) be = await cloudBackend(cloud, askProfile);
    else if (mode === 'online') {
      be = await onlineBackend(C, askProfile);
      if (!be.save.name) await be.call('setName', { name: await askName() });
    } else {
      be = offlineBackend(C, toast);
      // コードはサーバーで確認するため、オフラインでは名前だけ
      if (!be.save.name) await be.call('setName', { name: (await askProfile('', {}, false)).name });
    }
    store.set('wanko.mode', mode);
    screen.update('save', 1, 'BGMを読み込み中…');
    await audio;
    screen.update('audio', 1, '完了!');
    await new Promise(ok => setTimeout(ok, 200));   // 100%が見える一瞬だけ待つ
    show(main);
    recordPlayTime();
    if (info.stale) toast('通信できないため、前回のデータを使っています');
    else if (info.updated) toast(`データを v${info.manifest.version} に更新しました`);
    await claimLogin();
  } catch (e) {
    cleanup?.(); cleanup = null;
    screen.note.textContent = `読み込みに失敗しました: ${e.message}`;
    screen.card.append(h('.row.center', null, btn('再試行', () => reading(mode), 'main'),
      mode === 'online' && btn('オフラインで遊ぶ', () => reading('offline')),
      mode === 'online' && e.status === 401 && btn('新しいアカウントを作る', () => {
        if (confirm('今のアカウントのデータは使えなくなります。よろしいですか?')) { store.set('wanko.account', null); store.set('wanko.cloud', null); reading(mode); }
      })));
  }
}

// 画面を表示している間だけ、1分ごとにサーバーへ知らせる(オフラインは記録しない)
let recording = false;
function recordPlayTime() {
  if (recording || !be.ping) return;
  recording = true;
  const visible = () => document.visibilityState === 'visible';
  if (visible()) be.ping(false);
  setInterval(() => { if (visible()) be.ping(false); }, 60000);
  document.addEventListener('visibilitychange', () => be.ping(!visible()));
  addEventListener('pagehide', () => be.ping(true));
}

// スマホ管理で書いたお知らせ。読めなくてもゲームは始められるようにする
async function loadNotices({ supabaseUrl, supabaseKey }) {
  try {
    const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/rest/v1/notices?select=title,notice,changes,created_at&published=eq.true`, {
      headers: { apikey: supabaseKey, ...(supabaseKey.startsWith('eyJ') && { Authorization: `Bearer ${supabaseKey}` }) }, signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    return (await res.json()).map(n => ({ name: n.title, notice: n.notice, changes: n.changes, startAt: n.created_at, endAt: null, published: true }));
  } catch { return []; }
}
const updateTitle = u => (u.version ? `v${u.version} ${u.name}` : u.name);

// ---------- メイン画面 ----------
const visibleUpdates = () => C.updates.filter(u => u.published && (!u.endAt || Date.parse(u.endAt) >= Date.now()));
function main() {
  // 開いたまま日付が変わった場合もボーナスを受け取る
  if (S().loginDate && A.jstDate(Date.now()) > S().loginDate) queueMicrotask(claimLogin);
  const latest = visibleUpdates().at(-1);
  app.append(...[
    hero(), resources(),
    !installed() && !installHidden() && h('.row.center.install', null, btn('📲 アプリをインストール', installModal, 'blue'),
      h('button.dismiss', { type: 'button', 'aria-label': 'インストールの案内を消す', onclick: e => { hideInstall(); e.currentTarget.parentElement.remove(); toast('インストールは設定からできます'); } }, '×')),
    h('.menu', null,
      tile('stage', 'ステージ', `クリア ${S().cleared.length} / ${A.orderedStages(C).length}`, () => show(() => stageSelect()), 'wide.t-orange'),
      tile('pvp', 'オンライン対戦', 'ランダムマッチ 1対1', () => show(pvpLobby), 'wide.t-blue'),
      tile('rank', 'ランキング', 'TIER・クリア数', () => show(() => rankingScreen()), 'wide.t-gold'),
      tile('form', 'キャラ', `編成 ${S().formation.length}体 / 所持 ${Object.keys(S().chars).length}体`, () => show(characters), 'wide.t-teal'),
      tile('gacha', 'ガチャ', 'わんこ缶で引く', () => show(gacha), 't-pink'),
      tile('castle', '城の育成', '体力・ちゅ～～る・出撃', castleModal, 't-brown'),
      tile('shop', 'XP購入', '缶をXPに', xpShop, 't-purple'),
      tile('gear', '設定', '音・演出・保存先', settings, 't-gray')),
    h('.card', { onclick: news }, h('h2', null, 'アップデート情報・お知らせ'),
      latest ? h('p', null, latest.notice ? `${updateTitle(latest)} — ${latest.notice}` : updateTitle(latest)) : h('p', null, 'お知らせはありません'),
      h('small', null, `${be.online ? 'オンライン' : 'オフライン(この端末に保存)'} / ${who()}${S().dpr ? '(DPR)' : ''} / データ v${info.manifest.version} / BGM:魔王魂`))].filter(Boolean));
}
function news() {
  const date = s => (s ? new Date(s).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }) : '未定');
  modal(h('h2', null, 'アップデート情報・お知らせ'),
    ...visibleUpdates().slice().reverse().map(u => h('.card', null,
      h('b', null, `${Date.parse(u.startAt) > Date.now() ? '【予定】' : ''}${updateTitle(u)}`),
      h('p', null, u.notice), h('p', null, u.changes),
      h('small', null, `${date(u.startAt)} 〜 ${u.endAt ? date(u.endAt) : ''}`))),
    btn('閉じる', close));
}
// スイッチは設定画面を作り直さずに動かす(作り直すと毎回ポップアップし直して、動きも出ない)
function setSwitch(el, on) {
  el.classList.toggle('on', on);
  el.setAttribute('aria-checked', String(on));
}
async function toggleFx(e) {
  const el = e.currentTarget, on = !S().settings.reduceFx;
  setSwitch(el, on);
  if (await act('setSettings', { settings: { reduceFx: on } }) === null) return setSwitch(el, !on);
  // 演出を戻したときに、開いている画面の出現アニメーションが再生されないようにする
  for (const x of [app, el.closest('.modal')]) if (x) x.style.animation = 'none';
  document.body.classList.toggle('lowfx', on);
  update(main);   // 後ろのホーム画面に反映
}
function settings() {
  const s = S().settings;
  modal(h('h2', null, '設定'),
    switchRow('演出の省略', !!s.reduceFx, toggleFx),
    switchRow('BGM', bgmEnabled(), e => { setBgm(!bgmEnabled()); setSwitch(e.currentTarget, bgmEnabled()); }),
    h('.row', null, btn(`名前: ${S().name || '未設定'}(変更)`, async () => {
      const name = await askName(S().name, () => { close(); settings(); });
      if (await act('setName', { name })) { update(main); repaint(settings); }
    })),
    h('p', null, `現在: ${be.online ? 'オンラインデータ' : 'オフラインデータ'}。2つは別々に保存され、混ざりません。`),
    h('.row', null, btn(be.online ? 'オフラインに切り替え' : 'オンラインに切り替え', () => { close(); reading(be.online ? 'offline' : 'online'); }),
      btn('データ再読み込み', () => { close(); reading(); })),
    be.online && h('.card', null, h('b', null, 'データの引き継ぎ'),
      h('.row', null, btn('引き継ぎコードを発行', () => transferIssue(settings), 'blue'), btn('データを引き継ぐ', transferEnter))),
    !installed() && h('.row', null, btn('📲 アプリをインストール', installModal, 'blue')),
    h('.row', null, btn('セーブデータをリセット', () => resetSave(1), 'danger')),
    h('p', null, h('small', null, 'BGM:魔王魂')),
    btn('閉じる', close));
}
const switchRow = (label, on, toggle) => h('.setting', null, h('span', null, label),
  h(`button.switch${on ? '.on' : ''}`, { type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, onclick: toggle }, h('i')));

// ---------- 引き継ぎ ----------
async function copyText(text, box) {
  try { await navigator.clipboard.writeText(text); }
  catch { box.select(); if (!document.execCommand('copy')) return toast('長押しでコピーしてください'); }
  toast('コピーしました');
}
function transferIssue(back) {
  const issue = async () => {
    const r = await act('issueTransfer');
    if (!r) return;
    const box = h('textarea.code', { rows: 2, readonly: true }, r.code);
    modal(h('h2', null, '引き継ぎコード'), box,
      h('p', null, '移った先の最初の画面(特殊コード・引き継ぎコード)に入力してください。'),
      h('p', null, h('small', null, '1回だけ使えます。使うと今の端末ではログアウトします。発行し直すと前のコードは無効です。他の人には見せないでください。')),
      h('.actions', null, btn('コピー', () => copyText(r.code, box), 'main'), btn('もどる', back)));
  };
  modal(h('h2', null, '引き継ぎコードを発行'), h('p', null, '新しく発行すると、前に発行したコードは使えなくなります。'),
    h('.actions', null, btn('発行する', issue, 'main'), btn('もどる', back)));
}
function transferEnter() {
  const box = h('textarea.code', { rows: 2, placeholder: '引き継ぎコード(26文字)', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  modal(h('h2', null, 'データを引き継ぐ'), box, h('p.error', null, '今この端末にあるデータは、引き継いだデータに置き換わります。'),
    h('.actions', null, btn('引き継ぐ', async () => {
      const code = A.cleanCode(box.value);
      if (!A.isTransferCode(code)) return toast('引き継ぎコードは26文字です');
      try { await be.transfer(code); close(); reading(); toast('引き継ぎました'); }
      catch (e) { toast(e.status ? e.message : '通信に失敗しました'); }
    }, 'main'), btn('やめる', settings)));
}

// ---------- セーブデータのリセット ----------
const RESET_QUESTIONS = ['セーブデータをリセットしますか?', 'セーブデータを消去します、宜しいですか?', '全てのデータを消去します、宜しいですか?', '本当に消去しますか?'];
function resetSave(step) {
  if (step > RESET_QUESTIONS.length) return resetFinal();
  const yes = btn('はい', () => resetSave(step + 1)), no = btn('いいえ', close);
  // 最後の質問だけ、はい・いいえの位置が逆
  modal(h('h2', null, RESET_QUESTIONS[step - 1]), h('.choices', null, ...(step === RESET_QUESTIONS.length ? [no, yes] : [yes, no])));
}
function resetFinal() {
  const gauge = h('i'), hold = h('button.hold', { type: 'button' }, gauge, h('span', null, '消去する(3秒長押し)'));
  let raf = 0;
  const cancel = () => { cancelAnimationFrame(raf); raf = 0; gauge.style.width = '0'; };
  hold.oncontextmenu = e => e.preventDefault();
  hold.onpointerdown = e => {
    if (e.button > 0 || raf) return;
    const start = performance.now();
    const tick = now => {
      if (!hold.isConnected) return cancel();
      const p = Math.min(1, (now - start) / 3000);
      gauge.style.width = `${p * 100}%`;
      if (p < 1) raf = requestAnimationFrame(tick); else erase();
    };
    raf = requestAnimationFrame(tick);
  };
  hold.onpointerup = hold.onpointerleave = hold.onpointercancel = cancel;
  hold.onpointermove = e => { if (raf && document.elementFromPoint(e.clientX, e.clientY)?.closest('.hold') !== hold) cancel(); };
  const erase = async () => {
    hold.disabled = true;
    if (await act('deleteAccount') === null) { hold.disabled = false; return cancel(); }
    be.forget(); close();
    reading(be.online ? 'online' : 'offline');
  };
  overlay.replaceChildren(h('.modal.serious', null, h('h2', null, '元には戻せません'),
    h('p', null, `${S().name || 'このプレイヤー'}のキャラ・缶・XP・進行状況・TIERがすべて消えます。`),
    hold, btn('やめる', close, 'cancel')));
  startWarning(() => hold.isConnected);
}

// ---------- アプリのインストール ----------
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
addEventListener('appinstalled', () => { installPrompt = null; toast('インストールしました'); });
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// ×で消した案内は、この端末では出さない(設定からはいつでも開ける)
const INSTALL_HIDDEN = 'wanko.installHidden';
function installHidden() { try { return !!localStorage.getItem(INSTALL_HIDDEN); } catch { return false; } }
function hideInstall() { try { localStorage.setItem(INSTALL_HIDDEN, '1'); } catch { /* 保存できなければ次回また表示 */ } }
function installModal() {
  const line = /\bLine\//i.test(navigator.userAgent);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const code = be.online && h('.card', null, h('b', null, '① 先に引き継ぎコードを発行'),
    h('p', null, h('small', null, '移る先でデータが最初からになる場合は、このコードを入力すると戻ります。')),
    btn('引き継ぎコードを発行', () => transferIssue(installModal), 'blue'));
  const url = new URL(location.href);
  url.searchParams.set('openExternalBrowser', '1');
  const urlBox = h('textarea.code', { rows: 2, readonly: true }, url.origin + url.pathname);
  let steps;
  if (line) {
    steps = [h('p.error', null, 'LINEではインストールできません'),
      h('p', null, 'SafariやChromeで開いてから、インストールしてください。'),
      h('a.linkbutton', { href: url.href }, 'ブラウザで開く'),
      h('p', null, h('small', null, '開かないときは、下のURLをコピーしてブラウザに貼り付けてください。')), urlBox,
      btn('URLをコピー', () => copyText(urlBox.value, urlBox))];
  } else if (installPrompt) {
    steps = [btn('インストールする', async () => {
      const prompt = installPrompt; installPrompt = null;
      prompt.prompt(); await prompt.userChoice; close();
    }, 'main'), h('p', null, h('small', null, '同じブラウザからのインストールは、データがそのまま残るため、コードは不要な場合があります。'))];
  } else if (ios) {
    steps = [h('p', null, 'Safariで次の操作をしてください。'), h('ol', null,
      h('li', null, '画面の「共有」ボタン(□に↑)を押す'), h('li', null, '「ホーム画面に追加」を選ぶ'), h('li', null, '「追加」を押す'))];
  } else {
    steps = [h('p', null, 'ブラウザのメニューから「アプリをインストール」または「ホーム画面に追加」を選んでください。インストール済みの場合は表示されません。')];
  }
  modal(h('h2', null, 'アプリをインストール'), code, h('.card', null, h('b', null, code ? '② インストール' : 'インストール'), ...steps), btn('閉じる', close));
}

function castleModal() {
  const part = (target, title, lv, value, note, cap = R.CASTLE_MAX) => {
    const max = lv >= cap;
    return h('.card', null, h('b', null, `${title} Lv.${lv}`),
      h('p', null, `${value(lv)}${max ? '(最大)' : ` → ${value(lv + 1)}`}`),
      h('p', null, h('small', null, max ? note : `必要XP ${fmt(R.castleXp(lv))}`)),
      btn('レベルアップ', async () => {
        if (await act('levelUp', { target })) { update(main); repaint(castleModal); toast(`${title}がレベルアップ!`); }
      }, 'main', max || S().xp < R.castleXp(lv)));
  };
  modal(h('h2', null, '城の育成'), h('p', null, `所持XP ${fmt(S().xp)}`),
    part('castle', '城の体力', S().castleLevel, lv => `城HP ${fmt(R.castleHp(lv))}`, ''),
    part('chooru', 'ちゅ～～る速度', S().chooruLevel || 1, lv => `速度 ${R.chooruSpeed(lv)}`, ''),
    part('wallet', 'ちゅ～～る上限', S().walletLevel || 1, lv => `上限 ${fmt(R.chooruMax(R.CHOORU.length - 1, R.walletBonus(lv)))}`,
      '戦闘中の上限アップを最大にすると使えます', R.WALLET_MAX),
    part('deploy', '出撃の速さ', S().deployLevel || 1, lv => `再出撃の速さ ${Math.round(R.haste(lv) * 100)}%`, 'UR(30秒)は15秒になります', R.HASTE_MAX),
    btn('閉じる', close));
}
function xpShop() {
  const input = h('input', { type: 'number', min: 10, step: 10, value: 10, style: 'font-size:18px;width:110px;padding:6px' });
  const out = h('b', null, '= 1,000 XP');
  input.oninput = () => { out.textContent = `= ${fmt((+input.value || 0) * 100)} XP`; };
  modal(h('h2', null, 'XP購入(', can('10'), ' = 1,000XP)'), h('p', null, '所持 ', can(fmt(S().cans))),
    h('.row', null, can(''), input, out),
    h('.row', null, btn('全部', () => { input.value = Math.floor(S().cans / 10) * 10; input.oninput(); }),
      btn('購入', async () => { const r = await act('buyXp', { cans: +input.value }); if (r) { close(); update(main); toast(`${fmt(r.xp)} XPを購入しました`); } }, 'main'),
      btn('閉じる', close)));
}

// ---------- 選択画面 ----------
const CHAPTERS = { japan: '日本編', world: '世界編', space: '宇宙編', past_japan: '過去・日本編', past_world: '過去・世界編', ...SUPER_CHAPTERS };
const PARTS = [['第1章 現在編', c => !c.startsWith('past_') && !superPartOf(c)], ['第2章 過去章', c => c.startsWith('past_')],
  ...SUPER_PARTS.map(p => [p.name, c => superPartOf(c) === p.id])];
function stageSelect(chapter) {
  const all = A.orderedStages(C);
  const open = new Set(S().unlocked), cleared = new Set(S().cleared);
  chapter ||= all.find(s => open.has(s.id) && !cleared.has(s.id))?.chapter || all[0].chapter;
  const chapters = [...new Set(all.map(s => s.chapter))];
  app.replaceChildren(...header('ステージ選択'),
    h('.row', null, ...PARTS.map(([label, has]) => {
      const first = chapters.find(c => has(c) && all.some(s => s.chapter === c && open.has(s.id)));
      return chapters.some(has) && btn(label, () => stageSelect(first), has(chapter) ? 'sel' : '', !first);
    })),
    h('p', null, h('small', null, !all.some(s => s.chapter.startsWith('past_') && open.has(s.id)) ? '第2章は、現在編をすべてクリアすると開きます'
      : all.some(s => superPartOf(s.chapter)) && !all.some(s => superPartOf(s.chapter) && open.has(s.id)) ? '超章は、過去章をすべてクリアすると開きます' : '')),
    h('.row', null, ...chapters.filter(PARTS.find(([, has]) => has(chapter))[1]).map(c => btn(CHAPTERS[c] || c, () => stageSelect(c), c === chapter ? 'sel' : '', !all.some(s => s.chapter === c && open.has(s.id))))),
    h('p', null, `敵レベル Lv.${A.enemyLevelFor(S(), all.find(s => s.chapter === chapter && !cleared.has(s.id)) || all.findLast(s => s.chapter === chapter))}`),
    h('.stages', null, ...all.filter(s => s.chapter === chapter).map(s => {
      const thumb = h('canvas', { width: 260, height: 130, class: s.era === 'past' && 'past' });
      paintStatic(thumb.getContext('2d'), 260, 130, s.background || {}, seedOf(s.id));
      const state = cleared.has(s.id) ? 'done' : open.has(s.id) ? 'next' : 'lock';
      return h(`button.stage.${state}`, { type: 'button', onclick: () => startStage(s), disabled: state === 'lock' },
        thumb, h('b', null, `${s.number}. ${s.name}`), s.boss && h('span.boss', null, 'BOSS'), h('em', null, { done: '★ CLEAR', next: 'NEW', lock: '未解放' }[state]));
    })));
}

// ---------- キャラ(編成と育成) ----------
// 長押し(マウスはそのまま)でドラッグを始める。動かす前に指がずれたら、ふつうのスクロール
let drag = null;
document.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
// カードの写し。画面の上に浮かせて動かす
function floating(el) {
  const rect = el.getBoundingClientRect(), card = el.cloneNode(true), canvases = el.querySelectorAll('canvas');
  card.querySelectorAll('canvas').forEach((copy, i) => copy.getContext('2d').drawImage(canvases[i], 0, 0));
  const box = h(el.closest('.slot') ? '.ghost.slot' : '.ghost', null, card);
  Object.assign(box.style, { width: `${rect.width}px`, height: `${rect.height}px` });
  return box;
}
// 前にいた場所(rect)から今の場所まで、まっすぐ滑らせる
function glide(el, from, duration = 160) {
  const to = el.getBoundingClientRect();
  if (S().settings.reduceFx || !to.width || (from.left === to.left && from.top === to.top)) return null;
  return el.animate([{ transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` },
    { transformOrigin: '0 0', transform: 'none' }], { duration, easing: 'cubic-bezier(.2,.8,.3,1)' });
}
// 長押し(マウスはそのまま)で持ち上げる。lift() は持ち上げたときに呼ばれ、{ move, drop, cancel } を返す
function draggable(el, onTap, lift) {
  let dragged = false;
  el.oncontextmenu = e => e.preventDefault();
  el.onclick = () => { if (!dragged) onTap(); dragged = false; };
  el.onpointerdown = e => {
    if (e.button > 0 || drag) return;
    dragged = false;
    const x0 = e.clientX, y0 = e.clientY, mouse = e.pointerType === 'mouse';
    let ghost = null, session, timer, dx = 0, dy = 0;
    const follow = (x, y) => { ghost.style.transform = `translate(${x - dx}px, ${y - dy}px) scale(1.08) rotate(-3deg)`; };
    const move = ev => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < (mouse ? 6 : 10)) return;
        if (!mouse) return end();
        start(ev.clientX, ev.clientY);
      }
      follow(ev.clientX, ev.clientY);
      session.move(ev.clientX, ev.clientY);
    };
    const start = (x, y) => {
      // カードをそのまま持ち上げる(つかんだ位置は変えない)
      const rect = el.getBoundingClientRect();
      dx = x0 - rect.left; dy = y0 - rect.top;
      ghost = floating(el);
      ghost.style.transformOrigin = `${dx}px ${dy}px`;
      follow(x, y);
      document.body.append(ghost);
      session = lift();
      drag = el; dragged = true;
    };
    const end = ev => {
      clearTimeout(timer);
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      if (!ghost) return;
      drag = null;
      if (ev.type === 'pointerup') {
        const { width, height } = ghost.firstChild.getBoundingClientRect();
        session.drop({ left: ev.clientX - dx, top: ev.clientY - dy, width, height });
      } else session.cancel();
      ghost.remove();
      setTimeout(() => { dragged = false; }, 50);
    };
    if (!mouse) timer = setTimeout(() => start(x0, y0), 280);
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  };
  return el;
}
let benchOrder = null; // 控えを並べ替えた順。保存はせず、ガチャを開くと元のレア順に戻る
function characters() {
  const owned = C.characters.filter(c => S().chars[c.id])
    .sort((a, b) => R.RARITIES.indexOf(b.rarity) - R.RARITIES.indexOf(a.rarity));
  const form = S().formation.filter(char);
  const redraw = () => update(characters);
  const set = ids => { saveFormation(ids); close(); redraw(); };
  // 編成中のキャラは上の枠だけに出す
  const place = c => { const i = benchOrder?.indexOf(c.id) ?? -1; return i < 0 ? Infinity : i; };
  const bench = owned.filter(c => !form.includes(c.id)).sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
  const cards = new Map();
  const card = c => {
    const own = S().chars[c.id];
    const el = h(`button.cell.r-${c.rarity}`, { type: 'button', 'data-id': c.id }, icon(c, 'base', A.isEvolved(own.level)),
      h('b', null, c.name), h('span.lv', null, `${c.rarity} Lv.${own.level}${own.extra ? '+' + own.extra : ''}`),
      h('span.more', null, attrTag(c.attr)));
    cards.set(c.id, el);
    return draggable(el, () => detail(c, redraw, set), () => lift(c.id));
  };
  const slots = Array.from({ length: R.FORMATION_SIZE }, (_, i) => {
    const c = form[i] && char(form[i]);
    return h('.slot', { 'data-slot': i }, c ? card(c) : h('span.empty', null, '+'));
  });
  const tray = h('.tray.card', null, h('b', null, `編成 ${form.length}/${R.FORMATION_SIZE}`), h('small', null, ' 長押しで移動・タップで育成'), h('.slots', null, ...slots));
  const grid = h('.grid.owned', null, ...bench.map(card));

  // 持っている間の並べ替え。指の位置に合わせて、ほかのカードがよけて場所を空ける
  function lift(id) {
    const held = cards.get(id), hole = held.cloneNode(true), start = { form, bench: bench.map(c => c.id) };
    const list = new Map([...cards, [id, hole]]);
    let now = start;
    hole.classList.add('hole');
    held.after(hole);
    held.classList.add('dragging');
    const show = next => {
      if (next.form.join() === now.form.join() && next.bench.join() === now.bench.join()) return;
      const before = new Map([...list].map(([k, el]) => [k, el.getBoundingClientRect()]));
      now = next;
      slots.forEach((slot, i) => {
        const el = list.get(now.form[i]) || h('span.empty', null, '+');
        [...slot.children].filter(x => x !== held && x !== el).forEach(x => x.remove());
        if (el.parentNode !== slot) slot.append(el);
      });
      grid.append(...now.bench.map(k => list.get(k)));
      for (const [k, el] of list) if (k !== id) glide(el, before.get(k));
    };
    const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    const plan = (x, y) => {
      const area = tray.getBoundingClientRect(), from = start.form.indexOf(id);
      const others = { form: start.form.filter(i => i !== id), bench: start.bench.filter(i => i !== id) };
      if (y < area.top) return start;
      if (y <= area.bottom) {
        const to = slots.findIndex(s => inside(s.getBoundingClientRect(), x, y));
        if (to < 0) return now; // 枠と枠のすき間では、そのまま
        if (from < 0 && start.form.length >= R.FORMATION_SIZE) { // 満員なら、控えのその場所と入れ替える
          const out = start.form[to];
          return { form: start.form.map(i => (i === out ? id : i)), bench: start.bench.map(i => (i === id ? out : i)) };
        }
        others.form.splice(Math.min(to, others.form.length), 0, id);
        return { form: others.form, bench: others.bench };
      }
      if (from >= 0 && start.form.length === 1) return start;
      const box = grid.getBoundingClientRect(), style = getComputedStyle(grid);
      const widths = style.gridTemplateColumns.split(' ').map(parseFloat), gap = parseFloat(style.columnGap) || 0;
      const height = grid.querySelector('.cell:not(.dragging)')?.offsetHeight;
      const col = Math.max(0, Math.min(widths.length - 1, Math.floor((x - box.left) / (widths[0] + gap))));
      const row = height ? Math.max(0, Math.floor((y - box.top) / (height + gap))) : 0;
      others.bench.splice(Math.min(row * widths.length + col, others.bench.length), 0, id);
      return { form: others.form, bench: others.bench };
    };
    let last = null;
    const finish = rect => {
      benchOrder = now.bench;
      if (now.form.join() !== start.form.join()) saveFormation(now.form);
      redraw();
      const el = rect && app.querySelector(`.cell[data-id="${CSS.escape(id)}"]`);
      if (el) glide(el, rect, 180); // 指を離した場所から、置き場所へ
    };
    return {
      move: (x, y) => { last = { x, y }; show(plan(x, y)); },
      drop: rect => {
        if (last && start.form.length === 1 && start.form[0] === id && last.y > tray.getBoundingClientRect().bottom) toast('編成は1体以上必要です');
        finish(rect);
      },
      cancel: () => { now = start; finish(); },
    };
  }

  app.append(...header('キャラ'), tray, h('h2', null, `控えのキャラクター ${bench.length}`), grid);
  document.documentElement.style.setProperty('--top', `${app.querySelector('.topbar').offsetHeight}px`);
}
function detail(c, redraw, set) {
  const own = S().chars[c.id], lv = own.level, def = A.unitDef(c, lv), inForm = S().formation.includes(c.id);
  const max = lv >= R.MAX_LEVEL;
  const rows = [['レアリティ', c.rarity], ['属性', attrTag(c.attr)], ['レベル', `Lv.${lv}${own.extra ? '+' + own.extra : ''}`],
    ['進化', def.evolved ? '進化済み' : 'Lv.10で進化'], ['HP', fmt(def.hp)], ['攻撃力', fmt(def.atk)], ['移動速度', def.speed],
    ['出撃コスト', R.COST[c.rarity]], ['再出撃', respawnText(c)], ['攻撃クールタイム', `${def.cooldown}秒`],
    ...R.ATTACK_TYPES.filter(t => def.probs[t] > 0).map(t => [R.ATTACK_NAMES[t], `範囲 ${def.ranges[t]}`])];
  modal(h('h2', null, c.name),
    h('.row.center', null, ...['base', ...R.ATTACK_TYPES].map(s => icon(c, s, def.evolved))),
    h('p', null, c.description || ''),
    h('table', null, ...rows.map(([k, v]) => h('tr', null, h('td', null, k), h('td', null, v)))),
    h('.row', null,
      btn(max ? '最大レベル' : `育成 ${fmt(R.xpToNext(lv))}XP`, async () => {
        const r = await act('levelUp', { target: c.id });
        if (!r) return;
        redraw();
        if (r.evolved) modal(h('.big', null, '進化!'), h('.reveal.ur', null, icon(c, 'base', true)), h('p', null, 'HPと攻撃力がさらに20%アップ!'), btn('OK', close));
        else { repaint(() => detail(c, redraw, set)); toast(`Lv.${r.level} にレベルアップ!`); }
      }, 'main', max || S().xp < R.xpToNext(lv)),
      btn(inForm ? '編成から外す' : '編成に入れる', () => set(inForm ? S().formation.filter(i => i !== c.id) : [...S().formation, c.id]), 'blue',
        inForm ? S().formation.length <= 1 : S().formation.length >= R.FORMATION_SIZE),
      inForm && btn('先頭へ', () => set([c.id, ...S().formation.filter(i => i !== c.id)])),
      btn('閉じる', close)));
}

// ---------- ガチャ画面 ----------
// 所持していなくても見られるステータス(Lv.1と最大Lv.の比較)
function charInfo(c, back) {
  const low = A.unitDef(c, 1), high = A.unitDef(c, R.MAX_LEVEL), own = S().chars[c.id];
  const rows = [['レアリティ', c.rarity], ['属性', attrTag(c.attr)], ['所持', own ? `Lv.${own.level}` : 'まだ持っていない'],
    ['出撃コスト', fmt(R.COST[c.rarity])], ['再出撃', respawnText(c)], ['移動速度', low.speed], ['攻撃クールタイム', `${low.cooldown}秒`],
    ...R.ATTACK_TYPES.filter(t => low.probs[t] > 0).map(t => [R.ATTACK_NAMES[t], `範囲 ${low.ranges[t]}`])];
  modal(h('h2', null, c.name), h('.row.center', null, icon(c), icon(c, 'base', true)), h('p', null, c.description || ''),
    h('table.stats', null,
      h('tr', null, h('th'), h('th', null, 'Lv.1'), h('th', null, `Lv.${R.MAX_LEVEL}(進化)`)),
      ...[['HP', 'hp'], ['攻撃力', 'atk']].map(([k, f]) => h('tr', null, h('td', null, k), h('td', null, fmt(low[f])), h('td', null, fmt(high[f]))))),
    h('table.stats', null, ...rows.map(([k, v]) => h('tr', null, h('td', null, k), h('td', null, v)))),
    btn(back ? '← もどる' : '閉じる', back || close));
}
function gacha() {
  benchOrder = null;
  const banner = type => {
    const g = C.gacha[type];
    const now = Date.now();
    const events = (g.events || []).filter(e => (!e.startAt || Date.parse(e.startAt) <= now) && (!e.endAt || Date.parse(e.endAt) >= now));
    const limited = A.limitedPool(C, type, now);
    // 限定開催中の排出率(%)
    const odds = () => {
      const rows = R.RARITIES.filter(r => A.gachaPool(C, type, Date.now()).some(c => c.rarity === r)).map(r => [r, g.rates[r] * (1 - C.gacha.xpChance)]);
      return [...rows, ['XP', 100 - rows.reduce((s, [, p]) => s + p, 0)]].map(([k, p]) => `${k} ${Math.round(p * 10) / 10}%`).join(' / ');
    };
    const draw = async count => {
      const r = await act('gacha', { type, count });
      if (r) { update(gacha); gachaShow(r.results, { run: () => draw(count), can: () => S().cans >= g.cost * count }); }
    };
    const stars = A.gachaPool(C, type, now).filter(c => c.rarity === 'UR' || c.rarity === 'SR')
      .sort((a, b) => R.RARITIES.indexOf(b.rarity) - R.RARITIES.indexOf(a.rarity)).slice(0, 5);
    return h(`.card.banner.${type}`, null, h('.ribbon', null, limited.length ? '限定開催中!' : 'いつでも引ける'), h('h2', null, g.name),
      h('.showcase', null, ...stars.map((c, i) => h(`span.r-${c.rarity}`, { style: `animation-delay:${i * 0.15}s`, onclick: () => charInfo(c) }, icon(c), h('small', null, c.rarity)))),
      events.map(e => h('p', null, `開催中: ${e.name}(${e.endAt ? new Date(e.endAt).toLocaleDateString('ja-JP') + 'まで' : ''})`)),
      h('p', null, limited.length ? '開催中のSR・URは限定わんこだけ!' : 'わんこやXPが手に入る!'),
      h('.row', null, btn(['1回 ', can(g.cost)], () => draw(1), 'main', S().cans < g.cost),
        btn(['10回 ', can(g.cost * 10)], () => draw(10), 'blue', S().cans < g.cost * 10),
        btn('排出一覧', function list() {
          modal(h('h2', null, g.name), h('p', null, 'キャラをタップするとステータスが見られます'), limited.length ? h('p', null, odds()) : '',
            h('.grid', null, ...A.gachaPool(C, type, Date.now()).map(c => h(`button.cell.r-${c.rarity}`, { type: 'button', onclick: () => charInfo(c, list) },
              icon(c), h('b', null, c.name), h('span', null, c.rarity)))),
            btn('閉じる', close));
        })));
  };
  app.append(...header('ガチャ'), banner('normal'), banner('rare'));
}
function gachaShow(results, again) {
  const label = r => (r.isNew ? 'NEW!' : r.extra ? `Lv.20+${r.extra}` : `Lv.${r.level}${r.evolved ? ' 進化!' : ''}`);
  const summary = () => {
    modal(h('.big', null, '獲得結果'), h('.grid.results', null, ...results.map((r, i) => {
      const attrs = { style: `animation-delay:${i * 0.08}s` };
      return r.kind === 'xp'
        ? h('.cell.card.xp', attrs, h('b', null, 'XP'), fmt(r.xp))
        : h(`.cell.card.r-${r.rarity}`, { ...attrs, onclick: () => charInfo(char(r.id), () => repaint(summary)) }, icon(char(r.id), 'base', r.level >= R.EVOLVE_LEVEL), h('b', null, char(r.id).name), h('span', null, r.rarity), h(r.isNew ? 'em.new' : 'span', null, label(r)));
    })), h('.row.center', null, btn('OK', () => { close(); update(gacha); }, 'main'), again && btn('もう一回', again.run, 'blue', !again.can())));
  };
  if (S().settings.reduceFx) return summary();
  playGacha({ results, root: overlay, charOf: char, onDone: summary });
}

// ---------- ランキング ----------
async function rankingScreen(kind = 'tier') {
  const body = h('div', null, h('p', null, be.online ? '読み込み中…' : 'ランキングを見るには、設定からオンラインに切り替えてください。'));
  app.replaceChildren(...header('ランキング'),
    h('.row', null, ...[['tier', 'TIER'], ['cleared', 'クリア数']].map(([k, t]) => btn(t, () => rankingScreen(k), k === kind ? 'sel' : ''))),
    body);
  if (!be.online) return;
  let r;
  try { r = await be.call('ranking', { kind }); }
  catch { return body.replaceChildren(h('p', null, '読み込めませんでした。'), btn('再読み込み', () => rankingScreen(kind), 'main')); }
  const value = p => (kind === 'tier' ? `TIER ${fmt(p.tier)}` : `${p.cleared}ステージ`);
  const row = (p, mine) => h(`tr${mine ? '.me' : ''}`, null, h('td', null, `${p.rank}位`), h('td', null, p.name), h('td', null, value(p)));
  body.replaceChildren(
    ...[r.me && h('.card', null, h('b', null, `あなた: ${r.me.rank}位 / ${fmt(r.total)}人`), h('p', null, value(r.me))),
      h('.card', null, h('table.ranking', null, ...r.top.map(p => row(p, p.me))))].filter(Boolean));
}

// ---------- 試合画面 ----------
// 退却ボタンで開くメニュー。resume は閉じるとき、leave は抜けるときに呼ぶ
function battleMenu({ title, note, resumeLabel, leaveLabel, resume, leave }) {
  const draw = () => modal(h('h2', null, title), note && h('p', null, note),
    h('.menu-list', null,
      btn(resumeLabel, () => { close(); resume(); }, 'main'),
      btn(`BGM: ${bgmEnabled() ? 'ON' : 'OFF'}`, () => { setBgm(!bgmEnabled()); draw(); }),
      btn(leaveLabel, leave)));
  draw();
}

function battleUI({ deck, past, background, seed, mySide, onCmd, onQuit, title, delayed }) {
  // 1秒同期の対戦は実行まで少し間があるので、押したことを表示する
  const press = (el, cmd) => {
    onCmd(cmd);
    if (delayed?.()) { el.classList.add('queued'); setTimeout(() => el.classList.remove('queued'), 1800); }
  };
  const canvas = h('canvas', { id: 'arena', class: past && 'past' });
  let full = false, noticed = 0;
  const capNotice = () => { if (Date.now() - noticed > 2000) { noticed = Date.now(); toast('キャラの上限です'); } };
  const left = h('span'), mid = h('span'), right = h('span'), status = h('small', null, title);
  const chooruText = h('b'), chooruBar = h('i');
  const up = btn('', () => press(up, { type: 'upgrade' }), 'main');
  const buttons = deck.map((d, idx) => {
    const c = char(d.id), shade = h('i', { style: 'height:0' });
    const b = h(`button.r-${d.rarity}`, { type: 'button', style: 'border:3px solid', onclick: e => {
      if (full) return capNotice();
      press(e.currentTarget, { type: 'spawn', idx });
    } },
      icon(c, 'base', d.evolved), String(R.COST[d.rarity]), shade);
    b.classList.add(`r-${d.rarity}`);
    return { b, shade, d, idx };
  });
  document.body.classList.add('battle');
  app.append(h('.row.top', null, btn('退却', onQuit, 'back'), h('.grow', null, status)),
    h('.hud', null, left, mid, right), canvas,
    h('.panel', null, h('.row', null, h('.grow', null, chooruText, h('.bar.chooru', null, chooruBar)), up),
      h('.deck', null, ...buttons.map(x => x.b))));
  const arena = createArena(canvas, { content: C, background, seed, mySide, reduceFx: S().settings.reduceFx });
  return {
    arena, status,
    update(state) {
      const me = state.sides[mySide], foe = state.sides[1 - mySide];
      const sec = Math.floor(state.tick / R.TICK_RATE);
      const t = state.pvp ? Math.max(0, R.PVP_SECONDS - sec) : sec;
      left.textContent = `敵城 ${fmt(foe.castleHp)} / ${fmt(foe.castleMax)} HP`;
      mid.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      right.textContent = `味方 ${fmt(me.castleHp)} / ${fmt(me.castleMax)} HP`;
      const max = R.chooruMax(me.level, me.bonus), next = R.CHOORU[me.level + 1];
      chooruText.textContent = `ちゅ～～る ${fmt(me.chooru)} / ${fmt(max)}`;
      chooruBar.style.width = `${me.chooru / max * 100}%`;
      up.textContent = next ? `最大UP ${next.cost}` : '最大';
      up.disabled = !next || me.chooru < next.cost;
      const count = state.units.filter(u => u.side === mySide).length;
      full = count >= R.UNIT_CAP;
      for (const x of buttons) {
        const wait = Math.max(0, me.ready[x.idx] - state.tick) / R.TICK_RATE;
        x.shade.style.height = `${Math.min(100, wait / (R.RESPAWN[x.d.rarity] / (me.haste || 1)) * 100)}%`;
        // 上限のときは押せるままにして、押したら知らせる
        x.b.disabled = !full && (wait > 0 || me.chooru < R.COST[x.d.rarity]);
      }
      arena.draw(state);
    },
  };
}

async function startStage(stage) {
  await formationSaving;   // 並べ替えた直後でも、新しい編成で始める
  const started = await act('stageStart', { stageId: stage.id });
  if (!started) return;
  show(() => {
    const { setup, session } = started;
    const b = createBattle(setup);
    const commands = [];
    let raf, endTimer, acc = 0, last = performance.now(), over = false, paused = false;
    const ui = battleUI({
      deck: setup.sides[1].deck, past: stage.era === 'past', background: stage.background, seed: seedOf(stage.id), mySide: 1, title: `${stage.number}. ${stage.name}(敵Lv.${setup.enemyLevel})`,
      onCmd: cmd => { if (command(b, 1, cmd)) commands.push({ ...cmd, t: b.tick }); },
      onQuit: () => {
        if (b.result !== null) return;          // 決着後は結果画面へ進む
        paused = true;
        battleMenu({
          title: '一時停止中', resumeLabel: '再開する', leaveLabel: '退却する(ステージ選択へ)',
          resume: () => { paused = false; },
          leave: () => show(() => stageSelect(stage.chapter)),
        });
      },
    });
    if (!S().settings.reduceFx) { modal(h('.big', null, stage.name), h('.big', null, 'START!')); setTimeout(() => { if (!paused) close(); }, 900); }
    const frame = now => {
      if (paused) { last = now; raf = requestAnimationFrame(frame); return; }
      acc += Math.min(0.25, (now - last) / 1000); last = now;
      while (acc >= 1 / R.TICK_RATE && b.result === null) { step(b); acc -= 1 / R.TICK_RATE; }
      ui.arena.addEvents(b.events.splice(0));
      ui.update(snapshot(b));
      if (b.result !== null && !over) { over = true; endTimer = setTimeout(finish, 900); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    cleanup = () => { cancelAnimationFrame(raf); clearTimeout(endTimer); };

    async function finish() {
      const tierBefore = S().tier;
      const r = await act('stageFinish', { session, commands, endTick: b.tick });
      const back = () => show(() => stageSelect(stage.chapter));
      if (!r) return modal(h('h2', null, '結果を送信できませんでした'), h('.row', null, btn('再送する', finish, 'main'), btn('あきらめる', back)));
      if (!r.win) return modal(h('.big', null, '敗北…'), h('p', null, '何度でも無料で再挑戦できます'), h('.row.center', null, btn('再挑戦', () => startStage(stage), 'main'), btn('もどる', back)));
      modal(h('.big.hop', null, '勝利!'), h('.big', null, '+', countUp(h('span'), r.xp), ' XP'),
        h('p', { style: 'text-align:center' }, can(`+${r.cans}`)),
        h('.big', null, `RANK UP! TIER ${tierBefore} → ${S().tier}`),
        h('.row.center', null, btn('OK', back, 'main')));
    }
  });
}

// ---------- オンライン対戦 ----------
function pvpLobby() {
  app.append(...header('オンライン対戦'), h('.card', null,
    h('p', null, 'ランダムマッチ 1対1 / 5分。切断・退出は敗北になります。'),
    h('p', null, 'WIN +5,000XP・TIER+1 / DRAW +1,000XP / LOSE 0'),
    be.online ? btn('対戦相手を探す', async () => { await formationSaving; show(pvpMatch); }, 'blue') : h('p', null, '対戦するには設定からオンラインに切り替えてください。')));
}
// 対戦中の通信の表示。直接通信は片道の時間を電波の本数でも示す
function netStatus(net, unstable) {
  if (unstable) return h('div.net-line', null, '通信が不安定です');
  if (!net || net.mode === 'connecting') return h('div.net-line', null, '接続中…');
  if (net.mode === 'db') return h('div.net-line', null, `サーバー同期(送信まで${net.ms == null ? '-' : (net.ms / 1000).toFixed(1)}秒)`);
  const ms = net.ms;
  const level = ms == null ? 0 : ms <= 50 ? 5 : ms <= 100 ? 4 : ms <= 200 ? 3 : ms <= 300 ? 2 : 1;
  return h('div.net-line', null, h('span', null, net.mode === 'p2p' ? 'リアルタイム同期(P2P)' : 'サーバー同期'), h('span', null, `Ping: ${ms ?? '-'}ms`),
    h(`span.bars.l${level}`, { role: 'img', 'aria-label': `電波の強さ ${level}/5` }, ...[1, 2, 3, 4, 5].map(i => h(i <= level ? 'i.on' : 'i'))));
}
function pvpMatch() {
  const msg = h('p.match-title', null, '接続中'), time = h('p.match-time', null, '0:00');
  app.append(h('.card.matching', null, h('.match-ring'), msg, time,
    h('p', null, h('small', null, `${S().name || 'わんこ'} ・ TIER ${S().tier}`)),
    btn('キャンセル', () => show(pvpLobby))));
  const started = Date.now();
  const clock = setInterval(() => {
    const sec = Math.floor((Date.now() - started) / 1000);
    time.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }, 500);
  const ws = be.openMatch();
  let ui, side, state, raf, timer, pinger, ended = false, menuOpen = false, lastRecv = Date.now(), net = null, direct = false;
  const stop = () => { ended = true; cancelAnimationFrame(raf); clearInterval(clock); clearInterval(timer); clearInterval(pinger); ws.close(); document.querySelector('.net-notice')?.remove(); };
  cleanup = stop;
  // 通信方式のお知らせ。画面の中央に数秒だけ出す(操作はじゃましない)
  const notice = text => {
    document.querySelector('.net-notice')?.remove();
    const box = h('.net-notice', { role: 'status' }, text);
    document.body.append(box);
    setTimeout(() => box.remove(), 4500);
  };
  const lost = text => { if (ended) return; stop(); modal(h('h2', null, text), btn('もどる', () => { be.call('sync').catch(() => {}).then(() => show(pvpLobby)); }, 'main')); };
  ws.onclose = () => lost(ui ? '切断されました(敗北扱いになります)' : '接続が切れました');
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    lastRecv = Date.now();
    if (m.type === 'waiting') msg.textContent = '対戦相手を探しています';
    if (m.type === 'error') lost(m.message);
    if (m.type === 'cancelled') lost('相手が離脱したため試合は取り消されました');
    if (m.type === 'pong') net = m.mode ? m : { mode: 'server', ms: Math.round((Date.now() - m.t) / 2) };
    if (m.type === 'notice') { direct = !!m.direct; notice(m.text); ws.send(JSON.stringify({ type: 'ping', t: Date.now() })); }
    if (m.type === 'matched') {
      side = m.side;
      clearInterval(clock);
      app.replaceChildren();
      ui = battleUI({
        deck: m.deck, mySide: side, title: `VS ${m.opponent.name || m.opponent.id}(TIER ${m.opponent.tier})`, delayed: () => be.cloud && !direct,
        background: { sky: ['#5f3dc4', '#ffc9a3'], ground: '#b08968', deco: 'temple', fx: 'sakura' }, seed: 77,
        onCmd: cmd => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'cmd', cmd })),
        onQuit: () => {
          if (ended) return;
          menuOpen = true;
          battleMenu({
            title: 'メニュー', note: 'オンライン対戦は一時停止できません。試合は進んでいます。',
            resumeLabel: '対戦にもどる', leaveLabel: '退出する(敗北になります)',
            resume: () => { menuOpen = false; },
            leave: () => show(pvpLobby),
          });
        },
      });
      let left = Math.round(m.prepSeconds);
      // 両者を左右に並べて表示する。数字だけを書き換えて、画面が点滅しないようにする
      const number = h('p.match-count');
      const player = (label, name, tier) => h('.versus-side', null, h('small', null, label), h('b', null, name), h('span', null, `TIER ${tier}`));
      const card = h('.versus', null, h('p.match-title', null, '対戦相手が見つかりました'),
        h('.versus-row', null, player('あなた', S().name || 'わんこ', S().tier), h('em', null, 'VS'), player('相手', m.opponent.name || 'わんこ', m.opponent.tier)),
        h('p', null, h('small', null, '開始まで')), number);
      const count = () => {
        if (left <= 0 || menuOpen) return;
        number.textContent = String(left--);
        if (!card.isConnected) modal(card);
      };
      count(); timer = setInterval(count, 1000);
      pinger = setInterval(() => {
        ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        const quiet = (Date.now() - lastRecv) / 1000;
        if (quiet > 15) lost('通信が途絶えました');
        ui.status.replaceChildren(h('div', null, `VS ${m.opponent.name || 'TIER ' + m.opponent.tier}`), netStatus(net, quiet > 4));
      }, 1000);
      const frame = () => { if (state) ui.update(state); raf = requestAnimationFrame(frame); };
      raf = requestAnimationFrame(frame);
    }
    if ((m.type === 'state' || m.type === 'end') && ui) {
      if (!state) { clearInterval(timer); if (!menuOpen) close(); }
      state = { ...m.state, pvp: true };
      ui.arena.addEvents(m.events);
    }
    if (m.type === 'end') {
      ended = true; be.save = m.save;
      clearInterval(timer); clearInterval(pinger);
      setTimeout(() => {
        cancelAnimationFrame(raf);
        modal(h('.big', null, { win: 'WIN!', lose: 'LOSE…', draw: 'DRAW' }[m.outcome]),
          m.reason === 'disconnect' && h('p', null, m.tooShort ? '相手がすぐ退出したため報酬はありません' : '相手が切断しました'),
          h('.big', null, `+${fmt(m.xp)} XP`), m.rank ? h('.big', null, `RANK UP! TIER ${m.save.tier}`) : h('p', null, `TIER ${m.save.tier}`),
          h('.row.center', null, btn('OK', () => show(pvpLobby), 'main')));
      }, 800);
    }
  };
}

navigator.serviceWorker?.register('sw.js').catch(() => {});
// play.py から開いた場合は ?offline が付く
reading(location.search === '?offline' ? 'offline' : undefined);
