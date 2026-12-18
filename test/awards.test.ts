import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAGUE_PK, keys } from '../src/model/keys.js';
import type { Player, RosterStint, Season } from '../src/model/types.js';
import { DEFAULT_POINTS } from '../src/model/types.js';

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

const putPlayer = (id: string) => {
  const p: Player = { id, displayName: id.toUpperCase(), aliases: [] };
  table.set(k(LEAGUE_PK, `PLAYER#${id}`), { ...p, ...keys.playerDirectory(id) });
  table.set(k(`PLAYER#${id}`, 'META'), { ...p, ...keys.player(id) });
};

beforeEach(() => {
  forgetPlayers();
  table.clear();
  for (const id of ['ann', 'bob', 'cy']) putPlayer(id);
  const season: Season = { id: '2026-fall', name: 'Fall 2026', type: 'FALL', year: 2026, gamesPerTeam: 18, playoffTeams: 6, points: DEFAULT_POINTS };
  table.set(k(LEAGUE_PK, 'SEASON#2026-fall'), { ...season, ...keys.seasonList('2026-fall') });
  table.set(k('SEASON#2026-fall', 'META'), { ...season, ...keys.season('2026-fall') });
  const spring: Season = { ...season, id: '2027-spring', name: 'Spring 2027', type: 'SPRING', year: 2027 };
  table.set(k(LEAGUE_PK, 'SEASON#2027-spring'), { ...spring, ...keys.seasonList('2027-spring') });
  table.set(k('SEASON#2027-spring', 'META'), { ...spring, ...keys.season('2027-spring') });
  for (const [sid, pid, team] of [['2026-fall', 'ann', 'kings'], ['2026-fall', 'bob', 'kings'], ['2026-fall', 'cy', 'bears']] as const) {
    const s: RosterStint = { id: `${sid}-${pid}`, seasonId: sid, playerId: pid, teamId: team, position: 'FORWARD', startDate: '2026-09-01', endDate: null } as unknown as RosterStint;
    table.set(k(`SEASON#${sid}`, `STINT#${pid}#2026-09-01#${team}`), { ...s, ...keys.stint(sid, pid, '2026-09-01', team) });
  }
});

describe('awards', () => {
  it('only admins can give awards', async () => {
    expect((await call('POST', '/awards', undefined, { name: 'MVP', year: 2026, playerIds: ['ann'] })).status).toBe(401);
    expect((await call('POST', '/awards', 'nobody@example.com', { name: 'MVP', year: 2026, playerIds: ['ann'] })).status).toBe(403);
  });

  it('saves a ceremony award and shows it on the player and the awards list', async () => {
    const r = await call('POST', '/awards', boss, { kind: 'ANNUAL', name: 'MVP', year: 2026, playerIds: ['ann'] });
    expect(r.status).toBe(201);
    const player = await call('GET', '/players/ann');
    expect(player.body.awards).toHaveLength(1);
    expect(player.body.awards[0]).toMatchObject({ name: 'MVP', year: 2026, kind: 'ANNUAL' });
    const list = await call('GET', '/awards?year=2026');
    expect(list.body.awards.map((a: { displayName: string }) => a.displayName)).toEqual(['ANN']);
    expect((await call('GET', '/awards?year=2025')).body.awards).toHaveLength(0);
  });

  it('is idempotent, so a weekly star can be saved again without duplicates', async () => {
    const body = { kind: 'WEEKLY', date: '2026-10-05', playerIds: ['ann', 'bob'], seasonId: '2026-fall' };
    await call('POST', '/awards', boss, body);
    await call('POST', '/awards', boss, body);
    const list = await call('GET', '/awards');
    expect(list.body.awards).toHaveLength(2);
    expect(list.body.awards[0]).toMatchObject({ name: 'Star of the Week', year: 2026, date: '2026-10-05' });
  });

  it('a Fall championship becomes a Stanley Keg for everyone on the winning team', async () => {
    const r = await call('POST', '/awards', boss, { kind: 'CHAMPION', seasonId: '2026-fall', teamId: 'kings' });
    expect(r.status).toBe(201);
    expect(r.body.awards.map((a: { playerId: string }) => a.playerId).sort()).toEqual(['ann', 'bob']);
    expect(r.body.awards[0]).toMatchObject({ name: 'Stanley Keg', year: 2026, teamId: 'kings' });
    expect((await call('GET', '/players/cy')).body.awards).toHaveLength(0);
  });

  it('a Spring championship is a Mini Keg', async () => {
    const r = await call('POST', '/awards', boss, { kind: 'CHAMPION', seasonId: '2027-spring', teamId: 'kings', playerIds: ['cy'] });
    expect(r.body.awards[0]).toMatchObject({ name: 'Mini Keg', year: 2027 });
  });

  it('rejects bad input and can remove an award', async () => {
    expect((await call('POST', '/awards', boss, { kind: 'WEEKLY', playerIds: ['ann'] })).status).toBe(400);
    expect((await call('POST', '/awards', boss, { name: 'MVP', year: 2026, playerIds: ['ghost'] })).status).toBe(404);
    expect((await call('POST', '/awards', boss, { name: 'MVP', year: 2026, playerIds: [] })).status).toBe(400);
    const { body } = await call('POST', '/awards', boss, { name: 'MVP', year: 2026, playerIds: ['ann'] });
    const del = await call('DELETE', `/awards/${encodeURIComponent(body.awards[0].id)}`, boss);
    expect(del.body.removed).toBe(true);
    expect((await call('GET', '/players/ann')).body.awards).toHaveLength(0);
    expect((await call('GET', '/awards')).body.awards).toHaveLength(0);
  });
});
