import { describe, expect, it } from 'vitest';
import type { StatLine } from '../src/model/types.js';
import { scoreGoalieLine, scoreNight, scoreSkaterLine, standings, validatePicks } from '../src/engine/fantasy.js';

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
  it('scores a shutout win with saves', () => {
    expect(scoreGoalieLine(line({ w: 1, so: 1 }), 20)).toBe(24);
  });
  it('charges goals against and pays an overtime loss', () => {
    expect(scoreGoalieLine(line({ l: 1, gameResult: 'OT', ga: 2 }), 10)).toBe(2);
  });
  it('adds the 35 save bonus and ignores forfeits', () => {
    expect(scoreGoalieLine(line({ w: 1 }), 35)).toBe(6 + 24.5 + 3);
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
    const n = scoreNight({ skaters: ['a', 'b', 'c', 'd', 'e'], goalie: 'g' }, lines, new Map([['g', 10]]));
    expect(n.total).toBe(17 + 6 + 4 + 7);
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
