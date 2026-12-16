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
    [...table.values()].filter((i) => i.PK === pk && (opts.prefix ? String(i.SK).startsWith(opts.prefix) : true)),
  putItem: async (item: { PK: string; SK: string }) => void table.set(k(item.PK, item.SK), item),
  batchWrite: async () => {},
}));

// The "token" is just the email address.
vi.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: { create: () => ({ verify: async (t: string) => ({ sub: t, email: t, email_verified: true }) }) },
}));

process.env.ADMIN_EMAILS = 'boss@example.com';
const { handler } = await import('../src/api/handler.js');
const { forgetPlayers } = await import('../src/api/auth.js');

const call = async (method: string, path: string, as?: string, body?: unknown) => {
  const r = await handler({
    rawPath: path,
    headers: as ? { authorization: `Bearer ${as}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method } },
  });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};

const put = (p: Player) => {
  table.set(k(LEAGUE_PK, keys.playerDirectory(p.id).SK), { ...p, ...keys.playerDirectory(p.id) });
  table.set(k(`PLAYER#${p.id}`, 'META'), { ...p, ...keys.player(p.id) });
};

beforeEach(() => {
  forgetPlayers();
  table.clear();
  put({ id: 'ann', displayName: 'Ann', aliases: [], email: 'ann@example.com' });
  put({ id: 'bob', displayName: 'Bob', aliases: [] });
  put({ id: 'cy', displayName: 'Cy', aliases: [], email: 'cy@example.com', isAdmin: true });
});

describe('admin rights on the player record', () => {
  it('a bootstrap admin can grant admin to a player with an email', async () => {
    const r = await call('PATCH', '/players/ann', 'boss@example.com', { isAdmin: true });
    expect(r.status).toBe(200);
    expect(r.body.player.isAdmin).toBe(true);
    const me = await call('GET', '/me', 'ann@example.com');
    expect(me.body.isAdmin).toBe(true);
  });

  it('refuses to make a player with no email an admin', async () => {
    const r = await call('PATCH', '/players/bob', 'boss@example.com', { isAdmin: true });
    expect(r.status).toBe(422);
  });

  it('a granted admin can revoke another admin, and the revoked one loses rights', async () => {
    const r = await call('PATCH', '/players/ann', 'cy@example.com', { isAdmin: true });
    expect(r.status).toBe(200);
    await call('PATCH', '/players/cy', 'ann@example.com', { isAdmin: false });
    expect((await call('GET', '/me', 'cy@example.com')).body.isAdmin).toBe(false);
    expect((await call('PATCH', '/players/bob', 'cy@example.com', { email: 'b@example.com' })).status).toBe(403);
  });

  it('does not let admins change their own rights', async () => {
    const r = await call('PATCH', '/players/cy', 'cy@example.com', { isAdmin: false });
    expect(r.status).toBe(409);
  });

  it('keeps the flag out of public responses and lists admins only for admins', async () => {
    const pub = await call('GET', '/players');
    expect(JSON.stringify(pub.body)).not.toContain('isAdmin');
    expect((await call('GET', '/admin/players', 'ann@example.com')).status).toBe(403);
    const list = await call('GET', '/admin/players', 'cy@example.com');
    expect(list.status).toBe(200);
    expect(list.body.players.find((p: { id: string }) => p.id === 'cy').isAdmin).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain('example.com');
  });
});
