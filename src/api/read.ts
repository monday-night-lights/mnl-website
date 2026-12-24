import type { Game, Player, ScheduleSlot, Season, SeasonTotal, StatLine, Team } from '../model/types.js';
import { LEAGUE_PK, keys, prefixes } from '../model/keys.js';
import { getItem, query } from './db.js';
import { HttpError } from './http.js';

interface CacheEntry<T> {
  at: number;
  value: T;
}
const cache = new Map<string, CacheEntry<unknown>>();

/** Short in-memory cache so a busy game night does not re-read 60+ partitions per request. */
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key) as CacheEntry<T> | undefined;
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function forgetCached(prefix: string) {
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}

export async function listSeasons(): Promise<Season[]> {
  const items = await query<Season>(LEAGUE_PK, { prefix: prefixes.seasons });
  return items.sort((a, b) => b.year - a.year || (a.type < b.type ? -1 : 1));
}

export async function getSeason(id: string): Promise<Season> {
  const s = await getItem<Season>(keys.season(id));
  if (!s) throw new HttpError(404, `No season ${id}`);
  return s;
}

export async function listTeams(): Promise<Team[]> {
  return query<Team>(LEAGUE_PK, { prefix: prefixes.teams });
}

export async function seasonGames(seasonId: string): Promise<Game[]> {
  const items = await query<Game>(`SEASON#${seasonId}`, { prefix: prefixes.games });
  return items.sort((a, b) => (a.date + (a.time ?? '') < b.date + (b.time ?? '') ? -1 : 1));
}

export async function seasonSlots(seasonId: string): Promise<ScheduleSlot[]> {
  const items = await query<ScheduleSlot>(`SEASON#${seasonId}`, { prefix: prefixes.slots });
  return items.sort((a, b) => (a.date + (a.time ?? '') < b.date + (b.time ?? '') ? -1 : 1));
}

export async function seasonTotals(seasonId: string): Promise<SeasonTotal[]> {
  return query<SeasonTotal>(`SEASON#${seasonId}`, { prefix: prefixes.totals });
}

/**
 * Every StatLine in a season: one query per finished game, a few at a time.
 * Standings and player stats both need these, so they share one short-lived copy
 * (cleared with the rest of the season's cache whenever a game changes).
 */
export async function seasonStatLines(seasonId: string, games: Game[]): Promise<StatLine[]> {
  return cached(`season:${seasonId}:lines`, 15_000, async () => {
    const finals = games.filter((g) => g.status === 'FINAL');
    const out: StatLine[] = [];
    let next = 0;
    const worker = async () => {
      while (next < finals.length) {
        const g = finals[next++]!;
        out.push(...(await query<StatLine>(`GAME#${g.id}`, { prefix: prefixes.lines })));
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, finals.length) }, worker));
    return out;
  });
}

/** Player records without the private email address. */
export function publicPlayer(p: Player) {
  const { email: _email, isAdmin: _admin, PK: _pk, SK: _sk, ...rest } = p as Player & { PK?: string; SK?: string };
  return rest;
}
