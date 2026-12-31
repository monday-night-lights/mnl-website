// The draft lottery. Balls are drawn by hand, one team each; a team's second ball gives it the
// latest pick still open, so the last team without two balls picks first.

export interface LotteryPick {
  pick: number;
  teamId: string | null;
}

export function lotteryPicks(teamIds: string[], draws: string[]): LotteryPick[] {
  const balls = new Map<string, number>();
  const placed: string[] = [];
  for (const id of draws) {
    if (!teamIds.includes(id)) continue;
    const n = (balls.get(id) ?? 0) + 1;
    balls.set(id, n);
    if (n === 2) placed.push(id);
  }
  // With one team left there is nothing more to draw for.
  if (teamIds.length > 1 && placed.length === teamIds.length - 1) placed.push(teamIds.find((t) => !placed.includes(t))!);
  return teamIds.map((_, i) => ({ pick: i + 1, teamId: placed[teamIds.length - 1 - i] ?? null }));
}
