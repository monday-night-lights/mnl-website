/**
 * Dues as part of season setup: what a skater and a goalie pay, and one step that charges everyone in the season.
 * Charging again (after late signings) only charges people who do not have that season's dues yet.
 * Commissioner only. The fees sit beside the dues ledgers, not on the public season record.
 */
import type { DuesEntry, Season, SeasonEntry } from '../model/types.js';
import { DUES_INBOX_PK, DUES_PK, keys, prefixes } from '../model/keys.js';
import { requireAdmin, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query } from './db.js';
import { parseCents, seasonOf } from './dues.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { newId } from './ids.js';
import { getSeason } from './read.js';

type Handler = (event: HttpEvent, params: Record<string, string>) => Promise<HttpResult>;

interface Fees {
  skaterCents?: number;
  goalieCents?: number;
}

const feeKey = (seasonId: string) => ({ PK: DUES_INBOX_PK, SK: `FEE#${seasonId}` });
/** The same wording the old spreadsheet used. */
const duesLabel = (s: Season) => `${s.type === 'FALL' ? 'Fall/Winter' : 'Spring'} ${s.year} dues`;

async function read(seasonId: string) {
  const [fees, entries, ledger] = await Promise.all([
    getItem<Fees>(feeKey(seasonId)),
    query<SeasonEntry>(`SEASON#${seasonId}`, { prefix: prefixes.entries }),
    query<DuesEntry>(DUES_PK),
  ]);
  const charged = new Set(ledger.filter((e) => e.kind === 'CHARGE' && /\bdues\b/i.test(e.label) && seasonOf(e) === seasonId).map((e) => e.playerId));
  return { skaterCents: fees?.skaterCents, goalieCents: fees?.goalieCents, entries, charged };
}

/** Who would be charged now: in the season, not charged yet, and with a fee set for their position. */
const owing = (d: Awaited<ReturnType<typeof read>>) =>
  d.entries.flatMap((e) => {
    const amountCents = e.position === 'GOALIE' ? d.goalieCents : d.skaterCents;
    return amountCents && !d.charged.has(e.playerId) ? [{ playerId: e.playerId, amountCents }] : [];
  });

const summary = (d: Awaited<ReturnType<typeof read>>) => {
  const due = owing(d);
  return {
    skaterCents: d.skaterCents ?? null,
    goalieCents: d.goalieCents ?? null,
    players: d.entries.length,
    charged: d.entries.filter((e) => d.charged.has(e.playerId)).length,
    toCharge: due.length,
    toChargeCents: due.reduce((t, p) => t + p.amountCents, 0),
  };
};

const show: Handler = async (event, { id }) => {
  requireAdmin(await requireCaller(event));
  await getSeason(id!);
  return respond(200, summary(await read(id!)));
};

/** Save the fees (blank means that position pays nothing). */
const setFees: Handler = async (event, { id }) => {
  requireAdmin(await requireCaller(event));
  await getSeason(id!);
  const b = parseBody(event);
  const fee = (v: unknown) => {
    if (v === undefined || v === null || v === '') return undefined;
    const cents = parseCents(v);
    if (!cents) throw new HttpError(400, 'Enter a fee in dollars, or leave it blank');
    return cents;
  };
  const skaterCents = fee(b.skater);
  const goalieCents = fee(b.goalie);
  await putItem({ ...feeKey(id!), ...(skaterCents ? { skaterCents } : {}), ...(goalieCents ? { goalieCents } : {}) });
  return respond(200, summary(await read(id!)));
};

const charge: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const season = await getSeason(id!);
  const due = owing(await read(id!));
  const date = new Date().toISOString().slice(0, 10);
  const entries: DuesEntry[] = due.map((p) => ({ id: newId(), ...p, kind: 'CHARGE', date, label: duesLabel(season), seasonId: id!, createdAt: new Date().toISOString(), createdBy: c.email }));
  await batchWrite(entries.map((e) => ({ ...e, ...keys.dues(e.playerId, e.date, e.id) })));
  return respond(201, { added: entries.length });
};

export const seasonDuesRoutes: Array<[string, string, Handler]> = [
  ['GET', '/admin/seasons/:id/dues', show],
  ['POST', '/admin/seasons/:id/dues', setFees],
  ['POST', '/admin/seasons/:id/dues/charge', charge],
];
