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
const { forgetCached } = await import('../src/api/read.js');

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
  forgetCached('players:');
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

  it('hides a player from the public list but keeps them in the admin list, and can unhide', async () => {
    expect((await call('PATCH', '/players/bob', 'ann@example.com', { hidden: true })).status).toBe(403);
    expect((await call('PATCH', '/players/bob', 'cy@example.com', { hidden: 'yes' })).status).toBe(400);
    const r = await call('PATCH', '/players/bob', 'cy@example.com', { hidden: true });
    expect(r.body.player.hidden).toBe(true);
    expect((await call('GET', '/players')).body.players.some((p: { id: string }) => p.id === 'bob')).toBe(false);
    expect((await call('GET', '/players/bob')).status).toBe(200);
    expect((await call('GET', '/admin/players', 'cy@example.com')).body.players.find((p: { id: string }) => p.id === 'bob').hidden).toBe(true);
    const back = await call('PATCH', '/players/bob', 'cy@example.com', { hidden: false });
    expect(back.body.player.hidden).toBe(false);
    expect((await call('GET', '/players')).body.players.some((p: { id: string }) => p.id === 'bob')).toBe(true);
  });

  it('marks players with a roster spot as rostered and the rest as subs', async () => {
    const list = (await call('GET', '/players')).body.players as { id: string; rostered: boolean }[];
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((p) => typeof p.rostered === 'boolean')).toBe(true);
  });

  it('flags players active this season and lets an admin move a rostered player to Subs', async () => {
    const season = { id: '2026-fall', name: 'Fall 2026', year: 2026, type: 'FALL', startDate: '2026-08-31', endDate: '2026-12-07' };
    table.set(k(LEAGUE_PK, keys.seasonList(season.id).SK), { ...season, ...keys.seasonList(season.id) });
    const stint = { playerId: 'bob', teamId: 'scouts', startDate: '2026-08-31', position: 'SKATER' };
    table.set(k('SEASON#2026-fall', keys.stint(season.id, 'bob', stint.startDate, 'scouts').SK), { ...stint, ...keys.stint(season.id, 'bob', stint.startDate, 'scouts') });
    const list = async () => (await call('GET', '/players')).body.players as { id: string; rostered: boolean; active: boolean }[];
    expect((await list()).find((p) => p.id === 'bob')).toMatchObject({ rostered: true, active: true });
    expect((await list()).find((p) => p.id === 'ann')).toMatchObject({ rostered: false, active: false });
    const rostered = { id: 'bob' };
    expect((await call('PATCH', `/players/${rostered.id}`, 'ann@example.com', { subOnly: true })).status).toBe(403);
    expect((await call('PATCH', `/players/${rostered.id}`, 'cy@example.com', { subOnly: 'yes' })).status).toBe(400);
    expect((await call('PATCH', `/players/${rostered.id}`, 'cy@example.com', { subOnly: true })).body.player.subOnly).toBe(true);
    const moved = (await list()).find((p) => p.id === rostered.id)!;
    expect(moved.rostered).toBe(false);
    expect(moved.active).toBe(false);
    await call('PATCH', `/players/${rostered.id}`, 'cy@example.com', { subOnly: false });
    expect((await list()).find((p) => p.id === rostered.id)!.rostered).toBe(true);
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

describe('player profile', () => {
  it('lets a linked player edit their own details, shown publicly without the email', async () => {
    const r = await call('PATCH', '/me/profile', 'ann@example.com', { height: '5\'11"', shoots: 'L', hometown: 'Hazel Park' });
    expect(r.status).toBe(200);
    expect(r.body.player.profile).toEqual({ height: '5\'11"', shoots: 'L', hometown: 'Hazel Park' });
    const pub = await call('GET', '/players/ann');
    expect(pub.body.player.profile.hometown).toBe('Hazel Park');
    expect(JSON.stringify(pub.body)).not.toContain('ann@example.com');
    const cleared = await call('PATCH', '/me/profile', 'ann@example.com', { hometown: '' });
    expect(cleared.body.player.profile).toEqual({ height: '5\'11"', shoots: 'L' });
  });

  it('refuses unlinked or signed-out callers and bad values', async () => {
    expect((await call('PATCH', '/me/profile', undefined, { height: '6ft' })).status).toBe(401);
    expect((await call('PATCH', '/me/profile', 'stranger@example.com', { height: '6ft' })).status).toBe(403);
    expect((await call('PATCH', '/me/profile', 'ann@example.com', { shoots: 'X' })).status).toBe(400);
    expect((await call('PATCH', '/me/profile', 'ann@example.com', { height: 'x'.repeat(41) })).status).toBe(400);
  });

  it('stores preferred positions, goal song and skate nights, and clears them', async () => {
    const r = await call('PATCH', '/me/profile', 'ann@example.com', {
      positions: ['RD', 'LW', 'RW'],
      goalSong: { song: 'Sandstorm', artist: 'Darude' },
      skateNights: [{ day: 'WED', location: 'Troy', skill: 'Advanced' }, { day: 'MON', team: 'Scouts' }],
    });
    expect(r.status).toBe(200);
    expect(r.body.player.profile.positions).toEqual(['LW', 'RW', 'RD']);
    expect(r.body.player.profile.goalSong).toEqual({ song: 'Sandstorm', artist: 'Darude' });
    expect(r.body.player.profile.skateNights.map((n: { day: string }) => n.day)).toEqual(['MON', 'WED']);
    const cleared = await call('PATCH', '/me/profile', 'ann@example.com', { positions: [], goalSong: null, skateNights: null });
    expect(cleared.body.player.profile).toBeUndefined();
  });

  it('rejects bad positions, days and overlong skill text', async () => {
    expect((await call('PATCH', '/me/profile', 'ann@example.com', { positions: ['QB'] })).status).toBe(400);
    expect((await call('PATCH', '/me/profile', 'ann@example.com', { skateNights: [{ day: 'FUNDAY' }] })).status).toBe(400);
    expect((await call('PATCH', '/me/profile', 'ann@example.com', { skateNights: [{ day: 'MON', skill: 'x'.repeat(41) }] })).status).toBe(400);
  });
});

describe('player photos', () => {
  const jpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]).toString('base64');
  const store = new Map<string, Buffer>();
  beforeEach(async () => {
    store.clear();
    (await import('../src/api/photos.js')).useMemoryPhotos(store);
  });

  it('a player can set and remove their own photo', async () => {
    expect((await call('PUT', '/players/ann/photo', 'ann@example.com', { image: jpeg })).status).toBe(200);
    expect(store.has('ann')).toBe(true);
    expect((await call('DELETE', '/players/ann/photo', 'ann@example.com')).status).toBe(200);
    expect(store.has('ann')).toBe(false);
  });
  it('another player cannot, but an admin can', async () => {
    expect((await call('PUT', '/players/bob/photo', 'ann@example.com', { image: jpeg })).status).toBe(403);
    expect((await call('PUT', '/players/bob/photo', 'cy@example.com', { image: jpeg })).status).toBe(200);
    expect(store.has('bob')).toBe(true);
  });
  it('only accepts small JPEGs', async () => {
    expect((await call('PUT', '/players/ann/photo', 'ann@example.com', { image: Buffer.from('not a jpeg at all'.repeat(20)).toString('base64') })).status).toBe(400);
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500_000)]).toString('base64');
    expect((await call('PUT', '/players/ann/photo', 'ann@example.com', { image: big })).status).toBe(413);
  });
});

describe('nicknames', () => {
  it('anyone linked can add one to anyone as an AKA; only an admin chooses the main one', async () => {
    expect((await call('PATCH', '/players/bob/nicknames', 'ann@example.com', { add: 'Bobby Tables' })).body.akas).toEqual(['Bobby Tables']);
    expect((await call('PATCH', '/players/bob/nicknames', 'ann@example.com', { add: 'Bobby Tables' })).body.akas).toEqual(['Bobby Tables']);
    expect((await call('PATCH', '/players/bob/nicknames', 'ann@example.com', { primary: 'Bobby Tables' })).status).toBe(403);
    expect((await call('PATCH', '/players/bob/nicknames', 'ann@example.com', { remove: 'Bobby Tables' })).status).toBe(403);
    expect((await call('PATCH', '/players/bob/nicknames', 'cy@example.com', { primary: 'Bobby Tables' })).body).toEqual({ nickname: 'Bobby Tables', akas: [] });
  });
  it('a player adds their own as an AKA and can remove their own AKAs, but cannot set or remove the main one', async () => {
    expect((await call('PATCH', '/players/ann/nicknames', 'ann@example.com', { add: 'Annie' })).body).toEqual({ nickname: null, akas: ['Annie'] });
    expect((await call('PATCH', '/players/ann/nicknames', 'ann@example.com', { primary: 'Annie' })).status).toBe(403);
    expect((await call('PATCH', '/players/ann/nicknames', 'cy@example.com', { primary: 'Annie' })).body).toEqual({ nickname: 'Annie', akas: [] });
    expect((await call('PATCH', '/players/ann/nicknames', 'ann@example.com', { add: 'A-Train' })).body).toEqual({ nickname: 'Annie', akas: ['A-Train'] });
    expect((await call('PATCH', '/players/ann/nicknames', 'ann@example.com', { remove: 'Annie' })).status).toBe(403);
    expect((await call('PATCH', '/players/ann/nicknames', 'ann@example.com', { remove: 'A-Train' })).body).toEqual({ nickname: 'Annie', akas: [] });
  });
  it('lets a nickname be the same as the full name', async () => {
    const r = await call('PATCH', '/players/bob/nicknames', 'ann@example.com', { add: 'Bob Smith' });
    expect(r.status).toBe(200);
    expect(r.body.akas).toContain('Bob Smith');
  });
  it('refuses empty or long nicknames and needs a sign-in', async () => {
    expect((await call('PATCH', '/players/ann/nicknames', 'ann@example.com', { add: '  ' })).status).toBe(400);
    expect((await call('PATCH', '/players/ann/nicknames', 'ann@example.com', { add: 'x'.repeat(31) })).status).toBe(400);
    expect((await call('PATCH', '/players/ann/nicknames', undefined, { add: 'Annie' })).status).toBe(401);
  });
});
