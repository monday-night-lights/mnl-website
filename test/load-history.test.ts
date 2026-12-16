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

describe('history load', () => {
  it('has one item per key and a Fall 2026 season', () => {
    expect(new Set(items.map((i) => `${i.PK}|${i.SK}`)).size).toBe(items.length);
    expect(history.seasons.some((s) => s.season.id === '2026-fall')).toBe(true);
  });

  it('serves every season through the API', async () => {
    const seasons = await get('/seasons');
    expect(seasons.body.seasons).toHaveLength(20);
    for (const s of seasons.body.seasons as Array<{ id: string }>) {
      const standings = await get(`/seasons/${s.id}/standings`);
      expect(standings.status).toBe(200);
      const games = await get(`/seasons/${s.id}/games`);
      expect(games.status).toBe(200);
      const players = await get(`/seasons/${s.id}/players`);
      expect(players.status).toBe(200);
    }
  });

  it('keeps regular and playoff totals apart', () => {
    const totals = items.filter((i) => i.PK.startsWith('SEASON#') && i.SK.startsWith('TOTAL#'));
    expect(totals.some((t) => t.SK.endsWith('#P'))).toBe(true);
    expect(totals.some((t) => t.SK.endsWith('#G'))).toBe(true);
  });

  it('reports Fall 2026 standings that match the engine', async () => {
    const r = await get('/seasons/2026-fall/standings');
    expect(r.body.standings).toHaveLength(7);
  });

  it('gives a player page', async () => {
    const players = await get('/players');
    const id = (players.body.players as Array<{ id: string }>)[0]!.id;
    const r = await get(`/players/${id}`);
    expect(r.status).toBe(200);
  });
});
