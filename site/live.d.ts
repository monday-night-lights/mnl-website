/** Types for live.js, so tests can import it. */
export function isStreamNight(
  game: { id: string; type: string; week?: string; date: string; status: string; homeTeamId: string; awayTeamId: string },
  games: object[],
  today: string,
): boolean;
export function streamPlayer(host: string): string;
export function stageHtml(
  status: string,
  score: { home: number; away: number },
  away: string,
  home: string,
): { state: 'soon' | 'live' | 'final'; headline: string; label: string };
export function mountStream(fresh: (path: string) => Promise<unknown>, game: object, names: Record<string, string>): void;
