// What makes a game worth watching, worked out from the standings. Plain JavaScript, no build step.

const ordinal = (n) => {
  const v = n % 100;
  return `${n}${[, 'st', 'nd', 'rd'][(v - 20) % 10] || [, 'st', 'nd', 'rd'][v] || 'th'}`;
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * Notes for one matchup, most interesting first. Each is { tag, text }.
 *  - a: the away team and b: the home team, each { id, name, rank, points, streak }
 *  - meeting: their last game against each other, from lastMeeting()
 *    (streak: positive = wins in a row, negative = losses in a row)
 *  - playoffTeams: how many teams make the playoffs; inSeason: false once the regular season is over
 */
/** The most recent finished game between two teams before `beforeDate`, as { date, winner, loser, ws, ls, result }, or null. */
export function lastMeeting(games, idA, idB, beforeDate) {
  const both = games.filter((x) => x.status === 'FINAL' && x.homeScore !== undefined && x.awayScore !== undefined && x.result !== 'FORFEIT' && x.date < beforeDate
    && ((x.homeTeamId === idA && x.awayTeamId === idB) || (x.homeTeamId === idB && x.awayTeamId === idA)));
  if (!both.length) return null;
  const x = both.reduce((m, y) => (y.date > m.date || (y.date === m.date && (y.time || '') > (m.time || '')) ? y : m));
  const homeWon = x.homeScore > x.awayScore;
  return { date: x.date, winner: homeWon ? x.homeTeamId : x.awayTeamId, loser: homeWon ? x.awayTeamId : x.homeTeamId, ws: Math.max(x.homeScore, x.awayScore), ls: Math.min(x.homeScore, x.awayScore), result: x.result };
}

export function matchupNotes(a, b, { playoffTeams = 0, inSeason = true, meeting = null } = {}) {
  const out = [];
  const [hi, lo] = a.rank < b.rank ? [a, b] : [b, a];

  if (inSeason && hi.rank === 1 && lo.rank === 2) {
    out.push({ tag: 'Top of the table', text: `${hi.name} (1st) meet ${lo.name} (2nd) with first place on the line.` });
  }
  if (inSeason && playoffTeams && hi.rank === playoffTeams && lo.rank === playoffTeams + 1) {
    out.push({ tag: 'Playoff line', text: `${hi.name} (${ordinal(hi.rank)}) and ${lo.name} (${ordinal(lo.rank)}) sit on either side of the playoff cut.` });
  }

  const run = (t) => (t.streak > 0 ? `won ${t.streak} straight` : `lost ${-t.streak} straight`);
  const hot = (t) => Math.abs(t.streak) >= 2;
  if (hot(a) && hot(b)) {
    if (a.streak > 0 && b.streak > 0) out.push({ tag: 'Streaks', text: `Both teams are on winning streaks: ${a.name} have ${run(a)}, ${b.name} have ${run(b)}.` });
    else if (a.streak < 0 && b.streak < 0) out.push({ tag: 'Streaks', text: `Both teams are in a slump: ${a.name} have ${run(a)}, ${b.name} have ${run(b)}.` });
    else {
      const [w, l] = a.streak > 0 ? [a, b] : [b, a];
      out.push({ tag: 'Streaks', text: `A winning streak meets a losing one: ${w.name} have ${run(w)}, ${l.name} have ${run(l)}.` });
    }
  } else {
    for (const t of [a, b]) {
      if (Math.abs(t.streak) >= 4) out.push({ tag: 'Streak', text: `${t.name} have ${run(t)}.` });
    }
  }

  // A win that would move the lower team past the higher one. A regulation win is worth 3 points,
  // an overtime or shootout win 2, so the gap decides how much it takes.
  const gap = hi.points - lo.points;
  if (inSeason && gap <= 3 && !out.some((n) => n.tag === 'Top of the table' || n.tag === 'Playoff line')) {
    const them = `${hi.name} (${ordinal(hi.rank)})`;
    let text;
    if (gap <= 0) text = `${lo.name} (${ordinal(lo.rank)}) are level on points with ${them}. A win moves them ahead.`;
    else if (gap === 1) text = `${lo.name} (${ordinal(lo.rank)}) trail ${them} by a point. Any win moves them ahead.`;
    else if (gap === 2) text = `${lo.name} (${ordinal(lo.rank)}) trail ${them} by ${plural(gap, 'point')}. A win in regulation moves them ahead.`;
    else text = `${lo.name} (${ordinal(lo.rank)}) trail ${them} by ${plural(gap, 'point')}. A win in regulation pulls them level on points.`;
    out.push({ tag: 'Move up', text });
  }

  // How their last meeting went: overtime or shootout, high scoring, or a blowout.
  const m = meeting;
  if (m) {
    const diff = m.ws - m.ls;
    const total = m.ws + m.ls;
    const loud = total >= 10;
    const verb = m.result === 'OT' ? 'in overtime' : m.result === 'SO' ? 'in a shootout' : diff >= 5 ? `by ${diff}` : '';
    if (verb || loud) {
      const goals = `${/^(8|11|18)/.test(String(total)) ? 'an' : 'a'} ${total}-goal game`;
      const nameOf = (id) => (id === a.id ? a.name : b.name);
      out.push({ tag: 'Last meeting', text: `${nameOf(m.winner)} beat ${nameOf(m.loser)} ${m.ws}-${m.ls}${verb ? ` ${verb}` : ''}${loud ? `, ${goals}` : ''}, last time they met.` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Playoff series

/** "Semifinals: 1 v 4" and "Semifinals Game 2" both belong to the round "Semifinals". */
export function roundName(week) {
  return String(week || 'Playoffs').split(':')[0].replace(/[\s,\-–]*game\s*\d+\s*$/i, '').trim() || 'Playoffs';
}

/** Where the finals stream. */
export const TWITCH_URL = 'https://www.twitch.tv/mnlhl';

/** True for the championship round ("Finals"), not the semifinals. */
export const isFinalsRound = (round) => /final/i.test(round) && !/semi|quarter/i.test(round);

/** Semifinals are best of 3. Wildcard games and the finals are a single game. */
export function bestOfFor(round, gamesInSeries = 1) {
  if (/semi/i.test(round) || gamesInSeries >= 3) return 3;
  return 1;
}

const startKey = (g) => `${g.date}${g.time || ''}`;
const samePair = (g, a, b) => (g.homeTeamId === a && g.awayTeamId === b) || (g.homeTeamId === b && g.awayTeamId === a);

/**
 * Where a playoff game sits in its series. Returns null for a game that is not a playoff game, otherwise
 * { round, bestOf, gameNumber, wins: { [teamId]: n }, leaderId, over, winnerId, text, status }
 * `wins` counts the series' finished games (a game with a winnerTeamId, or else a higher score).
 * `text` is the headline ("Best of 3 · Game 2"), `status` the lead ("Tigers lead 1-0", "Series tied 1-1", "Winner takes all").
 */
export function seriesInfo(game, games, names = {}) {
  if (!game || game.type !== 'PLAYOFF' || !game.homeTeamId || !game.awayTeamId) return null;
  const round = roundName(game.week);
  const a = game.awayTeamId;
  const b = game.homeTeamId;
  const mine = games
    .filter((g) => g.type === 'PLAYOFF' && g.seasonId === game.seasonId && roundName(g.week) === round && samePair(g, a, b))
    .sort((x, y) => (startKey(x) < startKey(y) ? -1 : startKey(x) > startKey(y) ? 1 : 0));
  const bestOf = bestOfFor(round, mine.length);
  const need = Math.ceil(bestOf / 2);
  const winnerOf = (g) => {
    if (g.status !== 'FINAL') return null;
    if (g.winnerTeamId) return g.winnerTeamId;
    if (g.homeScore === undefined || g.awayScore === undefined || g.homeScore === g.awayScore) return null;
    return g.homeScore > g.awayScore ? g.homeTeamId : g.awayTeamId;
  };
  const wins = { [a]: 0, [b]: 0 };
  // The series so far is every finished game before this one (or all of them, when this game is finished).
  for (const g of mine) {
    if (g.id === game.id) continue;
    if (startKey(g) > startKey(game)) continue;
    const w = winnerOf(g);
    if (w in wins) wins[w] += 1;
  }
  const own = winnerOf(game);
  if (own in wins) wins[own] += 1;
  const before = mine.filter((g) => g.id !== game.id && startKey(g) < startKey(game)).length;
  const gameNumber = before + 1;
  const nm = (id) => names[id] || id;
  const hi = wins[a] === wins[b] ? null : wins[a] > wins[b] ? a : b;
  const lo = hi === null ? null : hi === a ? b : a;
  const over = Math.max(wins[a], wins[b]) >= need;
  let status;
  if (bestOf === 1) status = 'Winner takes all';
  else if (over) status = `${nm(hi)} win the series ${wins[hi]}-${wins[lo]}`;
  else if (hi === null) status = wins[a] === 0 ? 'Series tied 0-0' : `Series tied ${wins[a]}-${wins[b]}`;
  else status = `${nm(hi)} lead ${wins[hi]}-${wins[lo]}`;
  if (bestOf > 1 && !over && wins[a] === need - 1 && wins[b] === need - 1) status += ' · Winner takes all';
  else if (bestOf > 1 && !over && hi !== null && wins[hi] === need - 1 && winnerOf(game) === null) status += ` · ${nm(hi)} can clinch`;
  return { round, isFinals: isFinalsRound(round), bestOf, gameNumber, wins, leaderId: hi, over, winnerId: over ? hi : null, text: bestOf === 1 ? `${round} · Single game` : `${round} · Best of ${bestOf} · Game ${Math.min(gameNumber, bestOf)}`, status };
}

const STAT_WORDS = { goals: 'goals', assists: 'assists', points: 'points', gp: 'games played', w: 'wins', so: 'shutouts' };

/** One line for a milestone from /games/:id/milestones, e.g. "2 goals away from 100 career goals". */
export function milestoneText(m) {
  const one = m.needed === 1;
  const word = m.stat === 'gp' ? (one ? 'game' : 'games') : STAT_WORDS[m.stat].replace(/s$/, one ? '' : 's');
  const goal = m.stat === 'gp' ? `${m.target} career games` : `${m.target} career ${STAT_WORDS[m.stat]}`;
  const have = m.stat === 'gp' ? `${m.current} games so far` : `${m.current} so far`;
  return { need: `${m.needed} ${word} from ${goal}`, have };
}
