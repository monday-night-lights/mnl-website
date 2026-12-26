/**
 * The commissioner's side of Daily fantasy and Pick'Em: whether each is running, what it costs, how the money is
 * split, and paying out the prizes. Commissioner only.
 */
import { placeShares, type Split } from '../engine/prizes.js';
import type { DuesEntry, Season } from '../model/types.js';
import { DUES_PK, keys } from '../model/keys.js';
import { loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { batchWrite, putItem, query } from './db.js';
import { dailyResults, loadSettings } from './fantasy.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { pickemResults, pickemSettings } from './pickems.js';
import { payoutsFor, type Payout } from './payouts.js';
import { getSeason } from './read.js';

type Handler = (event: HttpEvent, params: Record<string, string>) => Promise<HttpResult>;

type Game = 'daily' | 'pickem';

interface Owed {
  playerId: string;
  amountCents: number;
  dailyCents: number;
  /** What it is made of, for the commissioner to check. */
  items: { label: string; amountCents: number }[];
}

const PLACE = ['', '1st', '2nd', '3rd'];

/**
 * What each player has won: weekly prizes add up as nights go final, and the season places join them once every
 * game is final. It is all paid in one go at the end of the season.
 */
async function winnings(seasonId: string) {
  const [daily, pickem] = await Promise.all([dailyResults(seasonId), pickemResults(seasonId)]);
  // Every game in the season, playoffs included.
  const over = pickem.over;
  const owed = new Map<string, Owed>();
  const add = (playerId: string, game: Game, label: string, amountCents: number) => {
    if (!(amountCents > 0)) return;
    const o = owed.get(playerId) ?? { playerId, amountCents: 0, dailyCents: 0, items: [] };
    o.amountCents += amountCents;
    if (game === 'daily') o.dailyCents += amountCents;
    o.items.push({ label, amountCents });
    owed.set(playerId, o);
  };
  const weeks = new Map<string, { count: number; cents: number }>();
  for (const night of daily.weeklyWinners) {
    for (const w of night.winners) {
      const t = weeks.get(w.playerId) ?? { count: 0, cents: 0 };
      weeks.set(w.playerId, { count: t.count + 1, cents: t.cents + Math.round(night.prize * 100) });
    }
  }
  for (const [playerId, t] of weeks) add(playerId, 'daily', `${t.count} weekly ${t.count === 1 ? 'win' : 'wins'}`, t.cents);
  if (over) {
    for (const p of placeShares(daily.ranked, daily.plan.season)) add(p.entrantId, 'daily', `Daily ${PLACE[p.place]}`, p.amountCents);
    for (const p of placeShares(pickem.ranked, pickem.plan.season)) add(p.entrantId, 'pickem', `Pick'Em ${PLACE[p.place]}`, p.amountCents);
  }
  return { daily, pickem, over, owed: [...owed.values()] };
}

async function view(seasonId: string) {
  const [{ daily, pickem, over, owed }, paid, players] = await Promise.all([winnings(seasonId), payoutsFor(seasonId), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  // Paid players stay listed, with what they were paid, even if the standings have since changed.
  const ids = new Set([...owed.map((o) => o.playerId), ...paid.map((p) => p.playerId)]);
  const payouts = [...ids]
    .map((playerId) => {
      const o = owed.find((x) => x.playerId === playerId);
      const done = paid.find((p) => p.playerId === playerId);
      return { playerId, displayName: names.get(playerId) ?? playerId, amountCents: done?.amountCents ?? o!.amountCents, items: o?.items ?? [], ...(done ? { how: done.how } : {}) };
    })
    .sort((a, b) => b.amountCents - a.amountCents || a.displayName.localeCompare(b.displayName));
  return {
    daily: { ...daily.settings, entrants: daily.entrants, prizes: daily.plan },
    pickem: { ...pickem.settings, entrants: pickem.entrants, prizes: pickem.plan },
    over,
    payouts,
  };
}

const fallSeason = async (id: string): Promise<Season> => {
  const s = await getSeason(id);
  if (s.type !== 'FALL') throw new HttpError(409, 'Fantasy is a Fall season game', 'NOT_FALL');
  return s;
};
const gameOf = (v: unknown): Game => {
  if (v !== 'daily' && v !== 'pickem') throw new HttpError(400, 'game must be daily or pickem');
  return v;
};

const show: Handler = async (event, { id }) => {
  requireAdmin(await requireCaller(event));
  await fallSeason(id!);
  return respond(200, await view(id!));
};

const dollars = (v: unknown, what: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1000) throw new HttpError(400, `${what} should be a number of dollars`);
  return v;
};

const save: Handler = async (event, { id }) => {
  requireAdmin(await requireCaller(event));
  await fallSeason(id!);
  const b = parseBody(event);
  const game = gameOf(b.game);
  const cur = game === 'daily' ? await loadSettings(id!) : await pickemSettings(id!);
  const split = (b.split ?? cur.split) as Split;
  if (!Array.isArray(split) || split.length !== 3 || !split.every((n) => typeof n === 'number' && n >= 0 && n <= 100) || split[0] + split[1] + split[2] !== 100) {
    throw new HttpError(400, 'The 1st, 2nd and 3rd place shares must add up to 100%');
  }
  const next: Record<string, unknown> = {
    ...cur,
    split,
    enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled,
    entryFee: b.entryFee === undefined ? cur.entryFee : dollars(b.entryFee, 'Entry fee'),
  };
  if (game === 'daily') {
    if (b.weeklyPrize !== undefined) next.weeklyPrize = dollars(b.weeklyPrize, 'Weekly prize');
    if (typeof b.paymentNote === 'string') {
      if (b.paymentNote.trim()) next.paymentNote = b.paymentNote.trim().slice(0, 300);
      else delete next.paymentNote;
    }
  }
  await putItem({ ...next, ...(game === 'daily' ? keys.fantasySettings(id!) : keys.pickemSettings(id!)) });
  return respond(200, await view(id!));
};

/** Pay a player everything they won (credit it to their dues, or mark it paid by hand), or undo that. */
const pay: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const season = await fallSeason(id!);
  const b = parseBody(event);
  const playerId = String(b.playerId ?? '');
  const how = b.how;
  if (how !== 'credit' && how !== 'manual' && how !== 'undo') throw new HttpError(400, 'how must be credit, manual or undo');
  const key = keys.payout(id!, playerId);
  const done = (await payoutsFor(id!)).find((p) => p.playerId === playerId);
  if (how === 'undo') {
    if (done) {
      const entries = done.entryId ? (await query<DuesEntry>(DUES_PK)).filter((e) => (e.movedFrom?.entryId ?? e.id) === done.entryId) : [];
      await batchWrite([], [key, ...entries.map((e) => keys.dues(e.playerId, e.date, e.id))]);
    }
    return respond(200, await view(id!));
  }
  if (done) throw new HttpError(409, 'They have already been paid');
  const { over, owed } = await winnings(id!);
  if (!over) throw new HttpError(409, 'Prizes are paid once every game of the season is final', 'NOT_OVER');
  const mine = owed.find((o) => o.playerId === playerId);
  if (!mine) throw new HttpError(404, 'Nothing to pay them. Reload the page.');
  const now = new Date().toISOString();
  const record: Payout = { playerId, amountCents: mine.amountCents, dailyCents: mine.dailyCents, how, paidAt: now, paidBy: c.email };
  const writes: Array<{ PK: string; SK: string }> = [];
  if (how === 'credit') {
    // A payment on the ledger lowers what they owe, or leaves them in credit.
    const entry: DuesEntry = { id: `po-${id}-${playerId}`, playerId, kind: 'PAYMENT', amountCents: mine.amountCents, date: now.slice(0, 10), label: `${season.name} fantasy prizes`, method: 'Prize', seasonId: id!, createdAt: now, createdBy: c.email };
    record.entryId = entry.id;
    writes.push({ ...entry, ...keys.dues(entry.playerId, entry.date, entry.id) });
  }
  writes.push({ ...record, ...key });
  await batchWrite(writes);
  return respond(200, await view(id!));
};

export const fantasyAdminRoutes: Array<[string, string, Handler]> = [
  ['GET', '/admin/fantasy/:id', show],
  ['POST', '/admin/fantasy/:id/settings', save],
  ['POST', '/admin/fantasy/:id/payouts', pay],
];
