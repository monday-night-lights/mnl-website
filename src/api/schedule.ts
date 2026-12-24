/**
 * Commissioner's schedule builder: save a work-in-progress schedule for a season
 * and publish it as Scheduled games.
 *
 * The builder (site/schedule-core.js) builds the rounds, slots, weeks off and
 * balance in the browser. The server keeps the draft as sent, so a half-finished
 * schedule survives a refresh, and turns the final list of games into Game records.
 * Balance is advice for the commissioner, so nothing here refuses an unbalanced schedule.
 */
import type { Game, ScheduleDraft, SeasonTeam } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { requireAdmin, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { forgetCached, getSeason, listTeams, seasonGames } from './read.js';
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
  const regular = games.filter((g) => g.type === 'REGULAR');
  return respond(200, {
    season: { id: season.id, name: season.name, type: season.type, startDate: season.startDate, gamesPerTeam: season.gamesPerTeam },
    teams: teamIds.map((t) => ({ id: t, name: teams.find((x) => x.id === t)?.name ?? t })),
    draft: draft ? { plan: draft.plan, updatedAt: draft.updatedAt } : null,
    published: { scheduled: regular.filter((g) => g.status === 'SCHEDULED').length, played: regular.filter((g) => g.status !== 'SCHEDULED').length },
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

/**
 * Create the season's regular-season games. Replaces any games that were published
 * before and have not started. Games that have started or finished are never touched:
 * if there are any, the schedule is locked.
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
    const game: Game = { id: gameId(id!, g.date, home, away), seasonId: id!, type: 'REGULAR', date: g.date, homeTeamId: home, awayTeamId: away, status: 'SCHEDULED' };
    if (typeof g.week === 'string' && g.week.trim()) game.week = g.week.trim().slice(0, 40);
    if (isTime(g.time)) game.time = g.time;
    if (typeof g.rink === 'string' && g.rink.trim()) game.rink = g.rink.trim().slice(0, 40);
    return game;
  });
  if (new Set(games.map((g) => g.id)).size !== games.length) throw new HttpError(400, 'The same game is listed twice on one night');

  const existing = (await seasonGames(id!)).filter((g) => g.type === 'REGULAR');
  const started = existing.filter((g) => g.status !== 'SCHEDULED');
  if (started.length) {
    throw new HttpError(409, `${started.length} game${started.length === 1 ? ' has' : 's have'} been played or started, so the schedule is locked.`, 'SCHEDULE_LOCKED');
  }
  const gone = existing.filter((g) => !games.some((n) => n.id === g.id));
  await batchWrite(
    games.flatMap((g) => [{ ...g, ...keys.game(g.id) }, { ...g, ...keys.seasonGame(id!, g.date, g.id) }]),
    gone.flatMap((g) => [keys.game(g.id), keys.seasonGame(id!, g.date, g.id)]),
  );
  const draft: ScheduleDraft = { seasonId: id!, plan, updatedAt: new Date().toISOString(), ...(caller.player?.id ? { updatedBy: caller.player.id } : {}) };
  await putItem({ ...draft, ...keys.scheduleDraft(id!) });
  forgetCached(`season:${id}:`);
  forgetCached('');
  return respond(200, { created: games.length, removed: gone.length });
};

export const scheduleRoutes: Array<[string, string, Handler]> = [
  ['GET', '/seasons/:id/schedule', getScheduleRoute],
  ['POST', '/seasons/:id/schedule/draft', saveDraftRoute],
  ['POST', '/seasons/:id/schedule/publish', publishRoute],
];
