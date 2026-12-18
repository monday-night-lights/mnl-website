import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../src/model/keys.js';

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
    [...table.values()].filter((i) => i.PK === pk && (opts.prefix ? String(i.SK).startsWith(opts.prefix) : true)),
  putItem: async (item: { PK: string; SK: string }) => void table.set(k(item.PK, item.SK), item),
  batchWrite: async (puts: Array<{ PK: string; SK: string }>, deletes: Array<{ PK: string; SK: string }> = []) => {
    puts.forEach((p) => table.set(k(p.PK, p.SK), p));
    deletes.forEach((d) => table.delete(k(d.PK, d.SK)));
  },
}));
vi.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: { create: () => ({ verify: async (t: string) => ({ sub: t, email: t, email_verified: true }) }) },
}));

process.env.ADMIN_EMAILS = 'boss@example.com';
const { handler } = await import('../src/api/handler.js');
const { useMemoryPhotos } = await import('../src/api/photos.js');

const call = async (method: string, path: string, as?: string, body?: unknown) => {
  const r = await handler({
    rawPath: path,
    headers: as ? { authorization: `Bearer ${as}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method } },
  });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};

const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200, 1)]).toString('base64');
const files = new Map<string, Buffer>();
const boss = 'boss@example.com';

beforeEach(() => {
  table.clear();
  files.clear();
  useMemoryPhotos(files);
  table.set(k('LEAGUE', 'TEAM#whalers'), { id: 'whalers', name: 'Whalers', ...keys.team('whalers') });
});

describe('team logos and colors', () => {
  it('anyone can read them, only admins can change them', async () => {
    expect((await call('POST', '/teams/whalers/styles', undefined, { kind: 'colors', primary: '#112233' })).status).toBe(401);
    expect((await call('POST', '/teams/whalers/styles', 'ann@example.com', { kind: 'colors', primary: '#112233' })).status).toBe(403);
    const r = await call('POST', '/teams/whalers/styles', boss, { kind: 'colors', primary: '#112233', alternate: '#FFFFFF', from: '2026-fall', to: '2026-fall' });
    expect(r.status).toBe(201);
    const list = await call('GET', '/team-styles');
    expect(list.body.styles).toEqual([expect.objectContaining({ teamId: 'whalers', kind: 'colors', primary: '#112233', alternate: '#ffffff', from: '2026-fall' })]);
  });

  it('uploads a logo, replaces it (removing the old file) and deletes it', async () => {
    const r = await call('POST', '/teams/whalers/styles', boss, { kind: 'jersey', label: 'Home', from: '2025-fall', image: png });
    expect(r.status).toBe(201);
    const first = r.body.style.logo as string;
    expect(first).toMatch(/^team-logos\/.+\.png$/);
    expect(files.has(first)).toBe(true);
    await new Promise((res) => setTimeout(res, 3));
    const ch = await call('PATCH', `/teams/whalers/styles/${r.body.style.id}`, boss, { image: png, to: '2026-fall' });
    expect(ch.status).toBe(200);
    expect(ch.body.style).toMatchObject({ to: '2026-fall', from: '2025-fall', label: 'Home' });
    expect(files.has(first)).toBe(false);
    expect(files.has(ch.body.style.logo)).toBe(true);
    expect((await call('DELETE', `/teams/whalers/styles/${r.body.style.id}`, boss)).status).toBe(200);
    expect(files.size).toBe(0);
    expect((await call('GET', '/team-styles')).body.styles).toEqual([]);
  });

  it('rejects bad input', async () => {
    const bad = (b: object) => call('POST', '/teams/whalers/styles', boss, b).then((r) => r.status);
    expect(await bad({ kind: 'mascot' })).toBe(400);
    expect(await bad({ kind: 'colors', primary: 'red' })).toBe(400);
    expect(await bad({ kind: 'colors' })).toBe(400);
    expect(await bad({ kind: 'jersey' })).toBe(400);
    expect(await bad({ kind: 'jersey', image: 'data:image/png;base64,AAAA' })).toBe(400);
    expect(await bad({ kind: 'colors', primary: '#000000', from: '2026-fall', to: '2025-fall' })).toBe(400);
    expect(await bad({ kind: 'colors', primary: '#000000', from: 'fall 2026' })).toBe(400);
    expect((await call('POST', '/teams/nobody/styles', boss, { kind: 'colors', primary: '#000000' })).status).toBe(404);
  });
});
