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

const season = (id: string, type: 'FALL' | 'SPRING') =>
  table.set(k(`SEASON#${id}`, 'META'), { id, name: id, type, year: 2026, gamesPerTeam: 18, ...keys.season(id) });
const enter = (seasonId: string, playerId: string, position = 'SKATER') =>
  table.set(k(`SEASON#${seasonId}`, `ENTRY#${playerId}`), { seasonId, playerId, position, addedAt: 'x', ...keys.entry(seasonId, playerId) });
const path = '/admin/seasons/2026-fall/dues';

describe('season dues', () => {
  beforeEach(() => {
    season('2026-fall', 'FALL');
    enter('2026-fall', 'ann');
    enter('2026-fall', 'bob');
    enter('2026-fall', 'cy', 'GOALIE');
  });

  it('is for the commissioner only', async () => {
    expect((await call('GET', path, ann)).status).toBe(403);
    expect((await call('POST', path, ann, { skater: 1 })).status).toBe(403);
    expect((await call('POST', `${path}/charge`, ann, {})).status).toBe(403);
  });

  it('charges everyone in the season once, and late signings afterwards', async () => {
    expect((await call('POST', path, boss, { skater: 585, goalie: '' })).body).toMatchObject({ players: 3, toCharge: 2, toChargeCents: 117000 });
    expect((await call('POST', `${path}/charge`, boss, {})).body).toEqual({ added: 2 });
    expect((await call('POST', `${path}/charge`, boss, {})).body).toEqual({ added: 0 });
    enter('2026-fall', 'lee');
    expect((await call('POST', `${path}/charge`, boss, {})).body).toEqual({ added: 1 });
    const mine = (await call('GET', '/me/dues', ann)).body;
    expect(mine.balanceCents).toBe(58500);
    expect(mine.entries[0]).toMatchObject({ label: 'Fall/Winter 2026 dues', seasonId: '2026-fall' });
  });

  it('counts dues imported from the old sheet, but not a jersey or another season', async () => {
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 585, label: 'Fall/Winter 2026 dues', playerIds: ['ann'] });
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 190, label: 'Spring 2026 dues', playerIds: ['bob'] });
    await call('POST', '/admin/dues', boss, { kind: 'CHARGE', amount: 77, label: 'Bonus jersey', seasonId: '2026-fall', playerIds: ['bob'] });
    expect((await call('POST', path, boss, { skater: 585 })).body).toMatchObject({ charged: 1, toCharge: 1 });
  });
});
