// Franchise history page: a team's whole story across every season. Plain JavaScript, no build step.
// Data comes from GET /teams/:id/history (see src/api/franchise.ts).

import { teamLogo, primaryFile, logoSrc, EXTRA_LOGOS } from './teams.js';

const SCOPES = [['fall', 'Fall'], ['spring', 'Spring'], ['all', 'All seasons']];
const SCOPE_NOTE = {
  fall: 'Totals, head to head records and leaders count Fall seasons, which roll into all-time stats.',
  spring: 'Totals, head to head records and leaders count Spring seasons only.',
  all: 'Totals, head to head records and leaders count Fall and Spring seasons together.',
};

/** "2024-fall" to "Fall 2024". */
export const seasonName = (id) => {
  const m = /^(\d{4})-(spring|fall)/i.exec(id || '');
  return m ? `${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()} ${m[1]}` : id || '';
};

/** The pictures for the carousel: the main crest, then every other logo or photo the commissioner added. */
export function carouselItems(teamId, extras = EXTRA_LOGOS) {
  const items = [{ src: logoSrc(primaryFile(teamId)), title: 'Main crest', years: 'All time' }];
  const sorted = [...(extras[teamId] || [])].sort((a, b) => (b.from || '').localeCompare(a.from || ''));
  for (const l of sorted) {
    const years = l.from || l.to ? `${l.from ? seasonName(l.from) : 'Start'} to ${l.to ? seasonName(l.to) : 'now'}` : 'All time';
    items.push({ src: logoSrc(l.file), title: l.label || { jersey: 'Jersey crest', alternate: 'Alternate jersey', other: 'Team picture' }[l.kind] || 'Logo', years });
  }
  return items;
}

/** "2016 to Present" style spans for GMs. */
export const gmYears = (g) => (g.current ? `${g.from}\u2013Present` : g.to === g.from ? String(g.from) : `${g.from}\u2013${g.to}`);

const recordText = (r) => `${r.w + r.otw}-${r.l + r.otl}`;

export async function pageFranchise(ctx, teamId, scope = 'fall') {
  const { app, api, esc, table, ordinal, pct, signed, n2, seasonPicker, teamSeasons, seasonsList } = ctx;
  const h = await api(`/teams/${encodeURIComponent(teamId)}/history?scope=${scope}`);
  const t = h.totals;
  const picker = await teamPicker({ seasonsList, teamSeasons, teamId, seasonPicker });
  const items = carouselItems(teamId);
  const current = h.gms.filter((g) => g.current);
  const past = h.gms.filter((g) => !g.current);
  const gmLine = (g) => `<a href="#/player/${esc(g.playerId)}">${esc(g.displayName)}</a> <span class="muted">${esc(gmYears(g))}</span>`;

  const tiles = [
    [t.seasons, 'Seasons'],
    [t.titles.length, 'Titles'],
    [t.finals, 'Finals'],
    [t.playoffAppearances, 'Playoffs'],
    [`${recordText(t.regular)}`, 'Record'],
    [t.regular.points, 'Points'],
    [`${t.regular.gf}-${t.regular.ga}`, 'Goals for-against'],
    [t.bestPlace ? ordinal(t.bestPlace) : '–', 'Best finish'],
  ];

  const finishTag = (s) => {
    if (!s.finish) return s.inProgress ? '<span class="muted">In progress</span>' : '<span class="muted">–</span>';
    const cls = s.finish === 'Champion' ? 'good' : s.finish === 'Missed playoffs' ? 'bad' : '';
    return `<span class="tag ${cls}">${s.finish === 'Champion' ? '🏆 ' : ''}${esc(s.finish)}</span>`;
  };
  const seasonRows = h.seasons.map(
    (s) => `<tr><td class="l"><a href="#/team/${esc(s.seasonId)}/${esc(teamId)}"><b>${esc(s.name)}</b></a></td><td>${ordinal(s.place)}<span class="muted"> of ${s.teams}</span></td><td>${s.gp}</td><td>${s.w}</td><td>${s.l}</td><td>${s.otw}</td><td>${s.otl}</td><td><b>${s.points}</b></td><td>${pct(s.pointsPct)}</td><td>${s.gf}</td><td>${s.ga}</td><td>${signed(s.gd)}</td><td class="l">${finishTag(s)}</td></tr>`,
  );
  const seasonHead = [{ t: 'Season', l: true }, 'Place', 'GP', 'W', 'L', 'OTW', 'OTL', { t: 'PTS', strong: true }, 'P%', 'GF', 'GA', '+/-', { t: 'Playoffs', l: true }];

  const rec = (r) => (r.gp ? `${r.w + r.otw}-${r.l + r.otl}` : '–');
  const h2hRows = h.headToHead.map(
    (o) => `<tr><td class="l"><a href="#/team/${esc(o.teamId)}">${teamLogo(o.teamId, 'tl-row')}${esc(o.name)}</a></td><td>${o.regular.gp}</td><td>${o.regular.w}</td><td>${o.regular.l}</td><td>${o.regular.otw}</td><td>${o.regular.otl}</td><td>${o.regular.gf}-${o.regular.ga}</td><td>${o.playoffs.gp ? rec(o.playoffs) : '–'}</td></tr>`,
  );
  const h2hHead = [{ t: 'Opponent', l: true }, 'GP', 'W', 'L', 'OTW', 'OTL', 'GF-GA', { t: 'Playoffs', title: 'Playoff game record' }];

  const board = (title, rows, fmt = (v) => v) =>
    `<div class="card"><h3>${esc(title)}</h3><table><tbody>${
      rows.length
        ? rows
            .map(
              (r, i) => `<tr><td class="rank">${i + 1}</td><td class="l who"><a href="#/player/${esc(r.playerId)}">${esc(r.displayName)}</a> <span class="muted">${r.from === r.to ? r.from : `${r.from}\u2013${r.to}`}</span></td><td><b>${fmt(r.value)}</b></td></tr>`,
            )
            .join('')
        : '<tr><td class="l muted">Nothing recorded yet</td></tr>'
    }</tbody></table></div>`;
  const L = h.leaders;

  app.innerHTML = `<h1 class="team-h">${teamLogo(teamId, 'tl-head')}${esc(h.team.name)}</h1>
    <div class="bar">${picker}<span class="seg" id="fscope">${SCOPES.map(([k, n]) => `<button data-scope="${k}"${k === scope ? ' class="on"' : ''}>${n}</button>`).join('')}</span></div>
    ${current.length ? `<p class="gm-line"><b>GM${current.length > 1 ? 's' : ''}:</b> ${current.map(gmLine).join(' &middot; ')}</p>` : ''}
    ${items.length > 1 ? carousel(items, esc) : ''}
    <p class="muted">${esc(SCOPE_NOTE[scope])}</p>
    <div class="stats">${tiles.map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>
    ${t.titles.length ? `<p class="muted">Champions: ${t.titles.map(esc).join(', ')}</p>` : ''}
    ${t.playoffs.gp ? `<p class="muted">Playoff games: ${recordText(t.playoffs)} (${t.playoffs.gf}-${t.playoffs.ga} goals)</p>` : ''}
    <h2>Seasons</h2>${table(seasonHead, seasonRows)}
    ${past.length ? `<p class="muted">Past GMs: ${past.map(gmLine).join(' &middot; ')}</p>` : ''}
    <h2>Record against every team</h2><p class="muted">Regular season, with the playoff game record at the right.</p>${table(h2hHead, h2hRows)}
    <h2>Franchise leaders</h2><p class="muted">Regular season, rostered players only. Goalie GAA needs ${h.leaders.minGoalieStarts} starts.</p>
    <div class="grid">${board('Points', L.skaters.points)}${board('Goals', L.skaters.goals)}${board('Assists', L.skaters.assists)}${board('Games played', L.skaters.gp)}${board('Penalty minutes', L.skaters.pim)}${board('Goalie wins', L.goalies.wins)}${board('Shutouts', L.goalies.shutouts)}${board('Goals against average', L.goalies.gaa, n2)}</div>`;

  app.querySelector('#fscope').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-scope]');
    if (b && b.dataset.scope !== scope) pageFranchise(ctx, teamId, b.dataset.scope);
  });
  wireCarousel(app);
}

/** Season picker for a team page: "Franchise history" first, then only the seasons this team played. */
export async function teamPicker({ seasonsList, teamSeasons, teamId, seasonPicker, selected = '' }) {
  const [seasons, played] = await Promise.all([seasonsList(), teamSeasons()]);
  const mine = new Set(played[teamId] || []);
  const list = seasons.filter((s) => mine.has(s.id));
  const sel = list.find((s) => s.id === selected);
  const html = seasonPicker(list, sel || { id: '' }, `team-${teamId}`);
  // seasonPicker draws the season groups; put the franchise option first.
  return html.replace(/(<select[^>]*>)/, `$1<option value=""${sel ? '' : ' selected'}>Franchise history</option>`);
}

function carousel(items, esc) {
  return `<div class="car" aria-label="Team logos and pictures">
    <button class="car-b prev" aria-label="Previous" type="button">&lsaquo;</button>
    <div class="car-track">${items.map((i) => `<figure class="car-i"><img src="${esc(i.src)}" alt="${esc(i.title)}" loading="lazy" onerror="this.closest('figure').remove()"><figcaption><b>${esc(i.title)}</b><span class="muted">${esc(i.years)}</span></figcaption></figure>`).join('')}</div>
    <button class="car-b next" aria-label="Next" type="button">&rsaquo;</button></div>`;
}

function wireCarousel(root) {
  const car = root.querySelector('.car');
  if (!car) return;
  const track = car.querySelector('.car-track');
  const step = (dir) => track.scrollBy({ left: dir * (track.firstElementChild?.getBoundingClientRect().width || 200) + dir * 12, behavior: 'smooth' });
  car.querySelector('.prev').addEventListener('click', () => step(-1));
  car.querySelector('.next').addEventListener('click', () => step(1));
}
