// Team Elo ratings chart under the standings. Plain JavaScript, no build step.
// The ratings come from the API (src/engine/elo.ts); this only draws them.

import { teamColors, accentColor, teamLogo, logoFile, logoSrc } from './teams.js';

const START = 1500;
const fmt = (x) => Math.round(x).toString();
const delta = (x) => {
  const n = Math.round(x);
  return n > 0 ? `<span class="up">&#9650;${n}</span>` : n < 0 ? `<span class="down">&#9660;${-n}</span>` : '<span class="muted">–</span>';
};

/** Teams by current rating, each with its line (starting at 1500) and last night's change. */
export function eloSeries(nights, teamIds) {
  return teamIds
    .map((id) => {
      const values = [START, ...nights.map((n) => n.ratings[id] ?? START)];
      return { id, values, now: values[values.length - 1], last: values[values.length - 1] - values[values.length - 2] };
    })
    .sort((a, b) => b.now - a.now);
}

/** Push labels apart so none are closer than `gap`, keeping their order and staying inside [min, max]. */
export function spreadLabels(ys, gap, min, max) {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  let prev = min - gap;
  for (const o of order) prev = o[0] = Math.max(o[0], prev + gap);
  let next = max + gap;
  for (let i = order.length - 1; i >= 0; i--) next = order[i][0] = Math.min(order[i][0], next - gap);
  const out = [];
  for (const [y, i] of order) out[i] = y;
  return out;
}

export function drawElo(box, { nights, names, season, esc, shortDate }) {
  if (!nights?.length) return;
  const series = eloSeries(nights, Object.keys(nights[nights.length - 1].ratings));
  const name = (id) => names[id] || id;
  let picked = null; // team the reader tapped

  box.className = 'elo';
  box.innerHTML = `<h2>Team ratings</h2>
    <p class="muted">Elo rating after each game night. Everyone starts at ${START}. Beating a stronger team, or winning by more, moves you further; overtime and shootout wins count for less. Tap a team to follow it.</p>
    <div class="card elo-card"><div class="elo-plot"></div>
      <div class="elo-keys">${series.map((s) => `<button type="button" data-elo="${esc(s.id)}" aria-pressed="false" style="--tc:${accentColor(s.id, season.id)}">${teamLogo(s.id, 'tl-row', season.id)}<span>${esc(name(s.id))}</span><b>${fmt(s.now)}</b>${delta(s.last)}</button>`).join('')}</div></div>
    <details class="elo-table"><summary>Ratings by night</summary><div class="card"><table><thead><tr><th class="l">Night</th>${series.map((s) => `<th title="${esc(name(s.id))}">${teamLogo(s.id, 'tl-row', season.id)}<span class="sr">${esc(name(s.id))}</span></th>`).join('')}</tr></thead>
      <tbody>${nights.map((n, i) => `<tr><td class="l">${esc(shortDate(n.date))}${n.playoff ? ' <span class="muted">Playoffs</span>' : ''}</td>${series.map((s) => `<td>${fmt(s.values[i + 1])}</td>`).join('')}</tr>`).reverse().join('')}</tbody></table></div></details>`;

  const plot = box.querySelector('.elo-plot');
  const highlight = () => {
    box.querySelectorAll('[data-team]').forEach((el) => el.classList.toggle('dim', !!picked && el.dataset.team !== picked));
    box.querySelectorAll('[data-elo]').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.elo === picked)));
    // The picked line is drawn last so it sits on top.
    const g = picked && box.querySelector(`g.elo-line[data-team="${CSS.escape(picked)}"]`);
    if (g) g.parentNode.appendChild(g);
  };
  const pick = (id) => {
    picked = picked === id ? null : id;
    highlight();
  };

  let drawn = 0;
  const draw = () => {
    const W = Math.round(plot.clientWidth);
    if (!W || W === drawn) return;
    drawn = W;
    const small = W < 560;
    const H = small ? 300 : 380;
    const L = 40, R = small ? 30 : 38, T = 12, B = 28;
    const all = series.flatMap((s) => s.values);
    const step = 25;
    const lo = Math.floor((Math.min(...all) - 8) / step) * step;
    const hi = Math.ceil((Math.max(...all) + 8) / step) * step;
    const x = (i) => L + (i * (W - L - R)) / nights.length;
    const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo);
    const ticks = [];
    for (let v = lo; v <= hi; v += step) ticks.push(v);
    // As many dates as fit without touching, always including the latest.
    const every = Math.max(1, Math.ceil(nights.length / Math.max(2, Math.floor((W - L - R) / 62))));
    const dates = nights.map((n, i) => ({ n, i })).filter(({ i }) => (nights.length - 1 - i) % every === 0);
    const firstPlayoff = nights.findIndex((n) => n.playoff);
    const size = small ? 20 : 24;
    const ends = spreadLabels(series.map((s) => y(s.now)), size + 1, T + size / 2, H - B - size / 2);
    const colors = (id) => `--tc:${accentColor(id, season.id)};--tc2:${teamColors(id, season.id).alternate}`;

    plot.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="Line chart of each team's Elo rating by game night. ${esc(series.map((s) => `${name(s.id)} ${fmt(s.now)}`).join(', '))}">
      ${firstPlayoff >= 0 ? `<rect class="elo-po" x="${x(firstPlayoff + 0.5)}" y="${T}" width="${x(nights.length) - x(firstPlayoff + 0.5)}" height="${H - T - B}"/><text class="elo-tick" x="${x(firstPlayoff + 0.5) + 6}" y="${T + 12}">Playoffs</text>` : ''}
      ${ticks.map((v) => `<line class="elo-grid${v === START ? ' mid' : ''}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="elo-tick" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
      ${dates.map(({ n, i }) => `<text class="elo-tick" x="${x(i + 1)}" y="${H - 8}" text-anchor="${i === nights.length - 1 ? 'end' : 'middle'}">${esc(shortDate(n.date))}</text>`).join('')}
      <line class="elo-cross" y1="${T}" y2="${H - B}" visibility="hidden"/>
      <g>${series.map((s) => `<g class="elo-line" data-team="${esc(s.id)}" style="${colors(s.id)}">
        <path class="elo-hit" d="M${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('L')}"/>
        <path class="elo-path" d="M${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('L')}"/></g>`).join('')}</g>
      ${series.map((s, i) => `<g class="elo-end" data-team="${esc(s.id)}" style="${colors(s.id)}">
        <path class="elo-lead" d="M${x(nights.length)},${y(s.now)}L${W - size - 3},${ends[i]}"/>
        <circle cx="${W - size / 2 - 1}" cy="${ends[i]}" r="${size / 2}"/>
        <image href="${esc(logoSrc(logoFile(s.id, season.id)))}" x="${W - size + 1}" y="${ends[i] - size / 2 + 2}" width="${size - 4}" height="${size - 4}"/></g>`).join('')}
    </svg><div class="elo-tip" hidden></div>`;
    highlight();

    const svg = plot.querySelector('svg');
    const tip = plot.querySelector('.elo-tip');
    const cross = plot.querySelector('.elo-cross');
    let at = -1;
    const hide = () => {
      at = -1;
      tip.hidden = true;
      cross.setAttribute('visibility', 'hidden');
    };
    const show = (i) => {
      at = Math.max(0, Math.min(nights.length - 1, i));
      const n = nights[at];
      cross.setAttribute('x1', x(at + 1));
      cross.setAttribute('x2', x(at + 1));
      cross.setAttribute('visibility', 'visible');
      const rows = series.map((s) => ({ id: s.id, v: s.values[at + 1], d: s.values[at + 1] - s.values[at] })).sort((a, b) => b.v - a.v);
      const scoreLine = (g) => {
        const won = g.winnerTeamId === g.homeTeamId;
        const [a, b] = won ? [g.homeScore, g.awayScore] : [g.awayScore, g.homeScore];
        const loser = won ? g.awayTeamId : g.homeTeamId;
        const how = { OT: ' (OT)', SO: ' (SO)', FORFEIT: ' (forfeit)' }[g.result] || '';
        return `<div>${esc(name(g.winnerTeamId))} beat ${esc(name(loser))}${a === undefined ? '' : ` ${a}-${b}`}${how}</div>`;
      };
      tip.innerHTML = `<b>${esc(shortDate(n.date))}${n.playoff ? ' · Playoffs' : ''}</b>
        ${rows.map((r) => `<div class="elo-row${r.id === picked ? ' on' : ''}"><i style="background:${accentColor(r.id, season.id)}"></i><span>${esc(name(r.id))}</span><b>${fmt(r.v)}</b>${delta(r.d)}</div>`).join('')}
        <div class="elo-games">${n.games.map(scoreLine).join('')}</div>`;
      tip.hidden = false;
      // Beside the line being read, on whichever side has room.
      const px = x(at + 1);
      const left = px + 12 + tip.offsetWidth <= W ? px + 12 : px - 12 - tip.offsetWidth;
      tip.style.left = `${Math.max(0, left)}px`;
    };
    const nightAt = (e) => Math.round(((e.clientX - svg.getBoundingClientRect().left - L) * nights.length) / (W - L - R)) - 1;
    svg.addEventListener('pointermove', (e) => show(nightAt(e)));
    svg.addEventListener('pointerdown', (e) => show(nightAt(e)));
    svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') return hide();
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      show(at < 0 ? nights.length - 1 : at + (e.key === 'ArrowLeft' ? -1 : 1));
    });
    svg.addEventListener('click', (e) => {
      const g = e.target.closest('[data-team]');
      if (g) pick(g.dataset.team);
    });
  };

  box.querySelectorAll('[data-elo]').forEach((b) => b.addEventListener('click', () => pick(b.dataset.elo)));
  draw();
  new ResizeObserver(draw).observe(plot);
}
