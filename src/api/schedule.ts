/**
 * Commissioner's schedule builder: save a work-in-progress schedule for a season
 * and publish it as Scheduled games.
 *
 * The builder (site/schedule-core.js) builds the rounds, slots, weeks off and
 * balance in the browser. The server keeps the draft as sent, so a half-finished
 * schedule survives a refresh, and turns the final list of games into Game records.
 * Balance is advice for the commissioner, so nothing here refuses an unbalanced schedule.
 */
import type { Game, ScheduleDraft, ScheduleSlot, SeasonTeam } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { requireAdmin, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { forgetCached, getSeason, listTeams, seasonGames, seasonSlots } from './read.js';
import { gameId } from '../import/sheet-game-log.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const MAX_GAMES = 400;
const MAX_DRAFT_BYTES = 200_000;

async function seasonTeamIds(id: string): Promise<string[]> {
  const teams = await query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams });
  return teams.sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).map((t) => t.teamId);
}

function checkPlan(plan: unknown, teamIds: string[]): Record<string, unknown> {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new HttpError(400, 'plan must be an object');
  const p = plan as Record<string, unknown>;
  if (JSON.stringify(p).length > MAX_DRAFT_BYTES) throw new HttpError(400, 'plan is too large');
  if (!Array.isArray(p.teamIds) || p.teamIds.some((t) => !teamIds.includes(String(t)))) throw new HttpError(400, 'plan has a team that is not in this season');
  if (!isDate(p.startDate)) throw new HttpError(400, 'plan.startDate must be YYYY-MM-DD');
  if (!Number.isInteger(p.rotations) || (p.rotations as number) < 1 || (p.rotations as number) > 12) throw new HttpError(400, 'plan.rotations must be 1 to 12');
  for (const k of ['slots', 'order', 'skips', 'weeks'] as const) if (!Array.isArray(p[k])) throw new HttpError(400, `plan.${k} must be a list`);
  return p;
}

const getScheduleRoute: Handler = async (event, { id }) => {
  requireAdmin(await requireCaller(event));
  const season = await getSeason(id!);
  const [teamIds, teams, draft, games] = await Promise.all([
    seasonTeamIds(id!),
    listTeams(),
    getItem<ScheduleDraft>(keys.scheduleDraft(id!)),
    seasonGames(id!),
  ]);
  return respond(200, {
    season: { id: season.id, name: season.name, type: season.type, startDate: season.startDate, gamesPerTeam: season.gamesPerTeam },
    teams: teamIds.map((t) => ({ id: t, name: teams.find((x) => x.id === t)?.name ?? t })),
    draft: draft ? { plan: draft.plan, updatedAt: draft.updatedAt } : null,
    published: { scheduled: games.filter((g) => g.status === 'SCHEDULED').length, played: games.filter((g) => g.status !== 'SCHEDULED').length },
  });
};

const saveDraftRoute: Handler = async (event, { id }) => {
  const caller = await requireCaller(event);
  requireAdmin(caller);
  await getSeason(id!);
  const plan = checkPlan(parseBody(event).plan, await seasonTeamIds(id!));
  const draft: ScheduleDraft = { seasonId: id!, plan, updatedAt: new Date().toISOString(), ...(caller.player?.id ? { updatedBy: caller.player.id } : {}) };
  await putItem({ ...draft, ...keys.scheduleDraft(id!) });
  return respond(200, { updatedAt: draft.updatedAt });
};

function parseSlots(raw: unknown, seasonId: string, teams: Set<string>): ScheduleSlot[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'slots must be a list');
  if (raw.length > MAX_GAMES) throw new HttpError(400, `At most ${MAX_GAMES} slots`);
  const ids = new Set<string>();
  return (raw as Array<Record<string, unknown>>).map((x, i) => {
    const row = `Slot ${i + 1}`;
    const id = typeof x.id === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(x.id) ? x.id : undefined;
    if (!id || ids.has(id)) throw new HttpError(400, `${row}: needs its own id`);
    ids.add(id);
    if (x.kind !== 'PLAYOFF' && x.kind !== 'EVENT') throw new HttpError(400, `${row}: kind must be PLAYOFF or EVENT`);
    const name = typeof x.name === 'string' ? x.name.trim().slice(0, 40) : '';
    if (!name) throw new HttpError(400, `${row}: needs a name`);
    if (!isDate(x.date)) throw new HttpError(400, `${row}: date must be YYYY-MM-DD`);
    if (x.time !== undefined && x.time !== null && x.time !== '' && !isTime(x.time)) throw new HttpError(400, `${row}: time must be HH:MM`);
    const slot: ScheduleSlot = { id, seasonId, kind: x.kind, name, date: x.date };
    if (typeof x.label === 'string' && x.label.trim()) slot.label = x.label.trim().slice(0, 30);
    if (isTime(x.time)) slot.time = x.time;
    if (typeof x.rink === 'string' && x.rink.trim()) slot.rink = x.rink.trim().slice(0, 40);
    for (const side of ['homeTeamId', 'awayTeamId'] as const) {
      const t = x[side];
      if (t === undefined || t === null || t === '') continue;
      if (typeof t !== 'string' || !teams.has(t)) throw new HttpError(400, `${row}: team is not in this season`);
      slot[side] = t;
    }
    return slot;
  });
}

/**
 * Create the season's scheduled games: regular-season nights and any playoff games whose
 * teams are known. Games published before that have not started are replaced by the new list.
 * Games with no matchup yet (and special events) are published as slots so the public schedule shows them.
 * Games that have started or finished are never changed or removed, so the commissioner can come
 * back after the regular season to fill in playoff teams and publish again.
 */
const publishRoute: Handler = async (event, { id }) => {
  const caller = await requireCaller(event);
  requireAdmin(caller);
  await getSeason(id!);
  const b = parseBody(event);
  const teamIds = await seasonTeamIds(id!);
  const plan = checkPlan(b.plan, teamIds);
  if (!Array.isArray(b.games) || !b.games.length) throw new HttpError(400, 'games must be a list');
  if (b.games.length > MAX_GAMES) throw new HttpError(400, `At most ${MAX_GAMES} games`);

  const teams = new Set(teamIds);
  const nights = new Map<string, Set<string>>();
  const games: Game[] = (b.games as Array<Record<string, unknown>>).map((g, i) => {
    const row = `Game ${i + 1}`;
    const home = String(g.homeTeamId);
    const away = String(g.awayTeamId);
    if (!teams.has(home) || !teams.has(away)) throw new HttpError(400, `${row}: team is not in this season`);
    if (home === away) throw new HttpError(400, `${row}: a team cannot play itself`);
    if (!isDate(g.date)) throw new HttpError(400, `${row}: date must be YYYY-MM-DD`);
    if (g.time !== undefined && g.time !== null && !isTime(g.time)) throw new HttpError(400, `${row}: time must be HH:MM`);
    const seen = nights.get(g.date) ?? new Set<string>();
    if (seen.has(home) || seen.has(away)) throw new HttpError(400, `${row}: a team is in two games on ${g.date}`);
    seen.add(home).add(away);
    nights.set(g.date, seen);
    if (g.type !== undefined && g.type !== 'REGULAR' && g.type !== 'PLAYOFF') throw new HttpError(400, `${row}: type must be REGULAR or PLAYOFF`);
    const game: Game = { id: gameId(id!, g.date, home, away), seasonId: id!, type: g.type === 'PLAYOFF' ? 'PLAYOFF' : 'REGULAR', date: g.date, homeTeamId: home, awayTeamId: away, status: 'SCHEDULED' };
    if (typeof g.week === 'string' && g.week.trim()) game.week = g.week.trim().slice(0, 40);
    if (isTime(g.time)) game.time = g.time;
    if (typeof g.rink === 'string' && g.rink.trim()) game.rink = g.rink.trim().slice(0, 40);
    return game;
  });
  const slots = parseSlots(b.slots, id!, teams);
  if (new Set(games.map((g) => g.id)).size !== games.length) throw new HttpError(400, 'The same game is listed twice on one night');

  const existing = await seasonGames(id!);
  const locked = new Set(existing.filter((g) => g.status !== 'SCHEDULED').map((g) => g.id));
  const fresh = games.filter((g) => !locked.has(g.id));
  const gone = existing.filter((g) => g.status === 'SCHEDULED' && !games.some((n) => n.id === g.id));
  await batchWrite(
    fresh.flatMap((g) => [{ ...g, ...keys.game(g.id) }, { ...g, ...keys.seasonGame(id!, g.date, g.id) }]),
    gone.flatMap((g) => [keys.game(g.id), keys.seasonGame(id!, g.date, g.id)]),
  );
  // Slots (playoff games with no matchup yet, and events) are always replaced as a whole.
  const oldSlots = await seasonSlots(id!);
  await batchWrite(
    slots.map((x) => ({ ...x, ...keys.scheduleSlot(id!, x.date, x.id) })),
    oldSlots.filter((o) => !slots.some((x) => x.id === o.id && x.date === o.date)).map((o) => keys.scheduleSlot(id!, o.date, o.id)),
  );
  const draft: ScheduleDraft = { seasonId: id!, plan, updatedAt: new Date().toISOString(), ...(caller.player?.id ? { updatedBy: caller.player.id } : {}) };
  await putItem({ ...draft, ...keys.scheduleDraft(id!) });
  forgetCached(`season:${id}:`);
  forgetCached('');
  return respond(200, { created: fresh.length, removed: gone.length, untouched: locked.size, slots: slots.length });
};

export const scheduleRoutes: Array<[string, string, Handler]> = [
  ['GET', '/seasons/:id/schedule', getScheduleRoute],
  ['POST', '/seasons/:id/schedule/draft', saveDraftRoute],
  ['POST', '/seasons/:id/schedule/publish', publishRoute],
];
