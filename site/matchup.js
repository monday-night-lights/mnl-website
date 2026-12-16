// What makes a game worth watching, worked out from the standings. Plain JavaScript, no build step.

const ordinal = (n) => {
  const v = n % 100;
  return `${n}${[, 'st', 'nd', 'rd'][(v - 20) % 10] || [, 'st', 'nd', 'rd'][v] || 'th'}`;
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * Notes for one matchup, most interesting first. Each is { tag, text }.
 *  - a: the away team and b: the home team, each { name, rank, points, streak }
 *    (streak: positive = wins in a row, negative = losses in a row)
 *  - playoffTeams: how many teams make the playoffs; inSeason: false once the regular season is over
 */
export function matchupNotes(a, b, { playoffTeams = 0, inSeason = true } = {}) {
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

  const gap = Math.abs(a.points - b.points);
  if (inSeason && gap <= 2 && !out.some((n) => n.tag === 'Top of the table' || n.tag === 'Playoff line')) {
    out.push({ tag: 'Standings', text: `${plural(gap, 'point')} separate ${hi.name} (${ordinal(hi.rank)}) and ${lo.name} (${ordinal(lo.rank)}).` });
  }
  return out;
}
