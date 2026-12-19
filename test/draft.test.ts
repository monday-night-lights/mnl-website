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
import { draftTradeItems } from '../src/import/history/items.js';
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
const boss = 'boss@example.com';

const putPlayer = (id: string) => {
  const p: Player = { id, displayName: id.toUpperCase(), aliases: [] };
  table.set(k(LEAGUE_PK, `PLAYER#${id}`), { ...p, ...keys.playerDirectory(id) });
  table.set(k(`PLAYER#${id}`, 'META'), { ...p, ...keys.player(id) });
};

beforeEach(() => {
  forgetPlayers();
  table.clear();
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) putPlayer(id);
  const season: Season = { id: '2026-fall', name: 'Fall 2026', type: 'FALL', year: 2026, gamesPerTeam: 18, playoffTeams: 6, points: DEFAULT_POINTS };
  table.set(k(LEAGUE_PK, 'SEASON#2026-fall'), { ...season, ...keys.seasonList('2026-fall') });
  table.set(k('SEASON#2026-fall', 'META'), { ...season, ...keys.season('2026-fall') });
  const order = ['a', 'b', 'c'];
  order.forEach((t, i) => {
    table.set(k(LEAGUE_PK, `TEAM#${t}`), { id: t, name: t, ...keys.team(t) });
    table.set(k('SEASON#2026-fall', `TEAM#${t}`), { seasonId: '2026-fall', teamId: t, order: i + 1, ...keys.seasonTeam('2026-fall', t) });
  });
  // Round 1: a, b, c. Round 2 (reversed): c, b, a, but teams a and c swapped picks 4 and 6.
  const picks: Array<[string, string, number, number]> = [['p1', 'a', 1, 1], ['p2', 'b', 1, 2], ['p3', 'c', 1, 3], ['p4', 'a', 2, 4], ['p5', 'b', 2, 5], ['p6', 'c', 2, 6]];
  for (const [p, team, round, pick] of picks) {
    const st: RosterStint = { id: p, seasonId: '2026-fall', teamId: team, playerId: p, position: 'SKATER', startDate: '2026-09-01', endDate: null, draftRound: round, draftPick: pick };
    table.set(k('SEASON#2026-fall', `STINT#${p}`), { ...st, ...keys.stint('2026-fall', p, '2026-09-01', team) });
  }
});

describe('draft board, notes and pick trades', () => {
  it('shows a seeded pick trade as "acquired from" on the board, and removing it clears the marks', async () => {
    const trade = { id: 't1', seasonId: '2026-fall', teamIds: ['a', 'c'], picks: [{ overall: 4, fromTeamId: 'c', toTeamId: 'a' }, { overall: 6, fromTeamId: 'a', toTeamId: 'c' }] };
    for (const i of draftTradeItems([trade as never])) table.set(k(i.PK, i.SK), i);
    const d = (await call('GET', '/seasons/2026-fall/draft')).body;
    expect(d.trades).toHaveLength(1);
    expect(d.picks.find((p: { pick: number }) => p.pick === 4)).toMatchObject({ teamId: 'a', fromTeamId: 'c', tradeId: 't1' });
    expect((await call('DELETE', '/seasons/2026-fall/draft/trades/t1', 'ann@example.com')).status).toBe(403);
    await call('DELETE', '/seasons/2026-fall/draft/trades/t1', boss);
    const after = (await call('GET', '/seasons/2026-fall/draft')).body;
    expect(after.trades).toHaveLength(0);
    expect(after.picks.find((p: { pick: number }) => p.pick === 4).fromTeamId).toBeUndefined();
  });

  it('keeps keeper and note on a pick, and clears them when emptied', async () => {
    await call('PATCH', '/seasons/2026-fall/draft/picks/1', boss, { keeper: true, note: 'GM keeper' });
    let d = (await call('GET', '/seasons/2026-fall/draft')).body;
    expect(d.picks[0]).toMatchObject({ keeper: true, note: 'GM keeper' });
    await call('PATCH', '/seasons/2026-fall/draft/picks/1', boss, { keeper: false, note: '' });
    d = (await call('GET', '/seasons/2026-fall/draft')).body;
    expect(d.picks[0].keeper).toBeUndefined();
    expect(d.picks[0].note).toBeUndefined();
  });

  it('defaults the note to "GM" for a team\'s GMs unless a note is written', async () => {
    const first = (await call('GET', '/seasons/2026-fall/draft')).body.picks[0];
    const key = keys.seasonTeam('2026-fall', first.teamId);
    const st = table.get(k(key.PK, key.SK))!;
    table.set(k(key.PK, key.SK), { ...st, gmPlayerIds: [first.playerId] });
    let d = (await call('GET', '/seasons/2026-fall/draft')).body;
    expect(d.picks[0].note).toBe('GM');
    await call('PATCH', '/seasons/2026-fall/draft/picks/' + first.pick, boss, { note: 'GM, keeper' });
    d = (await call('GET', '/seasons/2026-fall/draft')).body;
    expect(d.picks[0].note).toBe('GM, keeper');
  });

  it('adds a manual trade between two teams', async () => {
    const r = await call('POST', '/seasons/2026-fall/draft/trades', boss, { picks: [{ overall: 2, fromTeamId: 'b', toTeamId: 'a' }], note: 'for a goalie' });
    expect(r.status).toBe(201);
    expect((await call('POST', '/seasons/2026-fall/draft/trades', boss, { picks: [{ overall: 2, fromTeamId: 'b', toTeamId: 'b' }] })).status).toBe(400);
  });
});
