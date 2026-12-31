import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMemoryTable } from '../src/api/db.js';
import { forgetCached } from '../src/api/read.js';
import { keys } from '../src/model/keys.js';
import { DEFAULT_POINTS, type Game, type Season } from '../src/model/types.js';
import { handler, morningMessages } from '../src/slack/post.js';

const season: Season = { id: '2027-spring', name: 'Spring 2027', type: 'SPRING', year: 2027, gamesPerTeam: 10, playoffTeams: 4, points: DEFAULT_POINTS };
const game = (id: string, date: string, extra: Partial<Game> = {}): Game => ({
  id,
  seasonId: season.id,
  type: 'REGULAR',
  week: 'Week 2',
  date,
  time: '21:00',
  rink: 'Red',
  homeTeamId: 'whalers',
  awayTeamId: 'scouts',
  status: 'SCHEDULED',
  ...extra,
});
const played = game('g1', '2027-04-05', { status: 'FINAL', result: 'REG', winnerTeamId: 'whalers', homeScore: 4, awayScore: 2 });

function table(games: Game[], seasonExtra: Partial<Season> = {}, extra: Array<{ PK: string; SK: string }> = []) {
  forgetCached('');
  useMemoryTable([
    { ...season, ...seasonExtra, ...keys.seasonList(season.id) },
    ...['whalers', 'scouts'].flatMap((id) => [
      { id, name: id === 'whalers' ? 'Whalers' : 'Scouts', ...keys.team(id) },
      { seasonId: season.id, teamId: id, ...keys.seasonTeam(season.id, id) },
    ]),
    ...games.map((g) => ({ ...g, ...keys.seasonGame(season.id, g.date, g.id) })),
    ...extra,
  ]);
}

describe('morning Slack posts', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('announces the games of the day', async () => {
    table([game('g2', '2027-04-12')]);
    const [m, ...rest] = await morningMessages('2027-04-12');
    expect(rest).toEqual([]);
    expect(m!.text).toBe('Week 2 Games - Monday, April 12\nScouts @ Whalers');
    expect(JSON.stringify(m!.blocks)).toContain('9:00 PM  ·  Red');
  });

  it('posts Elo the morning after a game night, before that day\'s games', async () => {
    table([played, game('g2', '2027-04-06')]);
    const [elo, schedule] = await morningMessages('2027-04-06', 'https://example.test');
    expect(elo!.text).toBe('MNL Elo ratings after Monday, April 5');
    const body = JSON.stringify(elo!.blocks);
    expect(body).toContain(':whalers:');
    expect(body).toMatch(/1\. :whalers: Whalers {2}\*15\d\d\*/);
    expect(body).toContain('https://example.test/#/standings');
    expect(schedule!.text).toContain('Scouts @ Whalers');
  });

  it('shows the chart as a picture, and lists the ratings if it cannot be drawn', async () => {
    table([played]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
    const [withPicture] = await morningMessages('2027-04-06', undefined, 'https://api.example.test/');
    expect(JSON.stringify(withPicture!.blocks)).toContain('"image_url":"https://api.example.test/seasons/2027-spring/elo.png?date=2027-04-05"');
    expect(JSON.stringify(withPicture!.blocks)).not.toContain('1. ');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    const [without] = await morningMessages('2027-04-06', undefined, 'https://api.example.test/');
    expect(JSON.stringify(without!.blocks)).toContain('1. :whalers:');
  });

  it('includes a playoff game whose teams are not set yet', async () => {
    const slot = { id: 's1', seasonId: season.id, kind: 'PLAYOFF' as const, name: 'Semifinals', label: '1 v 4', date: '2027-06-07', time: '20:00' };
    table([], {}, [{ ...slot, ...keys.scheduleSlot(season.id, slot.date, slot.id) }]);
    const [m] = await morningMessages('2027-06-07');
    expect(m!.text).toContain('Semifinals (1 v 4)');
  });

  it('says nothing on a quiet day or about an unpublished season', async () => {
    table([played]);
    expect(await morningMessages('2027-04-08')).toEqual([]);
    table([played, game('g2', '2027-04-06')], { unlisted: true });
    expect(await morningMessages('2027-04-06')).toEqual([]);
  });

  it('posts to the webhook, and not on a dry run', async () => {
    const fetch = vi.fn(async () => new Response('ok'));
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('SLACK_WEBHOOK_URL', 'https://hooks.example.test/x');
    table([game('g2', '2027-04-12')]);
    await handler({ date: '2027-04-12', dryRun: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(await handler({ date: '2027-04-12' })).toEqual({ today: '2027-04-12', posted: 1 });
    expect(fetch).toHaveBeenCalledOnce();
    vi.unstubAllEnvs();
  });
});
