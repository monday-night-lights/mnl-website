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
  goalieWin: number;
  save: number;
  goalAgainst: number;
  shutout: number;
  overtimeLoss: number;
  thirtyFiveSaves: number;
}

/** Same numbers the 2023 sheet used (DraftKings-style). Editable per season. */
export const DEFAULT_WEIGHTS: FantasyWeights = {
  goal: 8.5,
  assist: 5,
  hatTrick: 3,
  threeAssists: 3,
  pim: -0.5,
  goalieWin: 6,
  save: 0.7,
  goalAgainst: -3.5,
  shutout: 4,
  overtimeLoss: 2,
  thirtyFiveSaves: 3,
};

export const SKATER_PICKS = 5;
export const SKATER_CAP = 2;
export const GOALIE_CAP = 3;

/** Saves are not on a StatLine yet, so they come in separately and default to 0. */
export type SavesByPlayer = ReadonlyMap<string, number>;

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function scoreSkaterLine(line: StatLine, w: FantasyWeights = DEFAULT_WEIGHTS): number {
  if (line.isSub) return 0;
  const assists = line.assists + line.assists2;
  let pts = line.goals * w.goal + assists * w.assist + line.pim * w.pim;
  if (line.goals >= 3) pts += w.hatTrick;
  if (assists >= 3) pts += w.threeAssists;
  return round1(pts);
}

export function scoreGoalieLine(line: StatLine, saves = 0, w: FantasyWeights = DEFAULT_WEIGHTS): number {
  if (line.isSub) return 0;
  const forfeit = line.gameResult === 'FORFEIT';
  let pts = line.ga * w.goalAgainst + saves * w.save;
  if (saves >= 35) pts += w.thirtyFiveSaves;
  if (line.so) pts += w.shutout;
  if (!forfeit) {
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
  saves: SavesByPlayer = new Map(),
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
      return { playerId: p.goalie, points: l ? scoreGoalieLine(l, saves.get(p.goalie) ?? 0, w) : 0 };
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
