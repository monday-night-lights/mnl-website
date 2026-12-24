/**
 * Daily fantasy: scoring and pick rules.
 *
 * Each Monday an entrant picks 5 skaters (any position) and 1 goalie from the
 * teams playing that night. Picks score from the night's stat lines. A player
 * only scores for his own team, so sub lines are worth nothing. Over a season
 * a skater can be picked at most twice and a goalie at most three times.
 */
import type { StatLine } from '../model/types.js';

export interface FantasyWeights {
  goal: number;
  assist: number;
  hatTrick: number;
  threeAssists: number;
  pim: number;
  /** Credited to a goalie who played the game (not a forfeit). Keeps a close loss above zero. */
  goalieStart: number;
  goalieWin: number;
  goalAgainst: number;
  shutout: number;
  overtimeLoss: number;
}

/** Skater numbers are the 2023 sheet's (DraftKings-style). Goalies: start bonus, win, OT or shootout loss, shutout and goals against, no saves. Editable per season. */
export const DEFAULT_WEIGHTS: FantasyWeights = {
  goal: 8.5,
  assist: 5,
  hatTrick: 3,
  threeAssists: 3,
  pim: -0.5,
  goalieStart: 9,
  goalieWin: 7,
  goalAgainst: -2,
  shutout: 12.5,
  overtimeLoss: 4,
};

/** Daily fantasy and Pick'Em open with this Fall season; nobody can sign up or pick before it. */
export const FIRST_FANTASY_YEAR = 2027;

export const SKATER_PICKS = 5;
export const SKATER_CAP = 2;
export const GOALIE_CAP = 3;

export function round1(n: number): number {
  return Math.round(n * 10) / 10 + 0; // + 0 turns -0 into 0
}

export function scoreSkaterLine(line: StatLine, w: FantasyWeights = DEFAULT_WEIGHTS): number {
  if (line.isSub) return 0;
  const assists = line.assists + line.assists2;
  let pts = line.goals * w.goal + assists * w.assist + line.pim * w.pim;
  if (line.goals >= 3) pts += w.hatTrick;
  if (assists >= 3) pts += w.threeAssists;
  return round1(pts);
}

export function scoreGoalieLine(line: StatLine, w: FantasyWeights = DEFAULT_WEIGHTS): number {
  if (line.isSub || !line.gp) return 0;
  const forfeit = line.gameResult === 'FORFEIT';
  let pts = line.ga * w.goalAgainst;
  if (line.so) pts += w.shutout;
  if (!forfeit) {
    pts += w.goalieStart;
    if (line.w) pts += w.goalieWin;
    if (line.l && (line.gameResult === 'OT' || line.gameResult === 'SO')) pts += w.overtimeLoss;
  }
  return round1(pts);
}

export interface Picks {
  skaters: string[];
  goalie: string;
}

export interface PickContext {
  /** Players whose teams play on the night. */
  eligible: ReadonlySet<string>;
  goalies: ReadonlySet<string>;
  /** Picks the entrant already used on earlier nights of the season. */
  usedBefore: ReadonlyMap<string, number>;
}

/** Empty list means the picks are legal. */
export function validatePicks(p: Picks, ctx: PickContext): string[] {
  const errors: string[] = [];
  if (p.skaters.length !== SKATER_PICKS) errors.push(`Pick exactly ${SKATER_PICKS} skaters.`);
  const all = [...p.skaters, p.goalie];
  if (new Set(all).size !== all.length) errors.push('Each player can be picked once a night.');
  for (const id of p.skaters) {
    if (ctx.goalies.has(id)) errors.push(`${id} is a goalie.`);
    else if (!ctx.eligible.has(id)) errors.push(`${id} is not playing this week.`);
    else if ((ctx.usedBefore.get(id) ?? 0) >= SKATER_CAP) errors.push(`${id} is already picked ${SKATER_CAP} times.`);
  }
  if (!ctx.goalies.has(p.goalie)) errors.push(`${p.goalie} is not a goalie.`);
  else if (!ctx.eligible.has(p.goalie)) errors.push(`${p.goalie} is not playing this week.`);
  else if ((ctx.usedBefore.get(p.goalie) ?? 0) >= GOALIE_CAP) errors.push(`${p.goalie} is already picked ${GOALIE_CAP} times.`);
  return errors;
}

export interface PickScore {
  playerId: string;
  points: number;
}

export interface NightScore {
  picks: PickScore[];
  total: number;
}

/** Score one entrant's picks for one night from that night's stat lines. */
export function scoreNight(
  p: Picks,
  lines: StatLine[],
  w: FantasyWeights = DEFAULT_WEIGHTS,
): NightScore {
  const byPlayer = new Map<string, StatLine>();
  for (const l of lines) if (!l.isSub) byPlayer.set(l.playerId, l);
  const picks: PickScore[] = [
    ...p.skaters.map((id) => {
      const l = byPlayer.get(id);
      return { playerId: id, points: l ? scoreSkaterLine(l, w) : 0 };
    }),
    (() => {
      const l = byPlayer.get(p.goalie);
      return { playerId: p.goalie, points: l ? scoreGoalieLine(l, w) : 0 };
    })(),
  ];
  return { picks, total: round1(picks.reduce((n, x) => n + x.points, 0)) };
}

export interface FantasyStanding {
  entrantId: string;
  total: number;
  nights: number;
  best: number;
  rank: number;
}

/** Season table from per-night totals; ties share a rank, then sort by best night, then id. */
export function standings(nights: { entrantId: string; total: number }[]): FantasyStanding[] {
  const rows = new Map<string, Omit<FantasyStanding, 'rank'>>();
  for (const n of nights) {
    const r = rows.get(n.entrantId) ?? { entrantId: n.entrantId, total: 0, nights: 0, best: -Infinity };
    r.total = round1(r.total + n.total);
    r.nights++;
    r.best = Math.max(r.best, n.total);
    rows.set(n.entrantId, r);
  }
  const sorted = [...rows.values()].sort(
    (a, b) => b.total - a.total || b.best - a.best || (a.entrantId < b.entrantId ? -1 : 1),
  );
  let rank = 0;
  return sorted.map((r, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.total !== r.total) rank = i + 1;
    return { ...r, rank };
  });
}

/** Picks close at 9pm Eastern on the game night. Returns the UTC instant (handles daylight time). */
export function pickDeadline(date: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, 21);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((x) => x.type === t)!.value);
  const asLocal = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  // asLocal - guess is the (negative) Eastern offset at that instant.
  return new Date(guess - (asLocal - guess));
}
