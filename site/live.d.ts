/** Types for live.js, so tests can import it. */
export function isStreamNight(
  game: { id: string; type: string; week?: string; date: string; status: string; homeTeamId: string; awayTeamId: string },
  games: object[],
  today: string,
): boolean;
export function streamPlayer(host: string): string;
