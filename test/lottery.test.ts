import { describe, expect, it } from 'vitest';
import { lotteryPicks } from '../src/engine/lottery.js';

const teams = ['a', 'b', 'c'];
const order = (draws: string[]) => lotteryPicks(teams, draws).map((p) => p.teamId);

describe('lotteryPicks', () => {
  it('gives the latest open pick to each team on its second ball', () => {
    expect(order(['a', 'b'])).toEqual([null, null, null]);
    expect(order(['a', 'b', 'a'])).toEqual([null, null, 'a']);
  });
  it('gives the last team left the first pick', () => {
    expect(order(['c', 'b', 'c', 'b'])).toEqual(['a', 'b', 'c']);
  });
  it('ignores extra balls and teams that are not in the season', () => {
    expect(order(['a', 'a', 'a', 'x', 'x'])).toEqual([null, null, 'a']);
  });
});
