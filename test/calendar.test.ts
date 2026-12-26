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

describe('calendar feeds', () => {
  const raw = async (path: string) => handler({ rawPath: path, headers: {}, requestContext: { http: { method: 'GET' } } });

  it('answers HEAD with the headers and no body', async () => {
    const r = await handler({ rawPath: '/calendar/league.ics', headers: {}, requestContext: { http: { method: 'HEAD' } } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/calendar');
    expect(r.body).toBe('');
  });

  it('builds the all-teams feed', async () => {
    const r = await raw('/calendar/league.ics');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/calendar');
    expect(r.body.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(r.body).toContain('BEGIN:VEVENT');
  });

  it('builds a player feed with only their team and 404s for strangers', async () => {
    const league = (await raw('/calendar/league.ics')).body;
    const total = league.split('BEGIN:VEVENT').length - 1;
    const players = (await get('/players')).body.players as { id: string }[];
    let tried = 0;
    for (const p of players) {
      const r = await raw(`/calendar/players/${p.id}.ics`);
      if (r.statusCode !== 200) continue;
      const n = r.body.split('BEGIN:VEVENT').length - 1;
      if (n > 0) {
        expect(n).toBeLessThan(total);
        tried++;
        break;
      }
    }
    expect(tried).toBe(1);
    expect((await raw('/calendar/league.ics?alert=60')).body).not.toContain('VALARM');
    for (const p of players) {
      const r = await raw(`/calendar/players/${p.id}.ics`);
      if (r.statusCode !== 200 || !r.body.includes('BEGIN:VEVENT')) continue;
      expect(r.body).not.toContain('VALARM');
      const a = await handler({ rawPath: `/calendar/players/${p.id}.ics`, queryStringParameters: { alert: '60' }, headers: {}, requestContext: { http: { method: 'GET' } } });
      expect(a.body).toContain('TRIGGER:-PT60M');
      break;
    }
    expect((await raw('/calendar/players/nobody-here.ics')).statusCode).toBe(404);
  });
});
