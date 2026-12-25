import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module served to the browser
import { milestoneText } from '../site/matchup.js';
import { milestonesFor, nextMark, sortMilestones } from '../src/engine/milestones.js';
import { emptyTotals } from '../src/engine/player-stats.js';

const totals = (o: Partial<ReturnType<typeof emptyTotals>>) => ({ ...emptyTotals(), gp: 40, ...o });

describe('milestones', () => {
  it('finds the next round number above a total', () => {
    expect(nextMark('goals', 0)).toBe(25);
    expect(nextMark('goals', 99)).toBe(100);
    expect(nextMark('goals', 100)).toBe(150);
    expect(nextMark('goals', 520)).toBe(600);
    expect(nextMark('gp', 99)).toBe(100);
    expect(nextMark('so', 12)).toBe(15);
  });
  it('flags only milestones within reach', () => {
    const m = milestonesFor('p', 't', totals({ goals: 98, assists: 60, points: 158, gp: 149 }), false);
    expect(m.map((x) => [x.stat, x.target, x.needed])).toEqual([['goals', 100, 2], ['gp', 150, 1]]);
  });
  it('uses wins and shutouts for goalies', () => {
    const m = milestonesFor('g', 't', totals({ w: 24, so: 4, goals: 99, gp: 60 }), true);
    expect(m.map((x) => x.stat)).toEqual(['w', 'so']);
  });
  it('skips players with no games and orders closest first', () => {
    expect(milestonesFor('p', 't', null, false)).toEqual([]);
    expect(milestonesFor('p', 't', emptyTotals(), false)).toEqual([]);
    const list = sortMilestones([
      ...milestonesFor('a', 't', totals({ goals: 98 }), false),
      ...milestonesFor('b', 't', totals({ goals: 99 }), false),
    ]);
    expect(list.map((x) => x.playerId)).toEqual(['b', 'a']);
  });
  it('words a milestone', () => {
    expect(milestoneText({ stat: 'goals', target: 100, current: 99, needed: 1 }).need).toBe('1 goal from 100 career goals');
    expect(milestoneText({ stat: 'gp', target: 150, current: 148, needed: 2 }).need).toBe('2 games from 150 career games');
  });
});
