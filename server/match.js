// ランダムマッチと1対1対戦。試合状態はすべてサーバーが保持する。
import crypto from 'node:crypto';
import * as R from '../shared/rules.js';
import { createBattle, command, step, snapshot } from '../shared/battle.js';
import { deckOf } from '../shared/account.js';
import { db, loadSave, storeSave, transaction, authenticate } from './db.js';
import { getContent } from './content.js';

const PREP_MS = Number(process.env.WANKO_PREP_MS ?? R.PVP_PREP_SECONDS * 1000);
// 開始直後の退出による報酬稼ぎ対策
const MIN_REWARD_SECONDS = Number(process.env.WANKO_MIN_REWARD_SECONDS ?? 30);
const PVP_XP = { win: 5000, lose: 0, draw: 1000 };

let waiting = null;
const active = new Map(); // playerId -> ws

export function handleSocket(ws) {
  let player = null;
  const authTimer = setTimeout(() => ws.close(), 5000);
  ws.on('message', m => {
    if (!player) {
      if (m?.type !== 'join' || !authenticate(m.id, m.token)) return ws.close();
      clearTimeout(authTimer);
      if (active.has(m.id)) { ws.send({ type: 'error', message: 'このアカウントはすでに対戦中・待機中です' }); return ws.close(); }
      const content = getContent().data;
      const save = loadSave(m.id, content);
      const deck = deckOf(save, content);
      if (!deck.length) { ws.send({ type: 'error', message: '編成が空です' }); return ws.close(); }
      player = { ws, id: m.id, deck, castle: R.castleHp(save.castleLevel), tier: save.tier, name: save.name, match: null, side: 0 };
      active.set(m.id, ws);
      if (waiting) { const other = waiting; waiting = null; startMatch(other, player); }
      else { waiting = player; ws.send({ type: 'waiting' }); }
      return;
    }
    if (m?.type === 'ping') return ws.send({ type: 'pong', t: m.t });
    const match = player.match;
    if (match?.phase === 'play' && m?.type === 'cmd' && (m.cmd?.type === 'upgrade' || (m.cmd?.type === 'spawn' && Number.isInteger(m.cmd.idx)))) {
      command(match.battle, player.side, m.cmd);
    }
  });
  ws.on('close', () => {
    clearTimeout(authTimer);
    if (!player) return;
    active.delete(player.id);
    if (waiting === player) waiting = null;
    const match = player.match;
    if (!match || match.phase === 'done') return;
    if (match.phase === 'prep') {   // 開始前の切断は試合取消(報酬なし)
      match.phase = 'done'; clearTimeout(match.timer);
      const other = match.players[1 - player.side];
      other.ws.send({ type: 'cancelled' }); other.ws.close();
    } else finish(match, 1 - player.side, 'disconnect');
  });
}

function startMatch(a, b) {
  const players = [a, b];
  const setup = { seed: crypto.randomBytes(4).readUInt32BE(), mode: 'pvp', sides: players.map(p => ({ castleHp: p.castle, deck: p.deck })) };
  const match = { id: crypto.randomUUID(), players, phase: 'prep', battle: createBattle(setup), events: [] };
  players.forEach((p, side) => {
    p.match = match; p.side = side;
    p.ws.send({ type: 'matched', side, prepSeconds: PREP_MS / 1000, deck: p.deck, opponent: { id: players[1 - side].id, name: players[1 - side].name, tier: players[1 - side].tier } });
  });
  match.timer = setTimeout(() => run(match), PREP_MS);
}

function run(match) {
  match.phase = 'play';
  const started = Date.now();
  match.timer = setInterval(() => {
    const due = Math.floor((Date.now() - started) * R.TICK_RATE / 1000);
    const b = match.battle;
    for (let i = 0; i < 20 && b.tick < due && b.result === null; i++) step(b);
    match.events.push(...b.events.splice(0));
    if (b.result !== null) return finish(match, b.result, b.tick >= R.PVP_SECONDS * R.TICK_RATE ? 'timeup' : 'castle');
    if (match.events.length || b.tick % 2 === 0) {
      const state = snapshot(b);
      for (const p of match.players) p.ws.send({ type: 'state', state, events: match.events });
      match.events = [];
    }
  }, 1000 / R.TICK_RATE);
}

function finish(match, result, reason) {
  if (match.phase === 'done') return;
  match.phase = 'done';
  clearInterval(match.timer);
  const content = getContent().data;
  const seconds = Math.floor(match.battle.tick / R.TICK_RATE);
  const tooShort = reason === 'disconnect' && seconds < MIN_REWARD_SECONDS;
  const outcomes = match.players.map((p, side) => (result === 'draw' ? 'draw' : result === side ? 'win' : 'lose'));
  const rewards = transaction(() => {
    const list = match.players.map((p, side) => {
      const save = loadSave(p.id, content);
      const outcome = outcomes[side];
      const xp = tooShort ? 0 : PVP_XP[outcome];
      const rank = !tooShort && outcome === 'win' ? 1 : 0;
      const cans = !tooShort && outcome === 'win' ? content.gacha.economy.pvpWinCans : 0;
      save.xp += xp; save.tier += rank; save.cans += cans;
      storeSave(p.id, save);
      return { outcome, xp, rank, cans, save, reason, tooShort };
    });
    db.prepare('INSERT INTO matches VALUES (?,?,?,?,?,?,?)').run(match.id, match.players[0].id, match.players[1].id,
      result === 'draw' ? null : match.players[result].id, reason, seconds, Date.now());
    return list;
  });
  const state = snapshot(match.battle);
  match.players.forEach((p, side) => {
    active.delete(p.id);
    p.ws.send({ type: 'end', state, events: match.events, ...rewards[side] });
    setTimeout(() => p.ws.close(), 500);
  });
}
