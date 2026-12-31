export function eloSeries(nights: { ratings: Record<string, number> }[], teamIds: string[]): { id: string; values: number[]; now: number; last: number }[];
export function spreadLabels(ys: number[], gap: number, min: number, max: number): number[];
export function drawElo(box: unknown, opts: unknown): void;
