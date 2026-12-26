import { describe, expect, it } from 'vitest';
import { placeShares } from '../src/engine/prizes.js';

describe('placeShares', () => {
  const rows = (...ranks: number[]) => ranks.map((rank, i) => ({ entrantId: `p${i}`, rank }));
  const cents = (ranks: number[]) => placeShares(rows(...ranks), [30, 15, 5]).map((p) => p.amountCents);

  it('pays the top three', () => expect(cents([1, 2, 3, 4])).toEqual([3000, 1500, 500]));
  it('shares the places a tie covers', () => {
    expect(cents([1, 1, 3])).toEqual([2250, 2250, 500]);
    expect(cents([1, 2, 2, 2])).toEqual([3000, 666, 666, 666]);
  });
});
