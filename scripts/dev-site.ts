/**
 * Try the public site on your own computer, with the imported league history
 * served from memory. Nothing touches AWS and nothing is saved.
 *
 *   npm run dev:site            then open http://localhost:5173
 *   npm run dev:watch           same, and restarts when server code changes. Page files in site/ are read
 *                               fresh on every request, so just refresh the browser after an edit.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory } from '../src/import/history/index.js';
import { draftTradeItems, historyItems } from '../src/import/history/items.js';
import { useMemoryTable } from '../src/api/db.js';
import { handler } from '../src/api/handler.js';
import { useMemoryPhotos } from '../src/api/photos.js';
import { useDevVerifier } from '../src/api/auth.js';
import { keys } from '../src/model/keys.js';
import { teamStyleSeed } from '../src/import/team-styles-seed.js';
import type { Game } from '../src/model/types.js';

const port = Number(process.env.PORT ?? 5173);
const dataDir = resolve('data/history');
const history = importHistory({ dataDir, aliases: loadAliases(join(dataDir, 'aliases.csv')), currentDir: resolve('test/fixtures/fall-2026') });
const items = historyItems(history);
items.push(...teamStyleSeed().map((s) => ({ ...s })));
items.push(...draftTradeItems(JSON.parse(readFileSync(join(dataDir, 'draft-trades.json'), 'utf8'))));

// A practice game on the newest season, so the scorekeeper page can be tried without touching real data.
const newest = (x: (typeof history.seasons)[number]) => x.games.reduce((d, g) => (g.date > d ? g.date : d), '');
const season = [...history.seasons].sort((a, b) => (newest(a) < newest(b) ? 1 : -1))[0]!;
const lastGame = [...season.games].sort((a, b) => (a.date < b.date ? 1 : -1))[0]!;
const practice: Game = {
  id: 'practice-game',
  seasonId: season.season.id,
  type: 'REGULAR',
  date: lastGame.date,
  time: '21:00',
  rink: 'Practice rink',
  homeTeamId: season.teamIds[0]!,
  awayTeamId: season.teamIds[1]!,
  status: 'LIVE',
};
items.push({ ...practice, ...keys.game(practice.id) }, { ...practice, ...keys.seasonGame(practice.seasonId, practice.date, practice.id) });
// Link the pretend sign-in email to one player, so the three stars ballot can be tried here.
const devPlayerId = items.find((i) => i.PK === 'LEAGUE' && String(i.SK).startsWith('PLAYER#'))?.SK.slice('PLAYER#'.length);
for (const i of items) if (devPlayerId && (i.SK === `PLAYER#${devPlayerId}` || (i.PK === `PLAYER#${devPlayerId}` && i.SK === 'META'))) (i as Record<string, unknown>).email = 'dev@example.com';
useMemoryTable(items);
const photos = new Map<string, Buffer>();
useMemoryPhotos(photos);

// Sign-in is pretend here: the page hands out a token with an email, and that email is the commissioner.
process.env.ADMIN_EMAILS = 'dev@example.com';
useDevVerifier(async (token) => {
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
  return { sub: 'dev', email: claims.email, name: 'Dev User' };
});

const site = resolve('site');
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((ok) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => ok(b));
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname === '/config.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }).end(`window.MNL = { apiUrl: "http://localhost:${port}/api", auth: { dev: true } };`);
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    const r = await handler({
      rawPath: url.pathname.slice(4),
      queryStringParameters: Object.fromEntries(url.searchParams),
      headers: { authorization: req.headers.authorization },
      body: ['POST', 'PATCH', 'PUT'].includes(req.method ?? '') ? await readBody(req) : undefined,
      requestContext: { http: { method: req.method ?? 'GET' } },
    });
    res.writeHead(r.statusCode, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(r.body);
    return;
  }
  const ph = url.pathname.match(/^\/players\/([^/]+)\.jpg$/);
  if (ph) {
    const b = photos.get(decodeURIComponent(ph[1]!));
    if (b) res.writeHead(200, { 'content-type': 'image/jpeg' }).end(b);
    else res.writeHead(404).end();
    return;
  }
  const file = join(site, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(site) || !existsSync(file)) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(readFileSync(file));
}).listen(port, () => console.log(`Site on http://localhost:${port} (league history from memory, nothing saved)`));
