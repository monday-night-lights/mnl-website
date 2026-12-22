import { teamKey } from './schedule.js';

/**
 * Work out each team's place in a snake draft's order from who made the first rounds' picks.
 * Pick trades mean a team can hold more than one pick of a round (or none), so every team is
 * given the slot where it owns the most of that slot's picks, and the best overall assignment wins.
 * `picks` is the team that made each pick, in pick order, for whole rounds.
 */
export function draftOrderFromPicks(picks: string[], teams: string[]): Record<string, number> | undefined {
  const n = teams.length;
  if (!n || picks.length < n || picks.length % n) return undefined;
  const byKey = new Map(teams.map((t, i) => [teamKey(t), i]));
  const score = teams.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < picks.length; i++) {
    const round = Math.floor(i / n);
    const j = i % n;
    const slot = round % 2 === 0 ? j : n - 1 - j;
    const team = byKey.get(teamKey(picks[i]!));
    if (team === undefined) return undefined;
    score[team]![slot]! += 1;
  }
  let best: number[] | undefined;
  let bestScore = -1;
  const used = new Array<boolean>(n).fill(false);
  const cur: number[] = [];
  const walk = (team: number, total: number) => {
    if (team === n) {
      if (total > bestScore) {
        bestScore = total;
        best = [...cur];
      }
      return;
    }
    for (let s = 0; s < n; s++) {
      if (used[s]) continue;
      used[s] = true;
      cur[team] = s;
      walk(team + 1, total + score[team]![s]!);
      used[s] = false;
    }
  };
  walk(0, 0);
  if (!best) return undefined;
  return Object.fromEntries(teams.map((t, i) => [t, best![i]! + 1]));
}
