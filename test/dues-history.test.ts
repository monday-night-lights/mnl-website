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


/** An emailed payment as it sits in the inbox. */
const inbox = (tx: string, status = 'PENDING') =>
  table.set(k('DUESIN', `PENDING#VENMO#${tx}`), { id: `VENMO-${tx}`, provider: 'VENMO', payerName: 'Pat Example', amountCents: 10000, date: '2026-05-01', transactionId: tx, note: 'for both', status, receivedAt: 'x', ...keys.pendingPayment('VENMO', tx) });
const history = async () => (await call('GET', '/admin/dues/payments', boss)).body.payments;
const owes = async (id: string) => (await call('GET', `/admin/dues/${id}`, boss)).body;
const assign = (id: string, parts: Array<[string, number]>) => call('POST', `/admin/dues/payments/${id}`, boss, { parts: parts.map(([playerId, amount]) => ({ playerId, amount })) });

describe('payment history', () => {
  it('is for the commissioner only', async () => {
    expect((await call('GET', '/admin/dues/payments', ann)).status).toBe(403);
    expect((await call('GET', '/admin/dues/payments')).status).toBe(401);
    expect((await call('POST', '/admin/dues/payments/x', ann, { parts: [] })).status).toBe(403);
  });

  it('shows a split payment once and lets it be reassigned', async () => {
    inbox('1');
    await call('POST', '/admin/dues/pending/VENMO-1/approve', boss, { parts: [{ playerId: 'ann', amount: 60 }, { playerId: 'bob', amount: 40 }] });
    let [p, ...rest] = await history();
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ id: 'pay-VENMO-1', status: 'RECORDED', amountCents: 10000, payerName: 'Pat Example' });
    expect(p.parts.map((x: { playerId: string }) => x.playerId).sort()).toEqual(['ann', 'bob']);
    expect((await assign(p.id, [['cy', 100]])).status).toBe(200);
    [p] = await history();
    expect(p.parts).toEqual([{ playerId: 'cy', displayName: 'CY', amountCents: 10000 }]);
    expect((await owes('ann')).entries).toEqual([]);
    expect((await owes('cy')).balanceCents).toBe(-10000);
  });

  it('keeps one history line after Move / split on a ledger, without sharing the payer note', async () => {
    inbox('1');
    await call('POST', '/admin/dues/pending/VENMO-1/approve', boss, { playerId: 'ann' });
    await call('POST', '/admin/dues/ann/pay-VENMO-1/split', boss, { parts: [{ playerId: 'ann', amount: 50 }, { playerId: 'bob', amount: 50 }] });
    const list = await history();
    expect(list).toHaveLength(1);
    expect(list[0].parts).toHaveLength(2);
    expect((await owes('bob')).entries[0].note).toBeUndefined();
  });

  it('brings back a dismissed payment and gives it to someone', async () => {
    inbox('1');
    await call('POST', '/admin/dues/pending/VENMO-1/dismiss', boss);
    expect(await history()).toMatchObject([{ status: 'DISMISSED', parts: [] }]);
    expect((await assign('pay-VENMO-1', [['bob', 100]])).status).toBe(200);
    expect(await history()).toMatchObject([{ status: 'RECORDED' }]);
    expect((await owes('bob')).balanceCents).toBe(-10000);
    expect((await call('GET', '/admin/dues/pending', boss)).body.pending).toEqual([]);
  });

  it('shows a removed payment so it can be restored', async () => {
    inbox('1');
    await call('POST', '/admin/dues/pending/VENMO-1/approve', boss, { playerId: 'ann' });
    await call('DELETE', '/admin/dues/ann/pay-VENMO-1', boss);
    expect(await history()).toMatchObject([{ status: 'REMOVED' }]);
    await assign('pay-VENMO-1', [['ann', 100]]);
    expect((await owes('ann')).balanceCents).toBe(-10000);
  });

  it('leaves unreviewed payments to the review list, and does not mix up similar ids', async () => {
    inbox('1');
    inbox('1-2', 'DISMISSED');
    expect((await assign('pay-VENMO-1', [['ann', 100]])).status).toBe(409);
    expect(await history()).toHaveLength(1);
  });

  it('lists cash entered by hand, ignores charges, and can move it', async () => {
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', playerIds: ['ann'], amount: 80, label: 'Dues' });
    await call('POST', '/admin/dues', boss, { kind: 'PAYMENT', playerIds: ['ann'], amount: 80, method: 'Cash' });
    const [p] = await history();
    expect(await history()).toHaveLength(1);
    expect((await assign(p.id, [['ann', 30], ['bob', 50]])).status).toBe(200);
    const [after, ...rest] = await history();
    expect(rest).toEqual([]);
    expect(after).toMatchObject({ id: p.id, amountCents: 8000, method: 'Cash' });
    expect((await assign(p.id, [['cy', 10]])).status).toBe(400);
    expect((await owes('ann')).balanceCents).toBe(5000);
  });
});
