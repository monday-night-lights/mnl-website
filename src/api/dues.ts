/**
 * League dues. Each player has a ledger of charges (what they owe) and payments (what they paid).
 * What they still owe is charges minus payments.
 *
 * Privacy: every route here needs a login. A player only ever gets their own ledger, and the player is
 * taken from the login (never from the URL or the body). Everything else is commissioner only.
 * Ledgers live in their own `DUES` partition, so no public read can return them by accident.
 */
import type { DuesEntry, Player } from '../model/types.js';
import { DUES_INBOX_PK, DUES_PK, keys } from '../model/keys.js';
import { loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { batchWrite, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { createHash } from 'node:crypto';
import { newId } from './ids.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const today = () => new Date().toISOString().slice(0, 10);

/** "$1,250.50", "310" or 310.5 to whole cents. Undefined when it is not a positive amount. */
export function parseCents(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 100_000) return undefined;
  return Math.round(n * 100);
}

export function balanceCents(entries: Pick<DuesEntry, 'kind' | 'amountCents'>[]): number {
  return entries.reduce((sum, e) => sum + (e.kind === 'CHARGE' ? e.amountCents : -e.amountCents), 0);
}

/** The season a charge is for: tagged when added here, otherwise read from the old sheet's "Fall/Winter 2025 dues". */
export function seasonOf(e: Pick<DuesEntry, 'label' | 'seasonId'>): string | undefined {
  if (e.seasonId) return e.seasonId;
  const m = e.label.match(/^(spring|fall)(?:\s*\/\s*winter)?\s+(\d{4})\s+dues$/i);
  return m ? `${m[2]}-${m[1]!.toLowerCase()}` : undefined;
}

const ledger = async (playerId: string) => {
  const items = await query<DuesEntry>(DUES_PK, { prefix: `${playerId}#` });
  return items.map((i) => strip(i) as unknown as DuesEntry).sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
};

const view = (entries: DuesEntry[]) => ({
  balanceCents: balanceCents(entries),
  entries: entries.map(({ createdBy: _by, movedFrom: _from, ...e }) => e), // who entered or moved it is for admins only
});

/** The signed-in player's own dues. There is no way to ask for anyone else's here. */
const myDuesRoute: Handler = async (event) => {
  const c = await requireCaller(event);
  if (!c.player) return respond(200, { balanceCents: 0, entries: [] });
  return respond(200, view(await ledger(c.player.id)));
};

const admin = async (event: HttpEvent) => requireAdmin(await requireCaller(event));

/** Commissioner: who owes what, for everyone with a ledger. */
const allDuesRoute: Handler = async (event) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const [items, players] = await Promise.all([query<DuesEntry>(DUES_PK), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const byPlayer = new Map<string, DuesEntry[]>();
  for (const i of items) byPlayer.set(i.playerId, [...(byPlayer.get(i.playerId) ?? []), i]);
  const rows = [...byPlayer].map(([playerId, entries]) => ({
    playerId,
    displayName: names.get(playerId) ?? playerId,
    balanceCents: balanceCents(entries),
    entries: entries.length,
    lastDate: entries.map((e) => e.date).sort().pop(),
  }));
  rows.sort((a, b) => b.balanceCents - a.balanceCents || a.displayName.localeCompare(b.displayName));
  return respond(200, { players: rows, owedCents: rows.reduce((s, r) => s + Math.max(0, r.balanceCents), 0) });
};

const playerDuesRoute: Handler = async (event, { id }) => {
  await admin(event);
  const player = (await loadPlayers()).find((p) => p.id === id);
  if (!player) throw new HttpError(404, `No player ${id}`);
  const entries = await ledger(id!);
  return respond(200, { player: { id: player.id, displayName: player.displayName }, balanceCents: balanceCents(entries), entries });
};

function entryFields(b: Record<string, unknown>) {
  const kind = String(b.kind ?? '').toUpperCase();
  if (kind !== 'CHARGE' && kind !== 'PAYMENT') throw new HttpError(400, 'kind must be CHARGE or PAYMENT');
  const amountCents = parseCents(b.amount);
  if (!amountCents) throw new HttpError(400, 'Enter an amount in dollars, like 150 or 87.50');
  const date = b.date === undefined || b.date === '' ? today() : b.date;
  if (!isDate(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
  const label = text(b.label)?.slice(0, 80) ?? (kind === 'PAYMENT' ? 'Payment' : undefined);
  if (!label) throw new HttpError(400, 'Say what the charge is for, like Fall 2026 dues');
  return {
    kind: kind as DuesEntry['kind'],
    amountCents,
    date,
    label,
    method: text(b.method)?.slice(0, 40),
    note: text(b.note)?.slice(0, 300),
    seasonId: text(b.seasonId)?.slice(0, 60),
  };
}

function build(playerId: string, f: Pick<DuesEntry, 'kind' | 'amountCents' | 'date' | 'label'> & Partial<DuesEntry>, by: string, id = newId()): DuesEntry {
  const e: DuesEntry = { id, playerId, kind: f.kind, amountCents: f.amountCents, date: f.date, label: f.label, createdAt: new Date().toISOString(), createdBy: by };
  if (f.method) e.method = f.method;
  if (f.note) e.note = f.note;
  if (f.seasonId) e.seasonId = f.seasonId;
  return e;
}

export interface Part {
  playerId: string;
  amountCents: number;
}

/** Who a payment is for: one or more players, whose amounts must add up to the whole. */
export function parseParts(raw: unknown, totalCents: number, known: Set<string>): Part[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 10) throw new HttpError(400, 'Say who this is for');
  const parts = raw.map((r) => {
    const { playerId, amount } = (r ?? {}) as { playerId?: unknown; amount?: unknown };
    if (typeof playerId !== 'string' || !known.has(playerId)) throw new HttpError(400, 'Pick a player on every line');
    const amountCents = parseCents(amount);
    if (!amountCents) throw new HttpError(400, 'Enter an amount on every line');
    return { playerId, amountCents };
  });
  if (new Set(parts.map((p) => p.playerId)).size !== parts.length) throw new HttpError(400, 'Each player can only be listed once');
  const sum = parts.reduce((t, p) => t + p.amountCents, 0);
  if (sum !== totalCents) throw new HttpError(400, `The amounts add up to $${(sum / 100).toFixed(2)}, not $${(totalCents / 100).toFixed(2)}`);
  return parts;
}

const fromImport = (id: string) => id.startsWith('imp-') || id.startsWith('open-');
const gone = (entryId: string) => ({ ...keys.goneEntry(entryId), entryId });
const goneIds = async () => new Set((await query<{ entryId: string }>(DUES_INBOX_PK, { prefix: 'GONE#' })).map((g) => g.entryId));

/** Commissioner: move an entry to another player, or split it between several. */
const splitRoute: Handler = async (event, { id, entryId }) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const b = parseBody(event);
  const found = (await ledger(id!)).find((e) => e.id === entryId);
  if (!found) throw new HttpError(404, 'That entry is no longer there. Reload the page.');
  const known = new Set((await loadPlayers()).map((p) => p.id));
  const parts = parseParts(b.parts, found.amountCents, known);
  const method = text(b.method)?.slice(0, 40) ?? found.method;
  const movedFrom = found.movedFrom ?? { playerId: found.playerId, entryId: found.id };
  // An emailed payment's note is the payer's own and can name other people, so it comes off when split.
  const hideNote = parts.length > 1 && movedFrom.entryId.startsWith('pay-');
  const entries = parts.map((p) => ({ ...build(p.playerId, { ...found, amountCents: p.amountCents, ...(method ? { method } : {}), ...(hideNote ? { note: undefined } : {}) }, c.email), movedFrom }));
  await batchWrite(
    [...entries.map((e) => ({ ...e, ...keys.dues(e.playerId, e.date, e.id) })), ...(fromImport(found.id) ? [gone(found.id)] : [])],
    [keys.dues(found.playerId, found.date, found.id)],
  );
  return respond(200, { moved: entries.length });
};

/** Commissioner: add a charge or payment to one or many players (e.g. season dues to everyone). */
const addRoute: Handler = async (event) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const b = parseBody(event);
  const f = entryFields(b);
  const ids = [...new Set(Array.isArray(b.playerIds) ? (b.playerIds as unknown[]).filter((p): p is string => typeof p === 'string') : [])];
  if (!ids.length) throw new HttpError(400, 'Pick at least one player');
  if (ids.length > 200) throw new HttpError(400, 'That is too many players at once');
  const known = new Set((await loadPlayers()).map((p) => p.id));
  const unknown = ids.find((p) => !known.has(p));
  if (unknown) throw new HttpError(404, `No player ${unknown}`);
  // A season's charge goes on once: adding it again (say after a late signing) skips whoever already has it.
  const has = new Set<string>();
  if (f.kind === 'CHARGE' && f.seasonId) {
    for (const e of await query<DuesEntry>(DUES_PK)) if (e.kind === 'CHARGE' && seasonOf(e) === f.seasonId && (norm(e.label) === norm(f.label) || (/\bdues\b/i.test(e.label) && /\bdues\b/i.test(f.label)))) has.add(e.playerId);
  }
  const entries = ids.filter((p) => !has.has(p)).map((playerId) => build(playerId, f, c.email));
  await batchWrite(entries.map((e) => ({ ...e, ...keys.dues(e.playerId, e.date, e.id) })));
  return respond(201, { added: entries.length, skipped: ids.length - entries.length });
};

const removeRoute: Handler = async (event, { id, entryId }) => {
  await admin(event);
  const found = (await ledger(id!)).find((e) => e.id === entryId);
  if (!found) return respond(200, { removed: false });
  await batchWrite(fromImport(found.id) ? [gone(found.id)] : [], [keys.dues(found.playerId, found.date, found.id)]);
  return respond(200, { removed: true });
};

// ---------------------------------------------------------------------------
// Starting balances pasted from the old spreadsheet

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function matchPlayer(name: string, players: Player[]): Player | 'AMBIGUOUS' | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const hits = (names: (string | undefined)[][]) => {
    const found = players.filter((p, i) => names[i]!.some((x) => x && norm(x) === n));
    return found;
  };
  const tiers = [
    players.map((p) => [p.displayName, p.fullName]),
    players.map((p) => [p.nickname, ...(p.akas ?? []), ...(p.aliases ?? [])]),
  ];
  for (const t of tiers) {
    const found = hits(t);
    if (found.length === 1) return found[0];
    if (found.length > 1) return 'AMBIGUOUS';
  }
  return undefined;
}

/** "Name, 310" lines (tab or comma separated, $ and commas allowed in the amount). */
export function parseBalanceLines(raw: string): Array<{ line: string; name: string; amountCents?: number }> {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^(.*?)[\t,]+\s*"?\$?\s*([\d,]+(?:\.\d+)?)"?\s*$/);
      if (!m) return { line, name: line };
      return { line, name: m[1]!.replace(/^"|"$/g, '').trim(), amountCents: parseCents(m[2]) };
    });
}

/**
 * Commissioner: paste "name, amount owed" lines. With commit false it only reports who matched. With commit true it
 * adds one charge per matched player. Running it twice with the same label does not double up.
 */
const importRoute: Handler = async (event) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const b = parseBody(event);
  const raw = typeof b.text === 'string' ? b.text : '';
  if (!raw.trim()) throw new HttpError(400, 'Paste the balances first');
  if (/\t(CHARGE|PAYMENT)\t/i.test(raw)) return respond(200, await importLedger(raw, b.commit === true, c.email));
  const label = text(b.label)?.slice(0, 80) ?? 'Balance carried over';
  const date = b.date === undefined || b.date === '' ? today() : b.date;
  if (!isDate(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
  const lines = parseBalanceLines(raw);
  if (lines.length > 400) throw new HttpError(400, 'That is too many lines at once');
  const players = await loadPlayers();
  const rows = lines.map((l) => {
    if (!l.amountCents) return { ...l, status: 'BAD_LINE' as const };
    const p = matchPlayer(l.name, players);
    if (p === 'AMBIGUOUS') return { ...l, status: 'AMBIGUOUS' as const };
    if (!p) return { ...l, status: 'NO_MATCH' as const };
    return { ...l, status: 'OK' as const, playerId: p.id, displayName: p.displayName };
  });
  const ok = rows.filter((r): r is typeof r & { playerId: string } => r.status === 'OK');
  let written = 0;
  if (b.commit === true) {
    const entries = ok.map((r) => build(r.playerId, { kind: 'CHARGE', amountCents: r.amountCents!, date, label }, c.email, `open-${norm(label).slice(0, 30)}-${r.playerId}`));
    const skip = await goneIds();
    const fresh = entries.filter((e) => !skip.has(e.id));
    await batchWrite(fresh.map((e) => ({ ...e, ...keys.dues(e.playerId, e.date, e.id) })));
    written = fresh.length;
  }
  return respond(200, { committed: b.commit === true, written, rows });
};

/**
 * Whole ledger history pasted as tab separated lines: player id, CHARGE or PAYMENT, amount, date, what for, note.
 * Ids come from the line's content, so pasting the same history twice changes nothing.
 */
async function importLedger(raw: string, commit: boolean, by: string) {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > 3000) throw new HttpError(400, 'That is too many lines at once');
  const known = new Set((await loadPlayers()).map((p) => p.id));
  const seen = new Map<string, number>();
  const entries: DuesEntry[] = [];
  const problems: Array<{ line: string; reason: string }> = [];
  for (const line of lines) {
    const cells = line.split('\t').map((x) => x.trim());
    // Also accept the matching sheet's whole row, which starts with the old sheet's name for the player.
    if (/^(charge|payment|type)$/i.test(cells[2] ?? '')) cells.shift();
    const [playerId = '', kind = '', amount = '', date = '', label = '', note = ''] = cells;
    if (/^player id$/i.test(playerId)) continue; // the header row
    const reason = !playerId ? 'No player picked' : !known.has(playerId) ? `No player ${playerId}` : undefined;
    const cents = parseCents(amount);
    const k = kind.toUpperCase();
    if (reason || !cents || (k !== 'CHARGE' && k !== 'PAYMENT') || !isDate(date) || !label) {
      problems.push({ line: line.slice(0, 120), reason: reason ?? 'Needs a player, CHARGE or PAYMENT, an amount, a YYYY-MM-DD date and what it is for' });
      continue;
    }
    const base = [playerId, k, cents, date, label, note].join('|');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const id = `imp-${createHash('sha1').update(`${base}|${n}`).digest('hex').slice(0, 16)}`;
    entries.push(build(playerId, { kind: k, amountCents: cents, date, label: label.slice(0, 80), ...(note ? { note: note.slice(0, 300) } : {}) }, by, id));
  }
  const skip = await goneIds();
  const fresh = entries.filter((e) => !skip.has(e.id));
  if (commit && !problems.length) await batchWrite(fresh.map((e) => ({ ...e, ...keys.dues(e.playerId, e.date, e.id) })));
  const sum = (kind: string) => entries.filter((e) => e.kind === kind).reduce((t, e) => t + e.amountCents, 0);
  return {
    committed: commit && !problems.length,
    written: commit && !problems.length ? fresh.length : 0,
    ledger: { lines: entries.length + problems.length, ok: entries.length, chargeCents: sum('CHARGE'), paymentCents: sum('PAYMENT'), players: new Set(entries.map((e) => e.playerId)).size, problems: problems.slice(0, 20), problemCount: problems.length },
  };
}

export const duesRoutes: Array<[string, string, Handler]> = [
  ['GET', '/me/dues', myDuesRoute],
  ['GET', '/admin/dues', allDuesRoute],
  ['GET', '/admin/dues/:id', playerDuesRoute],
  ['POST', '/admin/dues', addRoute],
  ['POST', '/admin/dues/import', importRoute],
  ['POST', '/admin/dues/:id/:entryId/split', splitRoute],
  ['DELETE', '/admin/dues/:id/:entryId', removeRoute],
];
