// BGM(魔王魂)。全画面で1曲をループ再生する。ブラウザの制限で、音は最初の操作から鳴る。
const KEY = 'wanko.bgm';
let ctx, gain, buffer, source, loading;
let enabled = true;
try { enabled = localStorage.getItem(KEY) !== 'off'; } catch {}

export const bgmEnabled = () => enabled;

function sync() {
  if (!ctx) return;
  gain.gain.value = warning ? 0 : 0.35;              // 警告中はBGMを消す
  if ((!enabled && !warning) || document.hidden) { ctx.suspend(); return; }
  ctx.resume();
  if (!enabled) gain.gain.value = 0;
  if (source || !buffer) return;
  source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  [source.loopStart, source.loopEnd] = soundRange(buffer);   // 前後の無音を飛ばして継ぎ目を短くする
  source.connect(gain);
  source.start(0, source.loopStart);
}

function soundRange(b) {
  const data = b.getChannelData(0);
  let a = 0, z = data.length - 1;
  while (a < z && Math.abs(data[a]) < 0.003) a++;
  while (z > a && Math.abs(data[z]) < 0.003) z--;
  return [a / b.sampleRate, (z + 1) / b.sampleRate];
}

export function setBgm(on) {
  enabled = on;
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch {}
  sync();
}

// 警告音。alive() が false になるまで鳴り続け、終わるとBGMが元に戻る。BGMがOFFでも鳴る
let warning = null;
export function startWarning(alive) {
  if (!ctx || warning) return;
  const beep = () => {
    if (!alive()) { clearInterval(warning); warning = null; return sync(); }
    for (const [i, hz] of [880, 660].entries()) {
      const osc = ctx.createOscillator(), volume = ctx.createGain(), at = ctx.currentTime + i * 0.22;
      osc.type = 'square';
      osc.frequency.value = hz;
      volume.gain.setValueAtTime(0.12, at);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.2);
      osc.connect(volume).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.2);
    }
  };
  warning = setInterval(beep, 900);
  sync();
  beep();
}

async function download(progress) {
  const res = await fetch('audio/bgm.mp3', { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`bgm ${res.status}`);
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader(), chunks = [];
  for (let got = 0; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) progress(Math.min(1, got / total) * 0.9);
  }
  return new Blob(chunks).arrayBuffer();
}

// 読み込めなくてもゲームは遊べるようにする。progress には 0〜1 を渡す
export function loadBgm(progress = () => {}) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || buffer) { progress(1); return Promise.resolve(); }
  if (!ctx) {
    ctx = new AC();
    gain = ctx.createGain();
    gain.gain.value = 0.35;
    gain.connect(ctx.destination);
    for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(type, sync, true);
    document.addEventListener('visibilitychange', sync);
  }
  loading ||= download(progress)
    .then(bytes => new Promise((ok, ng) => ctx.decodeAudioData(bytes, ok, ng)))
    .then(b => { buffer = b; sync(); })
    .catch(e => console.warn('BGMを読み込めませんでした', e))
    .finally(() => { loading = null; progress(1); });
  return loading;
}
