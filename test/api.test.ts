import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Game, Player, RosterStint, Season, SeasonTeam, Team } from '../src/model/types.js';
import { DEFAULT_POINTS } from '../src/model/types.js';
import { LEAGUE_PK, keys } from '../src/model/keys.js';

// An in-memory stand-in for the DynamoDB table.
const table = new Map<string, Record<string, unknown>>();
const k = (pk: string, sk: string) => `${pk}\u0000${sk}`;

vi.mock('../src/api/db.js', () => ({
  TABLE: 'test',
  strip: (item: Record<string, unknown>) => {
    const { PK: _a, SK: _b, ...rest } = item;
    return rest;
  },
  getItem: async (key: { PK: string; SK: string }) => table.get(k(key.PK, key.SK)),
  query: async (pk: string, opts: { prefix?: string; after?: string } = {}) =>
    [...table.values()]
      .filter((i) => i.PK === pk)
      .filter((i) => (opts.prefix ? String(i.SK).startsWith(opts.prefix) : true))
      .filter((i) => (opts.after ? String(i.SK) > opts.after : true))
      .sort((a, b) => (String(a.SK) < String(b.SK) ? -1 : 1)),
  putItem: async (item: { PK: string; SK: string }, opts: { onlyIfNew?: boolean } = {}) => {
    if (opts.onlyIfNew && table.has(k(item.PK, item.SK))) {
      throw Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' });
    }
    table.set(k(item.PK, item.SK), item);
  },
  batchWrite: async (puts: Array<{ PK: string; SK: string }>, deletes: Array<{ PK: string; SK: string }> = []) => {
    for (const p of puts) table.set(k(p.PK, p.SK), p);
    for (const d of deletes) table.delete(k(d.PK, d.SK));
  },
}));

let signedIn = true;
vi.mock('../src/api/auth.js', async () => {
  const db = await import('../src/api/db.js');
  return {
    loadPlayers: async () => db.query(LEAGUE_PK, { prefix: 'PLAYER#' }),
    forgetPlayers: () => {},
    requireAdmin: () => {},
    requireCaller: async () => {
      if (!signedIn) {
        const { HttpError } = await import('../src/api/http.js');
        throw new HttpError(401, 'Sign in first', 'SIGN_IN');
      }
      return { sub: 's', email: 'a@example.com', isAdmin: true, player: undefined };
    },
  };
});

const { handler } = await import('../src/api/handler.js');

async function call(method: string, path: string, body?: unknown, qs?: Record<string, string>) {
  const r = await handler({
    rawPath: path,
    queryStringParameters: qs,
    headers: {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method } },
  });
  return { status: r.statusCode, body: JSON.parse(r.body) };
}

const season: Season = { id: '2027-spring', name: 'Spring 2027', type: 'SPRING', year: 2027, gamesPerTeam: 2, playoffTeams: 2, points: DEFAULT_POINTS };
const game: Game = { id: 'g1', seasonId: season.id, type: 'REGULAR', date: '2027-04-05', homeTeamId: 'whalers', awayTeamId: 'bruins', status: 'SCHEDULED' };

function seed() {
  table.clear();
  const put = (key: { PK: string; SK: string }, item: object) => table.set(k(key.PK, key.SK), { ...key, ...item });
  put(keys.seasonList(season.id), season);
  put(keys.season(season.id), season);
  for (const [id, order] of [['whalers', 1], ['bruins', 2]] as const) {
    const team: Team = { id, name: id };
    put(keys.team(id), team);
    const st: SeasonTeam = { seasonId: season.id, teamId: id, order };
    put(keys.seasonTeam(season.id, id), st);
  }
  const players: Player[] = [
    { id: 'ann', displayName: 'Ann', aliases: [], email: 'ann@example.com' },
    { id: 'gus', displayName: 'Gus', aliases: [] },
    { id: 'bo', displayName: 'Bo', aliases: [] },
    { id: 'gil', displayName: 'Gil', aliases: [] },
  ];
  for (const p of players) {
    put(keys.playerDirectory(p.id), p);
    put(keys.player(p.id), p);
  }
  const stint = (playerId: string, teamId: string, position: 'SKATER' | 'GOALIE'): RosterStint => ({
    id: `${playerId}-1`, seasonId: season.id, teamId, playerId, position, startDate: '2027-04-01', endDate: null,
  });
  for (const s of [stint('ann', 'whalers', 'SKATER'), stint('gus', 'whalers', 'GOALIE'), stint('bo', 'bruins', 'SKATER'), stint('gil', 'bruins', 'GOALIE')]) {
    put(keys.stint(season.id, s.playerId, s.startDate, s.teamId), s);
  }
  put(keys.game(game.id), game);
  put(keys.seasonGame(season.id, game.date, game.id), game);
}

// Game night: starting a game or adding plays is refused before the game's date.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-04-05T20:00:00-04:00') }); });
afterEach(() => { vi.useRealTimers(); });

describe('scorekeeping API', () => {
  beforeEach(() => {
    signedIn = true;
    seed();
  });

  it('keeps a future game scheduled when a lineup is set early, and refuses plays until game night', async () => {
    vi.setSystemTime(new Date('2027-03-29T12:00:00-04:00'));
    expect((await call('POST', '/games/g1/lineup', { teamId: 'whalers', playerId: 'ann', role: 'SKATER' })).status).toBe(200);
    expect((await call('GET', '/games/g1')).body.game.status).toBe('SCHEDULED');
    expect((await call('POST', '/games/g1/start', {})).status).toBe(409);
    expect((await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' } })).status).toBe(409);
  });

  it('puts a mistaken LIVE game back to scheduled, by itself when it is in the future and by button otherwise', async () => {
    vi.setSystemTime(new Date('2027-04-05T20:00:00-04:00'));
    await call('POST', '/games/g1/start', {}); // started on game night, then the clock goes back as if it was set early
    vi.setSystemTime(new Date('2027-03-29T12:00:00-04:00'));
    expect((await call('GET', `/seasons/${season.id}/games`)).body.games[0].status).toBe('SCHEDULED');
    expect((await call('GET', '/games/g1')).body.game.status).toBe('SCHEDULED');
    vi.setSystemTime(new Date('2027-04-05T20:00:00-04:00'));
    await call('POST', '/games/g1/start', {});
    expect((await call('POST', '/games/g1/unstart', {})).body.game.status).toBe('SCHEDULED');
    await call('POST', '/games/g1/lineup', { teamId: 'whalers', playerId: 'ann', role: 'SKATER' });
    await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' } });
    expect((await call('POST', '/games/g1/unstart', {})).status).toBe(409);
  });

  it('keeps score from lineup to Final and shows standings', async () => {
    const lineup = [
      ['whalers', 'ann', 'SKATER'], ['whalers', 'gus', 'GOALIE'],
      ['bruins', 'bo', 'SKATER'], ['bruins', 'gil', 'GOALIE'],
    ];
    for (const [teamId, playerId, role] of lineup) {
      expect((await call('POST', '/games/g1/lineup', { teamId, playerId, role })).status).toBe(200);
    }
    const added = await call('POST', '/games/g1/events', {
      kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' },
    });
    expect(added.status).toBe(201);
    const playId = added.body.event.playId as string;
    await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'PENALTY', teamId: 'bruins', penalizedId: 'bo', minutes: 2 } });

    const live = await call('GET', '/games/g1');
    expect(live.body.score).toEqual({ home: 1, away: 0 });
    expect(live.body.game.status).toBe('LIVE');

    // an edit swaps the scorer; polling returns only new events
    const before = live.body.lastEventId as string;
    await call('POST', '/games/g1/events', { kind: 'EDIT', playId, play: { type: 'GOAL', teamId: 'whalers', scorerId: 'gus' } });
    const poll = await call('GET', '/games/g1/events', undefined, { after: before });
    expect(poll.body.events).toHaveLength(1);

    const fin = await call('POST', '/games/g1/finalize', { result: 'REG' });
    expect(fin.status).toBe(200);
    expect((await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' } })).status).toBe(409);

    const box = await call('GET', '/games/g1');
    expect(box.body.lines.length).toBeGreaterThan(0);
    expect(box.body.lines.find((l: { playerId: string }) => l.playerId === 'gus')).toMatchObject({ goals: 1, displayName: expect.any(String) });
    expect(JSON.stringify(box.body)).not.toContain('@');

    const standings = await call('GET', '/seasons/2027-spring/standings');
    expect(standings.body.standings[0]).toMatchObject({ teamId: 'whalers', points: 3, gp: 1 });

    const stats = await call('GET', '/seasons/2027-spring/players');
    const gus = stats.body.players.find((p: { playerId: string }) => p.playerId === 'gus');
    expect(gus.rostered.goals).toBe(1);

    const gil = await call('GET', '/players/gil');
    expect(gil.body.career.SPRING.regular.rostered.l).toBe(1);
    expect(gil.body.career.FALL.regular).toBeNull();
    expect(JSON.stringify(gil.body)).not.toContain('@');

    // reopen undoes the stat lines
    await call('POST', '/games/g1/reopen');
    expect((await call('GET', '/seasons/2027-spring/standings')).body.standings[0].gp).toBe(0);
  });

  it('lists each team\'s roster for the scorekeeper page, without emails', async () => {
    const r = await call('GET', '/seasons/2027-spring/rosters');
    expect(r.status).toBe(200);
    expect(r.body.rosters).toHaveLength(4);
    expect(r.body.rosters.find((x: { playerId: string }) => x.playerId === 'gus')).toMatchObject({ teamId: 'whalers', position: 'GOALIE', displayName: 'Gus' });
    expect(JSON.stringify(r.body)).not.toContain('@');
    expect((await call('GET', '/seasons/nope/rosters')).status).toBe(404);
  });

  it('adds an outside sub who is marked as a sub automatically', async () => {
    const created = await call('POST', '/players', { displayName: 'Rooks Jim' });
    expect(created.status).toBe(201);
    expect((await call('POST', '/players', { displayName: 'rooks jim' })).status).toBe(409);
    const id = created.body.player.id as string;
    const res = await call('POST', '/games/g1/lineup', { teamId: 'bruins', playerId: id, role: 'SKATER' });
    expect(res.body.lineup.isSub).toBe(true);
  });

  it('rejects plays by players who are not in the lineup, and sign-ins that are missing', async () => {
    const bad = await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' } });
    expect(bad.status).toBe(400);
    signedIn = false;
    expect((await call('POST', '/games/g1/events', { kind: 'ADD' })).status).toBe(401);
    expect((await call('GET', '/seasons')).status).toBe(200);
  });
});

describe('stream overlay API', () => {
  beforeEach(() => {
    signedIn = true;
    seed();
  });

  it('serves the score, goals and stream settings, and only signed-in players can change them', async () => {
    for (const [teamId, playerId] of [['whalers', 'ann'], ['bruins', 'bo']]) await call('POST', '/games/g1/lineup', { teamId, playerId, role: 'SKATER' });
    await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' } });
    expect((await call('PUT', '/games/g1/stream', { period: 2, awaySkaters: 4 })).status).toBe(200);
    expect((await call('PUT', '/games/g1/stream', { period: 9 })).status).toBe(400);

    const now = await call('GET', '/broadcast/now', undefined, { game: 'g1' });
    expect(now.body).toMatchObject({
      period: 2,
      home: { id: 'whalers', score: 1, skaters: 5, seriesWins: null },
      away: { id: 'bruins', score: 0, skaters: 4 },
      goals: [{ teamId: 'whalers' }],
      lower: null,
    });
    expect((await call('GET', '/broadcast/now', undefined, { game: 'g1', preview: 'goal' })).body.lower).toMatchObject({ type: 'goal' });
    await call('PUT', '/games/g1/stream', { lower: 'goal' });
    await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' } });
    expect((await call('GET', '/broadcast/now', undefined, { game: 'g1' })).body.lower).toMatchObject({ type: 'goal', scorer: { name: 'Ann', total: 2 }, assists: [] });
    expect((await call('GET', '/games/g1')).body.stream).toMatchObject({ period: 2, awaySkaters: 4 });

    const lower = async () => (await call('GET', '/broadcast/now', undefined, { game: 'g1' })).body.lower;
    await call('PUT', '/broadcast/announcers', { announcers: [{ name: ' Pat ', title: 'Play by Play', show: true }, { name: 'Off Air', show: false }] });
    await call('PUT', '/games/g1/stream', { lower: 'announcers' });
    expect(await lower()).toEqual({ type: 'announcers', people: [{ name: 'Pat', title: 'Play by Play', subtitle: '' }] });
    await call('PUT', '/games/g1/stream', { interview: { name: 'Bo', title: 'Captain' } });
    expect((await lower()).type).toBe('announcers'); // saving does not switch
    await call('PUT', '/games/g1/stream', { lower: 'interview' });
    expect(await lower()).toMatchObject({ type: 'interview', name: 'Bo', title: 'Captain' });
    await call('PUT', '/games/g1/stream', { lower: 'announcement', announcement: { title: 'Tigers win the Keg' } });
    expect(await lower()).toMatchObject({ type: 'announcement', title: 'Tigers win the Keg' });
    expect((await call('PUT', '/games/g1/stream', { lower: 'nope' })).status).toBe(400);

    await call('PUT', '/games/g1/stream', { lower: 'penalty' });
    expect(await lower()).toBeNull();
    await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'PENALTY', teamId: 'bruins', penalizedId: 'bo', minutes: 2, infraction: ' Tripping ' } });
    expect(await lower()).toMatchObject({ type: 'penalty', player: { name: 'Bo' }, minutes: 2, infraction: 'Tripping' });

    await call('PUT', '/games/g1/stream', { lower: 'spotlight', spotlight: { playerId: 'ann' } });
    expect(await lower()).toMatchObject({ type: 'spotlight', player: { name: 'Ann' }, rows: [{ label: 'This season', stats: [['GP', '1'], ['G', '2'], ['A', '0'], ['PTS', '2'], ['PIM', '0']] }, { label: 'Career' }] });
    const other = await call('GET', '/broadcast/now', undefined, { game: 'g1', preview: 'spotlight', player: 'bo' });
    expect(other.body.lower).toMatchObject({ player: { name: 'Bo' }, rows: [{ stats: [['GP', '1'], ['G', '0'], ['A', '0'], ['PTS', '0'], ['PIM', '2']] }, {}] });

    await call('PUT', '/games/g1/stream', { lower: 'matchup' });
    expect(await lower()).toMatchObject({ type: 'matchup', home: { record: '0-0-0' }, away: { record: '0-0-0' } });
    await call('PUT', '/games/g1/stream', { lower: 'summary' });
    expect(await lower()).toMatchObject({ type: 'summary', label: 'End of 2nd', home: { scorers: [{ name: 'Ann', goals: 2 }] }, away: { scorers: [], goalie: null } });

    // A third goal is a hat trick.
    await call('POST', '/games/g1/events', { kind: 'ADD', play: { type: 'GOAL', teamId: 'whalers', scorerId: 'ann' } });
    const hat = await call('GET', '/broadcast/now', undefined, { game: 'g1', preview: 'goal' });
    expect(hat.body.lower.hatTrick).toBe(true);
    expect(hat.body.goals.map((g: { hatTrick: boolean }) => g.hatTrick)).toEqual([false, false, true]);

    signedIn = false;
    expect((await call('PUT', '/broadcast/announcers', { announcers: [] })).status).toBe(401);
    expect((await call('PUT', '/games/g1/stream', { period: 3 })).status).toBe(401);
    expect((await call('GET', '/broadcast/now', undefined, { game: 'g1' })).status).toBe(200);
  });
});

describe('response compression', () => {
  it('gzips large responses only when the browser accepts it', async () => {
    const { gunzipSync } = await import('node:zlib');
    const { handler } = await import('../src/api/handler.js');
    const mk = (h: Record<string, string>) => ({ rawPath: '/players', headers: h, requestContext: { http: { method: 'GET' } } });
    const plain = await handler(mk({}));
    const zipped = await handler(mk({ 'accept-encoding': 'gzip, br' }));
    if (plain.body.length >= 1024) {
      expect(zipped.headers['content-encoding']).toBe('gzip');
      expect(gunzipSync(Buffer.from(zipped.body, 'base64')).toString()).toBe(plain.body);
    } else {
      expect(zipped.body).toBe(plain.body);
    }
  });
});
