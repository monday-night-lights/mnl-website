/**
 * Pick'em: pick the winner of every game on a night in a Fall season, regular season and playoffs. Any signed-in league player can play.
 * Picks close at 9pm Eastern (same deadline as fantasy). Everyone's picks show after that.
 * Free unless the commissioner sets a season fee; then players sign up first and the fee goes on their dues.
 */
import type { DuesEntry, Game } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { pickDeadline } from '../engine/fantasy.js';
import { DEFAULT_SPLIT, prizePlan, type Split } from '../engine/prizes.js';
import { pickemStandings, scorePickems } from '../engine/pickems.js';
import { loadPlayers, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query } from './db.js';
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

export async function pickemSettings(seasonId: string) {
  const s = await getItem<{ entryFee?: number; enabled?: boolean; split?: Split }>(keys.pickemSettings(seasonId));
  return { entryFee: s?.entryFee ?? 0, enabled: s?.enabled !== false, split: s?.split ?? DEFAULT_SPLIT };
}
const feeFor = async (seasonId: string) => (await pickemSettings(seasonId)).entryFee;
const mustBeOn = async (seasonId: string) => {
  if (!(await pickemSettings(seasonId)).enabled) throw new HttpError(409, "Pick'Em is not running this season", 'OFF');
};
const hasJoined = async (seasonId: string, playerId: string) => !!(await getItem(keys.pickemEntry(seasonId, playerId)));

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const allPickems = (seasonId: string) => query<PickemItem>(`SEASON#${seasonId}`, { prefix: prefixes.pickems });
const gameView = (g: Game) => ({ id: g.id, time: g.time ?? null, homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId, status: g.status, winnerTeamId: g.winnerTeamId ?? null });

const nightRoute: Handler = async (event, { id, date }) => {
  if (!isDate(date)) throw new HttpError(400, 'Date should look like 2027-04-05');
  await getSeason(id!);
  const games = (await seasonGames(id!)).filter((g) => g.date === date);
  if (!games.length) throw new HttpError(404, `No games on ${date}`);
  const deadline = pickDeadline(date);
  const open = Date.now() < deadline.getTime();
  const all = (await allPickems(id!)).filter((p) => p.date === date);
  const caller = await requireCaller(event).catch(() => undefined);
  const me = caller?.player?.id;
  const fee = await feeFor(id!);
  const joined = me && fee > 0 ? await hasJoined(id!, me) : false;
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
    entryFee: fee,
    joined,
    myPicks: me ? (all.find((p) => p.playerId === me)?.picks ?? null) : null,
    split,
  });
};

const saveRoute: Handler = async (event, { id, date }) => {
  const c = await requireCaller(event);
  if (!c.player) throw new HttpError(403, 'Link your email to a league player to play', 'NOT_LINKED');
  if (!isDate(date)) throw new HttpError(400, 'Date should look like 2027-04-05');
  const season = await getSeason(id!);
  if (season.type !== 'FALL') throw new HttpError(409, "Pick'Em is a Fall season game", 'NOT_FALL');
  const games = (await seasonGames(id!)).filter((g) => g.date === date);
  if (!games.length) throw new HttpError(404, `No games on ${date}`);
  if (Date.now() >= pickDeadline(date).getTime()) throw new HttpError(409, 'Picks closed at 9pm Eastern', 'PICKS_CLOSED');
  await mustBeOn(id!);
  if ((await feeFor(id!)) > 0 && !(await hasJoined(id!, c.player.id))) throw new HttpError(409, "Sign up for Pick'Em first", 'NOT_JOINED');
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

/** Sign up for a paid Pick'Em. The fee goes on the player's dues, once per season. */
const joinRoute: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  if (!c.player) throw new HttpError(403, 'Link your email to a league player to play', 'NOT_LINKED');
  const season = await getSeason(id!);
  if (season.type !== 'FALL') throw new HttpError(409, "Pick'Em is a Fall season game", 'NOT_FALL');
  if (parseBody(event).agree !== true) throw new HttpError(400, 'You need to agree to pay the entry fee to join', 'AGREE');
  await mustBeOn(id!);
  const fee = await feeFor(id!);
  if (!(fee > 0) || (await hasJoined(id!, c.player.id))) return respond(200, { joined: true });
  const now = new Date().toISOString();
  const charge: DuesEntry = { id: `pick-${id}`, playerId: c.player.id, kind: 'CHARGE', amountCents: Math.round(fee * 100), date: now.slice(0, 10), label: `${season.name} Pick'Em`, seasonId: id!, createdAt: now, createdBy: c.email };
  await batchWrite([
    { ...{ seasonId: id!, playerId: c.player.id, joinedAt: now, agreedFee: fee }, ...keys.pickemEntry(id!, c.player.id) },
    { ...charge, ...keys.dues(charge.playerId, charge.date, charge.id) },
  ]);
  return respond(200, { joined: true });
};

/** Season table: correct picks over the games that are final. */
async function tally(seasonIds: string[]) {
  const players = await loadPlayers();
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const totals = new Map<string, { entrantId: string; correct: number; decided: number }>();
  for (const sid of seasonIds) {
    const [games, items] = await Promise.all([seasonGames(sid), allPickems(sid)]);
    for (const p of items) {
      const s = scorePickems(p.picks, games.filter((g) => g.date === p.date));
      const t = totals.get(p.playerId) ?? { entrantId: p.playerId, correct: 0, decided: 0 };
      t.correct += s.correct;
      t.decided += s.decided;
      totals.set(p.playerId, t);
    }
  }
  return pickemStandings([...totals.values()]).map((r) => ({ ...r, displayName: names.get(r.entrantId) ?? r.entrantId }));
}

/** The season table plus what the prizes come to. With a fee, only people who signed up can win. */
export async function pickemResults(id: string) {
  const [rows, settings, joined, games] = await Promise.all([tally([id]), pickemSettings(id), query<{ playerId: string }>(`SEASON#${id}`, { prefix: prefixes.pickemEntries }), seasonGames(id)]);
  const paying = new Set(joined.map((j) => j.playerId));
  const eligible = settings.entryFee > 0 ? rows.filter((r) => paying.has(r.entrantId)) : rows;
  const ranked = pickemStandings(eligible.filter((r) => r.decided > 0));
  const plan = prizePlan({ entrants: paying.size, fee: settings.entryFee, nights: 0, split: settings.split });
  const over = games.length > 0 && games.every((g) => g.status === 'FINAL');
  return { rows, ranked, settings, plan, over, entrants: paying.size };
}

/** Season table: correct picks over the games that are final, playoffs included. */
const seasonRoute: Handler = async (_e, { id }) => {
  await getSeason(id!);
  const r = await pickemResults(id!);
  return respond(200, { standings: r.rows, entryFee: r.settings.entryFee, enabled: r.settings.enabled, prizes: r.plan });
};

export const pickemRoutes: Array<[string, string, Handler]> = [
  ['GET', '/seasons/:id/pickems', seasonRoute],
  ['POST', '/seasons/:id/pickems/join', joinRoute],
  ['GET', '/seasons/:id/pickems/:date', nightRoute],
  ['PUT', '/seasons/:id/pickems/:date', saveRoute],
];
