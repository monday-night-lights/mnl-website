/**
 * Awards and accolades: weekly stars, the annual ceremony awards and championships
 * (Stanley Keg in Fall, Mini Keg in Spring). One Award item per player, so a championship
 * for a team is one item for each player on it.
 *
 * Saving is idempotent (ids are derived from what the award is), so the Stars of the week
 * page can POST a result any number of times without making duplicates.
 */
import type { Award, AwardKind, RosterStint } from '../model/types.js';
import { keys, LEAGUE_PK, prefixes } from '../model/keys.js';
import { loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { batchWrite, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { slug } from './ids.js';
import { forgetCached, getSeason } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const admin = async (event: HttpEvent) => requireAdmin(await requireCaller(event));
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const KINDS: AwardKind[] = ['WEEKLY', 'ANNUAL', 'CHAMPION'];

export const WEEKLY_NAME = 'Star of the Week';
export const championName = (type: string) => (type === 'SPRING' ? 'Mini Keg' : 'Stanley Keg');

export function awardId(a: Pick<Award, 'kind' | 'name' | 'year' | 'seasonId' | 'date' | 'playerId'>): string {
  return [a.kind.toLowerCase(), slug(a.name), a.year, a.seasonId ?? '', a.date ?? '', a.playerId].filter((x) => x !== '').join('~');
}

const listRoute: Handler = async (event) => {
  const q = event.queryStringParameters ?? {};
  const [items, players] = await Promise.all([query<Award>(LEAGUE_PK, { prefix: prefixes.awards }), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const awards = items
    .filter((a) => (!q.year || String(a.year) === q.year) && (!q.kind || a.kind === q.kind.toUpperCase()) && (!q.seasonId || a.seasonId === q.seasonId))
    .sort((a, b) => (String(a.SK) < String(b.SK) ? 1 : -1))
    .map((a) => ({ ...strip(a), displayName: names.get(a.playerId) ?? a.playerId }));
  return respond(200, { awards }, 30);
};

const addRoute: Handler = async (event) => {
  await admin(event);
  const b = parseBody(event);
  const kind = (text(b.kind)?.toUpperCase() ?? 'ANNUAL') as AwardKind;
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  const seasonId = text(b.seasonId);
  const season = seasonId ? await getSeason(seasonId) : undefined;
  const date = b.date === undefined || b.date === null || b.date === '' ? undefined : (b.date as string);
  if (date !== undefined && !isDate(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
  if (kind === 'WEEKLY' && !date) throw new HttpError(400, 'A weekly star needs the date of the game night');
  if (kind === 'CHAMPION' && !season) throw new HttpError(400, 'A championship needs the season');
  const name = (text(b.name) ?? (kind === 'WEEKLY' ? WEEKLY_NAME : kind === 'CHAMPION' ? championName(season!.type) : undefined))?.slice(0, 60);
  if (!name) throw new HttpError(400, 'The award needs a name, like MVP');
  const year = Number(b.year ?? (date ? date.slice(0, 4) : season?.year));
  if (!Number.isInteger(year) || year < 1990 || year > 2100) throw new HttpError(400, 'year must be a four digit year');
  const teamId = text(b.teamId);
  const note = text(b.note)?.slice(0, 300);

  let playerIds = Array.isArray(b.playerIds) ? (b.playerIds as unknown[]).filter((p): p is string => typeof p === 'string') : [];
  if (!playerIds.length && kind === 'CHAMPION' && teamId) {
    // The whole team: everyone who was rostered for them this season.
    const stints = await query<RosterStint>(`SEASON#${seasonId}`, { prefix: prefixes.stints });
    playerIds = stints.filter((s) => s.teamId === teamId).map((s) => s.playerId);
    if (!playerIds.length) throw new HttpError(404, `No players found on ${teamId} in ${season!.name}`);
  }
  playerIds = [...new Set(playerIds)];
  if (!playerIds.length) throw new HttpError(400, 'Pick at least one player');
  if (playerIds.length > 60) throw new HttpError(400, 'That is too many players for one award');
  const known = new Set((await loadPlayers()).map((p) => p.id));
  const unknown = playerIds.find((p) => !known.has(p));
  if (unknown) throw new HttpError(404, `No player ${unknown}`);

  const now = new Date().toISOString();
  const puts: Array<{ PK: string; SK: string; [k: string]: unknown }> = [];
  const awards: Award[] = playerIds.map((playerId) => {
    const base = { kind, name, year, ...(seasonId ? { seasonId } : {}), ...(date ? { date } : {}), playerId };
    return { id: awardId(base), ...base, ...(teamId ? { teamId } : {}), ...(note ? { note } : {}), createdAt: now };
  });
  for (const a of awards) {
    puts.push({ ...a, ...keys.award(year, a.id) });
    puts.push({ ...a, ...keys.playerAward(a.playerId, year, a.id) });
  }
  await batchWrite(puts);
  forgetCached('');
  return respond(201, { awards });
};

const removeRoute: Handler = async (event, { id }) => {
  await admin(event);
  const found = (await query<Award>(LEAGUE_PK, { prefix: prefixes.awards })).find((a) => a.id === id);
  if (!found) return respond(200, { removed: false });
  await batchWrite([], [keys.award(found.year, found.id), keys.playerAward(found.playerId, found.year, found.id)]);
  forgetCached('');
  return respond(200, { removed: true });
};

export const awardRoutes: Array<[string, string, Handler]> = [
  ['GET', '/awards', listRoute],
  ['POST', '/awards', addRoute],
  ['DELETE', '/awards/:id', removeRoute],
];
