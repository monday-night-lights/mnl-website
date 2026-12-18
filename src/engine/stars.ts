/**
 * Three stars of the game, from player votes.
 *
 * Each voter ranks three different players. First choice is worth 3 points,
 * second 2, third 1. Ties break on the most first-place votes, then the most
 * second-place votes, then whose earliest vote came first, then player id so
 * the order never wobbles. Nothing is shown until enough people have voted.
 */

export const STAR_POINTS = [3, 2, 1] as const;
export const MIN_STAR_VOTES = 3;

export interface StarVote {
  voterId: string;
  /** Player ids, first star first. */
  picks: string[];
  votedAt: string;
}

export interface StarResult {
  playerId: string;
  points: number;
  firsts: number;
  seconds: number;
  thirds: number;
}

export function tallyStars(votes: StarVote[]): StarResult[] {
  const rows = new Map<string, StarResult & { first: string }>();
  for (const v of votes) {
    v.picks.slice(0, 3).forEach((playerId, i) => {
      const r = rows.get(playerId) ?? { playerId, points: 0, firsts: 0, seconds: 0, thirds: 0, first: v.votedAt };
      r.points += STAR_POINTS[i]!;
      if (i === 0) r.firsts++;
      else if (i === 1) r.seconds++;
      else r.thirds++;
      if (v.votedAt < r.first) r.first = v.votedAt;
      rows.set(playerId, r);
    });
  }
  return [...rows.values()]
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.firsts - a.firsts ||
        b.seconds - a.seconds ||
        a.first.localeCompare(b.first) ||
        a.playerId.localeCompare(b.playerId),
    )
    .map(({ first: _f, ...r }) => r);
}

/** The three stars once at least `min` people have voted; otherwise nothing is revealed. */
export function threeStars(votes: StarVote[], min = MIN_STAR_VOTES) {
  const voteCount = votes.length;
  if (voteCount < min) return { voteCount, minVotes: min, stars: null as StarResult[] | null };
  return { voteCount, minVotes: min, stars: tallyStars(votes).slice(0, 3) };
}
