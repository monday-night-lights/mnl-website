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
  batchWrite: async (puts: Array<{ PK: string; SK: string }>, deletes: Array<{ PK: string; SK: string }> = []) => {
    for (const p of puts) table.set(k(p.PK, p.SK), p);
    for (const d of deletes) table.delete(k(d.PK, d.SK));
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
    for (const id of ['e1', 'e2', 'e3', 'e4', 'e5', 'adm', ...skaters, 'g1', 'g2', 'bye']) {
      const p: Player = { id, displayName: id.toUpperCase(), aliases: [], email: `${id}@example.com`, ...(id === 'adm' ? { isAdmin: true } : {}) };
      put(id, p, LEAGUE_PK, `PLAYER#${id}`);
      put(id, p, `PLAYER#${id}`, 'META');
    }
    for (const id of ['e1', 'e2', 'e3']) put(id, { seasonId: S, playerId: id, paid: false, joinedAt: '2026-08-01T00:00:00Z', agreedFee: 20 }, `SEASON#${S}`, `FENTRY#${id}`);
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

  it('builds the season table with weekly winners and payouts', async () => {
    await save(asEntrant, D, skaters.slice(0, 5), 'g1');
    await save('e2@example.com', D, skaters.slice(1, 6), 'g2');
    vi.setSystemTime(new Date('2026-09-15T02:00:00Z'));
    const r = await call('GET', base, 'adm@example.com');
    // e1: 34. e2: s4 5 + g2 (9 - 8 = 1) = 6.
    expect(r.body.standings.map((x: { entrantId: string; total: number; rank: number }) => [x.entrantId, x.total, x.rank])).toEqual([['e1', 34, 1], ['e2', 6, 2], ['e3', 0, 3]]);
    // Someone who picked for a night that isn't final yet is still listed, with no points.
    await save('e3@example.com', D2, skaters.slice(0, 5), 'g1');
    const r2 = await call('GET', base, 'adm@example.com');
    expect(r2.body.standings.map((x: { entrantId: string }) => x.entrantId)).toEqual(['e1', 'e2', 'e3']);
    expect(r2.body.standings[2]).toMatchObject({ total: 0, nights: 0, rank: 3 });
    expect(r.body.weeklyWinners).toEqual([{ date: D, total: 34, prize: 5, winners: [{ playerId: 'e1', displayName: 'E1' }] }]);
    expect(r.body.standings[0].weeklyWins).toBe(1);
    // 3 joined at $20 = $60 pool, 2 nights; weekly prize is capped so it never takes more than half the pool.
    expect(r.body.prizes).toMatchObject({ entrants: 3, pool: 60, nights: 2, weeklyPrize: 5, weeklyTotal: 10, seasonPool: 50, season: [30, 15, 5] });
  });

  it('needs a signup with an agreement to pay before picks can be saved', async () => {
    const five = skaters.slice(0, 5);
    const e4 = 'e4@example.com';
    expect((await save(e4, D, five, 'g1')).body.code).toBe('NOT_JOINED');
    expect((await call('GET', `${base}/me`, e4)).body).toMatchObject({ joined: false, settings: { entryFee: 20 } });
    expect((await call('POST', `${base}/join`, e4, {})).status).toBe(400);
    expect((await call('POST', `${base}/join`, e4, { agree: false })).status).toBe(400);
    expect((await call('POST', `${base}/join`, undefined, { agree: true })).status).toBe(401);
    expect((await call('POST', `${base}/join`, e4, { agree: true })).body).toMatchObject({ joined: true, agreedFee: 20 });
    // The fee lands on their dues once, even if they press join again.
    await call('POST', `${base}/join`, e4, { agree: true });
    const charges = [...table.values()].filter((i) => i.PK === 'DUES');
    expect(charges).toMatchObject([{ playerId: 'e4', kind: 'CHARGE', amountCents: 2000, label: 'Fall 2026 fantasy', seasonId: S }]);
    expect((await save(e4, D, five, 'g1')).status).toBe(200);
    // Repeating the signup changes nothing; a later fee change does not touch it.
    const settings = `/admin/fantasy/${S}/settings`;
    expect((await call('POST', settings, e4, { game: 'daily', entryFee: 25 })).status).toBe(403);
    expect((await call('POST', settings, 'adm@example.com', { game: 'daily', entryFee: 25, paymentNote: 'Venmo the commissioner' })).status).toBe(200);
    expect((await call('POST', settings, 'adm@example.com', { game: 'daily', entryFee: 'free' })).status).toBe(400);
    expect((await call('POST', `${base}/join`, e4, { agree: true })).body.agreedFee).toBe(20);
    expect((await call('POST', `${base}/join`, 'e5@example.com', { agree: true })).body.agreedFee).toBe(25);
    const me = await call('GET', `${base}/me`, 'e5@example.com');
    expect(me.body).toMatchObject({ joined: true, agreedFee: 25, settings: { entryFee: 25, paymentNote: 'Venmo the commissioner' } });
    // Joined players show on the board even before they pick; the commissioner sees what each agreed to.
    const board = await call('GET', base, 'adm@example.com');
    const e5 = board.body.standings.find((x: { entrantId: string }) => x.entrantId === 'e5');
    expect(e5).toMatchObject({ total: 0 });
    expect(board.body.settings).toMatchObject({ entryFee: 25, weeklyPrize: 5 });
    expect((await call('POST', settings, 'adm@example.com', { game: 'daily', weeklyPrize: 8 })).body.daily.weeklyPrize).toBe(8);
  });

  it('switches a game off, and checks the prize split', async () => {
    const adm = 'adm@example.com';
    const settings = `/admin/fantasy/${S}/settings`;
    expect((await call('POST', settings, adm, { game: 'daily', split: [50, 30, 10] })).status).toBe(400);
    expect((await call('POST', settings, adm, { game: 'daily', split: [50, 30, 20] })).body.daily.prizes.season).toEqual([25, 15, 10]);
    expect((await call('POST', settings, adm, { game: 'daily', enabled: false })).body.daily).toMatchObject({ enabled: false, split: [50, 30, 20] });
    expect((await call('POST', `${base}/join`, 'e4@example.com', { agree: true })).body.code).toBe('OFF');
    expect((await save(asEntrant, D, skaters.slice(0, 5), 'g1')).body.code).toBe('OFF');
  });

  it('adds up each player\'s winnings and pays them once the season is over', async () => {
    const adm = 'adm@example.com';
    const url = `/admin/fantasy/${S}/payouts`;
    const e1 = { playerId: 'e1' };
    await save(asEntrant, D, skaters.slice(0, 5), 'g1');
    vi.setSystemTime(new Date('2026-09-15T02:00:00Z'));
    const running = (await call('GET', `/admin/fantasy/${S}`, adm)).body;
    expect(running).toMatchObject({ over: false, payouts: [{ ...e1, amountCents: 500, items: [{ label: '1 weekly win', amountCents: 500 }] }] });
    expect((await call('POST', url, adm, { ...e1, how: 'credit' })).body.code).toBe('NOT_OVER');
    // The last night goes final, so the season places join the weekly prize.
    for (const i of table.values()) if (i.id === 'g-2') i.status = 'FINAL';
    const done = (await call('GET', `/admin/fantasy/${S}`, adm)).body;
    expect(done.over).toBe(true);
    const mine = done.payouts.find((p: { playerId: string }) => p.playerId === 'e1');
    expect(mine.items.map((i: { label: string }) => i.label)).toContain('Daily 1st');
    expect((await call('POST', url, asEntrant, { ...e1, how: 'credit' })).status).toBe(403);
    expect((await call('POST', url, adm, { ...e1, how: 'credit' })).status).toBe(200);
    expect((await call('POST', url, adm, { ...e1, how: 'manual' })).status).toBe(409);
    const balance = async () => (await call('GET', '/me/dues', asEntrant)).body.balanceCents;
    expect(await balance()).toBe(-mine.amountCents);
    // A credit is not money that came in.
    expect((await call('GET', '/admin/dues/payments', adm)).body.payments).toEqual([]);
    expect((await call('GET', base)).body.standings[0].payout).toBe(mine.amountCents / 100);
    await call('POST', url, adm, { ...e1, how: 'undo' });
    expect(await balance()).toBe(0);
    await call('POST', url, adm, { ...e1, how: 'manual' });
    expect(await balance()).toBe(0);
  });
});
