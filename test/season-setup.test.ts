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
  for (const id of ['ann', 'bob', 'cy', 'dee']) putPlayer(id);
  for (const t of ['whalers', 'nordiques']) table.set(k(LEAGUE_PK, `TEAM#${t}`), { id: t, name: t, ...keys.team(t) });
  const fall: Season = { id: '2026-fall', name: 'Fall 2026', type: 'FALL', year: 2026, gamesPerTeam: 18, playoffTeams: 6, points: DEFAULT_POINTS };
  table.set(k(LEAGUE_PK, 'SEASON#2026-fall'), { ...fall, ...keys.seasonList('2026-fall') });
  table.set(k('SEASON#2026-fall', 'META'), { ...fall, ...keys.season('2026-fall') });
  const stint = (playerId: string, position: 'SKATER' | 'GOALIE'): RosterStint => ({
    id: playerId, seasonId: '2026-fall', teamId: 'whalers', playerId, position, startDate: '2026-09-01', endDate: null,
  });
  for (const [p, pos] of [['ann', 'SKATER'], ['bob', 'GOALIE']] as const) {
    table.set(k('SEASON#2026-fall', `STINT#${p}`), { ...stint(p, pos), ...keys.stint('2026-fall', p, '2026-09-01', 'whalers') });
  }
});

describe('season setup', () => {
  it('only admins can use it', async () => {
    expect((await call('POST', '/seasons', undefined, { type: 'SPRING', year: 2027 })).status).toBe(401);
    expect((await call('POST', '/seasons', 'ann@example.com', { type: 'SPRING', year: 2027 })).status).toBe(403);
  });

  it('creates a hidden season, then lists it only for admins until published', async () => {
    const r = await call('POST', '/seasons', boss, { type: 'SPRING', year: 2027, startDate: '2027-04-05' });
    expect(r.status).toBe(201);
    expect(r.body.season).toMatchObject({ id: '2027-spring', name: 'Spring 2027', unlisted: true });
    expect((await call('POST', '/seasons', boss, { type: 'SPRING', year: 2027 })).status).toBe(409);
    expect((await call('GET', '/seasons')).body.seasons.map((s: Season) => s.id)).toEqual(['2026-fall']);
    expect((await call('GET', '/admin/seasons', boss)).body.seasons).toHaveLength(2);
    await call('PATCH', '/seasons/2027-spring', boss, { unlisted: false });
    expect((await call('GET', '/seasons')).body.seasons).toHaveLength(2);
  });

  it('imports last season, adds and removes players, keeps positions', async () => {
    await call('POST', '/seasons', boss, { type: 'SPRING', year: 2027 });
    const imp = await call('POST', '/seasons/2027-spring/entries/import', boss, {});
    expect(imp.body).toMatchObject({ fromSeasonId: '2026-fall', added: 2 });
    expect((await call('POST', '/seasons/2027-spring/entries/import', boss, {})).body).toMatchObject({ added: 0, skipped: 2 });
    expect((await call('POST', '/seasons/2027-spring/entries', boss, { playerId: 'cy' })).status).toBe(201);
    expect((await call('POST', '/seasons/2027-spring/entries', boss, { playerId: 'cy' })).status).toBe(409);
    expect((await call('DELETE', '/seasons/2027-spring/entries/ann', boss)).body.removed).toBe(true);
    const setup = (await call('GET', '/seasons/2027-spring/setup', boss)).body;
    expect(setup.entries.map((e: { playerId: string; position: string }) => `${e.playerId}:${e.position}`)).toEqual(['bob:GOALIE', 'cy:SKATER']);
  });

  it('sets teams in draft order and puts players on them with a salary', async () => {
    await call('POST', '/seasons', boss, { type: 'SPRING', year: 2027, startDate: '2027-04-05' });
    expect((await call('POST', '/seasons/2027-spring/teams', boss, { teams: ['nordiques', 'whalers'] })).status).toBe(200);
    await call('POST', '/seasons/2027-spring/entries', boss, { playerId: 'cy' });
    // Salary before any team is fine.
    await call('PATCH', '/seasons/2027-spring/entries/cy', boss, { salary: 35 });
    expect((await call('PATCH', '/seasons/2027-spring/entries/cy', boss, { teamId: 'nope' })).status).toBe(404);
    const r = await call('PATCH', '/seasons/2027-spring/entries/cy', boss, { teamId: 'whalers', draftRound: 2, draftPick: 9, jersey: '17' });
    expect(r.body.entry).toMatchObject({ teamId: 'whalers', salary: 35, draftRound: 2, draftPick: 9, jersey: '17' });
    // Move to another team: replaces the draft assignment instead of making a trade.
    const moved = await call('PATCH', '/seasons/2027-spring/entries/cy', boss, { teamId: 'nordiques' });
    expect(moved.body.entry).toMatchObject({ teamId: 'nordiques', draftRound: 2, salary: 35 });
    const rosters = (await call('GET', '/seasons/2027-spring/rosters')).body.rosters;
    expect(rosters).toHaveLength(1);
    expect(rosters[0]).toMatchObject({ teamId: 'nordiques', salary: 35, startDate: '2027-04-05' });
    // A team with players cannot be dropped.
    expect((await call('POST', '/seasons/2027-spring/teams', boss, { teams: ['whalers'] })).status).toBe(409);
    // Off the team again.
    expect((await call('PATCH', '/seasons/2027-spring/entries/cy', boss, { teamId: null })).body.entry.teamId).toBeNull();
    const setup = (await call('GET', '/seasons/2027-spring/setup', boss)).body;
    expect(setup.seasonTeams.map((t: { teamId: string }) => t.teamId)).toEqual(['nordiques', 'whalers']);
  });

  it('attaches up to two GMs to a team before the draft', async () => {
    await call('POST', '/seasons', boss, { type: 'SPRING', year: 2027, startDate: '2027-04-05' });
    await call('POST', '/seasons/2027-spring/teams', boss, { teams: ['nordiques', 'whalers'] });
    const set = (ids: string[]) => call('PATCH', '/seasons/2027-spring/teams/whalers', boss, { gmPlayerIds: ids });
    expect((await set(['cy', 'bob'])).body.team.gmPlayerIds).toEqual(['cy', 'bob']);
    expect((await set(['cy', 'bob', 'dee'])).status).toBe(400);
    expect((await set(['nobody'])).status).toBe(404);
    expect((await call('PATCH', '/seasons/2027-spring/teams/scouts', boss, { gmPlayerIds: [] })).status).toBe(404);
    expect((await call('GET', '/seasons/2027-spring/rosters')).body.gms).toEqual({ whalers: ['cy', 'bob'] });
    // Re-saving the draft order keeps them.
    await call('POST', '/seasons/2027-spring/teams', boss, { teams: ['whalers', 'nordiques'] });
    expect((await call('GET', '/seasons/2027-spring/rosters')).body.gms).toEqual({ whalers: ['cy', 'bob'] });
    expect((await set([])).body.team.gmPlayerIds).toBeUndefined();
  });

  it('does not show salary on rosters when none is set, and creates teams', async () => {
    await call('POST', '/seasons', boss, { type: 'SPRING', year: 2027 });
    await call('POST', '/seasons/2027-spring/teams', boss, { teams: ['whalers'] });
    await call('POST', '/seasons/2027-spring/entries', boss, { playerId: 'dee' });
    await call('PATCH', '/seasons/2027-spring/entries/dee', boss, { teamId: 'whalers' });
    expect((await call('GET', '/seasons/2027-spring/rosters')).body.rosters[0]).not.toHaveProperty('salary');
    expect((await call('POST', '/teams', boss, { name: 'Ice Holes' })).body.team.id).toBe('ice-holes');
    expect((await call('POST', '/teams', boss, { name: 'Ice Holes' })).status).toBe(409);
  });
});

describe('draft results and imported seasons', () => {
  it('serves a read-only draft board built from roster stints', async () => {
    table.set(k('SEASON#2026-fall', 'STINT#ann'), { ...table.get(k('SEASON#2026-fall', 'STINT#ann'))!, draftRound: 1, draftPick: 2 });
    table.set(k('SEASON#2026-fall', 'STINT#bob'), { ...table.get(k('SEASON#2026-fall', 'STINT#bob'))!, draftRound: 'G', draftPick: 70 });
    const d = (await call('GET', '/seasons/2026-fall/draft')).body;
    expect(d.picks.map((p: { playerId: string; round: unknown }) => `${p.playerId}:${p.round}`)).toEqual(['ann:1', 'bob:G']);
  });

  it('builds the signup list of an imported season from its rosters when an admin opens it', async () => {
    const setup = (await call('GET', '/seasons/2026-fall/setup', boss)).body;
    expect(setup.entries.map((e: { playerId: string }) => e.playerId)).toEqual(['ann', 'bob']);
    expect((await call('PATCH', '/seasons/2026-fall/entries/ann', boss, { salary: 12 })).body.entry.salary).toBe(12);
  });
});

describe('setupWarnings', () => {
  const spring = { id: '2027-spring', name: 'Spring 2027', type: 'SPRING', year: 2027, gamesPerTeam: 8, playoffTeams: 4 } as never;
  const fall = { id: '2027-fall', name: 'Fall 2027', type: 'FALL', year: 2027, gamesPerTeam: 18, playoffTeams: 6, startDate: '2027-09-01' } as never;
  it('lists everything missing on an empty season', async () => {
    const { setupWarnings } = await import('../src/api/season-setup.js');
    expect(setupWarnings(spring, [], [], [], [])).toEqual(['No start date', 'No teams', 'No player list', 'No schedule']);
  });
  it('needs 2 GMs in the Fall and 1 in the Spring', async () => {
    const { setupWarnings } = await import('../src/api/season-setup.js');
    const one = [{ seasonId: 'x', teamId: 'a', order: 1, gmPlayerIds: ['p'] }] as never;
    const roster = [{ playerId: 'p', teamId: 'a', isSub: false }] as never;
    expect(setupWarnings(fall, one, [], [], [{}], roster)).toEqual(['1 of 1 teams need 2 GMs']);
    expect(setupWarnings({ ...(spring as object), startDate: '2027-04-05' } as never, one, [], [], [{}], roster)).toEqual([]);
  });
  it('reads rosters from season totals when there are no stints', async () => {
    const { setupWarnings } = await import('../src/api/season-setup.js');
    const teams = [{ seasonId: 'x', teamId: 'a', order: 1, gmPlayerIds: ['p', 'q'] }] as never;
    const totals = [{ playerId: 'p', teamId: 'a', isSub: false }, { playerId: 's', teamId: null, isSub: true }] as never;
    expect(setupWarnings(fall, teams, [], [], [{}], totals)).toEqual([]);
  });
  it('flags players not on a team', async () => {
    const { setupWarnings } = await import('../src/api/season-setup.js');
    const teams = [{ seasonId: 'x', teamId: 'a', order: 1, gmPlayerIds: ['p', 'q'] }] as never;
    const entries = [{ playerId: 'p' }, { playerId: 'q' }, { playerId: 'r' }] as never;
    const stints = [{ playerId: 'p', teamId: 'a', endDate: null, jersey: '9' }, { playerId: 'q', teamId: 'a', endDate: null }] as never;
    expect(setupWarnings(fall, teams, entries, stints, [{}])).toEqual(['1 player not on a team']);
  });
});

describe('draftOrderFromPicks', () => {
  it('reads a clean snake draft', async () => {
    const { draftOrderFromPicks } = await import('../src/import/history/draft-order.js');
    const order = draftOrderFromPicks(['A', 'B', 'C', 'C', 'B', 'A'], ['A', 'B', 'C']);
    expect(order).toEqual({ A: 1, B: 2, C: 3 });
  });
  it('sees through a traded first-round pick', async () => {
    const { draftOrderFromPicks } = await import('../src/import/history/draft-order.js');
    // B traded its round 1 pick to A, so A picks twice in a row; round 2 and 3 show B still holds slot 2.
    const order = draftOrderFromPicks(['A', 'A', 'C', 'C', 'B', 'A', 'A', 'B', 'C'], ['A', 'B', 'C']);
    expect(order).toEqual({ A: 1, B: 2, C: 3 });
  });
  it('gives up when a team name is not in the season', async () => {
    const { draftOrderFromPicks } = await import('../src/import/history/draft-order.js');
    expect(draftOrderFromPicks(['A', 'Z'], ['A', 'B'])).toBeUndefined();
  });
});

it('skips the draft order warning for auction seasons', async () => {
  const { setupWarnings } = await import('../src/api/season-setup.js');
  const auction = { id: '2026-spring', name: 'Spring 2026', type: 'SPRING', year: 2026, startDate: '2026-04-06', auction: true, gamesPerTeam: 8, playoffTeams: 4 } as never;
  const teams = [{ seasonId: 'x', teamId: 'a', gmPlayerIds: ['p'] }] as never;
  const roster = [{ playerId: 'p', teamId: 'a', isSub: false }] as never;
  expect(setupWarnings(auction, teams, [], [], [{}], roster)).toEqual([]);
});

describe('draft lottery', () => {
  const base = '/seasons/2026-fall/lottery';
  beforeEach(() => {
    for (const [i, t] of ['whalers', 'nordiques'].entries()) table.set(k('SEASON#2026-fall', `TEAM#${t}`), { seasonId: '2026-fall', teamId: t, order: i + 1, gmPlayerIds: ['ann'], ...keys.seasonTeam('2026-fall', t) });
  });
  it('lets only the commissioner draw, and anyone watch', async () => {
    expect((await call('POST', base, 'ann@example.com', { teamId: 'whalers' })).status).toBe(403);
    expect((await call('POST', base, boss, { teamId: 'tigers' })).status).toBe(400);
    expect((await call('GET', base)).body.draws).toEqual([]);
  });
  it('turns a finished lottery into the draft order, keeping the GMs', async () => {
    await call('POST', base, boss, { teamId: 'whalers' });
    expect((await call('POST', `${base}/order`, boss)).status).toBe(409);
    const done = await call('POST', base, boss, { teamId: 'whalers' });
    expect(done.body.done).toBe(true);
    expect((await call('POST', base, boss, { teamId: 'nordiques' })).status).toBe(409);
    expect((await call('POST', `${base}/order`, boss)).status).toBe(200);
    expect(table.get(k('SEASON#2026-fall', 'TEAM#whalers'))).toMatchObject({ order: 2, gmPlayerIds: ['ann'] });
    expect((await call('DELETE', `${base}/last`, boss)).body.draws).toEqual(['whalers']);
    expect((await call('DELETE', base, boss)).body.draws).toEqual([]);
  });
});
