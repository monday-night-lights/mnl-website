// Game page: a preview before the game, the box score after it.
// Plain JavaScript, no build step. Called from app.js with a few shared helpers.

import { matchupNotes, lastMeeting } from './matchup.js';
import { teamLogo, playerAvatar } from './teams.js';

const ordinal = (n) => {
  const v = n % 100;
  return `${n}${[, 'st', 'nd', 'rd'][(v - 20) % 10] || [, 'st', 'nd', 'rd'][v] || 'th'}`;
};

const resultWord = (g) => (g.result === 'OT' ? 'Final/OT' : g.result === 'SO' ? 'Final/SO' : g.result === 'FORFEIT' ? 'Forfeit' : 'Final');

/** Goals in a period label such as "1st", or "" when the play log has none. */
export function periodLabel(p) {
  if (!p) return '';
  return p > 3 ? 'OT' : ordinal(p);
}

/** A team's skater and goalie lines from a game's stat lines, best players first. */
export function boxLines(lines, teamId) {
  const mine = lines.filter((l) => l.teamId === teamId);
  const pts = (l) => l.goals + l.assists + l.assists2;
  const skaters = mine
    .filter((l) => l.role !== 'GOALIE' && (l.gp || pts(l) || l.pim))
    .sort((a, b) => pts(b) - pts(a) || b.goals - a.goals || a.displayName.localeCompare(b.displayName));
  const goalies = mine.filter((l) => l.role === 'GOALIE' && (l.gp || l.w || l.l || l.ga));
  return { skaters, goalies };
}

/**
 * Box score lines for a game in progress, worked out from the lineups and the play log.
 * (Finished games use the saved stat lines instead.) Goals against go to the other team's
 * goalie, empty-net goals are counted apart, and no decisions are made until the game ends.
 */
export function liveLines(lineups, plays) {
  const lines = new Map(lineups.map((l) => [l.playerId, { ...l, gp: true, goals: 0, assists: 0, assists2: 0, pim: 0, ga: 0, enga: 0, w: 0, l: 0, so: 0 }]));
  const goalieOf = (teamId) => [...lines.values()].find((l) => l.teamId === teamId && l.role === 'GOALIE');
  const teams = [...new Set(lineups.map((l) => l.teamId))];
  for (const p of plays) {
    if (p.type === 'GOAL') {
      const sc = lines.get(p.scorerId); if (sc) sc.goals++;
      const a1 = lines.get(p.assistId); if (a1) a1.assists++;
      const a2 = lines.get(p.assist2Id); if (a2) a2.assists2++;
      const g = goalieOf(teams.find((t) => t !== p.teamId));
      if (g) (p.emptyNet ? (g.enga++) : (g.ga++));
    } else if (p.type === 'PENALTY') {
      const pl = lines.get(p.penalizedId); if (pl) pl.pim += p.minutes || 0;
    }
  }
  return [...lines.values()];
}


/**
 * Players who took part, for the three stars ballot, grouped by team (away, then home).
 * Each team lists skaters in draft order (rostered players first, then subs by name)
 * with the goalies at the bottom.
 */
export function starCandidates(lineups, lines, rosters = [], teamIds = []) {
  const seen = new Map();
  for (const l of [...(lineups || []), ...(lines || []).filter((x) => x.gp)]) if (!seen.has(l.playerId)) seen.set(l.playerId, { id: l.playerId, name: l.displayName, teamId: l.teamId, goalie: l.role === 'GOALIE' });
  const draft = new Map();
  for (const r of rosters) {
    const key = `${r.teamId}|${r.playerId}`;
    const round = r.draftRound === 'G' ? 99 : Number(r.draftRound) || 0;
    if (round && !draft.has(key)) draft.set(key, [round, r.draftPick || 0]);
  }
  const rank = (c) => draft.get(`${c.teamId}|${c.id}`) || [98, 0];
  const order = (a, b) => (a.goalie - b.goalie) || (rank(a)[0] - rank(b)[0]) || (rank(a)[1] - rank(b)[1]) || a.name.localeCompare(b.name);
  const all = [...seen.values()];
  return teamIds.map((teamId) => ({ teamId, players: all.filter((c) => c.teamId === teamId).sort(order) }));
}

const STARS = ['\u2B50', '\u2B50\u2B50', '\u2B50\u2B50\u2B50'];

/** Three stars card: the result once enough people voted, plus the Vote button. */
async function starsSection(ctx, g) {
  const { esc, fresh } = ctx;
  let stars;
  try { stars = await fresh(`/games/${encodeURIComponent(g.id)}/stars`); } catch { return ''; }
  const result = stars.stars
    ? `<ol class="gm-stars">${stars.stars.map((s, i) => `<li><div class="gm-stars-icons" aria-label="${3 - i} star${i === 2 ? '' : 's'}">${STARS[2 - i]}</div><a class="gm-stars-name" href="#/player/${esc(s.playerId)}">${esc(s.displayName)}</a><div class="muted">${s.points} pts</div></li>`).join('')}</ol>`
    : `<p class="muted gm-center">${stars.voteCount} of ${stars.minVotes} votes needed before the stars are shown.</p>`;
  return `<h2>Three stars</h2><div class="card gm-pad" id="gm-stars">${result}<div id="gm-ballot" class="gm-center"></div></div>`;
}

async function wireBallot(ctx, g, data, rosters, rerender) {
  const box = document.getElementById('gm-ballot');
  if (!box) return;
  const { esc } = ctx;
  // Loaded here so the pure helpers above can be imported without a browser (tests).
  const [{ currentUser }, { call, me }, { toast }, { teamLogo }] = await Promise.all([import('./auth.js'), import('./api-auth.js'), import('./account.js'), import('./teams.js')]);
  if (!currentUser()) {
    box.innerHTML = `<button class="btn primary gm-vote" data-act="signin" data-return="#/game/${esc(g.id)}">Sign in to vote</button>`;
    return;
  }
  let who, mine;
  try {
    who = await me();
    if (!who.player) { box.innerHTML = '<p class="muted">Your email is not linked to a league player yet, so you can\'t vote. Ask the commissioner to link it.</p>'; return; }
    mine = (await call('GET', `/games/${encodeURIComponent(g.id)}/my-vote`)).picks;
  } catch { return; }
  const teamName = (id) => (ctx.teamName ? ctx.teamName(id) : id);
  const groups = starCandidates(data.lineups, data.lines, rosters, [g.awayTeamId, g.homeTeamId])
    .map((t) => ({ ...t, players: t.players.filter((c) => c.id !== who.player.id) })).filter((t) => t.players.length);
  const byId = new Map(groups.flatMap((t) => t.players.map((c) => [c.id, c])));
  const picks = (mine || []).map((id) => (byId.has(id) ? id : ''));
  while (picks.length < 3) picks.push('');
  let open = -1;

  const label = (c) => `${esc(c.name)}${c.goalie ? ' <span class="tag">G</span>' : ''}`;
  const picker = (i) => {
    const c = byId.get(picks[i]);
    const menu = groups.map((t) => `<div class="sp-head">${teamLogo(t.teamId, 'tl-row', g.seasonId)}<span>${esc(teamName(t.teamId))}</span></div>${t.players.map((p) => {
      const taken = picks.includes(p.id) && picks[i] !== p.id;
      return `<button type="button" class="sp-opt${picks[i] === p.id ? ' on' : ''}" data-id="${esc(p.id)}"${taken ? ' disabled' : ''}>${label(p)}</button>`;
    }).join('')}`).join('');
    return `<div class="gm-pick"><span class="gm-pick-l">${STARS[2 - i]}<small>${['1st', '2nd', '3rd'][i]} star</small></span>
      <div class="sp${open === i ? ' open' : ''}"><button type="button" class="sp-btn" data-i="${i}" aria-expanded="${open === i}">${c ? label(c) : '<span class="muted">Choose a player</span>'}<span class="sp-caret">&#9662;</span></button>
      <div class="sp-menu" role="listbox">${menu}</div></div></div>`;
  };
  const draw = () => {
    box.innerHTML = `<form class="gm-ballot"><p class="gm-ballot-h"><b>${mine ? 'Change your vote' : 'Pick your three stars'}</b></p>
      ${[0, 1, 2].map(picker).join('')}
      <p><button class="btn primary gm-vote" type="submit">${mine ? 'Update vote' : 'Submit vote'}</button></p></form>`;
    box.querySelectorAll('.sp-btn').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); const i = Number(b.dataset.i); open = open === i ? -1 : i; draw(); }));
    box.querySelectorAll('.sp.open .sp-opt').forEach((o) => o.addEventListener('click', (e) => { e.stopPropagation(); picks[open] = o.dataset.id; open = -1; draw(); }));
    box.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (picks.some((p) => !p)) return toast('Pick all three stars', true);
      try {
        await call('POST', `/games/${encodeURIComponent(g.id)}/vote`, { picks });
        toast('Vote saved');
        rerender();
      } catch (err) { toast(err.message, true); }
    });
    box.querySelector('.sp.open .sp-opt.on, .sp.open')?.scrollIntoView?.({ block: 'nearest' });
  };
  const show = () => { box.innerHTML = `<button class="btn primary gm-vote" type="button">${mine ? 'Change your vote' : 'Vote for the three stars'}</button>`; box.querySelector('button').addEventListener('click', draw); };
  document.addEventListener('click', () => { if (open !== -1 && document.body.contains(box)) { open = -1; draw(); } });
  show();
}

let liveTimer;

// Phone team switcher: which team's column is showing (kept across live refreshes).
let gmSide = 'away', gmSideGame = null;
const sideOf = (g, id) => (id === g.awayTeamId ? 'away' : 'home');
function tabsHtml(g, tn, esc) {
  const b = (side, id) => `<button type="button" class="gm-tab${gmSide === side ? ' on' : ''}" data-side="${side}" aria-pressed="${gmSide === side}">${esc(tn(id))}</button>`;
  return `<div class="gm-tabs" role="group" aria-label="Show team">${b('away', g.awayTeamId)}${b('home', g.homeTeamId)}</div>`;
}
function wireTabs(app) {
  const root = app.querySelector('.gm-sw');
  if (!root) return;
  root.dataset.side = gmSide;
  app.querySelectorAll('.gm-tab').forEach((btn) => btn.addEventListener('click', () => {
    gmSide = btn.dataset.side;
    root.dataset.side = gmSide;
    app.querySelectorAll('.gm-tab').forEach((x) => { const on = x.dataset.side === gmSide; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  }));
}

export async function pageGame(ctx, gameId) {
  clearTimeout(liveTimer);
  const { app, api, esc, clock, longDate, shortDate, signed, streak, n2 } = ctx;
  const data = await ctx.fresh(`/games/${encodeURIComponent(gameId)}`);
  const g = data.game;
  const [standingsData, { games }, playersData, seasons, rosterData] = await Promise.all([
    api(`/seasons/${g.seasonId}/standings`),
    api(`/seasons/${g.seasonId}/games`),
    api(`/seasons/${g.seasonId}/players?gameType=REGULAR`),
    ctx.seasonsData(),
    api(`/seasons/${g.seasonId}/rosters`).catch(() => ({ rosters: [] })),
  ]);
  const season = seasons.find((s) => s.id === g.seasonId);
  const names = Object.fromEntries(standingsData.teams.map((t) => [t.id, t.name]));
  const tn = (id) => names[id] || id;
  // Jersey numbers (from the roster) for the placeholder player badge; swap for photos later.
  const jerseyOf = {};
  for (const r of rosterData.rosters || []) if (r.jersey) jerseyOf[`${r.teamId}|${r.playerId}`] = r.jersey;
  const badge = (teamId, playerId, name) => playerAvatar({ playerId, name, jersey: jerseyOf[`${teamId}|${playerId}`], teamId, seasonId: g.seasonId }, esc);
  if (gmSideGame !== gameId) { gmSideGame = gameId; gmSide = 'away'; }
  const rows = standingsData.standings;
  const rankOf = Object.fromEntries(rows.map((r, i) => [r.teamId, { rank: i + 1, ...r }]));
  const final = g.status === 'FINAL';
  const live = g.status === 'LIVE';
  const sel = `#/schedule/${esc(g.seasonId)}${g.type === 'PLAYOFF' ? '/playoffs' : ''}`;
  const teamLink = (id) => `<a href="#/team/${esc(g.seasonId)}/${esc(id)}">${esc(tn(id))}</a>`;

  const when = [longDate(g.date), g.time ? clock(g.time) : '', g.rink ? `${g.rink} rink` : ''].filter(Boolean).join(' · ');
  const label = `${g.type === 'PLAYOFF' ? 'Playoffs' : 'Regular season'}${g.week ? ` · ${g.week}` : ''}`;

  const hs = final ? (g.homeScore ?? data.score.home) : data.score.home;
  const as = final ? (g.awayScore ?? data.score.away) : data.score.away;
  const head = (id, score, win) => {
    const r = rankOf[id];
    return `<div class="gm-team${win ? ' win' : ''}"><div class="gm-name">${teamLogo(id, 'tl-board', g.seasonId, 'jersey')}${teamLink(id)}</div>
      <div class="gm-rec">${r ? `${r.w + r.otw}-${r.l + r.otl} · ${ordinal(r.rank)} place · ${r.points} pts` : ''}</div>
      ${final || live ? `<div class="gm-score">${score ?? 0}</div>` : ''}</div>`;
  };
  const today = new Date().toLocaleDateString('en-CA');
  const status = final ? resultWord(g) : live ? 'Live now' : g.date < today ? 'Score pending' : 'Upcoming';
  const scoreboard = `<section class="gm-board">
    <div class="gm-meta"><span class="gm-status${live ? ' live' : ''}">${esc(status)}</span><span>${esc(label)}</span></div>
    <div class="gm-teams">${head(g.awayTeamId, as, final && g.winnerTeamId === g.awayTeamId)}<div class="gm-at">${final || live ? '' : 'at'}</div>${head(g.homeTeamId, hs, final && g.winnerTeamId === g.homeTeamId)}</div>
    <div class="gm-when">${esc(when)}</div></section>`;

  const nav = `<p class="gm-back"><a href="${sel}">&larr; Schedule &amp; results</a></p>`;

  // ------------------------------------------------------------------ box score
  if (final || live) {
    const lines = final ? (data.lines || []) : liveLines(data.lineups || [], data.plays || []);
    if (live) {
      // Refresh every few seconds while this game's page is open.
      const hash = location.hash;
      liveTimer = setTimeout(() => { if (location.hash === hash) pageGame(ctx, gameId).catch(() => {}); }, 6000);
    }
    const pairs = [g.awayTeamId, g.homeTeamId];
    const sub = (l) => (l.isSub ? ' <span class="tag">Sub</span>' : '');
    const who = (id, name) => (id ? `<a href="#/player/${esc(id)}">${esc(name)}</a>` : '');
    const nameOf = Object.fromEntries([...(data.lineups || []), ...lines].map((l) => [l.playerId, l.displayName]));

    // Scoring summary from the play log, when this game has one.
    const goals = (data.plays || []).filter((p) => p.type === 'GOAL');
    let running = { [g.awayTeamId]: 0, [g.homeTeamId]: 0 };
    const sorted = [...goals].sort((a, b) => (a.period || 0) - (b.period || 0) || (b.time || '').localeCompare(a.time || '') || a.enteredAt.localeCompare(b.enteredAt));
    const summary = sorted.map((p) => {
      running[p.teamId] = (running[p.teamId] || 0) + 1;
      const ast = [p.assistId, p.assist2Id].filter(Boolean).map((id) => who(id, nameOf[id] || id)).join(', ');
      const when2 = [periodLabel(p.period), p.time].filter(Boolean).join(' ');
      return `<tr><td class="l dim">${esc(when2)}</td><td class="l">${esc(tn(p.teamId))}</td><td class="l"><b>${who(p.scorerId, nameOf[p.scorerId] || p.scorerId)}</b>${p.emptyNet ? ' <span class="tag">EN</span>' : ''}${ast ? `<div class="muted">Assists: ${ast}</div>` : ''}</td><td>${running[g.awayTeamId]}-${running[g.homeTeamId]}</td></tr>`;
    });

    const sections = pairs.map((id) => {
      const { skaters, goalies } = boxLines(lines, id);
      if (!skaters.length && !goalies.length) return '';
      const sk = skaters.map((l) => `<tr><td class="l">${who(l.playerId, l.displayName)}${sub(l)}</td><td>${l.goals}</td><td>${l.assists + l.assists2}</td><td><b>${l.goals + l.assists + l.assists2}</b></td><td>${l.pim}</td></tr>`).join('');
      const gk = goalies.map((l) => `<tr><td class="l">${who(l.playerId, l.displayName)}${sub(l)}</td><td>${final ? (l.w ? 'W' : l.l ? 'L' : '–') : ''}</td><td>${l.ga}</td><td>${l.enga || ''}</td><td>${l.so ? 'SO' : ''}</td></tr>`).join('');
      return `<div class="gm-col side-${sideOf(g, id)}"><h2>${teamLink(id)}</h2>
        ${skaters.length ? `<div class="card"><table><thead><tr><th class="l">Skater</th><th title="Goals">G</th><th title="Assists">A</th><th title="Points">PTS</th><th title="Penalty minutes">PIM</th></tr></thead><tbody>${sk}</tbody></table></div>` : ''}
        ${goalies.length ? `<div class="card"><table><thead><tr><th class="l">Goalie</th><th title="Decision">Dec</th><th title="Goals against">GA</th><th title="Empty-net goals against">ENGA</th><th></th></tr></thead><tbody>${gk}</tbody></table></div>` : ''}</div>`;
    }).join('');

    const starsHtml = final ? await starsSection(ctx, g) : '';
    const note = live ? '<p class="gm-live">Live. This page updates by itself every few seconds.</p>' : g.result === 'SO' ? '<p class="muted">Decided in a shootout. The shootout goal is not counted in the box score.</p>'
      : g.result === 'FORFEIT' ? '<p class="muted">This game was a forfeit.</p>' : '';
    app.innerHTML = `${nav}${scoreboard}${note}
      ${starsHtml}
      ${summary.length ? `<h2>Scoring</h2><div class="card"><table><thead><tr><th class="l">When</th><th class="l">Team</th><th class="l">Goal</th><th>Score</th></tr></thead><tbody>${summary.join('')}</tbody></table></div>` : ''}
      ${sections ? `<h2>Box score</h2><div class="gm-sw">${tabsHtml(g, tn, esc)}<div class="gm-cols">${sections}</div></div><p class="muted">G goals, A assists (including second assists), PTS points, PIM penalty minutes. Goalie GA excludes empty-net goals.</p>` : (live ? '<p class="muted">Lineups have not been entered yet.</p>' : '<p class="muted pad">A detailed box score was not recorded for this game. The final score is above.</p>')}`;
    wireTabs(app);
    if (final) wireBallot({ ...ctx, teamName: tn }, g, data, rosterData.rosters || [], () => pageGame(ctx, gameId).catch(() => {}));
    return;
  }

  // ------------------------------------------------------------------ preview
  const finals = games.filter((x) => x.status === 'FINAL' && x.date < g.date);
  const h2h = finals.filter((x) => [x.homeTeamId, x.awayTeamId].sort().join() === [g.homeTeamId, g.awayTeamId].sort().join());
  const recent = (id) => finals.filter((x) => x.homeTeamId === id || x.awayTeamId === id).slice(-5).reverse();
  const outcome = (x, id) => {
    const won = x.winnerTeamId === id;
    const mine = x.homeTeamId === id ? x.homeScore : x.awayScore;
    const theirs = x.homeTeamId === id ? x.awayScore : x.homeScore;
    const opp = x.homeTeamId === id ? x.awayTeamId : x.homeTeamId;
    return `<a class="gm-form" href="#/game/${esc(x.id)}"><span class="tag ${won ? 'good' : 'bad'}">${won ? 'W' : 'L'}${x.result === 'OT' || x.result === 'SO' ? ` ${x.result}` : ''}</span> ${esc(shortDate(x.date))} ${x.homeTeamId === id ? 'vs' : '@'} ${esc(tn(opp))} <b>${mine ?? ''}-${theirs ?? ''}</b></a>`;
  };

  // Compare the two teams side by side.
  const gp = (r) => r.gp || 0;
  const per = (r, k) => (gp(r) ? n2(r[k] / gp(r)) : '–');
  const a = rankOf[g.awayTeamId], h = rankOf[g.homeTeamId];
  const compare = a && h ? `<div class="card"><table class="gm-cmp"><tbody>
    ${[['Place', ordinal(a.rank), ordinal(h.rank)], ['Record (W-L-OTW-OTL)', `${a.w}-${a.l}-${a.otw}-${a.otl}`, `${h.w}-${h.l}-${h.otw}-${h.otl}`], ['Points', a.points, h.points],
      ['Goals for per game', per(a, 'gf'), per(h, 'gf')], ['Goals against per game', per(a, 'ga'), per(h, 'ga')], ['Goal differential', signed(a.gd), signed(h.gd)], ['Streak', streak(a.streak), streak(h.streak)]]
      .map(([k, x, y]) => `<tr><td>${x}</td><th>${esc(k)}</th><td>${y}</td></tr>`).join('')}</tbody></table></div>` : '';

  const all = playersData.players.filter((p) => p.rostered && (p.rostered.gp || p.rostered.points || p.rostered.gs));
  const watch = (id) => {
    const mine = all.filter((p) => p.teamId === id);
    const top = mine.filter((p) => !p.isGoalie && p.rostered.points > 0).sort((x, y) => y.rostered.points - x.rostered.points || y.rostered.goals - x.rostered.goals).slice(0, 3);
    const gk = mine.filter((p) => p.isGoalie && p.rostered.gs > 0).sort((x, y) => y.rostered.gs - x.rostered.gs)[0];
    const li = top.map((p) => `<li>${badge(id, p.playerId, p.displayName)}<span class="pl-t"><a href="#/player/${esc(p.playerId)}">${esc(p.displayName)}</a> <span class="muted">${p.rostered.goals} G, ${p.rostered.assists} A, ${p.rostered.points} P</span></span></li>`);
    if (gk) li.push(`<li>${badge(id, gk.playerId, gk.displayName)}<span class="pl-t"><a href="#/player/${esc(gk.playerId)}">${esc(gk.displayName)}</a> <span class="muted">in goal · ${n2(gk.rostered.gaa)} GAA, ${gk.rostered.w}-${gk.rostered.l}</span></span></li>`);
    return li.length ? `<ul class="gm-list">${li.join('')}</ul>` : '<p class="muted">No stats yet this season.</p>';
  };

  const formCol = (id) => `<div class="gm-col side-${sideOf(g, id)}"><h3>${teamLink(id)}</h3>${recent(id).map((x) => outcome(x, id)).join('') || '<p class="muted">No games played yet.</p>'}</div>`;
  const stake = g.type === 'PLAYOFF' ? 'A playoff game.' : '';
  const view = (id) => { const r = rankOf[id]; return { id, name: tn(id), rank: r ? r.rank : 99, points: r ? r.points : 0, streak: r ? r.streak || 0 : 0 }; };
  const notes = matchupNotes(view(g.awayTeamId), view(g.homeTeamId), { playoffTeams: season ? season.playoffTeams : 0, inSeason: rows.some((r) => r.gamesRemaining > 0), meeting: lastMeeting(games, g.awayTeamId, g.homeTeamId, g.date) });
  const watch4 = notes.length ? `<h2>What to watch</h2><div class="card gm-pad">${notes.map((n) => `<div class="gm-note"><b>${esc(n.tag)}.</b> ${esc(n.text)}</div>`).join('')}</div>` : '';
  app.innerHTML = `${nav}${scoreboard}
    ${stake ? `<p class="muted">${esc(stake)}</p>` : ''}
    ${watch4}
    <h2>Matchup</h2>${compare}
    <h2>Players to watch</h2>
    <div class="gm-sw">${tabsHtml(g, tn, esc)}<div class="gm-cols"><div class="gm-col side-away"><h3>${teamLink(g.awayTeamId)}</h3>${watch(g.awayTeamId)}</div><div class="gm-col side-home"><h3>${teamLink(g.homeTeamId)}</h3>${watch(g.homeTeamId)}</div></div>
    <h2>Last 5</h2><div class="gm-cols">${formCol(g.awayTeamId)}${formCol(g.homeTeamId)}</div></div>
    <h2>Earlier this season</h2>${h2h.length ? `<div class="card gm-pad">${h2h.map((x) => `<a class="gm-form" href="#/game/${esc(x.id)}">${esc(shortDate(x.date))}: ${esc(tn(x.awayTeamId))} ${x.awayScore ?? ''}, ${esc(tn(x.homeTeamId))} ${x.homeScore ?? ''}${x.result === 'OT' ? ' (OT)' : x.result === 'SO' ? ' (SO)' : ''}</a>`).join('')}</div>` : '<p class="muted">These teams have not played each other yet this season.</p>'}`;
  wireTabs(app);
}
