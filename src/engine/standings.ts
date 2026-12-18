import type { Game, Season, StatLine } from '../model/types.js';

export type PlayoffStatus = 'Clinched' | 'In the Hunt' | 'Eliminated';

export interface StandingsRow {
  teamId: string;
  points: number;
  gp: number;
  /** Regulation (and forfeit) wins. */
  w: number;
  /** Regulation (and forfeit) losses. */
  l: number;
  otw: number;
  otl: number;
  gf: number;
  ga: number;
  gd: number;
  /** points / (3 * gp) using the season's regulation-win value. */
  pointsPct: number;
  pim: number;
  /** Positive for a win streak, negative for a losing streak, 0 if none. */
  streak: number;
  gamesRemaining: number;
  potentialPointsRemaining: number;
  maxPoints: number;
  playoffStatus: PlayoffStatus;
  /**
   * Points this team still needs to clinch a playoff spot if every rival wins
   * out (0 once clinched). null when it cannot clinch on its own points, or is
   * out. See playoffPicture().
   */
  magicNumber: number | null;
  /** Total points that clinch a playoff spot (points + magicNumber), or null. */
  clinchPoints: number | null;
}

/**
 * Regular-season standings.
 *
 * W/L/OTW/OTL and points come from each final game's result and winner.
 * GF, GA and PIMs come from StatLines (sub goals count for the team they
 * played for). The shootout goal is not a play, so it is not in GF/GA.
 */
export interface StandingsOptions {
  /**
   * Final tiebreaker, "Lowest Draft Position": a team's place in the draft
   * order (the pick it makes in round 1, 1 to 7). Lower number wins. Teams
   * not listed fall back to team id so the order is at least stable.
   */
  draftPosition?: Record<string, number>;
}

export function computeStandings(
  season: Season,
  teamIds: string[],
  games: Game[],
  statLines: StatLine[],
  opts: StandingsOptions = {},
): StandingsRow[] {
  const rows = new Map<string, StandingsRow>();
  for (const teamId of teamIds) {
    rows.set(teamId, {
      teamId,
      points: 0,
      gp: 0,
      w: 0,
      l: 0,
      otw: 0,
      otl: 0,
      gf: 0,
      ga: 0,
      gd: 0,
      pointsPct: 0,
      pim: 0,
      streak: 0,
      gamesRemaining: 0,
      potentialPointsRemaining: 0,
      maxPoints: 0,
      playoffStatus: 'In the Hunt',
      magicNumber: null,
      clinchPoints: null,
    });
  }

  const finals = games
    .filter((g) => g.seasonId === season.id && g.type === 'REGULAR' && g.status === 'FINAL' && g.result && g.winnerTeamId)
    .sort((a, b) => (a.date === b.date ? (a.time ?? '').localeCompare(b.time ?? '') : a.date < b.date ? -1 : 1));
  const finalIds = new Set(finals.map((g) => g.id));

  for (const g of finals) {
    for (const teamId of [g.homeTeamId, g.awayTeamId]) {
      const r = rows.get(teamId);
      if (!r) continue;
      const won = g.winnerTeamId === teamId;
      const extra = g.result === 'OT' || g.result === 'SO';
      if (won && extra) r.otw++;
      else if (won) r.w++;
      else if (extra) r.otl++;
      else r.l++;
      // streak: OT and shootout results count as a W or L
      if (won) r.streak = r.streak > 0 ? r.streak + 1 : 1;
      else r.streak = r.streak < 0 ? r.streak - 1 : -1;
    }
  }

  // Old seasons with no game log: take GF/GA from the imported schedule
  // score. The shootout goal is not a play, so it is left out. PIMs are
  // unknown for these games.
  const withLines = new Set(statLines.map((l) => l.gameId));
  for (const g of finals) {
    if (withLines.has(g.id) || g.homeScore === undefined || g.awayScore === undefined) continue;
    const so = g.result === 'SO';
    const home = g.homeScore - (so && g.winnerTeamId === g.homeTeamId ? 1 : 0);
    const away = g.awayScore - (so && g.winnerTeamId === g.awayTeamId ? 1 : 0);
    const h = rows.get(g.homeTeamId);
    const a = rows.get(g.awayTeamId);
    if (h) {
      h.gf += home;
      h.ga += away;
    }
    if (a) {
      a.gf += away;
      a.ga += home;
    }
  }

  for (const line of statLines) {
    if (!finalIds.has(line.gameId)) continue;
    const own = rows.get(line.teamId);
    if (own) {
      own.gf += line.goals;
      own.pim += line.pim;
    }
    const opp = rows.get(line.opponentId);
    if (opp) opp.ga += line.goals;
  }

  const p = season.points;
  for (const r of rows.values()) {
    r.gp = r.w + r.l + r.otw + r.otl;
    r.points = r.w * p.regulationWin + r.otw * p.overtimeWin + r.otl * p.overtimeLoss + r.l * p.regulationLoss;
    r.gd = r.gf - r.ga;
    r.pointsPct = r.gp > 0 ? r.points / (p.regulationWin * r.gp) : 0;
    r.gamesRemaining = season.gamesPerTeam - r.gp;
    r.potentialPointsRemaining = r.gamesRemaining * p.regulationWin;
    r.maxPoints = r.points + r.potentialPointsRemaining;
  }

  const ordered = orderStandings([...rows.values()], finals, season, opts);
  const remaining = games.filter((g) => g.seasonId === season.id && g.type === 'REGULAR' && g.status !== 'FINAL');
  playoffPicture(ordered, finals, remaining, season, p);
  return ordered;
}

/**
 * Playoff status and magic number, with the league tiebreakers.
 *
 * A rival is counted as "can finish ahead" when its best possible points beat
 * ours, or equal ours and we cannot be sure to win the tiebreak. We win a tie
 * for sure only when it is already settled:
 *   - both teams are done with their season, so the full rule 12 order decides, or
 *   - they have no games left against each other and we lead head to head on
 *     points (the first tiebreaker).
 * Anything else (goal differential, regulation wins, penalty minutes can still
 * move) is treated as unsettled: against us when checking for a clinch, in our
 * favor when checking for elimination. Points are compared at each team's
 * best case, so a team that still has to play a rival counts that rival's
 * best case too; that makes clinching slightly cautious, never wrong.
 */
function playoffPicture(ordered: StandingsRow[], finals: Game[], remaining: Game[], season: Season, p: Season['points']): void {
  const spots = season.playoffTeams;
  const place = new Map(ordered.map((r, i) => [r.teamId, i]));
  const h2h = (a: string, b: string): number => {
    let pts = 0;
    for (const g of finals) {
      if (!((g.homeTeamId === a && g.awayTeamId === b) || (g.homeTeamId === b && g.awayTeamId === a))) continue;
      const won = g.winnerTeamId === a;
      const extra = g.result === 'OT' || g.result === 'SO';
      pts += won ? (extra ? p.overtimeWin : p.regulationWin) : extra ? p.overtimeLoss : p.regulationLoss;
    }
    return pts;
  };
  const meetAgain = (a: string, b: string) =>
    remaining.some((g) => (g.homeTeamId === a && g.awayTeamId === b) || (g.homeTeamId === b && g.awayTeamId === a));
  /** Who wins a tie on points between a and b: 'a', 'b' or null if not settled yet. */
  const tieWinner = (a: StandingsRow, b: StandingsRow): 'a' | 'b' | null => {
    if (a.gamesRemaining === 0 && b.gamesRemaining === 0) return place.get(a.teamId)! < place.get(b.teamId)! ? 'a' : 'b';
    if (meetAgain(a.teamId, b.teamId)) return null;
    const x = h2h(a.teamId, b.teamId);
    const y = h2h(b.teamId, a.teamId);
    return x > y ? 'a' : y > x ? 'b' : null;
  };

  for (const r of ordered) {
    const others = ordered.filter((o) => o !== r);
    // Rivals who are certain to finish ahead even if we win out.
    const surelyAhead = others.filter((o) => o.points > r.maxPoints || (o.points === r.maxPoints && tieWinner(r, o) === 'b')).length;
    // Rivals who could still finish ahead if we stay at `pts`.
    const couldPass = (pts: number) =>
      others.filter((o) => o.maxPoints > pts || (o.maxPoints === pts && tieWinner(r, o) !== 'a')).length;

    r.magicNumber = null;
    r.clinchPoints = null;
    if (surelyAhead >= spots) {
      r.playoffStatus = 'Eliminated';
    } else if (couldPass(r.points) < spots) {
      r.playoffStatus = 'Clinched';
      r.magicNumber = 0;
      r.clinchPoints = r.points;
    } else {
      r.playoffStatus = 'In the Hunt';
      // Like the MLB magic number, this counts points the team earns plus points
      // rivals fail to earn, so it can exceed what the team can still win itself.
      const ceiling = Math.max(...ordered.map((o) => o.maxPoints)) + 1;
      for (let pts = r.points + 1; pts <= ceiling; pts++) {
        if (couldPass(pts) < spots) {
          r.clinchPoints = pts;
          r.magicNumber = pts - r.points;
          break;
        }
      }
    }
  }
}

/**
 * League rule 12 (rules.mnlhl.com). Teams are ordered by:
 *
 *   1. Points
 *   2. Head-to-head points (points earned in games among the tied teams)
 *   3. Points per game played
 *   4. Regulation wins
 *   5. Goal differential
 *   6. Least penalty minutes
 *   7. Lowest draft position
 *
 * With three or more teams tied, the criteria are used in order until a
 * team, or teams, separate from the pack; the process then starts over at
 * criterion 1 for whoever is still tied.
 */
function orderStandings(rows: StandingsRow[], finals: Game[], season: Season, opts: StandingsOptions): StandingsRow[] {
  const p = season.points;
  const gamePoints = (g: Game, teamId: string): number => {
    const won = g.winnerTeamId === teamId;
    const extra = g.result === 'OT' || g.result === 'SO';
    if (won) return extra ? p.overtimeWin : p.regulationWin;
    return extra ? p.overtimeLoss : p.regulationLoss;
  };
  // Each criterion returns a value per team where higher is better.
  const criteria: Array<(r: StandingsRow, tied: StandingsRow[]) => number> = [
    (r) => r.points,
    (r, tied) => {
      const ids = new Set(tied.map((t) => t.teamId));
      return finals
        .filter((g) => ids.has(g.homeTeamId) && ids.has(g.awayTeamId) && (g.homeTeamId === r.teamId || g.awayTeamId === r.teamId))
        .reduce((n, g) => n + gamePoints(g, r.teamId), 0);
    },
    (r) => r.pointsPct,
    (r) => r.w, // regulation wins (a forfeit win is counted here)
    (r) => r.gd,
    (r) => -r.pim,
    (r) => -(opts.draftPosition?.[r.teamId] ?? Number.MAX_SAFE_INTEGER),
  ];

  const resolve = (group: StandingsRow[]): StandingsRow[] => {
    if (group.length <= 1) return group;
    for (const value of criteria) {
      const scored = group.map((r) => ({ r, v: value(r, group) }));
      const distinct = [...new Set(scored.map((x) => x.v))].sort((a, b) => b - a);
      if (distinct.length === 1) continue;
      // Split the group by value, best first, and start over inside each part.
      return distinct.flatMap((v) => resolve(scored.filter((x) => x.v === v).map((x) => x.r)));
    }
    return [...group].sort((a, b) => (a.teamId < b.teamId ? -1 : 1)); // still tied
  };

  return resolve(rows);
}

export function formatStreak(streak: number): string {
  if (streak > 0) return `W${streak}`;
  if (streak < 0) return `L${-streak}`;
  return '-';
}
