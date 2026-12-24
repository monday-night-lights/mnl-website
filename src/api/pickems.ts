/**
 * Pick'em: pick the winner of every game on a night. Any signed-in league player can play.
 * Picks close at 9pm Eastern (same deadline as fantasy). Everyone's picks show after that.
 */
import type { Game } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { pickDeadline } from '../engine/fantasy.js';
import { pickemStandings, scorePickems } from '../engine/pickems.js';
import { loadPlayers, requireCaller } from './auth.js';
import { putItem, query } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { getSeason, seasonGames } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

interface PickemItem {
  seasonId: string;
  date: string;
  playerId: string;
  /** gameId -> team the player thinks will win. */
  picks: Record<string, string>;
  savedAt: string;
}

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const regular = (games: Game[]) => games.filter((g) => g.type === 'REGULAR');
const allPickems = (seasonId: string) => query<PickemItem>(`SEASON#${seasonId}`, { prefix: prefixes.pickems });
const gameView = (g: Game) => ({ id: g.id, time: g.time ?? null, homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId, status: g.status, winnerTeamId: g.winnerTeamId ?? null });

const nightRoute: Handler = async (event, { id, date }) => {
  if (!isDate(date)) throw new HttpError(400, 'Date should look like 2027-04-05');
  await getSeason(id!);
  const games = regular(await seasonGames(id!)).filter((g) => g.date === date);
  if (!games.length) throw new HttpError(404, `No games on ${date}`);
  const deadline = pickDeadline(date);
  const open = Date.now() < deadline.getTime();
  const all = (await allPickems(id!)).filter((p) => p.date === date);
  const caller = await requireCaller(event).catch(() => undefined);
  const me = caller?.player?.id;
  // How the league picked, only once picks are closed.
  const split = open
    ? null
    : Object.fromEntries(games.map((g) => [g.id, { [g.homeTeamId]: all.filter((p) => p.picks[g.id] === g.homeTeamId).length, [g.awayTeamId]: all.filter((p) => p.picks[g.id] === g.awayTeamId).length }]));
  return respond(200, {
    date,
    deadline: deadline.toISOString(),
    open,
    games: games.map(gameView),
    canPlay: !!me,
    myPicks: me ? (all.find((p) => p.playerId === me)?.picks ?? null) : null,
    split,
  });
};

const saveRoute: Handler = async (event, { id, date }) => {
  const c = await requireCaller(event);
  if (!c.player) throw new HttpError(403, 'Link your email to a league player to play', 'NOT_LINKED');
  if (!isDate(date)) throw new HttpError(400, 'Date should look like 2027-04-05');
  await getSeason(id!);
  const games = regular(await seasonGames(id!)).filter((g) => g.date === date);
  if (!games.length) throw new HttpError(404, `No games on ${date}`);
  if (Date.now() >= pickDeadline(date).getTime()) throw new HttpError(409, 'Picks closed at 9pm Eastern', 'PICKS_CLOSED');
  const body = parseBody(event).picks;
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Send picks as { gameId: teamId }');
  const picks: Record<string, string> = {};
  for (const [gameId, teamId] of Object.entries(body as Record<string, unknown>)) {
    const g = games.find((x) => x.id === gameId);
    if (!g) throw new HttpError(400, `Game ${gameId} is not on ${date}`);
    if (teamId !== g.homeTeamId && teamId !== g.awayTeamId) throw new HttpError(400, 'Pick one of the two teams playing');
    picks[gameId] = teamId as string;
  }
  if (!Object.keys(picks).length) throw new HttpError(400, 'Pick at least one game');
  const item: PickemItem = { seasonId: id!, date, playerId: c.player.id, picks, savedAt: new Date().toISOString() };
  await putItem({ ...item, ...keys.pickem(id!, date, c.player.id) });
  return respond(200, { picks });
};

/** Season table: correct picks over the games that are final. */
const seasonRoute: Handler = async (_e, { id }) => {
  await getSeason(id!);
  const [games, items, players] = await Promise.all([seasonGames(id!).then(regular), allPickems(id!), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const totals = new Map<string, { entrantId: string; correct: number; decided: number }>();
  for (const p of items) {
    const night = games.filter((g) => g.date === p.date);
    const s = scorePickems(p.picks, night);
    const t = totals.get(p.playerId) ?? { entrantId: p.playerId, correct: 0, decided: 0 };
    t.correct += s.correct;
    t.decided += s.decided;
    totals.set(p.playerId, t);
  }
  return respond(200, { standings: pickemStandings([...totals.values()]).map((r) => ({ ...r, displayName: names.get(r.entrantId) ?? r.entrantId })) });
};

export const pickemRoutes: Array<[string, string, Handler]> = [
  ['GET', '/seasons/:id/pickems', seasonRoute],
  ['GET', '/seasons/:id/pickems/:date', nightRoute],
  ['PUT', '/seasons/:id/pickems/:date', saveRoute],
];
