import type { Totals } from './player-stats.js';

/** A career number a player is about to reach. */
export interface Milestone {
  playerId: string;
  teamId: string;
  stat: 'goals' | 'assists' | 'points' | 'gp' | 'w' | 'so';
  /** The round number they are chasing, e.g. 100. */
  target: number;
  /** Their career total now. */
  current: number;
  /** How many more they need. */
  needed: number;
}

type Stat = Milestone['stat'];

/** How close counts as "about to": a few goals, a game or two of games played, one shutout. */
const REACH: Record<Stat, number> = { goals: 2, assists: 2, points: 3, gp: 2, w: 1, so: 1 };

/** Round numbers worth marking, in steps that widen as the numbers grow. */
const STEPS: Record<Stat, Array<[upTo: number, step: number]>> = {
  goals: [[100, 25], [500, 50], [Infinity, 100]],
  assists: [[100, 25], [500, 50], [Infinity, 100]],
  points: [[100, 50], [500, 50], [Infinity, 100]],
  gp: [[500, 50], [Infinity, 100]],
  w: [[100, 25], [Infinity, 50]],
  so: [[Infinity, 5]],
};

/** The next round number above `value`. */
export function nextMark(stat: Stat, value: number): number {
  let mark = 0;
  for (const [upTo, step] of STEPS[stat]) {
    while (mark < upTo) {
      mark += step;
      if (mark > value) return mark;
    }
  }
  return mark;
}

/**
 * Career milestones a player is close to, from their career totals before this game.
 * Skaters: goals, assists, points and games played. Goalies: wins and shutouts (and games played).
 * Players with no games yet are skipped.
 */
export function milestonesFor(playerId: string, teamId: string, career: Totals | null, isGoalie: boolean): Milestone[] {
  if (!career || !career.gp) return [];
  const stats: Array<[Stat, number]> = isGoalie
    ? [['w', career.w], ['so', career.so], ['gp', career.gp]]
    : [['goals', career.goals], ['assists', career.assists], ['points', career.points], ['gp', career.gp]];
  const out: Milestone[] = [];
  for (const [stat, current] of stats) {
    const target = nextMark(stat, current);
    const needed = target - current;
    if (needed <= REACH[stat]) out.push({ playerId, teamId, stat, target, current, needed });
  }
  return out;
}

/** Closest first; milestones with the biggest numbers break ties. */
export function sortMilestones<T extends Milestone>(list: T[]): T[] {
  return [...list].sort((a, b) => a.needed - b.needed || b.target - a.target || a.playerId.localeCompare(b.playerId));
}
