// 遊んだ時間のタイムライン。wanko-admin.html にも同じ内容を入れている(npm test で一致を確認)
export function createTimeline() {
  const DAY = 86400000;
  let back = 0, filter = '', open = null;
  const el = (tag, cls, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...kids.flat().filter(k => k !== null && k !== false));
    return e;
  };
  const button = (text, onclick, cls) => Object.assign(el('button', cls, text), { type: 'button', onclick });
  const midnight = daysAgo => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - daysAgo); return d.getTime(); };
  const clock = t => new Date(t).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  const day = t => new Date(t).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short' });
  const length = sec => {
    const m = Math.round(sec / 60);
    return sec > 0 && m < 1 ? '1分未満' : m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}`;
  };
  // その日にかかる回と、その日の分の秒数(日付をまたいだ回は分ける)
  const onDay = (p, from, to) => p.sessions.filter(s => s.end >= from && s.start < to).map(s => {
    const span = s.end - s.start;
    const part = span ? (Math.min(s.end, to) - Math.max(s.start, from)) / span : 1;
    return { ...s, seconds: s.active * part };
  });
  const short = sec => sec < 3600 ? length(sec) : `${(sec / 3600).toFixed(1)}時間`; // 棒グラフ用
  const sum = list => list.reduce((n, s) => n + s.seconds, 0);

  if (!document.getElementById('timeline-style')) {
    const style = el('style', '', `
.tl-nav{display:flex;align-items:center;justify-content:space-between;gap:6px}
.tl-nav b{font-size:17px}
.tl-week{display:flex;gap:4px;align-items:flex-end;margin-top:10px}
.tl-week button{flex:1;min-width:0;margin:0;padding:2px 0;background:none;display:flex;flex-direction:column;align-items:center;font-size:10px;color:#7a6456;border-radius:6px;border:0;box-shadow:none;white-space:nowrap;justify-content:flex-end}
.tl-week i{display:block;width:70%;background:#f3cf9a;border-radius:4px 4px 0 0;min-height:2px}
.tl-week .sel{background:#fbeedc}.tl-week .sel i{background:#f0a030}
.tl-row{padding:10px 0;border-top:1px solid #eee2d5;cursor:pointer}
.tl-head{display:flex;justify-content:space-between;gap:8px;font-weight:bold}
.tl-track{position:relative;height:18px;margin-top:4px;border-radius:5px;background:repeating-linear-gradient(90deg,#d9c8b8 0 1px,#f4ece3 1px 25%);overflow:hidden}
.tl-track i{position:absolute;top:0;bottom:0;min-width:3px;background:#f0a030;border-radius:3px}
.tl-axis{display:flex;justify-content:space-between;font-size:10px;color:#7a6456}
.tl-detail{font-size:13px;margin-top:6px;cursor:auto}
.tl-detail ul{margin:2px 0 8px;padding-left:18px}`);
    style.id = 'timeline-style';
    document.head.append(style);
  }

  // load(from, to) は { players } を返す
  return async function timeline(load) {
    const root = el('div', '');
    let players = [];
    const reload = async () => {
      const from = midnight(back + 6), to = midnight(back - 1);
      ({ players } = await load(from, to));
      draw();
    };
    const move = n => {
      back = Math.min(29, Math.max(0, n));
      open = null;
      reload().catch(e => root.replaceChildren(el('div', 'card', e.message, el('div', '', button('もう一度', () => move(back))))));
    };
    const search = Object.assign(el('input', ''), { type: 'search', value: filter, placeholder: '名前でしぼり込み' });
    const list = el('div', 'card');
    const top = el('div', 'card');

    function draw() {
      const shown = players.filter(p => p.name.toLowerCase().includes(filter.toLowerCase()));
      const from = midnight(back), to = midnight(back - 1);
      const week = [6, 5, 4, 3, 2, 1, 0].map(i => {
        const a = midnight(back + i), b = midnight(back + i - 1);
        return { i, at: a, total: shown.reduce((n, p) => n + sum(onDay(p, a, b)), 0) };
      });
      const max = Math.max(1, ...week.map(d => d.total));
      const prev = button('◀ 前の日', () => move(back + 1)), next = button('次の日 ▶', () => move(back - 1));
      prev.disabled = back >= 29;
      next.disabled = back <= 0;
      top.replaceChildren(el('div', 'tl-nav', prev, el('b', '', back ? day(from) : `今日 ${day(from)}`), next),
        el('div', 'tl-week', week.map(d => {
          const bar = el('i', '');
          bar.style.height = `${Math.round(d.total / max * 56)}px`;
          const b = button('', () => move(back + d.i), d.i ? '' : 'sel');
          b.append(el('span', '', d.total ? short(d.total) : ''), bar, el('span', '', new Date(d.at).getDate() + '日'));
          return b;
        })));

      const rows = shown.map(p => ({ p, sessions: onDay(p, from, to) })).filter(r => r.sessions.length).sort((a, b) => sum(b.sessions) - sum(a.sessions));
      list.replaceChildren(el('div', 'tl-axis', ['0時', '6', '12', '18', '24'].map(t => el('span', '', t))),
        ...rows.map(({ p, sessions }) => {
          const track = el('div', 'tl-track', sessions.map(s => {
            const band = el('i', '');
            const left = (Math.max(s.start, from) - from) / (to - from) * 100;
            band.style.left = `min(${left}%, calc(100% - 3px))`;
            band.style.width = `${(Math.min(s.end, to) - Math.max(s.start, from)) / (to - from) * 100}%`;
            return band;
          }));
          const row = el('div', 'tl-row', el('div', 'tl-head', el('span', '', p.name), el('span', '', length(sum(sessions)))), track);
          if (open === p.id) {
            const detail = el('div', 'tl-detail', sessions.map(s => {
              const events = p.events.filter(e => e.at >= s.start - 60000 && e.at <= s.end + 180000 && e.at >= from && e.at < to);
              return el('div', '', el('b', '', `${s.start < from ? '前日から' : clock(s.start)} 〜 ${s.end >= to ? '翌日へ' : clock(s.end)}(${length(s.seconds)})`),
                events.length ? el('ul', '', events.map(e => el('li', '', `${clock(e.at)} ${e.text}`))) : null);
            }));
            detail.onclick = e => e.stopPropagation();
            row.append(detail);
          }
          row.onclick = () => { open = open === p.id ? null : p.id; draw(); };
          return row;
        }),
        rows.length ? el('small', '', '名前をタップすると時刻と出来事を表示します') : el('p', '', 'この日の記録はありません'));
    }

    search.oninput = () => { filter = search.value.trim(); draw(); };
    await reload();
    root.append(top, el('div', 'card', search), list);
    return root;
  };
}
