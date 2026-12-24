import { describe, expect, it } from 'vitest';
import type { StatLine } from '../src/model/types.js';
import { DEFAULT_WEIGHTS, scoreGoalieLine, scoreNight, scoreSkaterLine, standings, validatePicks } from '../src/engine/fantasy.js';

const line = (o: Partial<StatLine>): StatLine => ({
  seasonId: 's', gameId: 'g', gameType: 'REGULAR', date: '2026-09-14', playerId: 'p', teamId: 't', opponentId: 'o',
  isSub: false, role: 'SKATER', gp: true, goals: 0, assists: 0, assists2: 0, pim: 0,
  w: 0, l: 0, gameResult: 'REG', ga: 0, enga: 0, so: 0, ...o,
}) as StatLine;

describe('skater scoring', () => {
  it('matches the 2023 sheet examples', () => {
    expect(scoreSkaterLine(line({ goals: 2 }))).toBe(17);
    expect(scoreSkaterLine(line({ assists: 1 }))).toBe(5);
    expect(scoreSkaterLine(line({ goals: 1 }))).toBe(8.5);
  });
  it('adds hat trick, 3+ assists and PIM', () => {
    expect(scoreSkaterLine(line({ goals: 3 }))).toBe(28.5);
    expect(scoreSkaterLine(line({ assists: 2, assists2: 1 }))).toBe(18);
    expect(scoreSkaterLine(line({ goals: 1, pim: 4 }))).toBe(6.5);
  });
  it('gives subs nothing', () => {
    expect(scoreSkaterLine(line({ goals: 3, isSub: true }))).toBe(0);
  });
});

describe('goalie scoring', () => {
  it('keeps close regulation losses positive and 4-5 goal losses near zero', () => {
    expect(scoreGoalieLine(line({ l: 1, ga: 1 }))).toBe(7);
    expect(scoreGoalieLine(line({ l: 1, ga: 3 }))).toBe(3);
    expect(scoreGoalieLine(line({ l: 1, ga: 4 }))).toBe(1);
    expect(scoreGoalieLine(line({ l: 1, ga: 5 }))).toBe(-1);
    expect(scoreGoalieLine(line({ l: 1, ga: 6 }))).toBe(-3);
    expect(scoreGoalieLine(line({ l: 1, ga: 8 }))).toBe(-7);
  });
  it('makes a shutout win worth a hat trick', () => {
    expect(scoreGoalieLine(line({ w: 1, so: 1 }))).toBe(scoreSkaterLine(line({ goals: 3 })));
    expect(scoreGoalieLine(line({ w: 1, ga: 2 }))).toBe(12);
  });
  it('pays an OT or shootout loss well', () => {
    expect(scoreGoalieLine(line({ l: 1, gameResult: 'OT', ga: 2 }))).toBe(9);
    expect(scoreGoalieLine(line({ l: 1, gameResult: 'SO', ga: 3 }))).toBe(7);
  });
  it('pays nothing for subs, non-players or forfeits', () => {
    expect(scoreGoalieLine(line({ isSub: true }))).toBe(0);
    expect(scoreGoalieLine(line({ gp: false }))).toBe(0);
    expect(scoreGoalieLine(line({ w: 1, gameResult: 'FORFEIT' }))).toBe(0);
  });
});

describe('validatePicks', () => {
  const ctx = {
    eligible: new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g']),
    goalies: new Set(['g', 'h']),
    usedBefore: new Map<string, number>(),
  };
  const good = { skaters: ['a', 'b', 'c', 'd', 'e'], goalie: 'g' };
  it('accepts legal picks', () => expect(validatePicks(good, ctx)).toEqual([]));
  it('enforces caps, byes, duplicates and positions', () => {
    expect(validatePicks(good, { ...ctx, usedBefore: new Map([['a', 2]]) })).toHaveLength(1);
    expect(validatePicks(good, { ...ctx, usedBefore: new Map([['g', 3]]) })).toHaveLength(1);
    expect(validatePicks({ ...good, goalie: 'h' }, ctx)[0]).toMatch(/not playing/);
    expect(validatePicks({ skaters: ['a', 'a', 'b', 'c', 'd'], goalie: 'g' }, ctx)[0]).toMatch(/once a night/);
    expect(validatePicks({ skaters: ['a', 'b', 'c', 'd', 'g'], goalie: 'h' }, ctx).length).toBeGreaterThan(0);
  });
});

describe('scoreNight and standings', () => {
  it('scores picks, with absent players at zero', () => {
    const lines = [line({ playerId: 'a', goals: 2 }), line({ playerId: 'g', role: 'GOALIE', w: 1, so: 1 })];
    const n = scoreNight({ skaters: ['a', 'b', 'c', 'd', 'e'], goalie: 'g' }, lines);
    expect(n.total).toBe(17 + 28.5);
    expect(n.picks[1]!.points).toBe(0);
  });
  it('ranks with shared ranks on ties', () => {
    const s = standings([
      { entrantId: 'x', total: 40 }, { entrantId: 'y', total: 40 }, { entrantId: 'z', total: 10 },
      { entrantId: 'x', total: 5 }, { entrantId: 'y', total: 5 },
    ]);
    expect(s.map((r) => r.rank)).toEqual([1, 1, 3]);
    expect(s[0]!.total).toBe(45);
  });
});
