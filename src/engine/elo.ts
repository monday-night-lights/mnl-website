/**
 * Team Elo ratings over one season. Same math as the old Slack Elo bot
 * (after hockeyanalytics.com/2016/07/elo-ratings-for-the-nhl): every team
 * starts at 1500, K = 13, a bigger win moves the rating more, and an overtime
 * or shootout win counts for less than a regulation win. Playoff games count.
 */
import type { Game, StatLine } from '../model/types.js';
import { scoreFromLines } from './scores.js';

export const ELO_START = 1500;
export const ELO_K = 13;
/** How much of a win the winner gets credit for. */
const CREDIT = { REG: 1, FORFEIT: 1, OT: 0.8, SO: 0.6 } as const;

export interface EloGame {
  homeTeamId: string;
  awayTeamId: string;
  winnerTeamId: string;
  homeScore?: number;
  awayScore?: number;
  result: keyof typeof CREDIT;
  /** Points the winner gained and the loser gave up. */
  change: number;
}

export interface EloNight {
  date: string;
  playoff: boolean;
  games: EloGame[];
  /** Every team's rating after this night's games. */
  ratings: Record<string, number>;
}

export function computeElo(teamIds: string[], games: Game[], statLines: StatLine[] = []): EloNight[] {
  const ratings: Record<string, number> = Object.fromEntries(teamIds.map((t) => [t, ELO_START]));
  const linesByGame = new Map<string, StatLine[]>();
  for (const l of statLines) {
    const list = linesByGame.get(l.gameId);
    if (list) list.push(l);
    else linesByGame.set(l.gameId, [l]);
  }
  const finals = games
    .filter((g) => g.status === 'FINAL' && g.result && g.winnerTeamId && g.homeTeamId in ratings && g.awayTeamId in ratings)
    .sort((a, b) => (a.date + (a.time ?? '') < b.date + (b.time ?? '') ? -1 : 1));

  const nights: EloNight[] = [];
  for (const g of finals) {
    let night = nights[nights.length - 1];
    if (night?.date !== g.date) {
      night = { date: g.date, playoff: false, games: [], ratings: {} };
      nights.push(night);
    }
    const lines = linesByGame.get(g.id);
    const score = g.homeScore !== undefined && g.awayScore !== undefined ? { homeScore: g.homeScore, awayScore: g.awayScore } : lines ? scoreFromLines(g, lines) : undefined;

    const homeWon = g.winnerTeamId === g.homeTeamId;
    const diff = ratings[g.homeTeamId]! - ratings[g.awayTeamId]!;
    const expected = 1 / (1 + 10 ** (-diff / 400));
    const outcome = homeWon ? CREDIT[g.result!] : 1 - CREDIT[g.result!];
    // A forfeit has no real score, so it counts as the smallest win.
    const margin = score && g.result !== 'FORFEIT' ? Math.max(1, Math.log(Math.abs(score.homeScore - score.awayScore - 0.85 * (diff / 100)) + Math.E - 1)) : 1;
    const change = Math.abs(ELO_K * margin * (outcome - expected));
    const winner = homeWon ? g.homeTeamId : g.awayTeamId;
    const loser = homeWon ? g.awayTeamId : g.homeTeamId;
    ratings[winner]! += change;
    ratings[loser]! -= change;

    night.playoff ||= g.type === 'PLAYOFF';
    night.games.push({ homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId, winnerTeamId: winner, ...score, result: g.result!, change });
    night.ratings = { ...ratings };
  }
  return nights;
}
