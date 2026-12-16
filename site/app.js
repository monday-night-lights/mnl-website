// Public stats pages for the league. Plain JavaScript, no build step.
// Reads the public API (see docs/backend.md) and draws everything in the browser.

import { pageHome } from './home.js';
import { pageGame } from './game.js';
import { teamLogo } from './teams.js';
import { currentUser } from './auth.js';
import { me } from './api-auth.js';
import { leave, pageScoreGame, pageScoreList } from './score.js';
import { pageSignIn } from './account.js';
import { pageAdmin } from './admin.js';

const API = (window.MNL && window.MNL.apiUrl) || '';
const app = document.getElementById('app');

// ---------------------------------------------------------------------------
// Small helpers

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cache = new Map();
function api(path) {
  if (!cache.has(path)) {
    cache.set(
      path,
      fetch(API + path).then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || `The league server answered ${r.status}`);
        return body;
      }),
    );
    cache.get(path).catch(() => cache.delete(path));
  }
  return cache.get(path);
}

// Uncached read, for pages that refresh themselves (live games).
const fresh = (path) => fetch(API + path, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));

const n1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '–');
const n2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '–');
const signed = (x) => (x > 0 ? `+${x}` : String(x));
const streak = (s) => (s > 0 ? `W${s}` : s < 0 ? `L${-s}` : '–');
const pct = (x) => (Number.isFinite(x) ? x.toFixed(3).replace(/^0/, '') : '–');
function clock(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
function longDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
function shortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const emptyTotals = () => ({ gp: 0, goals: 0, assists: 0, points: 0, pim: 0, gs: 0, w: 0, l: 0, ga: 0, so: 0 });
function addTotals(a, b) {
  const out = emptyTotals();
  for (const k of Object.keys(out)) out[k] = (a[k] || 0) + (b[k] || 0);
  return out;
}
const withRates = (t) => ({ ...t, ppg: t.gp ? t.points / t.gp : NaN, gaa: t.gs ? t.ga / t.gs : NaN });
const hasAny = (t) => t && (t.gp || t.goals || t.assists || t.pim || t.gs || t.w || t.l || t.so);

// ---------------------------------------------------------------------------
// Shared data

const seasonsData = () => api('/seasons').then((r) => r.seasons);
async function pickSeason(id) {
  const seasons = await seasonsData();
  if (!seasons.length) return { seasons, season: null };
  return { seasons, season: seasons.find((s) => s.id === id) ?? seasons[0] };
}
const teamNames = async (seasonId) => {
  const { teams } = await api(`/seasons/${seasonId}/standings`);
  return Object.fromEntries(teams.map((t) => [t.id, t.name]));
};

function seasonPicker(seasons, current, page) {
  const group = (type, label) => {
    const list = seasons.filter((s) => s.type === type);
    if (!list.length) return '';
    return `<optgroup label="${label}">${list.map((s) => `<option value="${esc(s.id)}"${s.id === current.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>`;
  };
  return `<select data-season="${esc(page)}" aria-label="Season">${group('FALL', 'Fall seasons')}${group('SPRING', 'Spring seasons')}</select>`;
}

function seasonNote(season) {
  return season.type === 'SPRING'
    ? '<p class="muted">Spring seasons are tracked on their own and do not count toward all-time stats.</p>'
    : '';
}

function table(head, rows, opts = {}) {
  const cols = head.map((h) => (typeof h === 'string' ? { t: h } : h));
  return `<div class="card"><table${opts.sortable ? ' data-sortable' : ''}><thead><tr>${cols
    .map((c, i) => `<th class="${c.l ? 'l' : ''}${c.strong ? ' strong' : ''}" ${opts.sortable ? `data-col="${i}" style="cursor:pointer"` : ''} title="${esc(c.title || '')}">${esc(c.t)}</th>`)
    .join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

// ---------------------------------------------------------------------------
// Pages

async function pageStandings(id) {
  const { seasons, season } = await pickSeason(id);
  if (!season) return empty();
  const data = await api(`/seasons/${season.id}/standings`);
  const names = Object.fromEntries(data.teams.map((t) => [t.id, t.name]));
  const rows = data.standings;
  const live = rows.some((r) => r.gamesRemaining > 0);
  const body = rows.map((r, i) => {
    const cut = i === season.playoffTeams && live ? ' class="cut"' : '';
    const status = r.playoffStatus === 'Clinched' ? 'good' : r.playoffStatus === 'Eliminated' ? 'bad' : '';
    return `<tr${cut}><td class="l"><span class="rank">${i + 1}</span> <a href="#/team/${esc(season.id)}/${esc(r.teamId)}">${esc(names[r.teamId] || r.teamId)}</a></td>
      <td>${r.gp}</td><td>${r.w}</td><td>${r.l}</td><td>${r.otw}</td><td>${r.otl}</td><td class="strong"><b>${r.points}</b></td>
      <td>${pct(r.pointsPct)}</td><td>${r.gf}</td><td>${r.ga}</td><td>${signed(r.gd)}</td><td>${streak(r.streak)}</td>
      ${live ? `<td><span class="tag ${status}">${esc(r.playoffStatus)}</span></td>` : ''}</tr>`;
  });
  const head = [
    { t: 'Team', l: true }, { t: 'GP', title: 'Games played' }, { t: 'W', title: 'Regulation wins' }, { t: 'L', title: 'Regulation losses' },
    { t: 'OTW', title: 'Overtime and shootout wins' }, { t: 'OTL', title: 'Overtime and shootout losses' }, { t: 'PTS', strong: true },
    { t: 'P%', title: 'Points percentage' }, { t: 'GF' }, { t: 'GA' }, { t: 'GD' }, { t: 'Strk', title: 'Streak' },
    ...(live ? [{ t: 'Playoffs' }] : []),
  ];
  app.innerHTML = `<h1>Standings</h1>
    <div class="bar">${seasonPicker(seasons, season, 'standings')}<span class="muted">${esc(season.name)}${live ? ` · top ${season.playoffTeams} make the playoffs` : ''}</span></div>
    ${seasonNote(season)}
    ${table(head, body)}
    <p class="muted">3 points for a regulation win, 2 for an overtime or shootout win, 1 for an overtime or shootout loss. Ties are broken by head to head, points per game, regulation wins, goal differential, fewest penalty minutes, then draft position.</p>`;
}

// Combine a player's per-team rows into one row per player.
function byPlayer(rows, which) {
  const m = new Map();
  for (const r of rows) {
    const t = r[which];
    if (!hasAny(t)) continue;
    const cur = m.get(r.playerId) ?? { playerId: r.playerId, name: r.displayName, isGoalie: r.isGoalie, teams: new Set(), t: emptyTotals() };
    cur.t = addTotals(cur.t, t);
    if (r.teamId) cur.teams.add(r.teamId);
    m.set(r.playerId, cur);
  }
  return [...m.values()].map((p) => ({ ...p, t: withRates(p.t) }));
}

async function pageLeaders(id, mode = {}) {
  const { seasons, season } = await pickSeason(id);
  if (!season) return empty();
  const gameType = mode.playoffs ? 'PLAYOFF' : 'REGULAR';
  const which = mode.subs ? 'sub' : 'rostered';
  const [data, names] = await Promise.all([api(`/seasons/${season.id}/players?gameType=${gameType}`), teamNames(season.id)]);
  const all = byPlayer(data.players, which);
  const skaters = all.filter((p) => !p.isGoalie);
  const goalies = all.filter((p) => p.isGoalie && p.t.gs > 0);
  const hasGp = skaters.some((p) => p.t.gp > 0);
  const minGp = Math.max(1, Math.floor(Math.max(0, ...skaters.map((p) => p.t.gp)) / 3));
  const minGs = Math.max(1, Math.floor(Math.max(0, ...goalies.map((p) => p.t.gs)) / 3));
  const teamOf = (p) => [...p.teams].map((t) => names[t] || t).join(' / ') || (which === 'sub' ? 'Sub' : '');

  const board = (title, list, key, fmt, extra) => {
    const top = list.slice(0, 10);
    if (!top.length) return '';
    return `<div class="card"><h3>${esc(title)}</h3><table><tbody>${top
      .map((p, i) => `<tr><td class="rank">${i + 1}</td><td class="l"><a href="#/player/${esc(p.playerId)}">${esc(p.name)}</a> <span class="muted">${esc(teamOf(p))}</span></td><td><b>${fmt(p.t[key])}</b></td>${extra ? `<td class="muted">${extra(p)}</td>` : ''}</tr>`)
      .join('')}</tbody></table></div>`;
  };
  const sortBy = (list, key, dir = -1, tie = 'points') => [...list].sort((a, b) => dir * (a.t[key] - b.t[key]) || b.t[tie] - a.t[tie] || a.name.localeCompare(b.name));
  const positive = (list, key) => list.filter((p) => p.t[key] > 0);

  const boards = [
    board('Goals', sortBy(positive(skaters, 'goals'), 'goals'), 'goals', String, (p) => (p.t.gp ? `${p.t.gp} GP` : '')),
    board('Assists', sortBy(positive(skaters, 'assists'), 'assists'), 'assists', String, (p) => (p.t.gp ? `${p.t.gp} GP` : '')),
    board('Points', sortBy(positive(skaters, 'points'), 'points', -1, 'goals'), 'points', String, (p) => `${p.t.goals} G, ${p.t.assists} A`),
    hasGp ? board(`Points per game (min ${minGp} GP)`, sortBy(skaters.filter((p) => p.t.gp >= minGp && p.t.points > 0), 'ppg'), 'ppg', n2, (p) => `${p.t.points} P in ${p.t.gp} GP`) : '',
    board('Penalty minutes', sortBy(positive(skaters, 'pim'), 'pim'), 'pim', String),
    board('Goalie wins', sortBy(positive(goalies, 'w'), 'w'), 'w', String, (p) => `${p.t.w}-${p.t.l}`),
    board(`Goals against average (min ${minGs} GS)`, sortBy(goalies.filter((p) => p.t.gs >= minGs), 'gaa', 1), 'gaa', n2, (p) => `${p.t.gs} GS`),
    board('Shutouts', sortBy(positive(goalies, 'so'), 'so'), 'so', String),
  ].filter(Boolean);

  const skHead = [{ t: 'Player', l: true }, { t: 'Team', l: true }, 'GP', 'G', 'A', { t: 'PTS', strong: true }, 'P/GP', 'PIM'];
  const skRows = sortBy(skaters, 'points', -1, 'goals').map(
    (p) => `<tr><td class="l"><a href="#/player/${esc(p.playerId)}">${esc(p.name)}</a></td><td class="l">${esc(teamOf(p))}</td><td>${p.t.gp || '–'}</td><td>${p.t.goals}</td><td>${p.t.assists}</td><td><b>${p.t.points}</b></td><td>${p.t.gp ? n2(p.t.ppg) : '–'}</td><td>${p.t.pim}</td></tr>`,
  );
  const gHead = [{ t: 'Goalie', l: true }, { t: 'Team', l: true }, 'GS', 'W', 'L', 'GA', 'GAA', 'SO'];
  const gRows = sortBy(goalies, 'gaa', 1).map(
    (p) => `<tr><td class="l"><a href="#/player/${esc(p.playerId)}">${esc(p.name)}</a></td><td class="l">${esc(teamOf(p))}</td><td>${p.t.gs}</td><td>${p.t.w}</td><td>${p.t.l}</td><td>${p.t.ga}</td><td>${n2(p.t.gaa)}</td><td>${p.t.so}</td></tr>`,
  );

  const q = (extra) => `#/leaders/${esc(season.id)}${extra}`;
  app.innerHTML = `<h1>Leaders</h1>
    <div class="bar">${seasonPicker(seasons, season, 'leaders')}
      <span class="seg"><button data-go="${q('')}" class="${!mode.playoffs ? 'on' : ''}">Regular season</button><button data-go="${q('/playoffs')}" class="${mode.playoffs ? 'on' : ''}">Playoffs</button></span>
      <span class="seg"><button data-go="${q(mode.playoffs ? '/playoffs' : '')}" class="${!mode.subs ? 'on' : ''}">Rostered players</button><button data-go="${q((mode.playoffs ? '/playoffs' : '') + '/subs')}" class="${mode.subs ? 'on' : ''}">Subs</button></span></div>
    ${seasonNote(season)}
    ${!hasGp && skaters.length ? '<p class="note">This season\'s old sheet did not record games played, so per-game numbers are not available.</p>' : ''}
    ${mode.subs ? '<p class="muted">Stats earned as a sub are kept separate from a player\'s regular stats.</p>' : ''}
    ${boards.length ? `<div class="grid">${boards.join('')}</div>` : '<p class="muted">No stats recorded for this selection.</p>'}
    ${skRows.length ? `<h2>All skaters</h2>${table(skHead, skRows, { sortable: true })}` : ''}
    ${gRows.length ? `<h2>All goalies</h2>${table(gHead, gRows, { sortable: true })}` : ''}`;
}

async function pageSchedule(id, mode = {}) {
  const { seasons, season } = await pickSeason(id);
  if (!season) return empty();
  const [{ games }, names] = await Promise.all([api(`/seasons/${season.id}/games`), teamNames(season.id)]);
  const teamFilter = mode.team || '';
  const type = mode.playoffs ? 'PLAYOFF' : 'REGULAR';
  const list = games.filter((g) => g.type === type && (!teamFilter || g.homeTeamId === teamFilter || g.awayTeamId === teamFilter));
  const upcoming = list.filter((g) => g.status !== 'FINAL');
  const done = list.filter((g) => g.status === 'FINAL').reverse();

  const gameRow = (g) => {
    const final = g.status === 'FINAL';
    const hw = final && g.winnerTeamId === g.homeTeamId;
    const aw = final && g.winnerTeamId === g.awayTeamId;
    const label = final ? (g.result === 'OT' ? 'Final/OT' : g.result === 'SO' ? 'Final/SO' : g.result === 'FORFEIT' ? 'Forfeit' : 'Final') : g.status === 'LIVE' ? 'LIVE' : '';
    const score = (s) => (final && s !== undefined ? s : '');
    return `<div class="game"><div class="t ${aw ? 'win' : ''}"><a href="#/team/${esc(season.id)}/${esc(g.awayTeamId)}">${teamLogo(g.awayTeamId, 'tl-row', season.id)}${esc(names[g.awayTeamId] || g.awayTeamId)}</a><span>${score(g.awayScore)}</span></div>
      <div class="mid">${esc(label)}${label && g.time ? '<br>' : ''}${esc(clock(g.time))}${g.rink ? `<br>${esc(g.rink)}` : ''}<br><a href="#/game/${esc(g.id)}">${final ? 'Box score' : 'Preview'}</a></div>
      <div class="t ${hw ? 'win' : ''}"><a href="#/team/${esc(season.id)}/${esc(g.homeTeamId)}">${teamLogo(g.homeTeamId, 'tl-row', season.id)}${esc(names[g.homeTeamId] || g.homeTeamId)}</a><span>${score(g.homeScore)}</span></div></div>`;
  };
  const days = (items) => {
    const by = new Map();
    for (const g of items) by.set(g.date, [...(by.get(g.date) ?? []), g]);
    return [...by].map(([d, gs]) => `<div class="day">${esc(longDate(d))}${gs[0].week ? ` <span class="muted">· ${esc(gs[0].week)}</span>` : ''}</div><div class="card">${gs.map(gameRow).join('')}</div>`).join('');
  };
  const teamOptions = Object.entries(names).sort((a, b) => a[1].localeCompare(b[1]));
  const hasPlayoffs = games.some((g) => g.type === 'PLAYOFF');
  const link = (o) => `#/schedule/${esc(season.id)}${o.playoffs ? '/playoffs' : ''}${o.team ? `/team/${esc(o.team)}` : ''}`;

  app.innerHTML = `<h1>Schedule &amp; results</h1>
    <div class="bar">${seasonPicker(seasons, season, 'schedule')}
      ${hasPlayoffs ? `<span class="seg"><button data-go="${link({ team: teamFilter })}" class="${!mode.playoffs ? 'on' : ''}">Regular season</button><button data-go="${link({ playoffs: true, team: teamFilter })}" class="${mode.playoffs ? 'on' : ''}">Playoffs</button></span>` : ''}
      <select data-team-filter="${esc(link({ playoffs: mode.playoffs }))}" aria-label="Team"><option value="">All teams</option>${teamOptions.map(([tid, n]) => `<option value="${esc(tid)}"${tid === teamFilter ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    ${upcoming.length ? `<h2>Upcoming</h2>${days(upcoming)}` : ''}
    ${done.length ? `<h2>Results</h2>${days(done)}` : ''}
    ${!list.length ? '<p class="muted">No games for this selection.</p>' : ''}`;
}

async function pageTeam(seasonId, teamId) {
  const { seasons, season } = await pickSeason(seasonId);
  if (!season) return empty();
  const [stand, players, { games }] = await Promise.all([
    api(`/seasons/${season.id}/standings`),
    api(`/seasons/${season.id}/players?gameType=REGULAR`),
    api(`/seasons/${season.id}/games`),
  ]);
  const names = Object.fromEntries(stand.teams.map((t) => [t.id, t.name]));
  if (!names[teamId]) return notFound();
  const pos = stand.standings.findIndex((r) => r.teamId === teamId);
  const row = stand.standings[pos];

  const mine = players.players.filter((p) => p.teamId === teamId);
  const skaters = mine.filter((p) => !p.isGoalie);
  const goalies = mine.filter((p) => p.isGoalie);
  const sk = (which) =>
    skaters.filter((p) => hasAny(p[which])).sort((a, b) => b[which].points - a[which].points || b[which].goals - a[which].goals)
      .map((p) => `<tr><td class="l"><a href="#/player/${esc(p.playerId)}">${esc(p.displayName)}</a></td><td>${p[which].gp || '–'}</td><td>${p[which].goals}</td><td>${p[which].assists}</td><td><b>${p[which].points}</b></td><td>${p[which].gp ? n2(p[which].pointsPerGame) : '–'}</td><td>${p[which].pim}</td></tr>`);
  const gk = (which) =>
    goalies.filter((p) => p[which].gs > 0).sort((a, b) => a[which].gaa - b[which].gaa)
      .map((p) => `<tr><td class="l"><a href="#/player/${esc(p.playerId)}">${esc(p.displayName)}</a></td><td>${p[which].gs}</td><td>${p[which].w}</td><td>${p[which].l}</td><td>${p[which].ga}</td><td>${n2(p[which].gaa)}</td><td>${p[which].so}</td></tr>`);
  const skHead = [{ t: 'Player', l: true }, 'GP', 'G', 'A', { t: 'PTS', strong: true }, 'P/GP', 'PIM'];
  const gkHead = [{ t: 'Goalie', l: true }, 'GS', 'W', 'L', 'GA', 'GAA', 'SO'];

  const theirs = games.filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId);
  const result = (g) => {
    const home = g.homeTeamId === teamId;
    const opp = home ? g.awayTeamId : g.homeTeamId;
    const mineS = home ? g.homeScore : g.awayScore;
    const theirS = home ? g.awayScore : g.homeScore;
    const won = g.winnerTeamId === teamId;
    const final = g.status === 'FINAL';
    return `<tr><td class="l">${esc(shortDate(g.date))}${g.type === 'PLAYOFF' ? ' <span class="tag">Playoffs</span>' : ''}</td><td class="l">${home ? 'vs' : '@'} <a href="#/team/${esc(season.id)}/${esc(opp)}">${esc(names[opp] || opp)}</a></td>
      <td class="l">${final ? `<span class="tag ${won ? 'good' : 'bad'}">${won ? 'W' : 'L'}${g.result === 'OT' || g.result === 'SO' ? ` ${g.result}` : ''}</span> ${mineS ?? ''}-${theirS ?? ''}` : esc(clock(g.time))}</td></tr>`;
  };

  app.innerHTML = `<h1 class="team-h">${teamLogo(teamId, 'tl-head', season.id, 'jersey')}${esc(names[teamId])}</h1>
    <div class="bar">${seasonPicker(seasons, season, `team-${teamId}`)}<a href="#/standings/${esc(season.id)}">All standings</a></div>
    ${row ? `<div class="stats"><div class="stat"><b>${pos + 1}</b><span>Place</span></div><div class="stat"><b>${row.points}</b><span>Points</span></div><div class="stat"><b>${row.w + row.otw}-${row.l + row.otl}</b><span>Record</span></div><div class="stat"><b>${row.gf}-${row.ga}</b><span>Goals for-against</span></div><div class="stat"><b>${streak(row.streak)}</b><span>Streak</span></div></div>` : ''}
    <h2>Skaters</h2>${table(skHead, sk('rostered'))}
    ${gk('rostered').length ? `<h2>Goalies</h2>${table(gkHead, gk('rostered'))}` : ''}
    ${sk('sub').length || gk('sub').length ? `<h2>Subs who played for ${esc(names[teamId])}</h2><p class="muted">Kept apart from the roster's stats.</p>${sk('sub').length ? table(skHead, sk('sub')) : ''}${gk('sub').length ? table(gkHead, gk('sub')) : ''}` : ''}
    <h2>Games</h2>${theirs.length ? table([{ t: 'Date', l: true }, { t: 'Opponent', l: true }, { t: 'Result', l: true }], theirs.map(result)) : '<p class="muted">No games yet.</p>'}`;
}

async function pagePlayers() {
  const { players } = await api('/players');
  app.innerHTML = `<h1>Players</h1>
    <div class="bar"><input type="search" id="find" placeholder="Find a player" aria-label="Find a player" autocomplete="off"><span class="muted">${players.length} players over the years</span></div>
    <div class="card"><table><tbody id="plist"></tbody></table></div>`;
  const body = document.getElementById('plist');
  const draw = (q) => {
    const s = q.trim().toLowerCase();
    const hit = players.filter((p) => !s || [p.displayName, p.fullName, ...(p.aliases || [])].filter(Boolean).some((n) => n.toLowerCase().includes(s)));
    body.innerHTML = hit.length
      ? hit.map((p) => `<tr><td class="l"><a href="#/player/${esc(p.id)}">${esc(p.displayName)}</a></td><td class="l muted">${esc((p.aliases || []).filter((a) => a !== p.displayName).slice(0, 3).join(', '))}</td></tr>`).join('')
      : '<tr><td class="l muted">Nobody by that name.</td></tr>';
  };
  draw('');
  document.getElementById('find').addEventListener('input', (e) => draw(e.target.value));
}

async function pagePlayer(id) {
  const [data, seasons] = await Promise.all([api(`/players/${encodeURIComponent(id)}`), seasonsData()]);
  const p = data.player;
  const teams = {};
  const seasonIdsNeeded = new Set(data.seasons.map((s) => s.seasonId));
  await Promise.all([...seasonIdsNeeded].map((sid) => teamNames(sid).then((n) => Object.assign(teams, n)).catch(() => {})));
  const team = (t) => teams[t] || t || '';

  // Career lines: Fall rolls into all-time stats, Spring is kept apart.
  const careerCard = (type, title, blurb) => {
    const c = data.career[type];
    const reg = c.regular, po = c.playoffs;
    const count = data.seasons.filter((s) => s.type === type).length;
    if (!count) return '';
    const line = (label, stats) => {
      if (!stats) return '';
      const rows = [];
      if (hasAny(stats.rostered)) rows.push(statPills(label, stats.rostered));
      if (hasAny(stats.sub)) rows.push(statPills(`${label} as a sub`, stats.sub));
      return rows.join('');
    };
    return `<h2>${title}</h2><p class="muted">${blurb} ${count} season${count === 1 ? '' : 's'}.</p>${line('Regular season', reg)}${line('Playoffs', po)}`;
  };
  const statPills = (label, t) => {
    const goalie = t.gs > 0;
    const pills = goalie
      ? [['GS', t.gs], ['W', t.w], ['L', t.l], ['GAA', n2(t.gaa)], ['SO', t.so], ['GA', t.ga]]
      : [['GP', t.gp || '–'], ['G', t.goals], ['A', t.assists], ['PTS', t.points], ['P/GP', t.gp ? n2(t.pointsPerGame) : '–'], ['PIM', t.pim]];
    return `<div class="muted" style="margin-top:10px">${esc(label)}</div><div class="stats">${pills.map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><span>${k}</span></div>`).join('')}</div>`;
  };

  // Season by season, one block for Fall and one for Spring.
  const seasonBlock = (type, title) => {
    const list = data.seasons.filter((s) => s.type === type);
    if (!list.length) return '';
    const skate = [], goal = [];
    for (const s of list) {
      for (const [kind, rows] of [['', s.regular], ['Playoffs', s.playoffs]]) {
        for (const r of rows) {
          for (const [which, tag] of [['rostered', ''], ['sub', 'Sub']]) {
            const t = r[which];
            if (!hasAny(t)) continue;
            const label = `<a href="#/standings/${esc(s.seasonId)}">${esc(s.name)}</a>${kind ? ' <span class="tag">Playoffs</span>' : ''}${tag ? ' <span class="tag">Sub</span>' : ''}`;
            const tm = r.teamId ? `<a href="#/team/${esc(s.seasonId)}/${esc(r.teamId)}">${esc(team(r.teamId))}</a>` : '<span class="muted">Sub</span>';
            if (t.gs > 0) goal.push(`<tr><td class="l">${label}</td><td class="l">${tm}</td><td>${t.gs}</td><td>${t.w}</td><td>${t.l}</td><td>${t.ga}</td><td>${n2(t.gaa)}</td><td>${t.so}</td></tr>`);
            else skate.push(`<tr><td class="l">${label}</td><td class="l">${tm}</td><td>${t.gp || '–'}</td><td>${t.goals}</td><td>${t.assists}</td><td><b>${t.points}</b></td><td>${t.gp ? n2(t.pointsPerGame) : '–'}</td><td>${t.pim}</td></tr>`);
          }
        }
      }
    }
    return `<h2>${title}</h2>${skate.length ? table([{ t: 'Season', l: true }, { t: 'Team', l: true }, 'GP', 'G', 'A', { t: 'PTS', strong: true }, 'P/GP', 'PIM'], skate) : ''}
      ${goal.length ? `<h3>In goal</h3>${table([{ t: 'Season', l: true }, { t: 'Team', l: true }, 'GS', 'W', 'L', 'GA', 'GAA', 'SO'], goal)}` : ''}`;
  };

  // Game by game, most recent season they played.
  const latest = data.seasons[0];
  let log = '';
  if (latest) {
    const lines = data.games.filter((g) => g.seasonId === latest.seasonId && g.gameType === 'REGULAR');
    if (lines.length) {
      const goalie = lines.some((l) => l.role === 'GOALIE');
      const rows = lines.map((l) => goalie
        ? `<tr><td class="l">${esc(shortDate(l.date))}</td><td class="l">vs ${esc(team(l.opponentId))}${l.isSub ? ' <span class="tag">Sub</span>' : ''}</td><td>${l.w ? 'W' : l.l ? 'L' : '–'}</td><td>${l.ga}</td><td>${l.so ? 'SO' : ''}</td></tr>`
        : `<tr><td class="l">${esc(shortDate(l.date))}</td><td class="l">vs ${esc(team(l.opponentId))}${l.isSub ? ' <span class="tag">Sub</span>' : ''}</td><td>${l.goals}</td><td>${l.assists + l.assists2}</td><td>${l.goals + l.assists + l.assists2}</td><td>${l.pim}</td></tr>`);
      log = `<h2>${esc(latest.name)} game by game</h2>${table(goalie ? [{ t: 'Date', l: true }, { t: 'Opponent', l: true }, 'Dec', 'GA', ''] : [{ t: 'Date', l: true }, { t: 'Opponent', l: true }, 'G', 'A', 'PTS', 'PIM'], rows)}`;
    }
  }

  const aka = (p.aliases || []).filter((a) => a !== p.displayName);
  app.innerHTML = `<h1>${esc(p.displayName)}</h1>${aka.length ? `<p class="muted">Also listed as ${esc(aka.join(', '))}</p>` : ''}
    ${careerCard('FALL', 'Fall career (all-time)', 'Fall seasons count toward all-time stats.')}
    ${careerCard('SPRING', 'Spring career', 'Spring seasons are tracked apart from the all-time Fall stats.')}
    ${log}
    ${seasonBlock('FALL', 'Fall seasons')}
    ${seasonBlock('SPRING', 'Spring seasons')}
    ${!data.seasons.length ? '<p class="muted">No stats recorded yet.</p>' : ''}`;
}

async function pageHistory() {
  const seasons = await seasonsData();
  const list = (type) => seasons.filter((s) => s.type === type)
    .map((s) => `<tr><td class="l"><b>${esc(s.name)}</b></td><td><a href="#/standings/${esc(s.id)}">Standings</a></td><td><a href="#/leaders/${esc(s.id)}">Leaders</a></td><td><a href="#/schedule/${esc(s.id)}">Schedule</a></td></tr>`);
  app.innerHTML = `<h1>Seasons</h1>
    <h2>Fall</h2><p class="muted">The serious season. Fall stats roll into all-time totals.</p>${table([{ t: 'Season', l: true }, '', '', ''], list('FALL'))}
    <h2>Spring</h2><p class="muted">Tracked on its own and not part of all-time stats.</p>${table([{ t: 'Season', l: true }, '', '', ''], list('SPRING'))}`;
}

const empty = () => (app.innerHTML = '<h1>Nothing here yet</h1><p class="muted">No seasons have been loaded.</p>');
const notFound = () => (app.innerHTML = '<h1>Not found</h1><p class="muted">That page does not exist. <a href="#/standings">Back to standings</a></p>');

// ---------------------------------------------------------------------------
// Routing

// Account links in the header: Sign in, or Score (and People for admins) plus Sign out.
async function drawAccount() {
  let box = document.getElementById('acct');
  if (!box) {
    box = document.createElement('div');
    box.id = 'acct';
    box.className = 'acct';
    document.querySelector('.top').append(box);
  }
  const user = currentUser();
  if (!user) {
    box.innerHTML = '<a href="#/signin">Sign in</a>';
    return;
  }
  box.innerHTML = '<a href="#/score">Keep score</a><a href="#/signin">Account</a>';
  try {
    const who = await me();
    if (who.isAdmin) box.innerHTML = '<a href="#/score">Keep score</a><a href="#/admin">People</a><a href="#/signin">Account</a>';
  } catch {
    /* not linked yet: the Keep score page explains it */
  }
}
drawAccount();

async function route() {
  leave();
  const parts = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/').filter(Boolean);
  const [page = 'home', a, b, c, d] = parts;
  document.body.classList.toggle('is-home', page === 'home');
  document.querySelectorAll('#nav a').forEach((el) => el.classList.toggle('on', el.dataset.nav === (page === 'team' ? 'standings' : page === 'game' ? 'schedule' : page === 'player' ? 'players' : page)));
  window.scrollTo(0, 0);
  try {
    if (page === 'home') await pageHome({ app, api, fresh, esc, clock, longDate, shortDate, byPlayer, streak, signed, seasonsData });
    else if (page === 'game') (a ? await pageGame({ app, api, fresh, esc, clock, longDate, shortDate, streak, signed, n2, seasonsData }, a) : notFound());
    else if (page === 'standings') await pageStandings(a);
    else if (page === 'leaders') await pageLeaders(a, { playoffs: [b, c].includes('playoffs'), subs: [b, c].includes('subs') });
    else if (page === 'schedule') await pageSchedule(a, { playoffs: b === 'playoffs' || c === 'playoffs', team: b === 'team' ? c : d });
    else if (page === 'team') (a && b ? await pageTeam(a, b) : notFound());
    else if (page === 'players') await pagePlayers();
    else if (page === 'player') (a ? await pagePlayer(a) : notFound());
    else if (page === 'history') await pageHistory();
    else if (page === 'signin') pageSignIn();
    else if (page === 'score') (a === 'season' ? await pageScoreList(b) : a ? await pageScoreGame(a) : await pageScoreList());
    else if (page === 'admin') await pageAdmin();
    else notFound();
  } catch (e) {
    app.innerHTML = `<div class="err"><b>Could not load this page.</b><br>${esc(e.message)}<br><a href="">Try again</a></div>`;
  }
}

document.addEventListener('change', (e) => {
  const sel = e.target;
  if (sel.matches('select[data-season]')) {
    const page = sel.dataset.season;
    const tail = location.hash.replace(/^#\/?/, '').split('/').slice(2).join('/');
    location.hash = page.startsWith('team-') ? `#/team/${sel.value}/${page.slice(5)}` : `#/${page}/${sel.value}${tail && page !== 'standings' ? `/${tail}` : ''}`;
  } else if (sel.matches('select[data-team-filter]')) {
    location.hash = sel.dataset.teamFilter + (sel.value ? `/team/${sel.value}` : '');
  }
});
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) location.hash = go.dataset.go;
  const th = e.target.closest('th[data-col]');
  if (th) {
    const tbl = th.closest('table');
    const i = Number(th.dataset.col);
    const dir = th.dataset.dir === 'desc' ? 1 : -1;
    tbl.querySelectorAll('th').forEach((h) => delete h.dataset.dir);
    th.dataset.dir = dir === -1 ? 'desc' : 'asc';
    const val = (tr) => {
      const t = tr.children[i].textContent.trim();
      const x = parseFloat(t);
      return Number.isNaN(x) ? t.toLowerCase() : x;
    };
    const rows = [...tbl.tBodies[0].rows].sort((a, b) => {
      const x = val(a), y = val(b);
      return (typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y) * dir;
    });
    rows.forEach((r) => tbl.tBodies[0].appendChild(r));
  }
});
window.addEventListener('hashchange', route);
route();
