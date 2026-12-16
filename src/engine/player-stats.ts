import type { GameType, SeasonTotal, StatLine } from '../model/types.js';

/** Skater and goalie totals for one bucket (rostered or sub). */
export interface Totals {
  gp: number;
  goals: number;
  /** Assists plus second assists. */
  assists: number;
  points: number;
  /** points / gp, 0 when gp is 0. */
  pointsPerGame: number;
  pim: number;
  /** Goalie starts: w + l. */
  gs: number;
  w: number;
  l: number;
  ga: number;
  /** ga / gs by default (see gaaDenominator). */
  gaa: number;
  so: number;
}

export interface PlayerStats {
  playerId: string;
  /** Present when grouped by team (a traded player gets one row per team). */
  teamId?: string;
  rostered: Totals;
  sub: Totals;
}

export interface AggregateOptions {
  /** Only lines of this game type. Default REGULAR. */
  gameType?: GameType | 'ALL';
  /** Group by player only (default) or by player and team. */
  groupBy?: 'player' | 'player-team';
  /**
   * What GAA divides by. The league rule is goalie starts ("GS").
   * The Fall 2026 sheet divides by games played ("GP"); that option exists
   * only so the sheet can be reproduced exactly in tests.
   */
  gaaDenominator?: 'GS' | 'GP';
}

export function emptyTotals(): Totals {
  return { gp: 0, goals: 0, assists: 0, points: 0, pointsPerGame: 0, pim: 0, gs: 0, w: 0, l: 0, ga: 0, gaa: 0, so: 0 };
}

/**
 * Sum StatLines into per-player totals, rostered and sub kept apart.
 *
 * - GP counts lines where the player is marked as having played.
 * - Goals, assists and PIMs count on every line, as the sheet does.
 * - Goalie W and L skip forfeits; GA and SO count on every line.
 */
export function aggregatePlayerStats(
  lines: StatLine[],
  opts: AggregateOptions = {},
  seasonTotals: SeasonTotal[] = [],
): PlayerStats[] {
  const gameType = opts.gameType ?? 'REGULAR';
  const groupBy = opts.groupBy ?? 'player';
  const map = new Map<string, PlayerStats>();

  const bucket = (playerId: string, teamId: string) => {
    const key = groupBy === 'player' ? playerId : `${playerId}|${teamId}`;
    let s = map.get(key);
    if (!s) {
      s = { playerId, rostered: emptyTotals(), sub: emptyTotals() };
      if (groupBy === 'player-team') s.teamId = teamId;
      map.set(key, s);
    }
    return s;
  };

  for (const line of lines) {
    if (gameType !== 'ALL' && line.gameType !== gameType) continue;
    const t = line.isSub ? bucket(line.playerId, line.teamId).sub : bucket(line.playerId, line.teamId).rostered;
    if (line.gp) t.gp++;
    t.goals += line.goals;
    t.assists += line.assists + line.assists2;
    t.pim += line.pim;
    if (line.gameResult !== 'FORFEIT') {
      t.w += line.w;
      t.l += line.l;
    }
    t.ga += line.ga;
    t.so += line.so;
  }

  for (const st of seasonTotals) {
    if (gameType !== 'ALL' && st.gameType !== gameType) continue;
    const t = st.isSub ? bucket(st.playerId, st.teamId ?? '').sub : bucket(st.playerId, st.teamId ?? '').rostered;
    t.gp += st.gp;
    t.goals += st.goals;
    t.assists += st.assists;
    t.pim += st.pim;
    t.w += st.w;
    t.l += st.l;
    t.ga += st.ga;
    t.so += st.so;
  }

  const denom = opts.gaaDenominator ?? 'GS';
  for (const s of map.values()) {
    finish(s.rostered, denom);
    finish(s.sub, denom);
  }
  return [...map.values()];
}

function finish(t: Totals, denom: 'GS' | 'GP') {
  t.points = t.goals + t.assists;
  t.pointsPerGame = t.gp > 0 ? t.points / t.gp : 0;
  t.gs = t.w + t.l;
  const d = denom === 'GS' ? t.gs : t.gp;
  t.gaa = d > 0 ? t.ga / d : 0;
}

/** Add rostered and sub together, e.g. for a career "all games" line. */
export function combine(a: Totals, b: Totals, gaaDenominator: 'GS' | 'GP' = 'GS'): Totals {
  const t: Totals = {
    ...emptyTotals(),
    gp: a.gp + b.gp,
    goals: a.goals + b.goals,
    assists: a.assists + b.assists,
    pim: a.pim + b.pim,
    w: a.w + b.w,
    l: a.l + b.l,
    ga: a.ga + b.ga,
    so: a.so + b.so,
  };
  finish(t, gaaDenominator);
  return t;
}

/** Skater leaderboard order: points, goals, then fewer games played. */
export function skaterOrder(a: Totals, b: Totals): number {
  return b.points - a.points || b.goals - a.goals || a.gp - b.gp;
}

/** Goalie leaderboard order: lowest GAA among goalies with starts, then wins. */
export function goalieOrder(a: Totals, b: Totals): number {
  return a.gaa - b.gaa || b.w - a.w || b.so - a.so;
}
