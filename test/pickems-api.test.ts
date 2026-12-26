import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAGUE_PK, keys } from '../src/model/keys.js';
import type { Game, Player } from '../src/model/types.js';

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
  batchWrite: async (puts: Array<{ PK: string; SK: string }>) => {
    for (const p of puts) table.set(k(p.PK, p.SK), p);
  },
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


describe("pick'em API", () => {
  const S = '2026-fall';
  const D = '2026-09-14';
  const base = `/seasons/${S}/pickems`;
  const put = (o: object, pk: string, sk: string) => table.set(k(pk, sk), { ...o, PK: pk, SK: sk });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-14T12:00:00Z'));
    forgetPlayers();
    table.clear();
    const season = { id: S, name: 'Fall 2026', type: 'FALL', year: 2026, gamesPerTeam: 2, playoffTeams: 2 };
    put(season, LEAGUE_PK, `SEASON#${S}`);
    put(season, `SEASON#${S}`, 'META');
    for (const id of ['ann', 'bob']) {
      const p: Player = { id, displayName: id.toUpperCase(), aliases: [], email: `${id}@example.com` };
      put(p, LEAGUE_PK, `PLAYER#${id}`);
      put(p, `PLAYER#${id}`, 'META');
    }
    const game = (id: string, home: string, away: string, status: Game['status'], winner?: string): Game => ({ id, seasonId: S, type: 'REGULAR', date: D, homeTeamId: home, awayTeamId: away, status, result: 'REG', ...(winner ? { winnerTeamId: winner } : {}) });
    for (const g of [game('g1', 'a', 'b', 'FINAL', 'a'), game('g2', 'c', 'd', 'FINAL', 'd')]) {
      put(g, `SEASON#${S}`, `GAME#${g.date}#${g.id}`);
      put(g, `GAME#${g.id}`, 'META');
    }
  });
  afterEach(() => vi.useRealTimers());

  it('is free until a fee is set, then needs a sign-up that goes on dues once', async () => {
    const ann = 'ann@example.com';
    expect((await call('GET', `${base}/${D}`, ann)).body).toMatchObject({ entryFee: 0 });
    const settings = `/admin/fantasy/${S}/settings`;
    expect((await call('POST', settings, ann, { game: 'pickem', entryFee: 10 })).status).toBe(403);
    put({ id: 'bob', displayName: 'BOB', aliases: [], email: 'bob@example.com', isAdmin: true }, `PLAYER#bob`, 'META');
    put({ id: 'bob', displayName: 'BOB', aliases: [], email: 'bob@example.com', isAdmin: true }, LEAGUE_PK, `PLAYER#bob`);
    forgetPlayers();
    expect((await call('POST', settings, 'bob@example.com', { game: 'pickem', entryFee: 10 })).status).toBe(200);
    expect((await call('PUT', `${base}/${D}`, ann, { picks: { g1: 'a' } })).status).toBe(409);
    expect((await call('POST', `${base}/join`, ann, {})).status).toBe(400);
    await call('POST', `${base}/join`, ann, { agree: true });
    await call('POST', `${base}/join`, ann, { agree: true });
    expect([...table.values()].filter((i) => i.PK === 'DUES')).toMatchObject([{ playerId: 'ann', amountCents: 1000, label: "Fall 2026 Pick'Em" }]);
    expect((await call('PUT', `${base}/${D}`, ann, { picks: { g1: 'a' } })).status).toBe(200);
  });

  it('saves winner picks until 9pm Eastern, then shows how everyone picked', async () => {
    expect((await call('PUT', `${base}/${D}`, undefined, { picks: { g1: 'a' } })).status).toBe(401);
    expect((await call('PUT', `${base}/${D}`, 'ann@example.com', { picks: { g1: 'zzz' } })).status).toBe(400);
    expect((await call('PUT', `${base}/${D}`, 'ann@example.com', { picks: { nope: 'a' } })).status).toBe(400);
    expect((await call('PUT', `${base}/${D}`, 'ann@example.com', { picks: { g1: 'a', g2: 'c' } })).status).toBe(200);
    expect((await call('PUT', `${base}/${D}`, 'bob@example.com', { picks: { g1: 'a', g2: 'd' } })).status).toBe(200);
    // Changing your mind overwrites.
    await call('PUT', `${base}/${D}`, 'ann@example.com', { picks: { g1: 'b', g2: 'c' } });
    const open = await call('GET', `${base}/${D}`, 'ann@example.com');
    expect(open.body.open).toBe(true);
    expect(open.body.myPicks).toEqual({ g1: 'b', g2: 'c' });
    expect(open.body.split).toBeNull();
    vi.setSystemTime(new Date('2026-09-15T01:00:01Z'));
    expect((await call('PUT', `${base}/${D}`, 'ann@example.com', { picks: { g1: 'a' } })).status).toBe(409);
    const closed = await call('GET', `${base}/${D}`);
    expect(closed.body.open).toBe(false);
    expect(closed.body.split.g1).toEqual({ a: 1, b: 1 });
  });

  it('ranks the season by correct picks', async () => {
    await call('PUT', `${base}/${D}`, 'ann@example.com', { picks: { g1: 'b', g2: 'c' } });
    await call('PUT', `${base}/${D}`, 'bob@example.com', { picks: { g1: 'a', g2: 'd' } });
    const r = await call('GET', base);
    expect(r.body.standings.map((x: { entrantId: string; correct: number; decided: number; rank: number }) => [x.entrantId, x.correct, x.decided, x.rank])).toEqual([['bob', 2, 2, 1], ['ann', 0, 2, 2]]);
  });

  it('is a Fall game and counts playoff games', async () => {
    const spring = { id: '2026-spring', name: 'Spring 2026', type: 'SPRING', year: 2026, gamesPerTeam: 2, playoffTeams: 2 };
    put(spring, LEAGUE_PK, 'SEASON#2026-spring');
    put(spring, 'SEASON#2026-spring', 'META');
    const sg: Game = { id: 's1', seasonId: '2026-spring', type: 'REGULAR', date: '2026-04-06', homeTeamId: 'a', awayTeamId: 'b', status: 'SCHEDULED' };
    put(sg, 'SEASON#2026-spring', 'GAME#2026-04-06#s1');
    vi.setSystemTime(new Date('2026-04-06T12:00:00Z'));
    expect((await call('PUT', '/seasons/2026-spring/pickems/2026-04-06', 'bob@example.com', { picks: { s1: 'a' } })).body.code).toBe('NOT_FALL');
    // A playoff game in the Fall season counts like any other.
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
    const po: Game = { id: 'p1', seasonId: S, type: 'PLAYOFF', date: '2026-12-21', homeTeamId: 'a', awayTeamId: 'b', status: 'FINAL', result: 'REG', winnerTeamId: 'b' };
    put(po, `SEASON#${S}`, 'GAME#2026-12-21#p1');
    expect((await call('PUT', `${base}/2026-12-21`, 'bob@example.com', { picks: { p1: 'b' } })).status).toBe(200);
    expect((await call('GET', base)).body.standings[0]).toMatchObject({ entrantId: 'bob', correct: 1, decided: 1 });
  });
});
