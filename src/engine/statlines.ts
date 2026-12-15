import type { Game, GameResult, Lineup, Play, StatLine } from '../model/types.js';
import { score } from './plays.js';

export interface FinalResult {
  result: GameResult;
  /** Required for SO and FORFEIT; for REG and OT it is taken from the score. */
  winnerTeamId?: string;
}

/**
 * Close out a game: check the result against the score and compute one
 * StatLine per player in the lineup.
 *
 * Goalie of record: the one goalie in each team's lineup. Goalie W or L
 * comes from the game result, GA is the opponent's goals minus empty-net
 * goals (the shootout is never a play), SO is credited when GA is 0.
 */
export function finalizeGame(
  game: Game,
  lineups: Lineup[],
  plays: Play[],
  final: FinalResult,
): { game: Game; statLines: StatLine[] } {
  const { home, away } = score(game, plays);
  let winnerTeamId: string;
  if (final.result === 'REG' || final.result === 'OT') {
    if (home === away) throw new Error(`A ${final.result} result needs a winner, but the score is tied ${home}-${away}`);
    winnerTeamId = home > away ? game.homeTeamId : game.awayTeamId;
    if (final.winnerTeamId && final.winnerTeamId !== winnerTeamId) {
      throw new Error('Winner does not match the score');
    }
  } else if (final.result === 'SO') {
    if (home !== away) throw new Error(`A shootout needs a tied score, but it is ${home}-${away}`);
    if (!final.winnerTeamId) throw new Error('A shootout result needs the winning team');
    winnerTeamId = final.winnerTeamId;
  } else {
    if (!final.winnerTeamId) throw new Error('A forfeit needs the winning team');
    winnerTeamId = final.winnerTeamId;
  }
  if (winnerTeamId !== game.homeTeamId && winnerTeamId !== game.awayTeamId) {
    throw new Error('Winner is not in this game');
  }

  for (const teamId of [game.homeTeamId, game.awayTeamId]) {
    const goalies = lineups.filter((l) => l.teamId === teamId && l.role === 'GOALIE');
    if (goalies.length !== 1) throw new Error(`Team ${teamId} needs exactly one goalie, found ${goalies.length}`);
  }

  const finalGame: Game = { ...game, status: 'FINAL', result: final.result, winnerTeamId };
  const statLines = lineups.map((l) => lineFor(finalGame, l, plays));
  return { game: finalGame, statLines };
}

function lineFor(game: Game, l: Lineup, plays: Play[]): StatLine {
  const opponentId = l.teamId === game.homeTeamId ? game.awayTeamId : game.homeTeamId;
  let goals = 0;
  let assists = 0;
  let assists2 = 0;
  let pim = 0;
  for (const p of plays) {
    if (p.teamId !== l.teamId) continue;
    if (p.type === 'GOAL') {
      if (p.scorerId === l.playerId) goals++;
      if (p.assistId === l.playerId) assists++;
      if (p.assist2Id === l.playerId) assists2++;
    } else if (p.type === 'PENALTY' && p.penalizedId === l.playerId) {
      pim += p.minutes ?? 0;
    }
  }

  const line: StatLine = {
    seasonId: game.seasonId,
    gameId: game.id,
    gameType: game.type,
    date: game.date,
    playerId: l.playerId,
    teamId: l.teamId,
    opponentId,
    isSub: l.isSub,
    role: l.role,
    gp: true,
    goals,
    assists,
    assists2,
    pim,
    w: 0,
    l: 0,
    gameResult: game.result!,
    ga: 0,
    enga: 0,
    so: 0,
  };

  if (l.role === 'GOALIE') {
    const against = plays.filter((p) => p.type === 'GOAL' && p.teamId === opponentId);
    line.enga = against.filter((p) => p.emptyNet).length;
    line.ga = against.length - line.enga;
    const won = game.winnerTeamId === l.teamId;
    line.w = won ? 1 : 0;
    line.l = won ? 0 : 1;
    line.so = line.ga === 0 ? 1 : 0;
  }
  return line;
}
