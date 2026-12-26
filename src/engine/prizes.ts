/**
 * Fantasy prize money. Everyone's entry fee goes in one pool. A flat prize comes out for each
 * game night's winner, and what is left is the season prize, split between the top three
 * (60/30/10 unless the commissioner changes it). Whole dollars; first place takes any rounding leftover.
 */
/** Percent of the season prize for first, second and third. */
export const DEFAULT_SPLIT: Split = [60, 30, 10];
export type Split = [number, number, number];
export const DEFAULT_WEEKLY_PRIZE = 5;

export interface PrizePlan {
  entrants: number;
  pool: number;
  nights: number;
  /** Prize for each game night's winner (ties split it). */
  weeklyPrize: number;
  weeklyTotal: number;
  seasonPool: number;
  /** First, second and third place season prizes. */
  season: [number, number, number];
}

export function prizePlan(opts: { entrants: number; fee: number; nights: number; weeklyPrize?: number; split?: Split }): PrizePlan {
  const pool = Math.max(0, Math.round(opts.entrants * opts.fee));
  const nights = Math.max(0, opts.nights);
  // Weekly prizes never take more than half the pool, so the season prize always means something.
  const wanted = opts.weeklyPrize ?? DEFAULT_WEEKLY_PRIZE;
  const weeklyPrize = nights ? Math.max(0, Math.min(wanted, Math.floor(pool / 2 / nights))) : 0;
  const weeklyTotal = weeklyPrize * nights;
  const seasonPool = pool - weeklyTotal;
  const split = opts.split ?? DEFAULT_SPLIT;
  const second = Math.floor((seasonPool * split[1]) / 100);
  const third = Math.floor((seasonPool * split[2]) / 100);
  return { entrants: opts.entrants, pool, nights, weeklyPrize, weeklyTotal, seasonPool, season: [seasonPool - second - third, second, third] };
}

/** One night's prize split between its winners (tied winners share). */
export const weeklyShare = (weeklyPrize: number, winners: number) => (winners ? Math.round((weeklyPrize / winners) * 100) / 100 : 0);

/** What each of the top finishers gets, in cents. Tied players share the prizes for the places they cover. */
export function placeShares(rows: { entrantId: string; rank: number }[], season: Split): { entrantId: string; place: number; amountCents: number }[] {
  return rows.flatMap((r) => {
    const tied = rows.filter((x) => x.rank === r.rank).length;
    const money = season.slice(r.rank - 1, r.rank - 1 + tied).reduce((t, v) => t + v, 0);
    return money > 0 ? [{ entrantId: r.entrantId, place: r.rank, amountCents: Math.floor((money * 100) / tied) }] : [];
  });
}
