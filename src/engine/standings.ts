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
}

/**
 * Regular-season standings.
 *
 * W/L/OTW/OTL and points come from each final game's result and winner.
 * GF, GA and PIMs come from StatLines (sub goals count for the team they
 * played for). The shootout goal is not a play, so it is not in GF/GA.
 */
export function computeStandings(
  season: Season,
  teamIds: string[],
  games: Game[],
  statLines: StatLine[],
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

  // Playoff status from points only (no tiebreakers), as the sheet does:
  // eliminated when enough teams already have more points than our max to
  // fill every playoff spot; clinched when enough teams can no longer reach
  // our current points to guarantee a spot.
  const all = [...rows.values()];
  const outSpots = all.length - season.playoffTeams;
  for (const r of all) {
    const ahead = all.filter((o) => o !== r && o.points > r.maxPoints).length;
    const cannotCatch = all.filter((o) => o !== r && o.maxPoints < r.points).length;
    if (ahead >= season.playoffTeams) r.playoffStatus = 'Eliminated';
    else if (outSpots > 0 && cannotCatch >= outSpots) r.playoffStatus = 'Clinched';
    else r.playoffStatus = 'In the Hunt';
  }

  return all.sort(standingsOrder);
}

/**
 * Order: points, then points percentage, regulation wins, goal difference,
 * goals for. These tiebreakers are a placeholder until the league confirms
 * its own.
 */
export function standingsOrder(a: StandingsRow, b: StandingsRow): number {
  return b.points - a.points || b.pointsPct - a.pointsPct || b.w - a.w || b.gd - a.gd || b.gf - a.gf;
}

export function formatStreak(streak: number): string {
  if (streak > 0) return `W${streak}`;
  if (streak < 0) return `L${-streak}`;
  return '-';
}
