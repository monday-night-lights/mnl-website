// Public stats pages for the league. Plain JavaScript, no build step.
// Reads the public API (see docs/backend.md) and draws everything in the browser.

import { pageHome } from './home.js';
import { pageStats } from './stats.js';
import { pagePlayer } from './player.js';
import { pageGame } from './game.js';
import { pageStars } from './stars.js';
import { pageFantasy } from './fantasy.js';
import { setupNavPill } from './navpill.js';
import { drawElo } from './elo.js';
import { themeToggle } from './theme.js';
import { teamLogo, playerAvatar, loadTeamStyles, accentColor } from './teams.js';
import { pageDraft } from './draft.js';
import { pageTrades } from './trades.js';
import { currentUser } from './auth.js';
import { me } from './api-auth.js';
import { leave, pageAnnouncers, pageScoreGame, pageScoreList } from './score.js';
import { pageSignIn } from './account.js';
import { pageAdmin } from './admin.js';
import { pageDues, pageDuesAdmin, duesAlert } from './dues.js';
import { pageFantasyAdmin } from './fantasy-admin.js';
import { pageSeasons } from './seasons.js';
import { pageScheduleBuilder } from './schedule-admin.js';
import { pageLotteryAdmin } from './lottery-admin.js';
import { subscribeButton } from './calendar.js';
import { pageAwards } from './awards.js';
import { pageRecords } from './records.js';
import { pageAwardsAdmin } from './awards-admin.js';
import { pageTeamStyles } from './team-admin.js';
import { pageFranchise, teamPicker } from './franchise.js';

const API = (window.MNL && window.MNL.apiUrl) || '';
const stylesReady = loadTeamStyles(API);
const app = document.getElementById('app');

// ---------------------------------------------------------------------------
// Small helpers

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cache = new Map();
// Changes saved on this device add a tag to page reads, so the browser's kept copies of the old data are skipped.
const dataTag = (path) => {
  const v = localStorage.getItem('mnl.dv');
  return v ? `${path.includes('?') ? '&' : '?'}_v=${v}` : '';
};
function api(path) {
  if (!cache.has(path)) {
    cache.set(
      path,
      fetch(API + path + dataTag(path)).then(async (r) => {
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
const forget = (path) => cache.delete(path);
const fresh = (path) => fetch(API + path, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));

const ordinal = (n) => {
  const v = n % 100;
  return `${n}${[, 'st', 'nd', 'rd'][(v - 20) % 10] || [, 'st', 'nd', 'rd'][v] || 'th'}`;
};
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
const teamSeasons = () => api('/teams/seasons').then((r) => r.teamSeasons);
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

// Page hero shared by the inner pages: kicker, big title, a line of detail, and the page's own controls.
function pageHero({ kicker = '', title, sub = '', controls = '' }) {
  return `<div class="ph"><div class="ph-in">${kicker ? `<div class="kicker">${kicker}</div>` : ''}<h1>${title}</h1>${sub ? `<p class="ph-sub">${sub}</p>` : ''}${controls ? `<div class="ph-ctl">${controls}</div>` : ''}</div></div>`;
}

// Pages that start with a plain <h1> get the shared hero without each one being rewritten: the title and the
// season/filter bar right under it move into it, and team pages take the team's color.
const HERO_PAGES = new Set(['stats', 'leaders', 'schedule', 'team', 'players', 'history', 'trades', 'draft', 'awards', 'records', 'stars', 'fantasy', 'admin', 'signin', 'account', 'dues']);
function heroify(page, a, b) {
  let h1 = app.firstElementChild;
  let sk = null;
  if (h1?.classList.contains('sk') && h1.firstElementChild?.tagName === 'H1') { sk = h1; h1 = h1.firstElementChild; } // admin and account pages wrap their content in .sk
  if (!HERO_PAGES.has(page) || !h1 || h1.tagName !== 'H1' || app.querySelector('.ph')) return;
  const bar = h1.nextElementSibling?.classList.contains('bar') ? h1.nextElementSibling : null;
  const picked = bar?.querySelector('select[data-season] option:checked')?.textContent || '';
  const tid = page === 'team' ? b || a : '';
  const hero = document.createElement('div');
  hero.className = `ph${tid ? ' ph-team' : ''}${['admin', 'signin', 'account'].includes(page) ? ' ph-compact' : ''}`;
  if (tid) hero.style.setProperty('--tc', accentColor(tid, b ? a : ''));
  hero.innerHTML = `<div class="ph-in">${picked ? `<div class="kicker">${esc(picked)}</div>` : ''}<div class="ph-ctl"></div></div>`;
  const inner = hero.firstElementChild;
  if (sk) inner.style.maxWidth = getComputedStyle(sk).maxWidth === 'none' ? '' : getComputedStyle(sk).maxWidth; // line up with the narrower admin column
  inner.insertBefore(h1, inner.lastElementChild);
  if (bar) { inner.lastElementChild.append(...bar.childNodes); bar.remove(); } else inner.lastElementChild.remove();
  app.prepend(hero);
}

function seasonNote(season) {
  return season.type === 'SPRING'
    ? '<p class="muted">Spring seasons are tracked on their own and do not count toward all-time stats.</p>'
    : '';
}

function table(head, rows, opts = {}) {
  const cols = head.map((h) => (typeof h === 'string' ? { t: h } : h));
  return `<div class="card"><table${opts.sortable ? ' data-sortable' : ''}><thead><tr>${cols
    .map((c, i) => `<th class="${c.l ? 'l' : ''}${c.strong ? ' strong' : ''}" ${opts.sortable ? `data-col="${i}" style="cursor:pointer"` : ''} title="${esc(c.title || '')}">${c.sr ? `<span class="sr-only">${esc(c.sr)}</span>` : esc(c.t)}</th>`)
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
  const magic = (r) => (r.playoffStatus === 'Clinched' ? '<span class="muted">x</span>' : r.playoffStatus === 'Eliminated' ? '<span class="muted">–</span>' : r.magicNumber == null ? '<span class="muted">–</span>' : `<b>${r.magicNumber}</b>`);
  const body = rows.map((r, i) => {
        const status = r.playoffStatus === 'Clinched' ? 'good' : r.playoffStatus === 'Eliminated' ? 'bad' : '';
    return `<tr class="${i === 0 ? 'first' : ''}${i === season.playoffTeams && live ? ' cut' : ''}" style="--tc:${accentColor(r.teamId, season.id)}"><td class="l"><span class="rank">${i + 1}</span> <a href="#/team/${esc(season.id)}/${esc(r.teamId)}">${teamLogo(r.teamId, 'tl-row', season.id)}<span class="lb-name">${esc(names[r.teamId] || r.teamId)}</span></a></td>
      <td class="strong"><b>${r.points}</b></td><td>${r.gp}</td><td>${r.w}</td><td>${r.l}</td><td>${r.otw}</td><td>${r.otl}</td>
      <td>${pct(r.pointsPct)}</td><td>${r.gf}</td><td>${r.ga}</td><td>${signed(r.gd)}</td><td>${streak(r.streak)}</td>
      ${live ? `<td title="${r.clinchPoints != null ? `Clinches at ${r.clinchPoints} points` : ''}">${magic(r)}</td><td><span class="tag ${status}">${esc(r.playoffStatus)}</span></td>` : ''}</tr>`;
  });
  const head = [
    { t: 'Team', l: true }, { t: 'PTS', strong: true, title: 'Points' }, { t: 'GP', title: 'Games played' }, { t: 'W', title: 'Regulation wins' }, { t: 'L', title: 'Regulation losses' },
    { t: 'OTW', title: 'Overtime and shootout wins' }, { t: 'OTL', title: 'Overtime and shootout losses' },
    { t: 'P%', title: 'Points percentage' }, { t: 'GF' }, { t: 'GA' }, { t: 'GD' }, { t: 'Strk', title: 'Streak' },
    ...(live ? [{ t: 'Magic #', title: 'Clinch number: any combination of points this team earns and points its rivals fail to earn that adds up to this number clinches a playoff spot. x means clinched.' }, { t: 'Playoffs' }] : []),
  ];
  app.innerHTML = `${pageHero({ kicker: esc(season.name), title: 'Standings', sub: live ? `Top ${season.playoffTeams} make the playoffs` : 'Final standings', controls: seasonPicker(seasons, season, 'standings') })}
    ${seasonNote(season)}
    <div class="lb">${table(head, body)}</div>
    <ul class="key">
      <li><b>3 pts</b> for a regulation win</li>
      <li><b>2 pts</b> for an overtime or shootout win</li>
      <li><b>1 pt</b> for an overtime or shootout loss</li>
      <li><b>Ties</b> are broken by head to head, points per game, regulation wins, goal differential, fewest penalty minutes, then draft position</li>
      ${live ? '<li><b>Magic #</b> is the clinch number, like the MLB magic number: points the team earns plus points its rivals fail to earn that still add up to a playoff spot (x means clinched), counting those tiebreakers</li>' : ''}
    </ul>
    <section id="elo"></section>`;
  drawElo(app.querySelector('#elo'), { nights: data.elo, names, season, esc, shortDate });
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

async function pageSchedule(id, mode = {}) {
  const { seasons, season } = await pickSeason(id);
  if (!season) return empty();
  const [{ games, slots = [] }, names] = await Promise.all([api(`/seasons/${season.id}/games`), teamNames(season.id)]);
  const teamFilter = mode.team || '';
  const type = mode.playoffs ? 'PLAYOFF' : 'REGULAR';
  const list = games.filter((g) => g.type === type && (!teamFilter || g.homeTeamId === teamFilter || g.awayTeamId === teamFilter));
  // Playoff games (and special events) whose matchup is not set yet: shown with their name, no teams.
  const slotItems = slots
    .filter((x) => (mode.playoffs ? x.kind === 'PLAYOFF' : x.kind === 'EVENT') && (!teamFilter || x.homeTeamId === teamFilter || x.awayTeamId === teamFilter))
    .map((x) => ({ ...x, isSlot: true, week: x.name, status: 'SCHEDULED' }));
  const upcoming = [...list.filter((g) => g.status !== 'FINAL'), ...slotItems].sort((a, b) => ((a.date + (a.time ?? '')) < (b.date + (b.time ?? '')) ? -1 : 1));
  const done = list.filter((g) => g.status === 'FINAL').reverse();

  const slotRow = (x) => {
    const when = `${esc(clock(x.time))}${x.rink ? `${x.time ? ' &middot; ' : ''}${esc(x.rink)}` : ''}`;
    if (!x.homeTeamId && !x.awayTeamId && x.kind === 'EVENT') return `<div class="game" style="grid-template-columns:1fr;text-align:center"><div><b>${esc(x.label || x.name)}</b></div>${when ? `<div class="mid" style="min-width:0">${when}</div>` : ''}</div>`;
    const side = (t) => (t ? `<a href="#/team/${esc(season.id)}/${esc(t)}">${teamLogo(t, 'tl-row', season.id)}${esc(names[t] || t)}</a>` : '<span class="muted">TBD</span>');
    return `<div class="game"><div class="t">${side(x.awayTeamId)}</div><div class="mid">${x.label ? `${esc(x.label)}${when ? '<i class="brk"></i>' : ''}` : ''}${when}</div><div class="t">${side(x.homeTeamId)}</div></div>`;
  };
  const gameRow = (g) => {
    if (g.isSlot) return slotRow(g);
    const final = g.status === 'FINAL';
    const hw = final && g.winnerTeamId === g.homeTeamId;
    const aw = final && g.winnerTeamId === g.awayTeamId;
    const label = final ? (g.result === 'OT' ? 'Final/OT' : g.result === 'SO' ? 'Final/SO' : g.result === 'FORFEIT' ? 'Forfeit' : 'Final') : g.status === 'LIVE' ? 'LIVE' : '';
    const score = (s) => (final && s !== undefined ? s : '');
    return `<div class="game"><div class="t ${aw ? 'win' : ''}"><a href="#/team/${esc(season.id)}/${esc(g.awayTeamId)}">${teamLogo(g.awayTeamId, 'tl-row', season.id)}${esc(names[g.awayTeamId] || g.awayTeamId)}</a><span>${score(g.awayScore)}</span></div>
      <div class="mid">${esc(label)}${label && g.time ? '<i class="brk"></i>' : ''}${esc(clock(g.time))}${g.rink ? `<i class="brk"></i>${esc(g.rink)}` : ''}<i class="brk"></i><a href="#/game/${esc(g.id)}">${final ? 'Box score' : 'Preview'}</a></div>
      <div class="t ${hw ? 'win' : ''}"><a href="#/team/${esc(season.id)}/${esc(g.homeTeamId)}">${teamLogo(g.homeTeamId, 'tl-row', season.id)}${esc(names[g.homeTeamId] || g.homeTeamId)}</a><span>${score(g.homeScore)}</span></div></div>`;
  };
  const days = (items) => {
    const by = new Map();
    for (const g of items) by.set(g.date, [...(by.get(g.date) ?? []), g]);
    return [...by].map(([d, gs]) => `<div class="day">${esc(longDate(d))}${gs[0].week ? ` <span class="muted">· ${esc(gs[0].week)}</span>` : ''}${!mode.playoffs && gs.some((g) => g.status === 'FINAL') ? ` <a class="uline" href="#/stars/${esc(season.id)}/${esc(d)}">Stars of the week</a>` : ''}</div><div class="card">${gs.map(gameRow).join('')}</div>`).join('');
  };
  const teamOptions = Object.entries(names).sort((a, b) => a[1].localeCompare(b[1]));
  const hasPlayoffs = games.some((g) => g.type === 'PLAYOFF') || slots.some((x) => x.kind === 'PLAYOFF');
  const link = (o) => `#/schedule/${esc(season.id)}${o.playoffs ? '/playoffs' : ''}${o.team ? `/team/${esc(o.team)}` : ''}`;

  app.innerHTML = `<h1>Schedule &amp; results</h1>
    <div class="bar one-line">${seasonPicker(seasons, season, 'schedule')}
      ${hasPlayoffs ? `<button class="flip" data-go="${link({ playoffs: !mode.playoffs, team: teamFilter })}">${mode.playoffs ? 'Playoffs' : 'Regular season'} \u21C6</button>` : ''}
      <select data-team-filter="${esc(link({ playoffs: mode.playoffs }))}" aria-label="Team"><option value="">All teams</option>${teamOptions.map(([tid, n]) => `<option value="${esc(tid)}"${tid === teamFilter ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div class="bar">${subscribeButton('/calendar/league.ics', { title: 'Subscribe: all teams', note: "Every team's games. They update on their own. For just one player's games, with an optional reminder, open their player page." })}</div>
    ${list.length || slotItems.length ? `<div class="bar"><span class="seg" id="view-seg"><button type="button" data-view="up">Upcoming</button><button type="button" data-view="res">Results</button></span></div><div id="sched-list"></div>` : '<p class="muted">No games for this selection.</p>'}`;
  const seg = document.getElementById('view-seg');
  if (!seg) return;
  const show = (view) => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    const items = view === 'up' ? upcoming : done;
    document.getElementById('sched-list').innerHTML = items.length ? days(items) : `<p class="muted">${view === 'up' ? 'No upcoming games' : 'No results yet'} for this selection.</p>`;
  };
  seg.addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) show(b.dataset.view); });
  show(upcoming.length ? 'up' : 'res');
}

const franchiseCtx = () => ({ app, api, esc, table, ordinal, pct, signed, n2, seasonPicker, teamSeasons, seasonsList: seasonsData });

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
  // A team only has a page for the seasons it played in; otherwise show its franchise history.
  if (!((await teamSeasons())[teamId] || []).includes(season.id)) return pageFranchise(franchiseCtx(), teamId);
  const picker = await teamPicker({ seasonsList: seasonsData, teamSeasons, teamId, seasonPicker, selected: season.id });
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
  const skHead = [{ t: 'Player', l: true }, 'GP', 'G', 'A', { t: 'PTS', strong: true }, 'PTS/GP', 'PIM'];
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
    <div class="bar">${picker}<a href="#/standings/${esc(season.id)}">All standings</a></div>
    ${row ? `<div class="stats"><div class="stat"><b>${ordinal(pos + 1)}</b><span>Place</span></div><div class="stat"><b>${row.points}</b><span>Points</span></div><div class="stat"><b>${row.w + row.otw}-${row.l + row.otl}</b><span>Record</span></div><div class="stat"><b>${row.gf}-${row.ga}</b><span>Goals for-against</span></div><div class="stat"><b>${streak(row.streak)}</b><span>Streak</span></div></div>` : ''}
    <h2>Skaters</h2>${table(skHead, sk('rostered'))}
    ${gk('rostered').length ? `<h2>Goalies</h2>${table(gkHead, gk('rostered'))}` : ''}
    ${sk('sub').length || gk('sub').length ? `<h2>Subs who played for ${esc(names[teamId])}</h2><p class="muted">Kept apart from the roster's stats.</p>${sk('sub').length ? table(skHead, sk('sub')) : ''}${gk('sub').length ? table(gkHead, gk('sub')) : ''}` : ''}
    <h2>Games</h2>${theirs.length ? table([{ t: 'Date', l: true }, { t: 'Opponent', l: true }, { t: 'Result', l: true }], theirs.map(result)) : '<p class="muted">No games yet.</p>'}`;
}

async function pagePlayers() {
  const { players: everyone } = await api('/players');
  const all = everyone.filter((p) => p.displayName.trim().replace(/\?/g, '') !== ''); // skip the unknown-player placeholder ("?")
  // A to Z by last name, then first name
  const last = (p) => p.displayName.trim().split(/\s+/).slice(-1)[0].toLowerCase();
  const sorted = [...all].sort((a, b) => last(a).localeCompare(last(b)) || a.displayName.localeCompare(b.displayName));
  let tab = 'active'; // active = on a roster this season; players = drafted by a team in any season; subs = everyone else
  const inTab = (p, t) => (t === 'active' ? Boolean(p.active) : (t === 'players') === Boolean(p.rostered));
  const count = (t) => sorted.filter((p) => inTab(p, t)).length;
  app.innerHTML = `<h1>Players</h1>
    <div class="bar"><input type="search" id="find" placeholder="Find a player" aria-label="Find a player" autocomplete="off">
      <span class="seg" id="ptabs"><button data-t="active" class="on">Active (${count('active')})</button><button data-t="players">Players (${count('players')})</button><button data-t="subs">Subs (${count('subs')})</button></span></div>
    <p class="muted" id="pnote"></p>
    <div class="card"><table><tbody id="plist"></tbody></table></div>`;
  const body = document.getElementById('plist');
  const draw = (q) => {
    const s = q.trim().toLowerCase();
    const players = sorted.filter((p) => inTab(p, tab));
    document.getElementById('pnote').textContent = tab === 'active' ? `${players.length} players on a team this season` : tab === 'players' ? `${players.length} players drafted by a team over the years` : `${players.length} subs who have filled in but never been drafted`;
    const hit = players.filter((p) => !s || [p.displayName, p.fullName, p.nickname, ...(p.akas || []), ...(p.aliases || [])].filter(Boolean).some((n) => n.toLowerCase().includes(s)));
    body.innerHTML = hit.length
      ? hit.map((p) => `<tr><td class="l"><a href="#/player/${esc(p.id)}">${esc(p.displayName)}</a></td><td class="l muted">${p.nickname ? `<b class="nick-list">\u201C${esc(p.nickname)}\u201D</b>` : ''}${(p.akas || []).length ? ` <span class="nick-aka-list">aka ${esc(p.akas.join(', '))}</span>` : ''}</td></tr>`).join('')
      : '<tr><td class="l muted">Nobody by that name.</td></tr>';
  };
  draw('');
  document.getElementById('ptabs').addEventListener('click', (e) => {
    const t = e.target.closest('button')?.dataset.t;
    if (!t) return;
    tab = t;
    document.querySelectorAll('#ptabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    draw(document.getElementById('find').value);
  });
  document.getElementById('find').addEventListener('input', (e) => draw(e.target.value));
}

async function pageHistory() {
  const seasons = await seasonsData();
  const list = (type) => seasons.filter((s) => s.type === type)
    .map((s) => `<tr><td class="l"><b>${esc(s.name)}</b></td><td><a href="#/standings/${esc(s.id)}">Standings</a></td><td><a href="#/stats/${esc(s.id)}">Stats</a></td><td><a href="#/schedule/${esc(s.id)}">Schedule</a></td><td><a href="#/draft/${esc(s.id)}">Draft</a></td><td><a href="#/trades/${esc(s.id)}">Trades</a></td><td><a href="#/awards/${esc(s.id)}">Awards</a></td></tr>`);
  app.innerHTML = `<h1>Seasons</h1>
    <h2>Fall</h2><p class="muted">The serious season. Fall stats roll into all-time totals.</p><div class="season-links">${table([{ t: 'Season', l: true }, ...['Standings', 'Stats', 'Schedule', 'Draft', 'Trades', 'Awards'].map((sr) => ({ t: '', sr }))], list('FALL'))}</div>
    <h2>Spring</h2><p class="muted">Tracked on its own and not part of all-time stats.</p><div class="season-links">${table([{ t: 'Season', l: true }, ...['Standings', 'Stats', 'Schedule', 'Draft', 'Trades', 'Awards'].map((sr) => ({ t: '', sr }))], list('SPRING'))}</div>`;
}

const empty = () => (app.innerHTML = '<h1>Nothing here yet</h1><p class="muted">No seasons have been loaded.</p>');
const notFound = () => (app.innerHTML = '<h1>Not found</h1><p class="muted">That page does not exist. <a href="#/standings">Back to standings</a></p>');

// ---------------------------------------------------------------------------
// Routing

// Account corner of the header: "Sign in", or your picture and name with a menu
// (My profile, People for admins, Account, Sign out).
async function myTeamInfo(playerId) {
  try {
    const { seasons } = await api('/seasons');
    const sid = seasons[0]?.id;
    if (!sid) return {};
    const { rosters } = await api(`/seasons/${sid}/rosters`);
    const mine = (rosters || []).filter((r) => r.playerId === playerId).sort((x, y) => ((x.endDate || '9') < (y.endDate || '9') ? 1 : -1))[0];
    return { teamId: mine?.teamId, jersey: mine?.jersey, seasonId: sid };
  } catch {
    return {};
  }
}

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
    box.innerHTML = '<a class="acct-in" href="#/signin" aria-label="Sign in"><svg class="acct-in-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg><span class="acct-in-t">Sign in</span></a>';
    return;
  }
  const first = (user.name || user.email || '').split(/[ @]/)[0];
  box.innerHTML = `<button type="button" class="acct-btn" aria-expanded="false" aria-haspopup="true"><span class="pl-av sm">${esc((first || '?')[0].toUpperCase())}</span><span class="acct-name">${esc(first)}</span><span class="acct-caret" aria-hidden="true">\u25BE</span></button>`;
  let who = null;
  try {
    who = await me();
  } catch {
    /* a login with no player record (rare): the menu still offers Sign out */
  }
  const p = who?.player;
  const info = p ? await myTeamInfo(p.id) : {};
  const name = p?.displayName || who?.name || user.email;
  const avatar = p ? playerAvatar({ playerId: p.id, name: p.displayName, jersey: info.jersey, teamId: info.teamId, seasonId: info.seasonId, size: 'sm' }, esc) : `<span class="pl-av sm">${esc((name || '?')[0].toUpperCase())}</span>`;
  const items = [
    p ? `<a href="#/player/${esc(p.id)}">My player page</a><a href="#/dues">My dues</a>` : '',
    '<a href="#/account">Account and details</a>',
    who?.isAdmin ? '<a href="#/admin/seasons">Manage seasons</a><a href="#/admin/awards">Manage awards</a><a href="#/admin/teams">Manage teams</a><a href="#/admin">Manage people</a><a href="#/admin/dues">Manage dues</a><a href="#/admin/fantasy">Manage fantasy</a>' : '',
  ].filter(Boolean).join('');
  box.innerHTML = `<button type="button" class="acct-btn" aria-expanded="false" aria-haspopup="true">${avatar}<span class="acct-name">${esc(name)}</span><span class="acct-caret" aria-hidden="true">\u25BE</span></button>
    <div class="acct-menu" hidden><div class="acct-who"><b>${esc(name)}</b><small>${esc(user.email)}</small>${who?.isAdmin ? '<small class="acct-tag">Admin</small>' : ''}</div>${items}${themeToggle()}<button type="button" class="acct-out" data-act="signout">Sign out</button></div>`;
}
drawAccount();
if (currentUser()) duesAlert();

function closeAcct() {
  const m = document.querySelector('.acct-menu');
  if (m) m.hidden = true;
  document.querySelector('.acct-btn')?.setAttribute('aria-expanded', 'false');
}

const navPill = setupNavPill();


function closeMenu() {
  document.querySelector('.top').classList.remove('open');
  const nb = document.getElementById('navbtn');
  nb.setAttribute('aria-expanded', 'false');
  nb.setAttribute('aria-label', 'Open menu');
}

// Grey placeholder shapes shown while a page's data loads, shaped like the page that is coming.
const bars = (n, cls = '') => Array.from({ length: n }, () => `<div class="skel ${cls}"></div>`).join('');
function skeleton(page) {
  const head = '<div class="skel sk-title"></div>';
  if (page === 'player') return `<div class="sk-player"><div class="skel sk-avatar"></div><div class="sk-lines"><div class="skel sk-title"></div><div class="skel sk-sub"></div></div></div><div class="sk-tiles">${bars(4, 'sk-tile')}</div>${bars(8, 'sk-row')}`;
  if (page === 'game') return `${head}<div class="skel sk-score"></div>${bars(6, 'sk-row')}`;
  if (page === 'home') return `<div class="skel sk-hero"></div><div class="sk-tiles">${bars(3, 'sk-tile')}</div>${bars(5, 'sk-row')}`;
  if (page === 'team') return `${head}${bars(10, 'sk-row')}`;
  return `${head}${bars(10, 'sk-row')}`; // standings, stats, schedule, players and the rest are tables
}
const SKELETON_PAGES = new Set(['home', 'game', 'standings', 'stats', 'leaders', 'schedule', 'team', 'players', 'player', 'history', 'trades', 'draft', 'stars', 'fantasy']);

// Pages that redraw themselves (saving, searching, opening a form) write their plain <h1> again, so give it
// the hero back before the browser paints. Only once a route has finished drawing.
let shown = null;
new MutationObserver(() => { if (shown) heroify(...shown); }).observe(app, { childList: true });

async function route() {
  shown = null;
  closeMenu();
  leave();
  const parts = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/').filter(Boolean);
  const [page = 'home', a, b, c, d] = parts;
  document.body.classList.toggle('is-home', page === 'home');
  document.querySelectorAll('#nav a').forEach((el) => el.classList.toggle('on', el.dataset.nav === (page === 'team' ? 'standings' : page === 'leaders' ? 'stats' : page === 'game' ? 'schedule' : page === 'player' ? 'players' : (page === 'awards' || page === 'trades' || page === 'draft') ? 'history' : page)));
  navPill.sync();
  window.scrollTo(0, 0);
  // Show placeholders only if the page is not ready almost instantly, so cached pages do not flash.
  // A page that has already started drawing is left alone: replacing it would pull the page out from under its own code.
  const before = app.firstChild;
  const skelTimer = SKELETON_PAGES.has(page) ? setTimeout(() => { if (app.firstChild === before) app.innerHTML = `<div class="sk-page" aria-hidden="true">${skeleton(page)}</div>`; }, 120) : 0;
  try {
    await stylesReady;
    if (page === 'home') await pageHome({ app, api, fresh, esc, clock, longDate, shortDate, byPlayer, streak, signed, seasonsData });
    else if (page === 'game') (a ? await pageGame({ app, api, fresh, esc, clock, longDate, shortDate, streak, signed, n2, seasonsData }, a) : notFound());
    else if (page === 'stars') await pageStars({ app, api, fresh, esc, longDate, pickSeason, seasonPicker, empty }, a, b);
    else if (page === 'fantasy') await pageFantasy({ app, api, fresh, esc, longDate, pickSeason, seasonPicker, empty }, a, b, c);
    else if (page === 'standings') await pageStandings(a);
    else if (page === 'stats' || page === 'leaders') await pageStats({ app, api, esc, n2, pickSeason, seasonPicker, seasonNote, teamNames, byPlayer, empty }, a, { playoffs: [b, c].includes('playoffs'), subs: [b, c].includes('subs') });
    else if (page === 'schedule') await pageSchedule(a, { playoffs: b === 'playoffs' || c === 'playoffs', team: b === 'team' ? c : d });
    else if (page === 'team') (a && b ? await pageTeam(a, b) : a ? await pageFranchise(franchiseCtx(), a) : notFound());
    else if (page === 'players') await pagePlayers();
    else if (page === 'player') (a ? await pagePlayer({ app, api, esc, n2, shortDate, seasonsData, teamNames, forget }, a) : notFound());
    else if (page === 'history') await pageHistory();
    else if (page === 'trades') await pageTrades({ app, api, fresh, esc, longDate, pickSeason, seasonPicker, empty }, a);
    else if (page === 'draft') await pageDraft({ app, api, fresh, esc, pickSeason, seasonPicker, empty }, a, b === 'trade' ? c : null);
    else if (page === 'signin' || page === 'account') pageSignIn();
    else if (page === 'score') (a === 'announcers' ? await pageAnnouncers() : a === 'season' ? await pageScoreList(b) : a ? await pageScoreGame(a) : await pageScoreList());
    else if (page === 'awards') await pageAwards({ app, api, esc, shortDate, pickSeason, seasonPicker, empty }, a);
    else if (page === 'records') await pageRecords({ app, api, esc, shortDate }, a, b, c, d);
    else if (page === 'dues') await pageDues();
    else if (page === 'admin') (a === 'dues' ? await pageDuesAdmin(b) : a === 'fantasy' ? await pageFantasyAdmin(b) : a === 'seasons' ? (c === 'schedule' ? await pageScheduleBuilder(b) : c === 'lottery' ? await pageLotteryAdmin(b) : await pageSeasons(b)) : a === 'awards' ? await pageAwardsAdmin() : a === 'teams' ? await pageTeamStyles(b) : await pageAdmin());
    else notFound();
    heroify(page, a, b);
    shown = [page, a, b];
    clearTimeout(skelTimer);
  } catch (e) {
    clearTimeout(skelTimer);
    app.innerHTML = `<div class="err"><b>Could not load this page.</b><br>${esc(e.message)}<br><a href="">Try again</a></div>`;
  }
}

document.addEventListener('change', (e) => {
  const sel = e.target;
  if (sel.matches('select[data-season]')) {
    const page = sel.dataset.season;
    const tail = location.hash.replace(/^#\/?/, '').split('/').slice(2).join('/');
    location.hash = page.startsWith('team-') ? (sel.value ? `#/team/${sel.value}/${page.slice(5)}` : `#/team/${page.slice(5)}`) : `#/${page}/${sel.value}${tail && page !== 'standings' ? `/${tail}` : ''}`;
  } else if (sel.matches('select[data-team-filter]')) {
    location.hash = sel.dataset.teamFilter + (sel.value ? `/team/${sel.value}` : '');
  }
});
document.addEventListener('click', (e) => {
  const nb = e.target.closest('#navbtn');
  if (nb) {
    const open = document.querySelector('.top').classList.toggle('open');
    nb.setAttribute('aria-expanded', String(open));
    nb.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (open) navPill.follow();
  } else if (e.target.closest('.acct-btn')) {
    const m = document.querySelector('.acct-menu');
    m.hidden = !m.hidden;
    e.target.closest('.acct-btn').setAttribute('aria-expanded', String(!m.hidden));
  } else if (e.target.closest('.acct-menu a, .acct-out')) {
    closeAcct();
    closeMenu();
  } else if (!e.target.closest('.acct')) closeAcct();
  const navLink = e.target.closest('.top nav a');
  if (navLink) {
    // On a phone the pill slides to the tapped link first, then the menu folds away.
    if (matchMedia('(max-width: 720px)').matches) { navPill.tapped(navLink); setTimeout(closeMenu, 420); } else closeMenu();
  }
  const go = e.target.closest('[data-go]');
  if (go) location.hash = go.dataset.go;
});
window.addEventListener('hashchange', route);
route();
