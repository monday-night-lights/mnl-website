/**
 * Daily fantasy: weekly picks, results and the season table.
 *
 * Players pick 5 skaters and 1 goalie from teams playing that Monday before 9pm
 * Eastern. Other people's picks stay hidden until the deadline. Scores come from the
 * night's stat lines once every game that night is final.
 */
import type { RosterStint, StatLine } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import {
  FIRST_FANTASY_YEAR,
  GOALIE_CAP,
  SKATER_CAP,
  SKATER_PICKS,
  pickDeadline,
  scoreNight,
  standings,
  validatePicks,
  type Picks,
} from '../engine/fantasy.js';
import { DEFAULT_WEEKLY_PRIZE, prizePlan, weeklyShare } from '../engine/prizes.js';
import { loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { getItem, putItem, query } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { getSeason, seasonGames, seasonStatLines } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

interface PicksItem extends Picks {
  seasonId: string;
  date: string;
  playerId: string;
  savedAt: string;
}
interface EntryItem {
  seasonId: string;
  playerId: string;
  /** Set when the player signs up and agrees to pay the entry fee; absent if only an admin created the row. */
  joinedAt?: string;
  agreedFee?: number;
  paid: boolean;
  amountPaid?: number;
  payout?: number;
}
interface SettingsItem {
  entryFee: number;
  /** Flat prize for each game night's winner; the rest of the pool is the season prize. */
  weeklyPrize?: number;
  /** Free text from the commissioner on how to pay (Venmo name, cash at the rink). */
  paymentNote?: string;
}
export const DEFAULT_ENTRY_FEE = 20;

async function loadSettings(seasonId: string): Promise<SettingsItem> {
  const s = await getItem<SettingsItem>(keys.fantasySettings(seasonId));
  return { entryFee: s?.entryFee ?? DEFAULT_ENTRY_FEE, weeklyPrize: s?.weeklyPrize ?? DEFAULT_WEEKLY_PRIZE, ...(s?.paymentNote ? { paymentNote: s.paymentNote } : {}) };
}

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const strOf = (v: unknown) => (typeof v === 'string' ? v : '');

/** Rostered players on the teams that play on a night, with their team and position. */
async function nightPool(seasonId: string, date: string) {
  const games = (await seasonGames(seasonId)).filter((g) => g.date === date && g.type === 'REGULAR');
  if (!games.length) throw new HttpError(404, `No games on ${date}`);
  const teams = new Set(games.flatMap((g) => [g.homeTeamId, g.awayTeamId]));
  const stints = await query<RosterStint>(`SEASON#${seasonId}`, { prefix: prefixes.stints });
  const pool = new Map<string, { playerId: string; teamId: string; position: RosterStint['position'] }>();
  for (const s of stints) {
    if (!teams.has(s.teamId) || s.startDate > date || (s.endDate && s.endDate < date)) continue;
    pool.set(s.playerId, { playerId: s.playerId, teamId: s.teamId, position: s.position });
  }
  return { games, pool, allFinal: games.every((g) => g.status === 'FINAL') };
}

async function allPicks(seasonId: string) {
  return query<PicksItem>(`SEASON#${seasonId}`, { prefix: prefixes.fantasyPicks });
}

const picksIds = (p: Picks) => [...p.skaters, p.goalie];

/** Times each player was already picked on nights other than `date`. */
function usesExcluding(picks: PicksItem[], playerId: string, date: string) {
  const uses = new Map<string, number>();
  for (const p of picks) {
    if (p.playerId !== playerId || p.date === date) continue;
    for (const id of picksIds(p)) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  return uses;
}

const nightRoute: Handler = async (event, { id, date }) => {
  if (!isDate(date)) throw new HttpError(400, 'Date should look like 2027-04-05');
  await getSeason(id!);
  const [{ pool, games }, picks, players] = await Promise.all([nightPool(id!, date), allPicks(id!), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const deadline = pickDeadline(date);
  const caller = await requireCaller(event).catch(() => undefined);
  const me = caller?.player?.id;
  const uses = me ? usesExcluding(picks, me, date) : new Map<string, number>();
  const mine = me ? picks.find((p) => p.playerId === me && p.date === date) : undefined;
  return respond(200, {
    date,
    deadline: deadline.toISOString(),
    open: Date.now() < deadline.getTime(),
    teamIds: [...new Set(games.flatMap((g) => [g.awayTeamId, g.homeTeamId]))],
    caps: { skater: SKATER_CAP, goalie: GOALIE_CAP, skaters: SKATER_PICKS },
    players: [...pool.values()]
      .map((p) => ({ ...p, displayName: names.get(p.playerId) ?? p.playerId, usesSoFar: uses.get(p.playerId) ?? 0 }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    myPicks: mine ? { skaters: mine.skaters, goalie: mine.goalie } : null,
    canPlay: !!me,
  });
};

const savePicksRoute: Handler = async (event, { id, date }) => {
  const c = await requireCaller(event);
  if (!c.player) throw new HttpError(403, 'Link your email to a league player to play', 'NOT_LINKED');
  if (!isDate(date)) throw new HttpError(400, 'Date should look like 2027-04-05');
  const season = await getSeason(id!);
  if (season.type !== 'FALL') throw new HttpError(409, 'Fantasy is a Fall season game', 'NOT_FALL');
  if (season.year < FIRST_FANTASY_YEAR) throw new HttpError(409, `Fantasy starts with Fall ${FIRST_FANTASY_YEAR}`, 'NOT_STARTED');
  const entry = await getItem<EntryItem>(keys.fantasyEntry(id!, c.player.id));
  if (!entry?.joinedAt) throw new HttpError(403, 'Sign up for fantasy first and agree to the entry fee', 'NOT_JOINED');
  const { pool } = await nightPool(id!, date);
  if (Date.now() >= pickDeadline(date).getTime()) throw new HttpError(409, 'Picks closed at 9pm Eastern', 'PICKS_CLOSED');
  const body = parseBody(event);
  const skaters = Array.isArray(body.skaters) ? body.skaters.map(strOf) : [];
  const picks: Picks = { skaters, goalie: strOf(body.goalie) };
  const errors = validatePicks(picks, {
    eligible: new Set(pool.keys()),
    goalies: new Set([...pool.values()].filter((p) => p.position === 'GOALIE').map((p) => p.playerId)),
    usedBefore: usesExcluding(await allPicks(id!), c.player.id, date),
  });
  if (errors.length) throw new HttpError(400, errors.join(' '), 'BAD_PICKS');
  const item: PicksItem = { seasonId: id!, date, playerId: c.player.id, skaters, goalie: picks.goalie, savedAt: new Date().toISOString() };
  await putItem({ ...item, ...keys.fantasyPicks(id!, date, c.player.id) });
  return respond(200, picks);
};

/** Everyone's picks and points for a night. Hidden until the deadline; points once the night is final. */
const resultsRoute: Handler = async (_e, { id, date }) => {
  if (!isDate(date)) throw new HttpError(400, 'Date should look like 2027-04-05');
  await getSeason(id!);
  if (Date.now() < pickDeadline(date).getTime()) throw new HttpError(409, 'Picks stay hidden until 9pm Eastern', 'NOT_YET');
  const { games, allFinal } = await nightPool(id!, date);
  const [picks, lines, players] = await Promise.all([allPicks(id!), seasonStatLines(id!, await seasonGames(id!)), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const nightLines = lines.filter((l: StatLine) => l.date === date && l.gameType === 'REGULAR');
  const entrants = picks
    .filter((p) => p.date === date)
    .map((p) => {
      const scored = allFinal ? scoreNight(p, nightLines) : undefined;
      return {
        playerId: p.playerId,
        displayName: names.get(p.playerId) ?? p.playerId,
        skaters: p.skaters.map((s) => ({ playerId: s, displayName: names.get(s) ?? s, points: scored?.picks.find((x) => x.playerId === s)?.points ?? null })),
        goalie: { playerId: p.goalie, displayName: names.get(p.goalie) ?? p.goalie, points: scored?.picks.find((x) => x.playerId === p.goalie)?.points ?? null },
        total: scored?.total ?? null,
      };
    })
    .sort((a, b) => (b.total ?? -Infinity) - (a.total ?? -Infinity) || a.displayName.localeCompare(b.displayName));
  return respond(200, { date, final: allFinal, games: games.length, entrants });
};

/** Season table from every night that is final and past its deadline. */
const seasonRoute: Handler = async (event, { id }) => {
  await getSeason(id!);
  const isAdmin = (await requireCaller(event).catch(() => undefined))?.isAdmin === true;
  const [games, picks, entries, players, settings] = await Promise.all([
    seasonGames(id!),
    allPicks(id!),
    query<EntryItem>(`SEASON#${id}`, { prefix: prefixes.fantasyEntries }),
    loadPlayers(),
    loadSettings(id!),
  ]);
  const lines = await seasonStatLines(id!, games);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const finalNights = new Set(
    [...new Set(games.filter((g) => g.type === 'REGULAR').map((g) => g.date))].filter((d) =>
      games.filter((g) => g.date === d && g.type === 'REGULAR').every((g) => g.status === 'FINAL'),
    ),
  );
  const nights: { entrantId: string; total: number; date: string }[] = [];
  for (const p of picks) {
    if (!finalNights.has(p.date)) continue;
    nights.push({ entrantId: p.playerId, date: p.date, total: scoreNight(p, lines.filter((l) => l.date === p.date && l.gameType === 'REGULAR')).total });
  }
  const plan = prizePlan({
    entrants: entries.filter((e) => e.joinedAt).length,
    fee: settings.entryFee,
    nights: new Set(games.filter((g) => g.type === 'REGULAR').map((g) => g.date)).size,
    weeklyPrize: settings.weeklyPrize,
  });
  // Each night's winners: everyone tied for the top score shares that night's prize.
  const weeklyWinners = [...finalNights]
    .sort()
    .reverse()
    .flatMap((date) => {
      const day = nights.filter((n) => n.date === date);
      if (!day.length) return [];
      const top = Math.max(...day.map((n) => n.total));
      const winners = day.filter((n) => n.total === top).map((n) => n.entrantId);
      return [{ date, total: top, prize: weeklyShare(plan.weeklyPrize, winners.length), winners: winners.map((w) => ({ playerId: w, displayName: names.get(w) ?? w })) }];
    });
  const weeklyWins = new Map<string, number>();
  for (const w of weeklyWinners) for (const x of w.winners) weeklyWins.set(x.playerId, (weeklyWins.get(x.playerId) ?? 0) + 1);
  const paid = new Map(entries.map((e) => [e.playerId, e]));
  const table = standings(nights);
  // Anyone who has made picks or been marked paid is listed, even before their first night is final.
  const listed = new Set(table.map((r) => r.entrantId));
  for (const id of new Set([...picks.map((p) => p.playerId), ...entries.filter((e) => e.joinedAt).map((e) => e.playerId)])) {
    if (!listed.has(id)) table.push({ entrantId: id, total: 0, nights: 0, best: 0, rank: table.length + 1 });
  }
  return respond(200, {
    standings: table.map((r) => ({
      ...r,
      weeklyWins: weeklyWins.get(r.entrantId) ?? 0,
      displayName: names.get(r.entrantId) ?? r.entrantId,
      // Who has paid is only for the commissioner (and each player's own card); payouts are public.
      ...(isAdmin ? { paid: paid.get(r.entrantId)?.paid ?? false, agreedFee: paid.get(r.entrantId)?.agreedFee ?? null } : {}),
      payout: paid.get(r.entrantId)?.payout ?? null,
    })),
    settings: { entryFee: settings.entryFee, weeklyPrize: settings.weeklyPrize, paymentNote: settings.paymentNote ?? null },
    weeklyWinners,
    prizes: plan,
  });
};

/** The caller's own entry: whether they joined, what they agreed to and whether they have paid. */
const myEntryRoute: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  await getSeason(id!);
  const settings = await loadSettings(id!);
  const e = c.player ? await getItem<EntryItem>(keys.fantasyEntry(id!, c.player.id)) : undefined;
  return respond(200, {
    canPlay: !!c.player,
    joined: !!e?.joinedAt,
    paid: e?.paid ?? false,
    agreedFee: e?.agreedFee ?? null,
    settings: { entryFee: settings.entryFee, weeklyPrize: settings.weeklyPrize, paymentNote: settings.paymentNote ?? null },
  });
};

/** Sign up for the season and agree to pay the entry fee. Safe to repeat: the first agreement stands. */
const joinRoute: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  if (!c.player) throw new HttpError(403, 'Link your email to a league player to play', 'NOT_LINKED');
  const season = await getSeason(id!);
  if (season.type !== 'FALL') throw new HttpError(409, 'Fantasy is a Fall season game', 'NOT_FALL');
  if (season.year < FIRST_FANTASY_YEAR) throw new HttpError(409, `Fantasy starts with Fall ${FIRST_FANTASY_YEAR}`, 'NOT_STARTED');
  if (parseBody(event).agree !== true) throw new HttpError(400, 'You need to agree to pay the entry fee to join', 'AGREE');
  const prev = await getItem<EntryItem>(keys.fantasyEntry(id!, c.player.id));
  if (prev?.joinedAt) return respond(200, { joined: true, agreedFee: prev.agreedFee ?? null, paid: prev.paid });
  const { entryFee } = await loadSettings(id!);
  const item: EntryItem = { ...(prev ?? { seasonId: id!, playerId: c.player.id, paid: false }), joinedAt: new Date().toISOString(), agreedFee: entryFee };
  await putItem({ ...item, ...keys.fantasyEntry(id!, c.player.id) });
  return respond(200, { joined: true, agreedFee: entryFee, paid: item.paid });
};

/** Commissioner: set the entry fee and how to pay. Players who already joined keep the fee they agreed to. */
const settingsRoute: Handler = async (event, { id }) => {
  requireAdmin(await requireCaller(event));
  await getSeason(id!);
  const body = parseBody(event);
  const fee = body.entryFee;
  if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 || fee > 1000) throw new HttpError(400, 'Entry fee should be a number of dollars');
  const weekly = body.weeklyPrize === undefined ? DEFAULT_WEEKLY_PRIZE : body.weeklyPrize;
  if (typeof weekly !== 'number' || !Number.isFinite(weekly) || weekly < 0 || weekly > 1000) throw new HttpError(400, 'Weekly prize should be a number of dollars');
  const note = typeof body.paymentNote === 'string' && body.paymentNote.trim() ? body.paymentNote.trim().slice(0, 300) : undefined;
  const item: SettingsItem = { entryFee: fee, weeklyPrize: weekly, ...(note ? { paymentNote: note } : {}) };
  await putItem({ ...item, ...keys.fantasySettings(id!) });
  return respond(200, item);
};

/** Commissioner: mark someone paid and record any payout. */
const entryRoute: Handler = async (event, { id, playerId }) => {
  requireAdmin(await requireCaller(event));
  await getSeason(id!);
  const body = parseBody(event);
  const prev = await getItem<EntryItem>(keys.fantasyEntry(id!, playerId!));
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
  const item: EntryItem = {
    seasonId: id!,
    playerId: playerId!,
    ...(prev?.joinedAt ? { joinedAt: prev.joinedAt } : {}),
    ...(prev?.agreedFee !== undefined ? { agreedFee: prev.agreedFee } : {}),
    paid: typeof body.paid === 'boolean' ? body.paid : (prev?.paid ?? false),
    ...(num(body.amountPaid) !== undefined ? { amountPaid: num(body.amountPaid) } : prev?.amountPaid !== undefined ? { amountPaid: prev.amountPaid } : {}),
    ...(num(body.payout) !== undefined ? { payout: num(body.payout) } : prev?.payout !== undefined ? { payout: prev.payout } : {}),
  };
  await putItem({ ...item, ...keys.fantasyEntry(id!, playerId!) });
  return respond(200, item);
};

export const fantasyRoutes: Array<[string, string, Handler]> = [
  ['GET', '/seasons/:id/fantasy', seasonRoute],
  ['GET', '/seasons/:id/fantasy/me', myEntryRoute],
  ['POST', '/seasons/:id/fantasy/join', joinRoute],
  ['PUT', '/seasons/:id/fantasy/settings', settingsRoute],
  ['GET', '/seasons/:id/fantasy/:date', nightRoute],
  ['PUT', '/seasons/:id/fantasy/:date/picks', savePicksRoute],
  ['GET', '/seasons/:id/fantasy/:date/results', resultsRoute],
  ['PUT', '/seasons/:id/fantasy/entries/:playerId', entryRoute],
];
