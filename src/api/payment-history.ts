/**
 * Every payment that has come in, whoever it was put against: emailed ones (including dismissed), hand-entered and
 * imported. A payment split between players shows once. The commissioner can change who it was for at any time.
 * Commissioner only.
 */
import type { DuesEntry, PendingPayment } from '../model/types.js';
import { DUES_INBOX_PK, DUES_PK, keys } from '../model/keys.js';
import { isAdminPlayer, loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { batchWrite, query, strip } from './db.js';
import { parseParts } from './dues.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { newId } from './ids.js';

type Handler = (event: HttpEvent, params: Record<string, string>) => Promise<HttpResult>;

/** The id a payment first had, however often it has been moved or split since. */
const rootOf = (e: DuesEntry) => e.movedFrom?.entryId ?? e.id;
/** True for an entry that came from this email: approving a split numbers the extra parts -2, -3 and so on. */
const fromEmail = (root: string, emailId: string) => root === `pay-${emailId}` || (root.startsWith(`pay-${emailId}-`) && /^\d+$/.test(root.slice(emailId.length + 5)));

const payments = async () =>
  (await query<DuesEntry>(DUES_PK)).map((i) => strip(i) as unknown as DuesEntry).filter((e) => e.kind === 'PAYMENT' && !rootOf(e).startsWith('po-')); // prizes credited are not money coming in
const emails = async () =>
  (await query<PendingPayment>(DUES_INBOX_PK, { prefix: 'PENDING#' })).map((i) => strip(i) as unknown as PendingPayment);

interface Payment {
  id: string;
  /** RECORDED counts toward a balance. DISMISSED and REMOVED came by email and count for nothing right now. */
  status: 'RECORDED' | 'DISMISSED' | 'REMOVED';
  date: string;
  amountCents: number;
  method?: string;
  payerName?: string;
  note?: string;
  parts: Array<{ playerId: string; displayName: string; amountCents: number }>;
}

const list: Handler = async (event) => {
  requireAdmin(await requireCaller(event));
  const [entries, mail, players] = await Promise.all([payments(), emails(), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const part = (e: DuesEntry) => ({ playerId: e.playerId, displayName: names.get(e.playerId) ?? e.playerId, amountCents: e.amountCents });
  const used = new Set<DuesEntry>();
  const out: Payment[] = [];
  for (const m of mail) {
    if (m.status === 'PENDING') continue; // still in the review list
    const mine = entries.filter((e) => fromEmail(rootOf(e), m.id));
    for (const e of mine) used.add(e);
    out.push({
      id: `pay-${m.id}`,
      status: mine.length ? 'RECORDED' : m.status === 'DISMISSED' ? 'DISMISSED' : 'REMOVED',
      date: m.date,
      amountCents: m.amountCents,
      method: mine[0]?.method ?? (m.provider === 'VENMO' ? 'Venmo' : 'PayPal'),
      payerName: m.payerName,
      ...(m.note ? { note: m.note } : {}),
      parts: mine.map(part),
    });
  }
  const groups = new Map<string, DuesEntry[]>();
  for (const e of entries) if (!used.has(e)) groups.set(rootOf(e), [...(groups.get(rootOf(e)) ?? []), e]);
  for (const [id, g] of groups) {
    const first = g[0]!;
    out.push({
      id,
      status: 'RECORDED',
      date: first.date,
      amountCents: g.reduce((t, e) => t + e.amountCents, 0),
      ...(first.method ? { method: first.method } : {}),
      ...(first.note ? { note: first.note } : {}),
      parts: g.map(part),
    });
  }
  out.sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
  return respond(200, { payments: out });
};

/** Say who a past payment was for. Works on recorded payments and brings back dismissed or removed ones. */
const assign: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const b = parseBody(event);
  const [entries, mail, players] = await Promise.all([payments(), emails(), loadPlayers()]);
  const email = mail.find((m) => id === `pay-${m.id}`);
  if (email?.status === 'PENDING') throw new HttpError(409, 'That payment is still waiting in the review list');
  const old = entries.filter((e) => (email ? fromEmail(rootOf(e), email.id) : rootOf(e) === id));
  if (!email && !old.length) throw new HttpError(404, 'That payment is no longer there. Reload the page.');
  const total = email ? email.amountCents : old.reduce((t, e) => t + e.amountCents, 0);
  const parts = parseParts(b.parts, total, new Set(players.map((p) => p.id)));
  const method = ['Venmo', 'PayPal', 'Cash'].find((m) => m === b.method) ?? old[0]?.method ?? (email?.provider === 'VENMO' ? 'Venmo' : email ? 'PayPal' : undefined);
  const first = old[0];
  // A payer's own note can name other people, so it stays off a split emailed payment.
  const note = email ? (parts.length === 1 ? email.note : undefined) : first?.note;
  const next = parts.map((p, i) => {
    const e: DuesEntry = {
      id: email ? (i ? `pay-${email.id}-${i + 1}` : `pay-${email.id}`) : newId(),
      playerId: p.playerId,
      kind: 'PAYMENT',
      amountCents: p.amountCents,
      date: email?.date ?? first!.date,
      label: first?.label ?? 'Payment',
      createdAt: new Date().toISOString(),
      createdBy: c.email,
    };
    if (method) e.method = method;
    if (note) e.note = note;
    if (!email) e.movedFrom = first!.movedFrom ?? { playerId: first!.playerId, entryId: first!.id };
    return { ...e, ...keys.dues(e.playerId, e.date, e.id) };
  });
  const puts: Array<{ PK: string; SK: string }> = [...next];
  // So pasting the old history again does not bring back what was moved.
  for (const e of old) if (e.id.startsWith('imp-')) puts.push({ ...keys.goneEntry(e.id), ...{ entryId: e.id } });
  if (email) {
    const saved: Record<string, unknown> = { ...email, status: 'APPROVED', suggestedPlayerId: parts[0]!.playerId };
    puts.push({ ...saved, ...keys.pendingPayment(email.provider, email.transactionId) });
    // Correct what is remembered about this payer, unless they are a commissioner passing on other people's money.
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const payer = norm(email.payerName);
    const passesOn = players.some((p) => isAdminPlayer(p) && [p.displayName, p.fullName, p.nickname, ...(p.aliases ?? [])].some((n) => n && norm(n) === payer));
    if (!passesOn) {
      const alias: Record<string, unknown> = { playerId: parts[0]!.playerId, ...(parts.length > 1 ? { split: parts.map((p) => p.playerId) } : {}) };
      puts.push({ ...alias, ...keys.payerAlias(email.provider, payer) });
    }
  }
  const kept = new Set(next.map((e) => e.SK));
  const drop = old.map((e) => keys.dues(e.playerId, e.date, e.id)).filter((k) => !kept.has(k.SK));
  await batchWrite(puts, drop);
  return respond(200, { saved: true });
};

export const paymentHistoryRoutes: Array<[string, string, Handler]> = [
  ['GET', '/admin/dues/payments', list],
  ['POST', '/admin/dues/payments/:id', assign],
];
