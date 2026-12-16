/**
 * Try the public site on your own computer, with the imported league history
 * served from memory. Nothing touches AWS and nothing is saved.
 *
 *   npm run dev:site            then open http://localhost:5173
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory } from '../src/import/history/index.js';
import { historyItems } from '../src/import/history/items.js';
import { useMemoryTable } from '../src/api/db.js';
import { handler } from '../src/api/handler.js';

const port = Number(process.env.PORT ?? 5173);
const dataDir = resolve('data/history');
const history = importHistory({ dataDir, aliases: loadAliases(join(dataDir, 'aliases.csv')), currentDir: resolve('test/fixtures/fall-2026') });
useMemoryTable(historyItems(history));

const site = resolve('site');
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname === '/config.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }).end(`window.MNL = { apiUrl: "http://localhost:${port}/api" };`);
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    const r = await handler({
      rawPath: url.pathname.slice(4),
      queryStringParameters: Object.fromEntries(url.searchParams),
      headers: {},
      requestContext: { http: { method: req.method ?? 'GET' } },
    });
    res.writeHead(r.statusCode, { 'content-type': 'application/json' }).end(r.body);
    return;
  }
  const file = join(site, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(site) || !existsSync(file)) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
}).listen(port, () => console.log(`Site on http://localhost:${port} (league history from memory, nothing saved)`));
