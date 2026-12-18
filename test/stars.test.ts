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

describe('three stars API', () => {
  const ids = ['ann', 'bob', 'cat', 'dan', 'eve'];
  const final: Game = { id: 'g1', seasonId: 's', type: 'REGULAR', date: '2027-04-05', homeTeamId: 'h', awayTeamId: 'a', status: 'FINAL', result: 'REG' };

  beforeEach(() => {
    forgetPlayers();
    table.clear();
    for (const id of [...ids, 'zed']) {
      const p: Player = { id, displayName: id.toUpperCase(), aliases: [], email: `${id}@example.com` };
      table.set(k(LEAGUE_PK, `PLAYER#${id}`), { ...p, ...keys.playerDirectory(id) });
      table.set(k(`PLAYER#${id}`, 'META'), { ...p, ...keys.player(id) });
    }
    table.set(k('GAME#g1', 'META'), { ...final, ...keys.game('g1') });
    table.set(k('GAME#g2', 'META'), { ...final, id: 'g2', status: 'LIVE', ...keys.game('g2') });
    for (const id of ids.slice(0, 4)) {
      const l = { gameId: 'g1', teamId: 'h', playerId: id, role: 'SKATER', isSub: false };
      table.set(k('GAME#g1', `LINEUP#h#${id}`), { ...l, ...keys.lineup('g1', 'h', id) });
    }
  });

  it('collects ballots, hides the result until 3 votes, and keeps one ballot per voter', async () => {
    expect((await call('POST', '/games/g1/vote', undefined, { picks: ['ann', 'bob', 'cat'] })).status).toBe(401);
    expect((await call('POST', '/games/g1/vote', 'eve@example.com', { picks: ['ann', 'bob', 'cat'] })).status).toBe(200);
    expect((await call('POST', '/games/g1/vote', 'dan@example.com', { picks: ['ann', 'cat', 'bob'] })).status).toBe(200);
    let r = await call('GET', '/games/g1/stars');
    expect(r.body).toEqual({ voteCount: 2, minVotes: 3, stars: null });
    // A voter changing their mind replaces their ballot.
    await call('POST', '/games/g1/vote', 'dan@example.com', { picks: ['bob', 'ann', 'cat'] });
    await call('POST', '/games/g1/vote', 'zed@example.com', { picks: ['bob', 'ann', 'dan'] });
    r = await call('GET', '/games/g1/stars');
    expect(r.body.voteCount).toBe(3);
    // bob 3+3+... ballots: eve(ann,bob,cat) dan(bob,ann,cat) zed(bob,ann,dan): bob 2+3+3=8, ann 3+2+2=7, cat 1+1=2, dan 1.
    expect(r.body.stars.map((s: { playerId: string; points: number }) => [s.playerId, s.points])).toEqual([['bob', 8], ['ann', 7], ['cat', 2]]);
    expect(r.body.stars[0].playerId).toBe('bob');
    expect(r.body.stars[0].displayName).toBe('BOB');
    expect(JSON.stringify(r.body)).not.toContain('example.com');
    const mine = await call('GET', '/games/g1/my-vote', 'dan@example.com');
    expect(mine.body.picks).toEqual(['bob', 'ann', 'cat']);
  });

  it('rejects bad ballots', async () => {
    const vote = (as: string, picks: unknown) => call('POST', '/games/g1/vote', as, { picks });
    expect((await vote('eve@example.com', ['ann', 'ann', 'bob'])).status).toBe(400);
    expect((await vote('eve@example.com', ['ann', 'bob'])).status).toBe(400);
    expect((await vote('eve@example.com', ['ann', 'bob', 'nobody'])).status).toBe(400);
    expect((await vote('ann@example.com', ['ann', 'bob', 'cat'])).body.code).toBe('SELF_VOTE');
    expect((await call('POST', '/games/g2/vote', 'eve@example.com', { picks: ['ann', 'bob', 'cat'] })).status).toBe(409);
    expect((await call('POST', '/games/g1/vote', 'stranger@example.com', { picks: ['ann', 'bob', 'cat'] })).status).toBe(403);
  });
});

describe('starCandidates', () => {
  it('groups by team, in draft order, goalies last, subs after the drafted players', async () => {
    // @ts-expect-error plain JavaScript module served to the browser
    const { starCandidates } = await import('../site/game.js');
    const lineups = [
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
    const r = starCandidates(lineups, [], rosters, ['a', 'h']);
    expect(r.map((t: { teamId: string }) => t.teamId)).toEqual(['a', 'h']);
    expect(r[0]!.players.map((p: { id: string }) => p.id)).toEqual(['p1', 'p2', 's3', 'g1']);
  });
});
