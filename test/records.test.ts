import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory } from '../src/import/history/index.js';
import { historyItems } from '../src/import/history/items.js';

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
  putItem: async () => {},
  batchWrite: async () => {},
}));

const { handler } = await import('../src/api/handler.js');
const get = async (path: string) => {
  const r = await handler({ rawPath: path, headers: {}, requestContext: { http: { method: 'GET' } } });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};

const dataDir = resolve('data/history');
const history = importHistory({
  dataDir,
  aliases: loadAliases(resolve(dataDir, 'aliases.csv')),
  currentDir: resolve('test/fixtures/fall-2026'),
});
const items = historyItems(history);
for (const i of items) table.set(k(i.PK, i.SK), i);


describe('record book', () => {
  it('counts only Fall, and keeps rostered and sub apart', async () => {
    const r = await get('/records');
    expect(r.status).toBe(200);
    const { fall, spring } = r.body;
    expect(spring).toBeUndefined();
    expect(fall.coverage.seasons.every((n: string) => n.startsWith('Fall'))).toBe(true);
    const rostered = new Set(fall.career.regular.players.goals.map((e: { playerId: string }) => e.playerId));
    expect(fall.career.regular.subs.goals.every((e: { value: number }) => e.value < fall.career.regular.players.goals[0].value)).toBe(true);
    expect(rostered.size).toBeGreaterThan(0);
  });

  it('says which seasons have only totals, so single-game records start at Fall 2021', async () => {
    const { fall } = (await get('/records')).body;
    expect(fall.coverage.totalsOnly).toEqual(['Fall 2016', 'Fall 2017', 'Fall 2018', 'Fall 2019', 'Fall 2020']);
    expect(fall.coverage.gameLog[0]).toBe('Fall 2021');
    for (const e of fall.singleGame.regular.players.goals) expect(Number(e.seasonName.slice(-4))).toBeGreaterThanOrEqual(2021);
  });

  it('ranks with ties sharing a rank, best first', async () => {
    const { fall } = (await get('/records')).body;
    const goals = fall.singleGame.regular.players.goals as Array<{ rank: number; value: number }>;
    expect(goals[0]!.rank).toBe(1);
    for (let i = 1; i < goals.length; i++) {
      expect(goals[i]!.value).toBeLessThanOrEqual(goals[i - 1]!.value);
      expect(goals[i]!.rank).toBe(goals[i]!.value === goals[i - 1]!.value ? goals[i - 1]!.rank : i + 1);
    }
  });

  it('uses minimums for rate records and leaves unfinished seasons out of team records', async () => {
    const { fall } = (await get('/records')).body;
    for (const e of fall.career.regular.players.pointsPerGame) expect(Number(/in (\d+) GP/.exec(e.detail)![1])).toBeGreaterThanOrEqual(50);
    expect(fall.coverage.inProgress).toContain('Fall 2026');
    for (const e of fall.season.teams.pointsPct) expect(e.seasonName).not.toBe('Fall 2026');
  });

  it('pairs teams once for rivalries', async () => {
    const { fall } = (await get('/records')).body;
    for (const r of fall.rivalries.mostPlayed) {
      expect(r.teamA < r.teamB).toBe(true);
      expect(r.winsA + r.winsB).toBe(r.gp);
    }
  });

  it('has scoring streaks, hat tricks and champions by year', async () => {
    const { fall } = (await get('/records')).body;
    expect(fall.scoring.goalStreak[0].value).toBeGreaterThan(2);
    expect(fall.scoring.pointStreak[0].value).toBeGreaterThanOrEqual(fall.scoring.goalStreak[0].value);
    expect(fall.scoring.careerHatTricks[0].value).toBeGreaterThan(0);
    const w = fall.winners as Array<{ seasonName: string; champion: { name: string } | null }>;
    expect(w[0]!.seasonName).toBe('Fall 2026');
    expect(w.find((x) => x.seasonName === 'Fall 2023')!.champion!.name).toBe('Whalers');
    expect(w.find((x) => x.seasonName === 'Fall 2016')!.champion!.name).toBe('Golden Seals');
    expect(w.find((x) => x.seasonName === 'Fall 2020')!.champion!.name).toBe('Golden Seals');
    expect(fall.franchises.titles.find((e: { name: string }) => e.name === 'Golden Seals').value).toBe(2);
  });
});
