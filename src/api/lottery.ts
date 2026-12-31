// Draft lottery for a season (docs/season-setup.md). Anyone can read it, so the stream can show it;
// only the commissioner records balls and turns the result into the draft order.
import type { SeasonTeam } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { lotteryPicks } from '../engine/lottery.js';
import { requireAdmin, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { forgetCached, getSeason, listTeams } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

const admin = async (event: HttpEvent) => requireAdmin(await requireCaller(event));

async function load(seasonId: string) {
  const [season, seasonTeams, item, teams] = await Promise.all([
    getSeason(seasonId),
    query<SeasonTeam>(`SEASON#${seasonId}`, { prefix: prefixes.teams }),
    getItem<{ draws: string[] }>(keys.lottery(seasonId)),
    listTeams(),
  ]);
  const ordered = [...seasonTeams].sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.teamId.localeCompare(b.teamId));
  return { season, seasonTeams: ordered, draws: item?.draws ?? [], names: new Map(teams.map((t) => [t.id, t.name])) };
}

function view({ season, seasonTeams, draws, names }: Awaited<ReturnType<typeof load>>) {
  const picks = lotteryPicks(seasonTeams.map((t) => t.teamId), draws);
  return {
    season: { id: season.id, name: season.name },
    teams: seasonTeams.map((t) => ({ id: t.teamId, name: names.get(t.teamId) ?? t.teamId, order: t.order ?? null })),
    draws,
    picks,
    done: picks.length > 0 && picks.every((p) => p.teamId),
  };
}

async function save(seasonId: string, draws: string[]) {
  const item = { draws, ...keys.lottery(seasonId) };
  await putItem(item);
}

const readRoute: Handler = async (_e, { id }) => respond(200, view(await load(id!)));

const drawRoute: Handler = async (event, { id }) => {
  await admin(event);
  const cur = await load(id!);
  const { teamId } = parseBody(event);
  if (!cur.seasonTeams.some((t) => t.teamId === teamId)) throw new HttpError(400, 'That team is not in this season');
  if (view(cur).done) throw new HttpError(409, 'The lottery is finished', 'LOTTERY_DONE');
  cur.draws = [...cur.draws, teamId as string];
  await save(id!, cur.draws);
  return respond(200, view(cur));
};

const undoRoute: Handler = async (event, { id }) => {
  await admin(event);
  const cur = await load(id!);
  cur.draws = cur.draws.slice(0, -1);
  await save(id!, cur.draws);
  return respond(200, view(cur));
};

const clearRoute: Handler = async (event, { id }) => {
  await admin(event);
  const cur = await load(id!);
  cur.draws = [];
  await save(id!, cur.draws);
  return respond(200, view(cur));
};

/** Make the lottery result the season's draft order. */
const applyRoute: Handler = async (event, { id }) => {
  await admin(event);
  const cur = await load(id!);
  const result = view(cur);
  if (!result.done) throw new HttpError(409, 'Finish the lottery first', 'LOTTERY_OPEN');
  const pick = new Map(result.picks.map((p) => [p.teamId!, p.pick]));
  const next = cur.seasonTeams
    .map((t) => ({ ...(strip(t) as SeasonTeam), order: pick.get(t.teamId)!, ...keys.seasonTeam(id!, t.teamId) }))
    .sort((a, b) => a.order - b.order);
  await batchWrite(next);
  cur.seasonTeams = next;
  forgetCached(`season:${id}:`);
  return respond(200, view(cur));
};

export const lotteryRoutes: [string, string, Handler][] = [
  ['GET', '/seasons/:id/lottery', readRoute],
  ['POST', '/seasons/:id/lottery', drawRoute],
  ['DELETE', '/seasons/:id/lottery/last', undoRoute],
  ['DELETE', '/seasons/:id/lottery', clearRoute],
  ['POST', '/seasons/:id/lottery/order', applyRoute],
];
