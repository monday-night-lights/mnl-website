import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAGUE_PK, keys } from '../src/model/keys.js';
import type { Game, Player, RosterStint, StatLine } from '../src/model/types.js';
import { pickDeadline } from '../src/engine/fantasy.js';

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
  putItem: async (item: { PK: string; SK: string }) => {
    table.set(k(item.PK, item.SK), item);
  },
  batchWrite: async () => {},
}));
vi.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: { create: () => ({ verify: async (t: string) => ({ sub: t, email: t, email_verified: true }) }) },
}));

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


describe('pickDeadline', () => {
  it('is 9pm Eastern, in winter and summer', () => {
    expect(pickDeadline('2026-12-14').toISOString()).toBe('2026-12-15T02:00:00.000Z');
    expect(pickDeadline('2026-09-14').toISOString()).toBe('2026-09-15T01:00:00.000Z');
  });
});

describe('fantasy API', () => {
  const S = '2026-fall';
  const D = '2026-09-14';
  const D2 = '2026-09-21';
  const base = `/seasons/${S}/fantasy`;
  const skaters = ['s1', 's2', 's3', 's4', 's5', 's6'];
  const asEntrant = 'e1@example.com';

  const put = (id: string, o: object, pk: string, sk: string) => table.set(k(pk, sk), { ...o, PK: pk, SK: sk });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-10T12:00:00Z'));
    forgetPlayers();
    table.clear();
    const season = { id: S, name: 'Fall 2026', type: 'FALL', year: 2026, gamesPerTeam: 2, playoffTeams: 2 };
    put(S, season, LEAGUE_PK, `SEASON#${S}`);
    put(S, season, `SEASON#${S}`, 'META');
    for (const id of ['e1', 'e2', 'e3', 'adm', ...skaters, 'g1', 'g2', 'bye']) {
      const p: Player = { id, displayName: id.toUpperCase(), aliases: [], email: `${id}@example.com`, ...(id === 'adm' ? { isAdmin: true } : {}) };
      put(id, p, LEAGUE_PK, `PLAYER#${id}`);
      put(id, p, `PLAYER#${id}`, 'META');
    }
    const stint = (playerId: string, teamId: string, position: RosterStint['position']): RosterStint => ({ id: playerId, seasonId: S, teamId, playerId, position, startDate: '2026-08-01', endDate: null });
    for (const s of skaters) put(s, stint(s, s <= 's3' ? 'h' : 'a', 'SKATER'), `SEASON#${S}`, `STINT#${s}#2026-08-01#${s <= 's3' ? 'h' : 'a'}`);
    put('g1', stint('g1', 'h', 'GOALIE'), `SEASON#${S}`, 'STINT#g1#2026-08-01#h');
    put('g2', stint('g2', 'a', 'GOALIE'), `SEASON#${S}`, 'STINT#g2#2026-08-01#a');
    put('bye', stint('bye', 'z', 'SKATER'), `SEASON#${S}`, 'STINT#bye#2026-08-01#z');
    const game = (id: string, date: string, status: Game['status']): Game => ({ id, seasonId: S, type: 'REGULAR', date, homeTeamId: 'h', awayTeamId: 'a', status, result: 'REG', winnerTeamId: 'h' });
    for (const g of [game('g-1', D, 'FINAL'), game('g-2', D2, 'SCHEDULED')]) {
      put(g.id, g, `SEASON#${S}`, `GAME#${g.date}#${g.id}`);
      put(g.id, g, `GAME#${g.id}`, 'META');
    }
    const line = (playerId: string, teamId: string, o: Partial<StatLine>): StatLine => ({
      seasonId: S, gameId: 'g-1', gameType: 'REGULAR', date: D, playerId, teamId, opponentId: teamId === 'h' ? 'a' : 'h', isSub: false,
      role: 'SKATER', gp: true, goals: 0, assists: 0, assists2: 0, pim: 0, w: 0, l: 0, gameResult: 'REG', ga: 0, enga: 0, so: 0, ...o,
    });
    for (const l of [
      line('s1', 'h', { goals: 2 }),
      line('s4', 'a', { assists: 1 }),
      line('g1', 'h', { role: 'GOALIE', w: 1, ga: 2 }),
      line('g2', 'a', { role: 'GOALIE', l: 1, ga: 4 }),
    ]) put(l.playerId, l, `GAME#g-1`, `LINE#${l.teamId}#${l.playerId}`);
  });
  afterEach(() => vi.useRealTimers());

  const save = (as: string, date: string, sk: string[], goalie: string) => call('PUT', `${base}/${date}/picks`, as, { skaters: sk, goalie });

  it('lists only players on teams that play, with uses so far', async () => {
    const r = await call('GET', `${base}/${D}`, asEntrant);
    expect(r.status).toBe(200);
    expect(r.body.open).toBe(true);
    expect(r.body.players.map((p: { playerId: string }) => p.playerId).sort()).toEqual(['g1', 'g2', ...skaters]);
    expect(r.body.players.find((p: { playerId: string }) => p.playerId === 'bye')).toBeUndefined();
    expect(r.body.caps).toEqual({ skater: 2, goalie: 3, skaters: 5 });
  });

  it('saves legal picks and rejects bad ones', async () => {
    expect((await save('', D, skaters.slice(0, 5), 'g1')).status).toBe(401);
    expect((await save(asEntrant, D, skaters.slice(0, 4), 'g1')).status).toBe(400);
    expect((await save(asEntrant, D, skaters.slice(0, 5), 's6')).status).toBe(400);
    expect((await save(asEntrant, D, [...skaters.slice(0, 4), 'bye'], 'g1')).status).toBe(400);
    expect((await save(asEntrant, D, skaters.slice(0, 5), 'g1')).status).toBe(200);
    // Changing your mind overwrites.
    expect((await save(asEntrant, D, skaters.slice(1, 6), 'g2')).status).toBe(200);
    expect((await call('GET', `${base}/${D}`, asEntrant)).body.myPicks).toEqual({ skaters: skaters.slice(1, 6), goalie: 'g2' });
  });

  it('enforces the season cap of 2 per skater across nights', async () => {
    // Make a second and third night so the same skaters can be picked again.
    for (const [gid, date] of [['g-3', '2026-09-28'], ['g-4', '2026-10-05']] as const) {
      const g = { id: gid, seasonId: S, type: 'REGULAR', date, homeTeamId: 'h', awayTeamId: 'a', status: 'SCHEDULED', result: 'REG' };
      put(gid, g, `SEASON#${S}`, `GAME#${date}#${gid}`);
    }
    const five = skaters.slice(0, 5);
    expect((await save(asEntrant, D, five, 'g1')).status).toBe(200);
    expect((await save(asEntrant, D2, five, 'g1')).status).toBe(200);
    const third = await save(asEntrant, '2026-09-28', five, 'g1');
    expect(third.status).toBe(400);
    expect(third.body.error ?? third.body.message).toMatch(/already picked 2 times/);
    // Someone else is not affected.
    expect((await save('e2@example.com', '2026-09-28', five, 'g1')).status).toBe(200);
  });

  it('closes picks at 9pm Eastern and then reveals them', async () => {
    await save(asEntrant, D, skaters.slice(0, 5), 'g1');
    expect((await call('GET', `${base}/${D}/results`, asEntrant)).status).toBe(409);
    vi.setSystemTime(new Date('2026-09-15T01:00:01Z'));
    expect((await save('e2@example.com', D, skaters.slice(0, 5), 'g1')).status).toBe(409);
    const r = await call('GET', `${base}/${D}/results`, asEntrant);
    expect(r.status).toBe(200);
    expect(r.body.final).toBe(true);
    // s1 17 + s4 5 + g1 win with 2 against (9 - 4 + 7) = 12 -> 34
    expect(r.body.entrants).toHaveLength(1);
    expect(r.body.entrants[0].total).toBe(17 + 5 + 12);
    expect(r.body.entrants[0].goalie.points).toBe(12);
  });

  it('builds the season table with weekly winners and paid status', async () => {
    await save(asEntrant, D, skaters.slice(0, 5), 'g1');
    await save('e2@example.com', D, skaters.slice(1, 6), 'g2');
    vi.setSystemTime(new Date('2026-09-15T02:00:00Z'));
    expect((await call('PUT', `${base}/entries/e1`, asEntrant, { paid: true })).status).toBe(403);
    expect((await call('PUT', `${base}/entries/e1`, 'adm@example.com', { paid: true, amountPaid: 20 })).status).toBe(200);
    const r = await call('GET', base);
    // e1: 34. e2: s4 5 + g2 (9 - 8 = 1) = 6.
    expect(r.body.standings.map((x: { entrantId: string; total: number; rank: number }) => [x.entrantId, x.total, x.rank])).toEqual([['e1', 34, 1], ['e2', 6, 2]]);
    expect(r.body.standings[0].paid).toBe(true);
    expect(r.body.standings[1].paid).toBe(false);
    // Someone who picked for a night that isn't final yet is still listed, with no points.
    await save('e3@example.com', D2, skaters.slice(0, 5), 'g1');
    const r2 = await call('GET', base);
    expect(r2.body.standings.map((x: { entrantId: string }) => x.entrantId)).toEqual(['e1', 'e2', 'e3']);
    expect(r2.body.standings[2]).toMatchObject({ total: 0, nights: 0, rank: 3 });
    expect(r.body.weeklyWinners).toEqual([{ date: D, playerId: 'e1', total: 34, displayName: 'E1' }]);
  });
});
