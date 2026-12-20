// Franchise history page: a team's whole story across every season. Plain JavaScript, no build step.
// Data comes from GET /teams/:id/history (see src/api/franchise.ts).

import { teamLogo, primaryFile, logoSrc, EXTRA_LOGOS } from './teams.js';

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

export async function pageFranchise(ctx, teamId) {
  const { app, api, esc, table, ordinal, pct, signed, n2, seasonPicker, teamSeasons, seasonsList } = ctx;
  // Spring teams play one season and never come back, so they have no franchise page: show that season.
  const played = (await teamSeasons())[teamId] || [];
  if (played.length && played.every((id) => /-spring$/i.test(id))) {
    location.replace(`#/team/${played[played.length - 1]}/${teamId}`);
    return;
  }
  const h = await api(`/teams/${encodeURIComponent(teamId)}/history`);
  const t = h.totals;
  const picker = await teamPicker({ seasonsList, teamSeasons, teamId, seasonPicker });
  const items = carouselItems(teamId);
  const current = h.gms.filter((g) => g.current);
  const past = h.gms.filter((g) => !g.current);
  const gmLine = (g) => `<a href="#/player/${esc(g.playerId)}">${esc(g.displayName)}</a> <span class="muted">${esc(gmYears(g))}</span>`;

  const yrs = (a) => (a.length ? [...a].sort().join(', ') : '');
  const diff = (r) => `${r.gf - r.ga > 0 ? '+' : ''}${r.gf - r.ga} goal differential`;
  const award = (n, label, years) => `<div class="stat"><b>${n}</b><span>${label}</span>${years ? `<small class="stat-yrs">${esc(years)}</small>` : ''}</div>`;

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

  const L = h.leaders;

  app.innerHTML = `<h1 class="team-h">${teamLogo(teamId, 'tl-head')}${esc(h.team.name)}</h1>
    <div class="bar">${picker}</div>
    <div class="stats awards"><div class="stat"><b>${t.seasons}</b><span>Seasons</span></div>
      <div class="stat gms"><span>Current GM${current.length === 1 ? '' : 's'}</span>${current.length ? current.map((g) => `<div class="gm-row">${gmLine(g)}</div>`).join('') : '<div class="gm-row muted">Not set yet</div>'}</div></div>
    <div class="stats awards">${award(t.titleYears.length, 'Stanley Kegs', yrs(t.titleYears))}${award(t.finalYears.length, 'Finals Apps.', yrs(t.finalYears))}${award(t.presidentsYears.length, 'Presidents Trophies', yrs(t.presidentsYears))}</div>
    <p class="sub-h">Regular Season</p>
    <div class="stats awards">${award(recordText(t.regular), 'Record')}${award(`${t.regular.gf}-${t.regular.ga}`, 'Goals', diff(t.regular))}</div>
    <p class="sub-h">Playoffs</p>
    <div class="stats awards">${award(t.playoffs.gp ? recordText(t.playoffs) : '–', 'Record')}${award(t.playoffs.gp ? `${t.playoffs.gf}-${t.playoffs.ga}` : '–', 'Goals', t.playoffs.gp ? diff(t.playoffs) : '')}</div>
    <h2>Seasons</h2>${table(seasonHead, seasonRows)}
    ${items.length > 1 ? `<h2>Logos and pictures</h2>${carousel(items, esc)}` : ''}
    ${past.length ? `<p class="muted">Past GMs: ${past.map(gmLine).join(' &middot; ')}</p>` : ''}
    <h2>Record against every team</h2><p class="muted">Regular season, with the playoff game record at the right.</p>${table(h2hHead, h2hRows)}
    <h2>Franchise leaders</h2><p class="muted">Regular season, rostered players only. Seasons that did not track games played count as full attendance. Goalie GAA needs ${h.leaders.minGoalieStarts} starts.</p>
    <div id="lead"></div>`;
  drawLeaders(app.querySelector('#lead'), L, esc, n2);

  wireCarousel(app);
}

const CHIPS = [
  ['PTS', 'Points', (L) => L.skaters.points, 'gp'],
  ['G', 'Goals', (L) => L.skaters.goals, 'gp'],
  ['A', 'Assists', (L) => L.skaters.assists, 'gp'],
  ['GP', 'Games played', (L) => L.skaters.gp, 'gp'],
  ['PIM', 'Penalty minutes', (L) => L.skaters.pim, 'gp'],
  ['W', 'Goalie wins', (L) => L.goalies.wins, 'gs'],
  ['SO', 'Shutouts', (L) => L.goalies.shutouts, 'gs'],
  ['GAA', 'Goals against average', (L) => L.goalies.gaa, 'gs', 'n2'],
];

/** One leaders card; the chips switch the stat, like the stats page. */
function drawLeaders(box, L, esc, n2) {
  let on = 0;
  const draw = () => {
    const [, title, pick, sub, fmt] = CHIPS[on];
    const rows = pick(L);
    box.innerHTML = `<div class="sx-chips lead-chips" role="group" aria-label="Choose the stat">${CHIPS.map(([c], i) => `<button type="button" data-i="${i}" class="${i === on ? 'on' : ''}">${c}</button>`).join('')}</div>
      <div class="card"><h3>${esc(title)}</h3>${
        rows.length
          ? `<table><tbody>${rows
              .map((r, i) => `<tr><td class="rank">${i + 1}</td><td class="l who"><a href="#/player/${esc(r.playerId)}">${esc(r.displayName)}</a></td><td><b>${fmt === 'n2' ? n2(r.value) : r.value}</b></td><td class="muted">${sub === 'gs' ? `${r.gs} GS` : `${r.gp} GP`}</td></tr>`)
              .join('')}</tbody></table>`
          : '<p class="muted pad">Nobody yet.</p>'
      }</div>`;
  };
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    on = Number(b.dataset.i);
    draw();
  });
  draw();
}

/** Season picker for a team page: "Franchise history" first, then only the seasons this team played. */
export async function teamPicker({ seasonsList, teamSeasons, teamId, seasonPicker, selected = '' }) {
  const [seasons, played] = await Promise.all([seasonsList(), teamSeasons()]);
  const mine = new Set(played[teamId] || []);
  const list = seasons.filter((s) => mine.has(s.id));
  const sel = list.find((s) => s.id === selected);
  const html = seasonPicker(list, sel || { id: '' }, `team-${teamId}`);
  if (list.length && list.every((s) => s.type === 'SPRING')) return html;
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
