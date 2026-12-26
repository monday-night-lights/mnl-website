/**
 * Venmo and PayPal "you got paid" emails. The inbox forwards each one here; the payment waits in a pending list
 * until the commissioner approves it. Nothing in an email can add to anyone's ledger by itself.
 */
import type { DuesEntry, PendingPayment } from '../model/types.js';
import { DUES_INBOX_PK, keys } from '../model/keys.js';
import { isAdminPlayer, loadPlayers } from './auth.js';
import { batchWrite, getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { requireAdmin, requireCaller } from './auth.js';
import { parseCents, parseParts } from './dues.js';
import { createHash } from 'node:crypto';

export interface ParsedPayment {
  provider: 'VENMO' | 'PAYPAL';
  payerName: string;
  amountCents: number;
  date: string;
  transactionId: string;
  note?: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function isoDate(s: string): string | undefined {
  const m = s.match(/([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  const month = m ? MONTHS.indexOf(m[1]!.toLowerCase()) : -1;
  return m && month >= 0 ? `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : undefined;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x9;': ' ', '&nbsp;': ' ' };

/** Plain text from an email body that may be HTML. */
export function emailText(body: string): string {
  let t = body;
  if (/<\/?(html|body|div|table|p|br|td|tr|span)\b/i.test(t)) {
    t = t.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<\/(p|div|tr|td|th|h\d|li|table)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  }
  return t.replace(/&(amp|lt|gt|quot|nbsp|#39|#x9);/g, (e) => ENTITIES[e] ?? e).replace(/[ \t]+/g, ' ').replace(/\r/g, '').replace(/\n\s*\n+/g, '\n\n');
}

const after = (text: string, label: string) => text.match(new RegExp(`${label}\\s*\\n+\\s*([^\\n]+)`, 'i'))?.[1]?.trim();

/** Read a payment out of a Venmo or PayPal email. Undefined when it is not a "paid you" email. */
export function parsePaymentEmail(body: string, subject = ''): ParsedPayment | undefined {
  const text = emailText(body);
  const paypal = text.match(/^\s*(.+?) sent you \$\s*([\d,]+(?:\.\d{2})?)\s*(?:USD)?/im);
  if (paypal) {
    const amountCents = parseCents(paypal[2]);
    const date = isoDate(after(text, 'Transaction date') ?? '');
    const transactionId = after(text, 'Transaction ID');
    if (!amountCents || !date || !transactionId) return undefined;
    const note = text.match(/Note from [^\n]*\n+\s*([^\n]+)/i)?.[1]?.trim();
    return { provider: 'PAYPAL', payerName: paypal[1]!.trim(), amountCents, date, transactionId, ...(note ? { note: note.slice(0, 300) } : {}) };
  }
  // Venmo shows the amount as "$", dollars and cents on separate lines, then the payer's note.
  const venmo = text.match(/^\s*(.+?) paid you\s*\n+\s*\$\s*\n?\s*([\d,]+)\s*(?:\n\s*|\.)(\d{2})\b[ \t]*\n*([^\n]*)/im);
  if (venmo) {
    const amountCents = parseCents(`${venmo[2]}.${venmo[3]}`);
    const date = isoDate(after(text, 'Date') ?? '');
    const transactionId = after(text, 'Transaction ID');
    if (!amountCents || !date || !transactionId) return undefined;
    const note = venmo[4]!.trim();
    return { provider: 'VENMO', payerName: venmo[1]!.trim(), amountCents, date, transactionId, ...(note && !/^see transaction/i.test(note) ? { note: note.slice(0, 300) } : {}) };
  }
  // If the body's layout is not what we expect, Venmo's subject still says who paid how much.
  const inSubject = subject.match(/^(?:fwd?:\s*)?(.+?) paid you \$\s*([\d,]+(?:\.\d{2})?)/i);
  if (inSubject) {
    const amountCents = parseCents(inSubject[2]);
    const date = isoDate(after(text, 'Date') ?? '');
    const transactionId = after(text, 'Transaction ID');
    if (amountCents && date && transactionId) return { provider: 'VENMO', payerName: inSubject[1]!.trim(), amountCents, date, transactionId };
  }
  return undefined;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const senderOk = (from: string) => /@([a-z0-9-]+\.)*(venmo|paypal)\.com>?\s*$/i.test(from.trim());

export interface InboundEmail {
  from: string;
  subject?: string;
  text: string;
  /** The HTML body, tried when the plain text one cannot be read. */
  html?: string;
  /** From the mail receiver's own checks: the sender's domain really sent this (DMARC passed). */
  verified: boolean;
}

async function addNotice(subject: string, text: string) {
  const id = createHash('sha1').update(`${subject}|${text}`).digest('hex').slice(0, 16);
  const notice: Record<string, unknown> = { id, subject: subject.slice(0, 200), text: text.slice(0, 2000), receivedAt: new Date().toISOString() };
  await putItem({ ...keys.inboxNotice(id), ...notice });
}

/**
 * Called for each email that reaches the payments inbox. Returns what it did, for the log.
 * Only verified mail from venmo.com or paypal.com becomes a pending payment. Gmail's forwarding
 * confirmation is kept as a notice so the commissioner can read the code on the dues page, and so is a
 * payment email that could not be read, so no money goes missing quietly.
 */
export async function ingestEmail(mail: InboundEmail): Promise<'PENDING' | 'DUPLICATE' | 'NOTICE' | 'IGNORED'> {
  if (!mail.verified) return 'IGNORED';
  if (/(^|<)forwarding-noreply@google\.com>?\s*$/i.test(mail.from.trim())) {
    await addNotice(mail.subject ?? '', emailText(mail.text || mail.html || ''));
    return 'NOTICE';
  }
  if (!senderOk(mail.from)) return 'IGNORED';
  const p = parsePaymentEmail(mail.text, mail.subject) ?? (mail.html ? parsePaymentEmail(mail.html, mail.subject) : undefined);
  if (!p) {
    if (!/\b(paid|sent) you\b/i.test(mail.subject ?? '')) return 'IGNORED';
    await addNotice('Could not read a payment email', `${mail.subject}\nRecord this one by hand.`);
    return 'NOTICE';
  }
  const key = keys.pendingPayment(p.provider, p.transactionId);
  if (await getItem(key)) return 'DUPLICATE'; // forwarded twice, or already approved
  const players = await loadPlayers();
  const remembered = await getItem<{ playerId: string; split?: string[] }>(keys.payerAlias(p.provider, norm(p.payerName)));
  const exact = players.filter((pl) => [pl.displayName, pl.fullName, pl.nickname, ...(pl.aliases ?? [])].some((n) => n && norm(n) === norm(p.payerName)));
  // An admin who pays in is usually passing on someone else's cash, so never guess who it was for.
  const passesOn = exact.some(isAdminPlayer);
  const suggestedPlayerId = passesOn ? undefined : (remembered?.playerId ?? (exact.length === 1 ? exact[0]!.id : undefined));
  const item: PendingPayment = { id: `${p.provider}-${p.transactionId}`, ...p, ...(suggestedPlayerId ? { suggestedPlayerId } : {}), ...(remembered?.split && !passesOn ? { lastSplit: remembered.split } : {}), status: 'PENDING', receivedAt: new Date().toISOString() };
  await putItem({ ...(item as unknown as Record<string, unknown>), ...key }, { onlyIfNew: true }).catch((e) => {
    if (e?.name !== 'ConditionalCheckFailedException') throw e;
  });
  return 'PENDING';
}

// ---------------------------------------------------------------------------
// Commissioner routes

type Handler = (event: HttpEvent, params: Record<string, string>) => Promise<HttpResult>;
const admin = async (event: HttpEvent) => requireAdmin(await requireCaller(event));

const listPending: Handler = async (event) => {
  await admin(event);
  const [items, players] = await Promise.all([query<PendingPayment & { subject?: string; text?: string }>(DUES_INBOX_PK, { prefix: 'PENDING#' }), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const pending = items
    .filter((i) => i.status === 'PENDING')
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((i) => ({ ...(strip(i) as unknown as PendingPayment), suggestedName: i.suggestedPlayerId ? names.get(i.suggestedPlayerId) : undefined }));
  const notices = (await query<{ id: string; subject: string; text: string; receivedAt: string }>(DUES_INBOX_PK, { prefix: 'NOTICE#' })).map((n) => strip(n));
  return respond(200, { pending, notices });
};

/** The pending item saved again with a new status. */
function setStatus(item: PendingPayment, status: PendingPayment['status'], playerId?: string): { PK: string; SK: string } {
  const fields: Record<string, unknown> = { ...strip(item), status, ...(playerId ? { suggestedPlayerId: playerId } : {}) };
  return { ...fields, ...keys.pendingPayment(item.provider, item.transactionId) };
}

async function load(id: string): Promise<PendingPayment> {
  const [provider, ...rest] = id.split('-');
  const item = await getItem<PendingPayment>(keys.pendingPayment(provider ?? '', rest.join('-')));
  if (!item) throw new HttpError(404, 'That payment is no longer in the list');
  return item;
}

const approve: Handler = async (event, { id }) => {
  const c = await requireCaller(event);
  requireAdmin(c);
  const b = parseBody(event);
  const item = await load(id!);
  if (item.status !== 'PENDING') throw new HttpError(409, 'That payment was already handled');
  const players = await loadPlayers();
  const known = new Set(players.map((p) => p.id));
  if (!Array.isArray(b.parts) && !known.has(String(b.playerId))) throw new HttpError(400, 'Pick the player who paid');
  const parts = parseParts(b.parts ?? [{ playerId: b.playerId, amount: item.amountCents / 100 }], item.amountCents, known);
  const method = ['Venmo', 'PayPal', 'Cash'].find((m) => m === b.method) ?? (item.provider === 'VENMO' ? 'Venmo' : 'PayPal');
  const puts: Array<{ PK: string; SK: string }> = parts.map((part, i) => {
    const entry: DuesEntry = {
      id: i ? `pay-${item.id}-${i + 1}` : `pay-${item.id}`,
      playerId: part.playerId,
      kind: 'PAYMENT',
      amountCents: part.amountCents,
      date: item.date,
      label: 'Payment',
      method,
      // The payer's note can name other people, so it stays off a split payment.
      ...(item.note && parts.length === 1 ? { note: item.note } : {}),
      createdAt: new Date().toISOString(),
      createdBy: c.email,
    };
    return { ...entry, ...keys.dues(entry.playerId, entry.date, entry.id) };
  });
  puts.push(setStatus(item, 'APPROVED', parts[0]!.playerId));
  const payer = norm(item.payerName);
  const passesOn = players.some((p) => isAdminPlayer(p) && [p.displayName, p.fullName, p.nickname, ...(p.aliases ?? [])].some((n) => n && norm(n) === payer));
  if (b.remember !== false && !passesOn) {
    const alias: Record<string, unknown> = { playerId: parts[0]!.playerId, ...(parts.length > 1 ? { split: parts.map((p) => p.playerId) } : {}) };
    puts.push({ ...alias, ...keys.payerAlias(item.provider, payer) });
  }
  await batchWrite(puts);
  return respond(200, { approved: true });
};

const dismiss: Handler = async (event, { id }) => {
  await admin(event);
  const item = await load(id!);
  if (item.status !== 'PENDING') return respond(200, { dismissed: false });
  await putItem(setStatus(item, 'DISMISSED'));
  return respond(200, { dismissed: true });
};

const clearNotice: Handler = async (event, { id }) => {
  await admin(event);
  await batchWrite([], [keys.inboxNotice(id!)]);
  return respond(200, { removed: true });
};

export const paymentEmailRoutes: Array<[string, string, Handler]> = [
  ['GET', '/admin/dues/pending', listPending],
  ['POST', '/admin/dues/pending/:id/approve', approve],
  ['POST', '/admin/dues/pending/:id/dismiss', dismiss],
  ['DELETE', '/admin/dues/notices/:id', clearNotice],
];
