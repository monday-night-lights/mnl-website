import { describe, expect, it } from 'vitest';
import { prizePlan, weeklyShare } from '../src/engine/prizes.js';
import { pickemStandings, scorePickems } from '../src/engine/pickems.js';

describe('prizePlan', () => {
  it('takes the weekly prizes out first, then splits the rest 60/30/10', () => {
    expect(prizePlan({ entrants: 18, fee: 20, nights: 21 })).toEqual({
      entrants: 18, pool: 360, nights: 21, weeklyPrize: 5, weeklyTotal: 105, seasonPool: 255, season: [154, 76, 25],
    });
  });
  it('always pays out the whole pool', () => {
    for (const n of [4, 9, 15, 22, 30]) {
      const p = prizePlan({ entrants: n, fee: 20, nights: 21 });
      expect(p.weeklyTotal + p.season.reduce((a, b) => a + b, 0)).toBe(p.pool);
    }
  });
  it('never lets weekly prizes take more than half the pool', () => {
    const p = prizePlan({ entrants: 4, fee: 20, nights: 21 });
    expect(p.weeklyTotal).toBeLessThanOrEqual(40);
    expect(p.seasonPool).toBeGreaterThanOrEqual(40);
  });
  it('splits a tied night', () => expect(weeklyShare(5, 2)).toBe(2.5));
});

describe('pickems', () => {
  const games = [
    { id: 'a', homeTeamId: 'h', awayTeamId: 'x', status: 'FINAL', winnerTeamId: 'h' },
    { id: 'b', homeTeamId: 'h', awayTeamId: 'y', status: 'FINAL', winnerTeamId: 'y' },
    { id: 'c', homeTeamId: 'h', awayTeamId: 'z', status: 'SCHEDULED' },
  ];
  it('counts correct picks over final games only', () => {
    expect(scorePickems({ a: 'h', b: 'h', c: 'z' }, games)).toEqual({ correct: 1, decided: 2 });
    expect(scorePickems({}, games)).toEqual({ correct: 0, decided: 0 });
  });
  it('ranks by correct picks, then percentage, sharing ties', () => {
    const t = pickemStandings([
      { entrantId: 'p', correct: 5, decided: 8 },
      { entrantId: 'q', correct: 5, decided: 6 },
      { entrantId: 'r', correct: 5, decided: 6 },
      { entrantId: 's', correct: 2, decided: 6 },
    ]);
    expect(t.map((r) => [r.entrantId, r.rank])).toEqual([['q', 1], ['r', 1], ['p', 3], ['s', 4]]);
  });
});
