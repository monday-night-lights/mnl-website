import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAGUE_PK, keys } from '../src/model/keys.js';
import type { Player } from '../src/model/types.js';

const table = new Map<string, Record<string, unknown>>();
const k = (pk: string, sk: string) => `${pk}\u0000${sk}`;

vi.mock('../src/api/db.js', () => ({
  TABLE: 'test',
  strip: (item: Record<string, unknown>) => {
    const { PK: _a, SK: _b, ...rest } = item;
    return rest;
  },
  getItem: async (key: { PK: string; SK: string }) => table.get(k(key.PK, key.SK)),
  query: async (pk: string, opts: { prefix?: string } = {}) =>
    [...table.values()]
      .filter((i) => i.PK === pk && (opts.prefix ? String(i.SK).startsWith(opts.prefix) : true))
      .sort((a, b) => (String(a.SK) < String(b.SK) ? -1 : 1)),
  putItem: async (item: { PK: string; SK: string }, opts: { onlyIfNew?: boolean } = {}) => {
    if (opts.onlyIfNew && table.has(k(item.PK, item.SK))) throw Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' });
    table.set(k(item.PK, item.SK), item);
  },
  batchWrite: async (puts: Array<{ PK: string; SK: string }>, deletes: Array<{ PK: string; SK: string }> = []) => {
    for (const p of puts) table.set(k(p.PK, p.SK), p);
    for (const d of deletes) table.delete(k(d.PK, d.SK));
  },
}));
vi.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: { create: () => ({ verify: async (t: string) => ({ sub: t, email: t, email_verified: true }) }) },
}));

process.env.ADMIN_EMAILS = 'boss@example.com';
const { handler } = await import('../src/api/handler.js');
const { ingestEmail, parsePaymentEmail } = await import('../src/api/payment-email.js');
const { forgetPlayers } = await import('../src/api/auth.js');

const call = async (method: string, path: string, as?: string, body?: unknown) => {
  const r = await handler({
    rawPath: path.split('?')[0]!,
    queryStringParameters: Object.fromEntries(new URLSearchParams(path.split('?')[1] ?? '')),
    headers: as ? { authorization: `Bearer ${as}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method } },
  });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const boss = 'boss@example.com';

const putPlayer = (id: string, extra: Partial<Player> = {}) => {
  const p: Player = { id, displayName: id.toUpperCase(), aliases: [], ...extra };
  table.set(k(LEAGUE_PK, `PLAYER#${id}`), { ...p, ...keys.playerDirectory(id) });
  table.set(k(`PLAYER#${id}`, 'META'), { ...p, ...keys.player(id) });
};

beforeEach(() => {
  forgetPlayers();
  table.clear();
  for (const id of ['ann', 'bob', 'cy']) putPlayer(id);
  putPlayer('lee', { fullName: 'Leeroy Test', nickname: 'Lee' });
  for (const [id, email] of [['ann', 'ann@example.com'], ['bob', 'bob@example.com'], ['cy', 'cy@example.com']] as const) putPlayer(id, { email });
});


const ann = 'ann@example.com';

const PAYPAL = `Hello, Someone
PayPal
Pat Example sent you $155.50 USD

Get instant access today in PayPal for free or transfer to a bank.


Accept Money
Amount

$155.50 USD

Transaction date

December 15, 2026

Transaction ID

TX1PAYPAL
`;
const VENMO = `Venmo logo\t
Sam Sample image
Sam Sample paid you

$
310
00
Hockey

See transaction

Money credited to your Venmo account.
Transaction details
Date
Dec 21, 2026

Transaction ID
111222333

Sent to
@somebody
`;
const venmoHtml = '<html><body><div>Sam Sample paid you</div><div>$</div><div>310</div><div>00</div><div>Hockey &amp; beer</div><div>Date</div><div>Dec 21, 2026</div><div>Transaction ID</div><div>111222333</div></body></html>';

describe('payment emails', () => {
  it('reads PayPal and Venmo emails', () => {
    expect(parsePaymentEmail(PAYPAL)).toEqual({ provider: 'PAYPAL', payerName: 'Pat Example', amountCents: 15550, date: '2026-12-15', transactionId: 'TX1PAYPAL' });
    expect(parsePaymentEmail(VENMO)).toEqual({ provider: 'VENMO', payerName: 'Sam Sample', amountCents: 31000, date: '2026-12-21', transactionId: '111222333', note: 'Hockey' });
    expect(parsePaymentEmail(venmoHtml)).toMatchObject({ amountCents: 31000, note: 'Hockey & beer', transactionId: '111222333' });
    expect(parsePaymentEmail('Sam Sample requested $5 from you')).toBeUndefined();
  });

  it('only trusts verified mail from Venmo or PayPal', async () => {
    expect(await ingestEmail({ from: 'Venmo <venmo@venmo.com>', text: VENMO, verified: false })).toBe('IGNORED');
    expect(await ingestEmail({ from: 'Evil <pay@venmo.com.evil.example>', text: VENMO, verified: true })).toBe('IGNORED');
    expect(await ingestEmail({ from: 'x@example.com', text: PAYPAL, verified: true })).toBe('IGNORED');
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending).toHaveLength(0);
  });

  it('queues a payment once, and only the commissioner can see or approve it', async () => {
    expect(await ingestEmail({ from: 'Venmo <venmo@venmo.com>', text: VENMO, verified: true })).toBe('PENDING');
    expect(await ingestEmail({ from: 'Venmo <venmo@venmo.com>', text: VENMO, verified: true })).toBe('DUPLICATE');
    expect((await call('GET', '/admin/dues/pending', ann)).status).toBe(403);
    const list = (await call('GET', '/admin/dues/pending', boss)).body.pending;
    expect(list).toHaveLength(1);
    expect((await call('POST', `/admin/dues/pending/${list[0].id}/approve`, ann, { playerId: 'ann' })).status).toBe(403);
    expect((await call('GET', '/me/dues', ann)).body.entries).toHaveLength(0);
  });

  it('approving records the payment and remembers the payer', async () => {
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 310, label: 'Dues', playerIds: ['ann'] });
    await ingestEmail({ from: 'Venmo <venmo@venmo.com>', text: VENMO, verified: true });
    const id = (await call('GET', '/admin/dues/pending', boss)).body.pending[0].id;
    expect((await call('POST', `/admin/dues/pending/${id}/approve`, boss, { playerId: 'nobody' })).status).toBe(400);
    expect((await call('POST', `/admin/dues/pending/${id}/approve`, boss, { playerId: 'ann' })).status).toBe(200);
    expect((await call('POST', `/admin/dues/pending/${id}/approve`, boss, { playerId: 'ann' })).status).toBe(409);
    const mine = (await call('GET', '/me/dues', ann)).body;
    expect(mine.balanceCents).toBe(0);
    expect(mine.entries.find((e: { kind: string }) => e.kind === 'PAYMENT')).toMatchObject({ kind: 'PAYMENT', method: 'Venmo', note: 'Hockey', date: '2026-12-21' });
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending).toHaveLength(0);
    // The same payer next time is matched without asking, and a repeat of the same email is not queued again.
    expect(await ingestEmail({ from: 'Venmo <venmo@venmo.com>', text: VENMO, verified: true })).toBe('DUPLICATE');
    await ingestEmail({ from: 'Venmo <venmo@venmo.com>', text: VENMO.replace('111222333', '444'), verified: true });
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending[0].suggestedPlayerId).toBe('ann');
  });

  it('suggests a player when the payer name matches exactly, and dismiss removes it from the list', async () => {
    await ingestEmail({ from: 'service@paypal.com', text: PAYPAL.replace('Pat Example', 'ANN'), verified: true });
    const [p] = (await call('GET', '/admin/dues/pending', boss)).body.pending;
    expect(p.suggestedPlayerId).toBe('ann');
    await call('POST', `/admin/dues/pending/${p.id}/dismiss`, boss);
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending).toHaveLength(0);
    expect((await call('GET', '/me/dues', ann)).body.entries).toHaveLength(0);
  });

  it('keeps Gmail forwarding confirmations as notices for the commissioner', async () => {
    expect(await ingestEmail({ from: 'Gmail Team <forwarding-noreply@google.com>', subject: 'Forwarding Confirmation', text: 'Confirmation code: 123456', verified: true })).toBe('NOTICE');
    const r = await call('GET', '/admin/dues/pending', boss);
    expect(r.body.notices[0].text).toContain('123456');
    expect((await call('GET', '/admin/dues/pending', ann)).status).toBe(403);
  });

  it('splits one payment between two players and offers the same split next time', async () => {
    await ingestEmail({ from: 'venmo@venmo.com', text: VENMO, verified: true });
    const id = (await call('GET', '/admin/dues/pending', boss)).body.pending[0].id;
    const short = { parts: [{ playerId: 'ann', amount: 100 }, { playerId: 'bob', amount: 100 }] };
    expect((await call('POST', `/admin/dues/pending/${id}/approve`, boss, short)).status).toBe(400);
    const parts = [{ playerId: 'ann', amount: 155 }, { playerId: 'bob', amount: 155 }];
    expect((await call('POST', `/admin/dues/pending/${id}/approve`, boss, { parts })).status).toBe(200);
    for (const who of [ann, 'bob@example.com']) {
      const mine = (await call('GET', '/me/dues', who)).body;
      expect(mine.balanceCents).toBe(-15500);
      expect(mine.entries[0].note).toBeUndefined();
    }
    await ingestEmail({ from: 'venmo@venmo.com', text: VENMO.replace('111222333', '999'), verified: true });
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending[0].lastSplit).toEqual(['ann', 'bob']);
  });

  it('never guesses who an admin paid for, and lets them call it cash', async () => {
    putPlayer('boss', { email: boss, isAdmin: true, displayName: 'Sam Sample' });
    forgetPlayers();
    await ingestEmail({ from: 'venmo@venmo.com', text: VENMO, verified: true });
    const [p] = (await call('GET', '/admin/dues/pending', boss)).body.pending;
    expect(p.suggestedPlayerId).toBeUndefined();
    await call('POST', `/admin/dues/pending/${p.id}/approve`, boss, { playerId: 'ann', method: 'Cash' });
    expect((await call('GET', '/me/dues', ann)).body.entries[0].method).toBe('Cash');
    await ingestEmail({ from: 'venmo@venmo.com', text: VENMO.replace('111222333', '999'), verified: true });
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending[0].suggestedPlayerId).toBeUndefined();
  });

  it('falls back to the subject, and keeps a notice for a payment it cannot read', async () => {
    const odd = 'Date\nDec 21, 2026\nTransaction ID\n555';
    expect(parsePaymentEmail(odd, 'Sam Sample paid you $310.00')).toMatchObject({ payerName: 'Sam Sample', amountCents: 31000, transactionId: '555' });
    expect(await ingestEmail({ from: 'venmo@venmo.com', subject: 'Sam Sample paid you $5.00', text: 'nothing here', verified: true })).toBe('NOTICE');
    expect(await ingestEmail({ from: 'venmo@venmo.com', subject: 'Your statement', text: 'nothing here', verified: true })).toBe('IGNORED');
    expect(await ingestEmail({ from: 'venmo@venmo.com', subject: 'x', text: '', html: venmoHtml, verified: true })).toBe('PENDING');
  });

  it('also treats someone on the ADMIN_EMAILS setting as an admin paying for others', async () => {
    putPlayer('boss', { email: boss, displayName: 'Sam Sample' });
    forgetPlayers();
    await ingestEmail({ from: 'venmo@venmo.com', text: VENMO, verified: true });
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending[0].suggestedPlayerId).toBeUndefined();
  });
});
