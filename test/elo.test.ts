import { describe, expect, it } from 'vitest';
import { computeElo } from '../src/engine/elo.js';
import type { Game, GameResult } from '../src/model/types.js';
import { eloSeries, spreadLabels } from '../site/elo.js';

const game = (id: string, date: string, result: GameResult, winner: string, homeScore: number, awayScore: number): Game => ({
  id,
  seasonId: '2027-spring',
  type: 'REGULAR',
  date,
  homeTeamId: 'red',
  awayTeamId: 'blue',
  status: 'FINAL',
  result,
  winnerTeamId: winner,
  homeScore,
  awayScore,
});

describe('team Elo', () => {
  it('moves the winner up by what the loser gives up', () => {
    const [night] = computeElo(['red', 'blue', 'bye'], [game('1', '2027-04-05', 'REG', 'red', 3, 2)]);
    // Even teams: expected 0.5, one-goal margin multiplier 1, so 13 * 0.5.
    expect(night!.ratings).toEqual({ red: 1506.5, blue: 1493.5, bye: 1500 });
  });

  it('gives an overtime or shootout win less, home or away', () => {
    const change = (result: GameResult, winner: string) => computeElo(['red', 'blue'], [game('1', '2027-04-05', result, winner, 3, 2)])[0]!.games[0]!.change;
    expect(change('OT', 'red')).toBeCloseTo(13 * 0.3);
    expect(change('SO', 'red')).toBeCloseTo(13 * 0.1);
    expect(change('OT', 'blue')).toBeCloseTo(13 * 0.3);
  });

  it('carries ratings from night to night and skips unfinished games', () => {
    const open: Game = { ...game('3', '2027-04-19', 'REG', 'red', 1, 0), status: 'SCHEDULED' };
    const nights = computeElo(['red', 'blue'], [open, game('2', '2027-04-12', 'REG', 'blue', 0, 6), game('1', '2027-04-05', 'REG', 'red', 3, 2)]);
    expect(nights.map((n) => n.date)).toEqual(['2027-04-05', '2027-04-12']);
    expect(nights[1]!.games[0]!.change).toBeGreaterThan(13);
    const [first, second] = eloSeries(nights, ['red', 'blue']);
    expect(first!.id).toBe('blue');
    expect(first!.values).toHaveLength(3);
    expect(first!.now + second!.now).toBeCloseTo(3000);
    expect(first!.last).toBeGreaterThan(0);
  });

  it('leaves playoff games out', () => {
    const playoff: Game = { ...game('2', '2027-06-07', 'REG', 'blue', 0, 6), type: 'PLAYOFF' };
    const nights = computeElo(['red', 'blue'], [game('1', '2027-04-05', 'REG', 'red', 3, 2), playoff]);
    expect(nights.map((n) => n.date)).toEqual(['2027-04-05']);
  });

  it('keeps end labels apart and on the chart', () => {
    expect(spreadLabels([100, 99, 101], 20, 0, 110)).toEqual([90, 70, 110]);
  });
});
