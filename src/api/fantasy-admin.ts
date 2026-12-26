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
import { payoutsFor, type Game, type Payout } from './payouts.js';
import { getSeason } from './read.js';

type Handler = (event: HttpEvent, params: Record<string, string>) => Promise<HttpResult>;

interface Due {
  game: Game;
  slot: string;
  playerId: string;
  /** For a season prize: 1, 2 or 3. */
  place?: number;
  amountCents: number;
}

/** Every prize that can be handed out now: each final night's winners, and the top three once the season is over. */
async function dueNow(seasonId: string) {
  const [daily, pickem] = await Promise.all([dailyResults(seasonId), pickemResults(seasonId)]);
  const due: Due[] = [];
  for (const night of daily.weeklyWinners) {
    for (const w of night.winners) if (night.prize > 0) due.push({ game: 'daily', slot: night.date, playerId: w.playerId, amountCents: Math.round(night.prize * 100) });
  }
  if (daily.over) due.push(...placeShares(daily.ranked, daily.plan.season).map((p) => ({ game: 'daily' as const, slot: 'season', playerId: p.entrantId, place: p.place, amountCents: p.amountCents })));
  if (pickem.over) due.push(...placeShares(pickem.ranked, pickem.plan.season).map((p) => ({ game: 'pickem' as const, slot: 'season', playerId: p.entrantId, place: p.place, amountCents: p.amountCents })));
  return { daily, pickem, due };
}

const same = (a: { game: string; slot: string; playerId: string }, b: { game: string; slot: string; playerId: string }) => a.game === b.game && a.slot === b.slot && a.playerId === b.playerId;

async function view(seasonId: string) {
  const [{ daily, pickem, due }, paid, players] = await Promise.all([dueNow(seasonId), payoutsFor(seasonId), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  // Paid prizes stay listed even if the standings have since changed.
  const rows = [...paid.filter((p) => !due.some((d) => same(d, p))), ...due].map((d) => {
    const done = paid.find((p) => same(p, d));
    return { ...d, ...(done ? { amountCents: done.amountCents, how: done.how } : {}), displayName: names.get(d.playerId) ?? d.playerId };
  });
  const of = (game: Game) => rows.filter((r) => r.game === game).sort((a, b) => (a.slot < b.slot ? 1 : a.slot > b.slot ? -1 : b.amountCents - a.amountCents));
  return {
    daily: { ...daily.settings, entrants: daily.entrants, over: daily.over, prizes: daily.plan, payouts: of('daily') },
    pickem: { ...pickem.settings, entrants: pickem.entrants, over: pickem.over, prizes: pickem.plan, payouts: of('pickem') },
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

/** Pay one prize (credit it to their dues, or mark it paid by hand), or undo that. */
const pay: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const season = await fallSeason(id!);
  const b = parseBody(event);
  const want = { game: gameOf(b.game), slot: String(b.slot ?? ''), playerId: String(b.playerId ?? '') };
  const how = b.how;
  if (how !== 'credit' && how !== 'manual' && how !== 'undo') throw new HttpError(400, 'how must be credit, manual or undo');
  const key = keys.payout(id!, want.game, want.slot, want.playerId);
  const done = (await payoutsFor(id!)).find((p) => same(p, want));
  if (how === 'undo') {
    if (done) {
      const entries = done.entryId ? (await query<DuesEntry>(DUES_PK)).filter((e) => (e.movedFrom?.entryId ?? e.id) === done.entryId) : [];
      await batchWrite([], [key, ...entries.map((e) => keys.dues(e.playerId, e.date, e.id))]);
    }
    return respond(200, await view(id!));
  }
  if (done) throw new HttpError(409, 'That prize is already paid');
  const due = (await dueNow(id!)).due.find((d) => same(d, want));
  if (!due) throw new HttpError(404, 'That prize is not ready to pay. Reload the page.');
  const now = new Date().toISOString();
  const record: Payout = { ...want, amountCents: due.amountCents, how, paidAt: now, paidBy: c.email };
  const writes: Array<{ PK: string; SK: string }> = [];
  if (how === 'credit') {
    const game = want.game === 'daily' ? 'fantasy' : "Pick'Em";
    const night = want.slot === 'season' ? '' : `, ${new Date(`${want.slot}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
    // A payment on the ledger lowers what they owe, or leaves them in credit.
    const entry: DuesEntry = { id: `po-${want.game}-${id}-${want.slot}-${want.playerId}`, playerId: want.playerId, kind: 'PAYMENT', amountCents: due.amountCents, date: now.slice(0, 10), label: `${season.name} ${game} prize${night}`, method: 'Prize', seasonId: id!, createdAt: now, createdBy: c.email };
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
