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
const bob = 'bob@example.com';

describe('dues', () => {
  it('needs a login, and a login linked to a player or admin', async () => {
    expect((await call('GET', '/me/dues')).status).toBe(401);
    expect((await call('GET', '/me/dues', 'stranger@example.com')).status).toBe(403);
    expect((await call('GET', '/admin/dues')).status).toBe(401);
  });

  it('players cannot read or change anyone\'s dues through the admin routes', async () => {
    expect((await call('GET', '/admin/dues', ann)).status).toBe(403);
    expect((await call('GET', '/admin/dues/bob', ann)).status).toBe(403);
    expect((await call('POST', '/admin/dues', ann, { kind: 'PAYMENT', amount: 5, playerIds: ['ann'] })).status).toBe(403);
    expect((await call('POST', '/admin/dues/import', ann, { text: 'ann, 5' })).status).toBe(403);
    expect((await call('DELETE', '/admin/dues/ann/x', ann)).status).toBe(403);
  });

  it('charges a season once per player, however often it is added', async () => {
    const charge = (playerIds: string[]) => call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 150, label: 'Fall 2026 dues', seasonId: '2026-fall', playerIds });
    expect((await charge(['ann'])).body).toEqual({ added: 1, skipped: 0 });
    expect((await charge(['ann', 'bob'])).body).toEqual({ added: 1, skipped: 1 });
    expect((await call('GET', '/me/dues', ann)).body.balanceCents).toBe(15000);
  });

  it('each player sees only their own ledger', async () => {
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: '$150', label: 'Dues', playerIds: ['ann', 'bob'], date: '2026-10-01' });
    await call('POST', '/admin/dues', boss, { kind: 'PAYMENT', amount: 50, method: 'Venmo', playerIds: ['bob'], date: '2026-10-05' });
    const mine = await call('GET', '/me/dues', ann);
    expect(mine.body.balanceCents).toBe(15000);
    expect(mine.body.entries).toHaveLength(1);
    expect(JSON.stringify(mine.body)).not.toContain('bob');
    expect(JSON.stringify(mine.body)).not.toContain('createdBy');
    const his = await call('GET', '/me/dues', bob);
    expect(his.body.balanceCents).toBe(10000);
    expect(his.body.entries.map((e: { kind: string }) => e.kind)).toEqual(['PAYMENT', 'CHARGE']);
    expect((await call('GET', '/me/dues?playerId=bob', ann)).body.balanceCents).toBe(15000);
  });

  it('dues never leak through public reads', async () => {
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 777, label: 'Secret', playerIds: ['ann'] });
    for (const path of ['/players', '/players/ann', '/awards']) {
      expect(JSON.stringify((await call('GET', path)).body)).not.toContain('77700');
    }
  });

  it('the commissioner sees who owes what and can remove a mistake', async () => {
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 300, label: 'Dues', playerIds: ['ann', 'bob'] });
    await call('POST', '/admin/dues', boss, { kind: 'PAYMENT', amount: 300, playerIds: ['bob'] });
    const all = await call('GET', '/admin/dues', boss);
    expect(all.body.players.map((p: { playerId: string; balanceCents: number }) => [p.playerId, p.balanceCents])).toEqual([['ann', 30000], ['bob', 0]]);
    expect(all.body.owedCents).toBe(30000);
    const one = await call('GET', '/admin/dues/ann', boss);
    const del = await call('DELETE', `/admin/dues/ann/${one.body.entries[0].id}`, boss);
    expect(del.body.removed).toBe(true);
    expect((await call('GET', '/me/dues', ann)).body.balanceCents).toBe(0);
  });

  it('rejects bad entries', async () => {
    expect((await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 'abc', label: 'x', playerIds: ['ann'] })).status).toBe(400);
    expect((await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 5, playerIds: ['ann'] })).status).toBe(400);
    expect((await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 5, label: 'x', playerIds: ['nobody'] })).status).toBe(404);
    expect((await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 5, label: 'x', playerIds: [] })).status).toBe(400);
  });

  it('imports pasted balances: preview first, then once only', async () => {
    const text = 'ANN\t$1,310\nLee, 35\nNobody, 20\nBad line\nBOB, $0';
    const preview = await call('POST', '/admin/dues/import', boss, { text, label: 'Carried over', date: '2026-12-25' });
    expect(preview.body.written).toBe(0);
    expect(preview.body.rows.map((r: { status: string }) => r.status)).toEqual(['OK', 'OK', 'NO_MATCH', 'BAD_LINE', 'BAD_LINE']);
    expect((await call('GET', '/me/dues', ann)).body.balanceCents).toBe(0);
    await call('POST', '/admin/dues/import', boss, { text, label: 'Carried over', date: '2026-12-25', commit: true });
    await call('POST', '/admin/dues/import', boss, { text, label: 'Carried over', date: '2026-12-25', commit: true });
    expect((await call('GET', '/me/dues', ann)).body.balanceCents).toBe(131000);
  });

  it('imports a whole ledger history, safely and only once', async () => {
    const T = '\t';
    const text = ['Player id', 'Type', 'Amount', 'Date', 'What for', 'Note'].join(T) + '\n' + [
      ['ann', 'CHARGE', '455', '2024-09-01', 'Fall dues', ''],
      ['ann', 'PAYMENT', '200', '2024-10-01', 'Payment', 'cash'],
      ['ann', 'PAYMENT', '200', '2024-10-01', 'Payment', 'cash'],
      ['bob', 'CHARGE', '100', '2024-09-01', 'Fall dues', ''],
    ].map((r) => r.join(T)).join('\n');
    const bad = await call('POST', '/admin/dues/import', boss, { text: text + `\n${['', 'PAYMENT', '5', '2024-10-01', 'x', ''].join(T)}`, commit: true });
    expect(bad.body.committed).toBe(false);
    expect(bad.body.ledger.problemCount).toBe(1);
    expect((await call('GET', '/me/dues', ann)).body.entries).toHaveLength(0);
    const preview = await call('POST', '/admin/dues/import', boss, { text });
    expect(preview.body.ledger).toMatchObject({ ok: 4, players: 2, chargeCents: 55500, paymentCents: 40000 });
    for (let i = 0; i < 2; i++) await call('POST', '/admin/dues/import', boss, { text, commit: true });
    const mine = await call('GET', '/me/dues', ann);
    expect(mine.body.entries).toHaveLength(3);
    expect(mine.body.balanceCents).toBe(5500);
  });

  it('moves or splits an entry after the fact, and a re-import does not bring the old one back', async () => {
    const T = '\t';
    const text = [['ann', 'PAYMENT', '300', '2024-10-01', 'Payment', ''].join(T)].join('\n');
    await call('POST', '/admin/dues/import', boss, { text, commit: true });
    const [entry] = (await call('GET', '/admin/dues/ann', boss)).body.entries;
    const url = `/admin/dues/ann/${entry.id}/split`;
    const parts = [{ playerId: 'ann', amount: 150 }, { playerId: 'bob', amount: 150 }];
    expect((await call('POST', url, ann, { parts })).status).toBe(403);
    expect((await call('POST', url, boss, { parts: [{ playerId: 'bob', amount: 299 }] })).status).toBe(400);
    expect((await call('POST', url, boss, { parts, method: 'Cash' })).status).toBe(200);
    const again = await call('POST', '/admin/dues/import', boss, { text, commit: true });
    expect(again.body.written).toBe(0);
    for (const who of [ann, bob]) {
      const mine = (await call('GET', '/me/dues', who)).body;
      expect(mine.balanceCents).toBe(-15000);
      expect(mine.entries).toHaveLength(1);
      expect(JSON.stringify(mine)).not.toContain('movedFrom');
    }
  });

  it('accepts whole rows copied with the sheet name column in front', async () => {
    const T = '\t';
    const text = [
      ['Name in your sheet', 'Player id', 'Type', 'Amount', 'Date', 'What for', 'Note'],
      ['Annie', 'ann', 'CHARGE', '190', '2026-03-01', 'Spring dues', ''],
      ['Annie', 'ann', 'PAYMENT', '190', '2026-03-16', 'Payment', '', '3/16/26', ''],
    ].map((r) => r.join(T)).join('\n');
    const r = await call('POST', '/admin/dues/import', boss, { text, commit: true });
    expect(r.body.ledger).toMatchObject({ ok: 2, problemCount: 0, chargeCents: 19000, paymentCents: 19000 });
  });
});
