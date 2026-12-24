/**
 * Fantasy prize money. Everyone's entry fee goes in one pool. A flat prize comes out for each
 * game night's winner, and what is left is the season prize, split 60/30/10 to the top three
 * (the split the 2023 sheet used). Whole dollars; first place takes any rounding leftover.
 */
export const SEASON_SPLIT = [0.6, 0.3, 0.1] as const;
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

export function prizePlan(opts: { entrants: number; fee: number; nights: number; weeklyPrize?: number }): PrizePlan {
  const pool = Math.max(0, Math.round(opts.entrants * opts.fee));
  const nights = Math.max(0, opts.nights);
  // Weekly prizes never take more than half the pool, so the season prize always means something.
  const wanted = opts.weeklyPrize ?? DEFAULT_WEEKLY_PRIZE;
  const weeklyPrize = nights ? Math.max(0, Math.min(wanted, Math.floor(pool / 2 / nights))) : 0;
  const weeklyTotal = weeklyPrize * nights;
  const seasonPool = pool - weeklyTotal;
  const second = Math.floor(seasonPool * SEASON_SPLIT[1]);
  const third = Math.floor(seasonPool * SEASON_SPLIT[2]);
  return { entrants: opts.entrants, pool, nights, weeklyPrize, weeklyTotal, seasonPool, season: [seasonPool - second - third, second, third] };
}

/** One night's prize split between its winners (tied winners share). */
export const weeklyShare = (weeklyPrize: number, winners: number) => (winners ? Math.round((weeklyPrize / winners) * 100) / 100 : 0);
