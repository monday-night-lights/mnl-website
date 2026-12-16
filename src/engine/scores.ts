import type { Game, StatLine } from '../model/types.js';

/**
 * The score shown for a finished game, from its stat lines. Same convention
 * as the old Schedule tab: a shootout winner's score includes the shootout
 * goal, which is never a play.
 */
export function scoreFromLines(game: Game, lines: StatLine[]): { homeScore: number; awayScore: number } {
  const goals = (teamId: string) => lines.filter((l) => l.teamId === teamId).reduce((n, l) => n + l.goals, 0);
  const so = game.result === 'SO';
  return {
    homeScore: goals(game.homeTeamId) + (so && game.winnerTeamId === game.homeTeamId ? 1 : 0),
    awayScore: goals(game.awayTeamId) + (so && game.winnerTeamId === game.awayTeamId ? 1 : 0),
  };
}
