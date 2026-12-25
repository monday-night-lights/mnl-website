// Record book: single-game, season and career records, franchise honours and team rivalries.
// Plain JavaScript, no build step. Data comes from GET /records (see src/engine/records.ts).
// URL: #/records/fall/<game|season|career|teams|rivalries>[/playoffs][/subs]. Only Fall counts toward records.

const TABS = [
  ['game', 'Single game'],
  ['season', 'Season'],
  ['career', 'Career'],
  ['teams', 'Teams'],
  ['rivalries', 'Rivalries'],
];

const fmt = {
  int: (v) => String(v),
  two: (v) => v.toFixed(2),
  pct: (v) => `${(v * 100).toFixed(1)}%`,
};

export const joinNames = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0] || '');

export function pageRecordsHash({ scope = 'fall', tab = 'game', playoffs = false, subs = false } = {}) {
  return `#/records/${scope}/${tab}${playoffs ? '/playoffs' : ''}${subs ? '/subs' : ''}`;
}

export async function pageRecords(ctx, a, b, c, d) {
  const { app, api, esc, shortDate } = ctx;
  const scope = 'fall';
  const tab = TABS.some(([k]) => k === b) ? b : 'game';
  const flags = [c, d];
  const playoffs = flags.includes('playoffs');
  const subs = flags.includes('subs');
  const book = (await api('/records'))[scope];
  const cov = book.coverage;

  const go = (o) => pageRecordsHash({ scope, tab, playoffs, subs, ...o });
  const seg = (label, items) => `<div class="seg" role="group" aria-label="${esc(label)}">${items.map(([text, hash, on]) => `<button type="button" data-go="${esc(hash)}" class="${on ? 'on' : ''}" aria-pressed="${on}">${esc(text)}</button>`).join('')}</div>`;
  const controls = [
    ['game', 'career'].includes(tab) ? seg('Games', [['Regular season', go({ playoffs: false }), !playoffs], ['Playoffs', go({ playoffs: true }), playoffs]]) : '',
    ['game', 'season', 'career'].includes(tab) ? seg('Players', [['Players', go({ subs: false }), !subs], ['Subs', go({ subs: true }), subs]]) : '',
  ].join('');
  const chips = `<div class="sx-chips" role="group" aria-label="Record type">${TABS.map(([k, t]) => `<button type="button" data-go="${esc(go({ tab: k }))}" class="${k === tab ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>`;

  const nameCell = (e) => {
    if (e.playerId) return `<a href="#/player/${esc(e.playerId)}">${esc(e.name)}</a>`;
    if (e.teamId) return `<a href="#/team/${esc(e.seasonId ? `${e.seasonId}/${e.teamId}` : e.teamId)}">${esc(e.name)}</a>`;
    return esc(e.name);
  };
  const when = (e) => {
    const text = e.date ? shortDate(e.date) : e.seasonName || '';
    const label = e.gameId && e.date ? `<a href="#/game/${esc(e.gameId)}">${esc(text)}</a>` : esc(text);
    return `${label}${e.date && e.seasonName ? `<small class="muted"> ${esc(e.seasonName)}</small>` : ''}`;
  };
  const card = (title, list, f = fmt.int, note = '') =>
    list && list.length
      ? `<div class="card rb-card"><h3>${esc(title)}</h3>${note ? `<p class="muted rb-note">${esc(note)}</p>` : ''}<table><tbody>${list
          .map((e, i) => `<tr><td class="rank">${i && list[i - 1].rank === e.rank ? '' : e.rank}</td><td class="l who">${nameCell(e)}${e.detail ? `<small class="muted"> ${esc(e.detail)}</small>` : ''}</td><td><b>${f(e.value)}</b></td><td class="muted">${when(e)}</td></tr>`)
          .join('')}</tbody></table></div>`
      : '';
  const grid = (cards) => `<div class="grid rb-grid">${cards.join('')}</div>`;

  const min = cov.minimums;
  let body = '';
  if (tab === 'game') {
    const g = (playoffs ? book.singleGame.playoffs : book.singleGame.regular);
    const p = subs ? g.subs : g.players;
    body = grid([card('Most goals in a game', p.goals), card('Most assists in a game', p.assists), card('Most points in a game', p.points), card('Most penalty minutes in a game', p.pim)]);
    if (!subs && !playoffs) body += `<h2 class="rb-h">Streaks and hat tricks</h2>` + grid([card('Longest goal streak', book.scoring.goalStreak, fmt.int, 'Games played in a row with a goal.'), card('Longest point streak', book.scoring.pointStreak, fmt.int, 'Games played in a row with a point.'), card('Most career hat tricks', book.scoring.careerHatTricks), card('Most hat tricks by a team in a game', book.scoring.teamHatTricks)]);
    if (!subs) body += `<h2 class="rb-h">Teams</h2>` + grid([card('Most goals by a team', g.teams.mostGoals), card('Biggest win', g.teams.biggestWin, fmt.int), card('Highest scoring game', g.teams.highestScoring)]);
  } else if (tab === 'season') {
    const s = subs ? book.season.subs : book.season.players;
    body = grid([
      card('Most goals in a season', s.goals),
      card('Most assists in a season', s.assists),
      card('Most points in a season', s.points),
      card('Most points per game', s.pointsPerGame, fmt.two, `At least ${Math.round(min.seasonPpgShare * 100)}% of the team's games. Seasons with a game log only.`),
      card('Most penalty minutes in a season', s.pim),
      card('Most goalie wins in a season', s.goalieWins),
      card('Most shutouts in a season', s.goalieShutouts),
      card('Lowest goals against average', s.goalieGaa, fmt.two, `At least ${Math.round(min.seasonGoalieShare * 100)}% of the team's games started.`),
    ]);
  } else if (tab === 'career') {
    const cr = (playoffs ? book.career.playoffs : book.career.regular);
    const c2 = subs ? cr.subs : cr.players;
    body = grid([
      card('Career goals', c2.goals),
      card('Career assists', c2.assists),
      card('Career points', c2.points),
      card('Career points per game', c2.pointsPerGame, fmt.two, `At least ${min.ppgGp} games played.`),
      card('Career games played', c2.gamesPlayed),
      card('Career penalty minutes', c2.pim),
      card('Career goalie wins', c2.goalieWins),
      card('Career shutouts', c2.goalieShutouts),
      card('Career goals against average', c2.goalieGaa, fmt.two, `At least ${min.goalieGs} games started.`),
    ]);
    if (playoffs) body = `<p class="muted">Playoff games played were not tracked in the old seasons, so there is no playoff games played record.</p>${body}`;
  } else if (tab === 'teams') {
    const t = book.season.teams;
    body = grid([
      card('Best points percentage', t.pointsPct, fmt.pct),
      card('Most wins in a season', t.wins),
      card('Most goals scored in a season', t.goalsFor),
      card('Fewest goals against in a season', t.goalsAgainst),
      card('Best goal differential', t.goalDifferential),
      card('Worst points percentage', t.worstPointsPct, fmt.pct),
      card('Longest win streak', book.season.streaks.winStreak),
      card('Longest losing streak', book.season.streaks.loseStreak, fmt.int, 'Overtime and shootout losses count as losses.'),
    ]);
    const f = book.franchises;
    body += `<h2 class="rb-h">Champions by year</h2><div class="card rb-card"><table><thead><tr><th class="l">Season</th><th class="l">Stanley Keg</th><th class="l">President's Trophy</th></tr></thead><tbody>${book.winners.map((w) => `<tr><td class="l">${esc(w.seasonName)}</td><td class="l">${w.champion ? `\u{1F3C6} <a href="#/team/${esc(w.champion.teamId)}">${esc(w.champion.name)}</a>` : '<span class="muted">\u2013</span>'}</td><td class="l">${w.firstPlace ? `<a href="#/team/${esc(w.firstPlace.teamId)}">${esc(w.firstPlace.name)}</a>` : '<span class="muted">\u2013</span>'}</td></tr>`).join('')}</tbody></table></div><h2 class="rb-h">Franchises, all time</h2>` + grid([card('Most championships', f.titles), card('Most finals appearances', f.finals), card('Most first place regular seasons', f.presidents), card('Most regular season wins', f.wins)]);
  } else {
    const r = book.rivalries;
    const rivalCard = (title, list, line) =>
      list.length
        ? `<div class="card rb-card"><h3>${esc(title)}</h3><table><tbody>${list.map((x) => `<tr><td class="l who"><a href="#/team/${esc(x.teamA)}">${esc(x.nameA)}</a> <span class="muted">vs</span> <a href="#/team/${esc(x.teamB)}">${esc(x.nameB)}</a><small class="muted"> ${esc(x.first === x.last ? x.first : `${x.first}\u2013${x.last}`)}</small></td><td class="muted">${line(x)}</td></tr>`).join('')}</tbody></table></div>`
        : '';
    const rec = (x) => `${x.winsA}-${x.winsB}`;
    const avg = (x) => `${((x.goalsA + x.goalsB) / x.scored).toFixed(1)} goals a game`;
    body = grid([
      rivalCard('Most meetings', r.mostPlayed, (x) => `${rec(x)} in ${x.gp}`),
      rivalCard('Closest rivalries', r.closest, (x) => `${rec(x)} in ${x.gp}`),
      rivalCard('Most lopsided', r.mostLopsided, (x) => `${rec(x)} in ${x.gp}`),
      rivalCard('Most overtimes', r.mostOvertime, (x) => `${x.extra} of ${x.gp} went extra`),
      rivalCard('Highest scoring', r.highestScoring, avg),
      rivalCard('Most playoff meetings', r.playoff, (x) => `${x.playoffWinsA}-${x.playoffWinsB} in ${x.playoffGp}`),
    ]);
    body = `<p class="muted">The first number is the first team's wins. Closest, most lopsided, overtimes and scoring need at least ${r.minGames} meetings.</p>${body}`;
  }

  const notes = [];
  if (tab === 'game' && cov.totalsOnly.length) notes.push(`Single-game player records start with ${cov.gameLog[0] || 'the first season with a game log'}. ${joinNames(cov.totalsOnly)} only kept season totals, so no single game from them can set a player record (team scores are still counted).`);
  if (tab === 'season' || tab === 'career') notes.push(`${joinNames(cov.totalsOnly)} only kept season totals. They count toward season and career counting stats, but not per-game rates. Games played there are taken as every team game for players on a roster.`);
  if (['season', 'teams'].includes(tab) && cov.inProgress.length) notes.push(`${joinNames(cov.inProgress)} is still in progress, so its team season records and streaks are left out until it is finished.`);
  notes.push('Fall seasons only. Spring is tracked on its own and does not count toward records.');
  if (subs) notes.push('Subs are ranked among subs only.');

  app.innerHTML = `<h1>Records</h1><div class="bar">${controls}</div>${chips}${body}<p class="muted rb-foot">${notes.map(esc).join(' ')}</p>`;
  app.onclick = (ev) => {
    const btn = ev.target.closest?.('[data-go]');
    if (btn) location.hash = btn.dataset.go;
  };
}
