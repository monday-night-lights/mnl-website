import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAGUE_PK, keys } from '../src/model/keys.js';
import type { Player } from '../src/model/types.js';
import { createPlan, toGames } from '../site/schedule-core.js';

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
    [...table.values()].filter((i) => i.PK === pk && (opts.prefix ? String(i.SK).startsWith(opts.prefix) : true)).sort((a, b) => (String(a.SK) < String(b.SK) ? -1 : 1)),
  putItem: async (item: { PK: string; SK: string }) => void table.set(k(item.PK, item.SK), item),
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

const SID = '2027-spring';
const TEAMS = ['a', 'b', 'c', 'd'];

beforeEach(() => {
  forgetPlayers();
  forgetCached('');
  table.clear();
  const ann: Player = { id: 'ann', displayName: 'Ann', aliases: [], email: 'ann@example.com' };
  table.set(k(LEAGUE_PK, 'PLAYER#ann'), { ...ann, ...keys.playerDirectory('ann') });
  table.set(k('PLAYER#ann', 'META'), { ...ann, ...keys.player('ann') });
  const season = { id: SID, name: 'Spring 2027', type: 'SPRING', year: 2027, startDate: '2027-04-05', gamesPerTeam: 12, playoffTeams: 4 };
  table.set(k(`SEASON#${SID}`, 'META'), { ...season, ...keys.season(SID) });
  table.set(k(LEAGUE_PK, `SEASON#${SID}`), { ...season, ...keys.seasonList(SID) });
  TEAMS.forEach((t, i) => {
    table.set(k(LEAGUE_PK, `TEAM#${t}`), { id: t, name: t.toUpperCase(), ...keys.team(t) });
    table.set(k(`SEASON#${SID}`, `TEAM#${t}`), { seasonId: SID, teamId: t, order: i + 1, ...keys.seasonTeam(SID, t) });
  });
});

const plan = () => createPlan({ teamIds: TEAMS, rotations: 4, startDate: '2027-04-05' });
const publish = (as = 'boss@example.com', p = plan()) => call('POST', `/seasons/${SID}/schedule/publish`, as, { plan: p, games: toGames(p) });

describe('schedule builder API', () => {
  it('is for admins only', async () => {
    expect((await call('GET', `/seasons/${SID}/schedule`)).status).toBe(401);
    expect((await call('GET', `/seasons/${SID}/schedule`, 'ann@example.com')).status).toBe(403);
    expect((await publish('ann@example.com')).status).toBe(403);
  });

  it('saves a draft and reads it back with the season teams', async () => {
    const p = plan();
    expect((await call('POST', `/seasons/${SID}/schedule/draft`, 'boss@example.com', { plan: p })).status).toBe(200);
    const r = await call('GET', `/seasons/${SID}/schedule`, 'boss@example.com');
    expect(r.body.teams.map((t: { id: string }) => t.id)).toEqual(TEAMS);
    expect(r.body.draft.plan.rotations).toBe(4);
    expect(r.body.published).toEqual({ scheduled: 0, played: 0 });
  });

  it('refuses a draft with a team that is not in the season', async () => {
    const p = { ...plan(), teamIds: ['a', 'zzz'] };
    expect((await call('POST', `/seasons/${SID}/schedule/draft`, 'boss@example.com', { plan: p })).status).toBe(400);
  });

  it('publishes the games and replaces them when published again', async () => {
    const r = await publish();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ created: 24, removed: 0, untouched: 0, slots: 0 });
    const games = (await call('GET', `/seasons/${SID}/games`)).body.games;
    expect(games).toHaveLength(24);
    expect(games[0]).toMatchObject({ status: 'SCHEDULED', type: 'REGULAR', week: 'Week 1', date: '2027-04-05', time: '21:00', rink: 'Olympic' });
    // Change the plan (a week off) and publish again: old games that moved are removed.
    const p = plan();
    p.skips = [1];
    const again = await publish('boss@example.com', p);
    expect(again.body.created).toBe(24);
    expect(again.body.removed).toBeGreaterThan(0);
    forgetCached('');
    expect((await call('GET', `/seasons/${SID}/games`)).body.games).toHaveLength(24);
  });

  it('is not blocked by an unbalanced schedule', async () => {
    const p = plan();
    for (const rot of p.weeks) for (const round of rot) for (const g of round) {
      const [h, a] = [g.home, g.away].sort();
      g.home = h!;
      g.away = a!;
    }
    expect((await publish('boss@example.com', p)).status).toBe(200);
  });

  it('never changes a game that has started, and still publishes the rest', async () => {
    await publish();
    const first = [...table.values()].find((i) => i.PK === `SEASON#${SID}` && String(i.SK).startsWith('GAME#'))!;
    const started = { ...first, status: 'LIVE' };
    table.set(k(first.PK as string, first.SK as string), started);
    table.set(k(`GAME#${first.id}`, 'META'), { ...started, PK: `GAME#${first.id}`, SK: 'META' });
    forgetCached('');
    const p = plan();
    p.removed = [11]; // the last week is dropped
    const r = await publish('boss@example.com', p);
    expect(r.status).toBe(200);
    expect(r.body.untouched).toBe(1);
    expect(r.body.removed).toBe(2);
    expect(table.get(k(`GAME#${first.id}`, 'META'))!.status).toBe('LIVE');
    expect((await call('GET', `/seasons/${SID}/schedule`, 'boss@example.com')).body.published).toEqual({ scheduled: 21, played: 1 });
  });

  it('publishes playoff games once teams are known, and shows TBD ones as slots with no matchup', async () => {
    const { addExtra, findExtra, placeholders } = await import('../site/schedule-core.js');
    const p = plan();
    const x = findExtra(p, addExtra(p, { name: 'Semifinals', kind: 'PLAYOFF' }))!;
    const ev = findExtra(p, addExtra(p, { name: 'All-Star Game', kind: 'EVENT', at: 6 }))!;
    ev.games[0]!.label = 'Skills and game';
    x.games[0]!.label = '1 v 4';
    const first = await call('POST', `/seasons/${SID}/schedule/publish`, 'boss@example.com', { plan: p, games: toGames(p), slots: placeholders(p) });
    expect(first.body).toMatchObject({ created: 24, slots: 3 });
    forgetCached('');
    const pub = (await call('GET', `/seasons/${SID}/games`)).body;
    expect(pub.slots).toMatchObject([
      { kind: 'EVENT', name: 'All-Star Game', label: 'Skills and game', date: '2027-05-17' },
      { kind: 'PLAYOFF', name: 'Semifinals', label: '1 v 4', date: '2027-07-05' },
      { kind: 'PLAYOFF', name: 'Semifinals', date: '2027-07-05' },
    ]);
    expect(pub.slots[1].homeTeamId).toBeUndefined();
    x.games[0] = { home: 'a', away: 'd', label: '1 v 4' };
    x.games[1] = { home: 'b', away: 'c', label: '2 v 3' };
    const r = await call('POST', `/seasons/${SID}/schedule/publish`, 'boss@example.com', { plan: p, games: toGames(p), slots: placeholders(p) });
    expect(r.body).toMatchObject({ created: 26, slots: 1 });
    forgetCached('');
    const both = (await call('GET', `/seasons/${SID}/games`)).body;
    expect(both.slots).toHaveLength(1); // only the All-Star Game is still a slot
    const games = both.games;
    expect(games.filter((g: { type: string }) => g.type === 'PLAYOFF')).toMatchObject([
      { week: 'Semifinals: 1 v 4', homeTeamId: 'a', awayTeamId: 'd', date: '2027-07-05' },
      { week: 'Semifinals: 2 v 3', homeTeamId: 'b', awayTeamId: 'c' },
    ]);
  });

  it('rejects a team playing twice on one night', async () => {
    const p = plan();
    const games = toGames(p);
    games[1]!.homeTeamId = games[0]!.homeTeamId;
    const r = await call('POST', `/seasons/${SID}/schedule/publish`, 'boss@example.com', { plan: p, games });
    expect(r.status).toBe(400);
  });
});
