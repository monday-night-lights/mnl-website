import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAGUE_PK, keys } from '../src/model/keys.js';
import type { Game, Player } from '../src/model/types.js';
import { tallyStars, threeStars, type StarVote } from '../src/engine/stars.js';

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

const vote = (voterId: string, picks: string[], at = '2027-04-06T10:00:00Z'): StarVote => ({ voterId, picks, votedAt: at });

describe('tallyStars', () => {
  it('scores 3/2/1 and orders by points', () => {
    const r = tallyStars([vote('a', ['x', 'y', 'z']), vote('b', ['x', 'z', 'y']), vote('c', ['y', 'x', 'z'])]);
    expect(r.map((s) => [s.playerId, s.points])).toEqual([['x', 8], ['y', 6], ['z', 4]]);
  });

  it('breaks ties on first-place votes, then second-place votes, then earliest vote', () => {
    // y and z both 4 points; y has the first-place vote.
    expect(tallyStars([vote('a', ['y', 'q', 'r']), vote('b', ['z', 'q', 'r'])]).slice(0, 2).map((s) => s.playerId)).toEqual(['q', 'y']);
    // Same points and firsts; z has the second-place vote.
    const t = tallyStars([vote('a', ['m', 'z', 'q']), vote('b', ['n', 'r', 'y']), vote('c', ['o', 's', 'y'])]);
    const order = t.map((s) => s.playerId);
    expect(order.indexOf('z')).toBeLessThan(order.indexOf('y'));
    // Fully tied: whoever was voted for first.
    const e = tallyStars([vote('a', ['p', 'q', 'r'], '2027-04-06T09:00:00Z'), vote('b', ['q', 'p', 'r'], '2027-04-06T11:00:00Z')]);
    expect(e.slice(0, 2).map((s) => s.playerId)).toEqual(['p', 'q']);
  });

  it('shows nothing until enough people voted', () => {
    expect(threeStars([vote('a', ['x', 'y', 'z']), vote('b', ['x', 'y', 'z'])]).stars).toBeNull();
    const three = threeStars([vote('a', ['x', 'y', 'z']), vote('b', ['x', 'y', 'z']), vote('c', ['y', 'x', 'z'])]);
    expect(three.stars?.map((s) => s.playerId)).toEqual(['x', 'y', 'z']);
  });
});

describe('stars of the week API', () => {
  const ids = ['ann', 'bob', 'cat', 'dan', 'eve'];
  const S = '2027-spring';
  const D = '2027-04-05';
  const game = (id: string, status: Game['status'], date = D): Game => ({ id, seasonId: S, type: 'REGULAR', date, homeTeamId: 'h', awayTeamId: 'a', status, result: 'REG' });
  const base = `/seasons/${S}/stars`;

  beforeEach(() => {
    forgetPlayers();
    table.clear();
    const season = { id: S, name: 'Spring 2027', type: 'SPRING', year: 2027, gamesPerTeam: 2, playoffTeams: 2 };
    table.set(k(LEAGUE_PK, `SEASON#${S}`), { ...season, ...keys.seasonList(S) });
    table.set(k(`SEASON#${S}`, 'META'), { ...season, ...keys.season(S) });
    for (const id of [...ids, 'zed']) {
      const p: Player = { id, displayName: id.toUpperCase(), aliases: [], email: `${id}@example.com` };
      table.set(k(LEAGUE_PK, `PLAYER#${id}`), { ...p, ...keys.playerDirectory(id) });
      table.set(k(`PLAYER#${id}`, 'META'), { ...p, ...keys.player(id) });
    }
    for (const g of [game('g1', 'FINAL'), game('g2', 'FINAL'), game('g3', 'SCHEDULED', '2027-04-12')]) {
      table.set(k(`SEASON#${S}`, `GAME#${g.date}#${g.id}`), { ...g, ...keys.seasonGame(S, g.date, g.id) });
      table.set(k(`GAME#${g.id}`, 'META'), { ...g, ...keys.game(g.id) });
    }
    // Two games the same night: ann, bob, cat in the first, dan in the second.
    for (const [gid, pid] of [['g1', 'ann'], ['g1', 'bob'], ['g1', 'cat'], ['g2', 'dan']] as const) {
      const l = { gameId: gid, teamId: 'h', playerId: pid, role: 'SKATER', isSub: false };
      table.set(k(`GAME#${gid}`, `LINEUP#h#${pid}`), { ...l, ...keys.lineup(gid, 'h', pid) });
    }
  });

  it('collects one ballot per voter for the night and reveals the stars at 3 votes', async () => {
    const vote = (as: string | undefined, picks: string[]) => call('POST', `${base}/${D}/vote`, as, { picks });
    expect((await vote(undefined, ['ann', 'bob', 'cat'])).status).toBe(401);
    expect((await vote('eve@example.com', ['ann', 'bob', 'cat'])).status).toBe(200);
    expect((await vote('dan@example.com', ['ann', 'cat', 'bob'])).status).toBe(200);
    let r = await call('GET', base);
    expect(r.body.nights).toEqual([{ date: D, open: true, voteCount: 2, minVotes: 3, stars: null }]);
    // Changing your mind replaces your ballot; a player from the other game counts too.
    await vote('dan@example.com', ['bob', 'ann', 'cat']);
    await vote('zed@example.com', ['bob', 'ann', 'dan']);
    r = await call('GET', base);
    expect(r.body.nights[0].voteCount).toBe(3);
    // eve: ann3 bob2 cat1; dan: bob3 ann2 cat1; zed: bob3 ann2 dan1 -> bob 8, ann 7, cat 2
    expect(r.body.nights[0].stars.map((s: { playerId: string; points: number }) => [s.playerId, s.points])).toEqual([['bob', 8], ['ann', 7], ['cat', 2]]);
    expect(r.body.nights[0].stars[0].displayName).toBe('BOB');
    expect(JSON.stringify(r.body)).not.toContain('example.com');
    expect((await call('GET', `${base}/${D}/my-vote`, 'dan@example.com')).body.picks).toEqual(['bob', 'ann', 'cat']);
  });

  it('treats a player who played for two teams in one night as two candidates', async () => {
    // zed plays for h in g1, then subs for a in g2.
    for (const [gid, tid] of [['g1', 'h'], ['g2', 'a']] as const) {
      const l = { gameId: gid, teamId: tid, playerId: 'zed', role: 'SKATER', isSub: tid === 'a' };
      table.set(k(`GAME#${gid}`, `LINEUP#${tid}#zed`), { ...l, ...keys.lineup(gid, tid, 'zed') });
    }
    const r = await call('GET', `${base}/${D}`);
    const zed = r.body.players.filter((p: { playerId: string }) => p.playerId === 'zed');
    expect(zed.map((p: { teamId: string; pickId: string }) => [p.teamId, p.pickId]).sort()).toEqual([['a', 'zed@a'], ['h', 'zed@h']]);
    const vote = (picks: string[]) => call('POST', `${base}/${D}/vote`, 'eve@example.com', { picks });
    expect((await vote(['zed@a', 'zed@h', 'ann'])).status).toBe(200);
    expect((await vote(['zed', 'ann', 'bob'])).status).toBe(400);
    expect((await call('POST', `${base}/${D}/vote`, 'zed@example.com', { picks: ['zed@a', 'ann', 'bob'] })).body.code).toBe('SELF_VOTE');
  });

  it('lists who can be voted for on a night', async () => {
    const r = await call('GET', `${base}/${D}`);
    expect(r.body.players.map((p: { playerId: string }) => p.playerId).sort()).toEqual(['ann', 'bob', 'cat', 'dan']);
    expect(r.body.teamIds.sort()).toEqual(['a', 'h']);
    expect((await call('GET', `${base}/2027-04-12`)).status).toBe(404);
  });

  it('closes voting for good once a later night has started', async () => {
    const vote = (as: string) => call('POST', `${base}/${D}/vote`, as, { picks: ['ann', 'bob', 'cat'] });
    expect((await vote('eve@example.com')).status).toBe(200);
    const g3 = game('g3', 'LIVE', '2027-04-12');
    table.set(k(`SEASON#${S}`, `GAME#${g3.date}#g3`), { ...g3, ...keys.seasonGame(S, g3.date, 'g3') });
    const closed = await vote('dan@example.com');
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe('VOTING_CLOSED');
    expect((await call('GET', base)).body.nights[0].open).toBe(false);
    expect((await call('GET', `${base}/${D}`)).body.open).toBe(false);
    // The ballots already cast still count.
    expect((await call('GET', base)).body.nights[0].voteCount).toBe(1);
  });

  it('rejects bad ballots', async () => {
    const vote = (as: string, picks: unknown, date = D) => call('POST', `${base}/${date}/vote`, as, { picks });
    expect((await vote('eve@example.com', ['ann', 'ann', 'bob'])).status).toBe(400);
    expect((await vote('eve@example.com', ['ann', 'bob'])).status).toBe(400);
    expect((await vote('eve@example.com', ['ann', 'bob', 'eve'])).status).toBe(400);
    expect((await vote('ann@example.com', ['ann', 'bob', 'cat'])).body.code).toBe('SELF_VOTE');
    expect((await vote('eve@example.com', ['ann', 'bob', 'cat'], '2027-04-12')).status).toBe(404);
    expect((await vote('stranger@example.com', ['ann', 'bob', 'cat'])).status).toBe(403);
  });
});

describe('starCandidates', () => {
  it('groups by team, in draft order, goalies last, subs after the drafted players', async () => {
    // @ts-expect-error plain JavaScript module served to the browser
    const { starCandidates } = await import('../site/stars.js');
    const players = [
      { playerId: 'g1', displayName: 'Goalie', teamId: 'a', role: 'GOALIE' },
      { playerId: 's3', displayName: 'Sub', teamId: 'a', role: 'SKATER' },
      { playerId: 'p2', displayName: 'Second', teamId: 'a', role: 'SKATER' },
      { playerId: 'p1', displayName: 'First', teamId: 'a', role: 'SKATER' },
      { playerId: 'h1', displayName: 'Home', teamId: 'h', role: 'SKATER' },
    ];
    const rosters = [
      { teamId: 'a', playerId: 'p1', draftRound: 1, draftPick: 3 },
      { teamId: 'a', playerId: 'p2', draftRound: 2, draftPick: 10 },
      { teamId: 'a', playerId: 'g1', draftRound: 'G', draftPick: 1 },
    ];
    const r = starCandidates(players, rosters, ['a', 'h']);
    expect(r.map((t: { teamId: string }) => t.teamId)).toEqual(['a', 'h']);
    expect(r[0]!.players.map((p: { id: string }) => p.id)).toEqual(['p1', 'p2', 's3', 'g1']);
  });
});

describe('statLine', () => {
  it('shows G/A for skaters, PIM and SO only when present, never points', async () => {
    // @ts-expect-error plain JavaScript module served to the browser
    const { statLine } = await import('../site/stars.js');
    expect(statLine({ stats: { g: 2, a: 0, pim: 0, so: 0, ga: 0 } })).toBe('2G 0A');
    expect(statLine({ stats: { g: 1, a: 3, pim: 4, so: 0, ga: 0 } })).toBe('1G 3A \u00B7 4 PIM');
    expect(statLine({ goalie: true, stats: { g: 0, a: 0, pim: 0, so: 1, ga: 0 } })).toBe('0 GA \u00B7 SO');
    expect(statLine({ goalie: true, stats: { g: 0, a: 1, pim: 0, so: 0, ga: 2 } })).toBe('0G 1A \u00B7 2 GA');
    expect(statLine({})).toBe('');
  });
});
