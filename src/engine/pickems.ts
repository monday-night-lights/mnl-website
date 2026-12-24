/**
 * Pick'em: pick the winner of every game on a night, straight up (overtime and shootout wins count).
 * One point for each correct pick. Games that are not final yet do not count either way.
 */
export interface PickemGame {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  status: string;
  winnerTeamId?: string;
}

export function scorePickems(picks: Record<string, string>, games: PickemGame[]): { correct: number; decided: number } {
  let correct = 0;
  let decided = 0;
  for (const g of games) {
    const pick = picks[g.id];
    if (!pick || g.status !== 'FINAL' || !g.winnerTeamId) continue;
    decided++;
    if (pick === g.winnerTeamId) correct++;
  }
  return { correct, decided };
}

export interface PickemRow {
  entrantId: string;
  correct: number;
  decided: number;
  rank: number;
}

/** Most correct first, then the better percentage (fewer misses), then id so the order never wobbles. Ties share a rank. */
export function pickemStandings(rows: { entrantId: string; correct: number; decided: number }[]): PickemRow[] {
  const pct = (r: { correct: number; decided: number }) => (r.decided ? r.correct / r.decided : 0);
  const sorted = [...rows].sort((a, b) => b.correct - a.correct || pct(b) - pct(a) || (a.entrantId < b.entrantId ? -1 : 1));
  let rank = 0;
  return sorted.map((r, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.correct !== r.correct || pct(prev) !== pct(r)) rank = i + 1;
    return { ...r, rank };
  });
}
