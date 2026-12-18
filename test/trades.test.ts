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
  for (const id of ['ann', 'bob']) putPlayer(id);
  const season: Season = { id: '2026-fall', name: 'Fall 2026', type: 'FALL', year: 2026, gamesPerTeam: 18, playoffTeams: 6, points: DEFAULT_POINTS };
  table.set(k(LEAGUE_PK, 'SEASON#2026-fall'), { ...season, ...keys.seasonList('2026-fall') });
  table.set(k('SEASON#2026-fall', 'META'), { ...season, ...keys.season('2026-fall') });
  for (const t of ['red', 'blue']) {
    table.set(k(LEAGUE_PK, `TEAM#${t}`), { id: t, name: t, ...keys.team(t) });
    table.set(k('SEASON#2026-fall', `TEAM#${t}`), { seasonId: '2026-fall', teamId: t, ...keys.seasonTeam('2026-fall', t) });
  }
  for (const [p, team] of [['ann', 'red'], ['bob', 'blue']] as Array<[string, string]>) {
    const st: RosterStint = { id: p, seasonId: '2026-fall', teamId: team, playerId: p, position: 'SKATER', startDate: '2026-09-01', endDate: null, jersey: '9' };
    table.set(k('SEASON#2026-fall', keys.stint('2026-fall', p, '2026-09-01', team).SK), { ...st, ...keys.stint('2026-fall', p, '2026-09-01', team) });
  }
});

const stintsOf = (p: string) => [...table.values()].filter((i) => i.PK === 'SEASON#2026-fall' && String(i.SK).startsWith(`STINT#${p}#`));

describe('in-season player trades', () => {
  it('swaps two players: old stints close the day before, new ones open on the date', async () => {
    const body = { date: '2026-10-12', note: 'Swap', moves: [{ playerId: 'ann', toTeamId: 'blue' }, { playerId: 'bob', toTeamId: 'red', jersey: '77' }] };
    expect((await call('POST', '/seasons/2026-fall/player-trades', 'ann@example.com', body)).status).toBe(403);
    const r = await call('POST', '/seasons/2026-fall/player-trades', boss, body);
    expect(r.status).toBe(201);
    expect(r.body.trade.teamIds.sort()).toEqual(['blue', 'red']);
    const ann = stintsOf('ann') as unknown as RosterStint[];
    expect(ann.map((s) => `${s.teamId}:${s.startDate}:${s.endDate}`).sort()).toEqual(['blue:2026-10-12:null', 'red:2026-09-01:2026-10-11']);
    expect((stintsOf('bob') as unknown as RosterStint[]).find((s) => s.teamId === 'red')?.jersey).toBe('77');
    const list = (await call('GET', '/seasons/2026-fall/player-trades')).body.trades;
    expect(list[0].moves.map((m: { displayName: string }) => m.displayName).sort()).toEqual(['ANN', 'BOB']);
  });

  it('rejects bad trades', async () => {
    const t = (moves: unknown[], date = '2026-10-12') => call('POST', '/seasons/2026-fall/player-trades', boss, { date, moves });
    expect((await t([{ playerId: 'ann', toTeamId: 'red' }])).status).toBe(400);
    expect((await t([{ playerId: 'ann', toTeamId: 'green' }])).status).toBe(404);
    expect((await t([{ playerId: 'ann', toTeamId: 'blue' }], '2026-09-01')).status).toBe(409);
    expect((await t([])).status).toBe(400);
  });

  it('undoes a trade until the player has played for the new team', async () => {
    const r = await call('POST', '/seasons/2026-fall/player-trades', boss, { date: '2026-10-12', moves: [{ playerId: 'ann', toTeamId: 'blue' }] });
    // Played a game for the new team: no undo.
    const line = { seasonId: '2026-fall', teamId: 'blue', playerId: 'ann', date: '2026-10-19', gameId: 'g1' };
    table.set(k('PLAYER#ann', 'LINE#2026-10-19#g1#blue'), { ...line, PK: 'PLAYER#ann', SK: 'LINE#2026-10-19#g1#blue' });
    expect((await call('DELETE', `/seasons/2026-fall/player-trades/${r.body.trade.id}`, boss)).status).toBe(409);
    table.delete(k('PLAYER#ann', 'LINE#2026-10-19#g1#blue'));
    expect((await call('DELETE', `/seasons/2026-fall/player-trades/${r.body.trade.id}`, boss)).body.removed).toBe(true);
    const ann = stintsOf('ann') as unknown as RosterStint[];
    expect(ann).toHaveLength(1);
    expect(ann[0]).toMatchObject({ teamId: 'red', endDate: null });
    expect((await call('GET', '/seasons/2026-fall/player-trades')).body.trades).toHaveLength(0);
  });
});
