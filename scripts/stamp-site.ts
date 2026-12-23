/**
 * Give every local file the site loads a version tag, so a new deploy is never mixed up with files a browser kept.
 *
 *   npx tsx scripts/stamp-site.ts site build-site <version>
 *
 * Copies the site folder and, in the copy, adds ?v=<version> to local imports in .js files and to local script,
 * stylesheet and image links in .html files. config.js is left alone (it is written at deploy time and is never cached).
 * Also writes version.txt so the running build can be checked at /version.txt.
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SKIP = new Set(['config.js']);

/** Tag one local file reference ("./app.js", "style.css"), leaving other addresses and existing query strings alone. */
const tag = (ref: string, v: string): string => (/^(?:[a-z]+:|\/\/|#|data:)/i.test(ref) || ref.includes('?') || SKIP.has(ref.replace(/^\.\//, '')) ? ref : `${ref}?v=${v}`);

export function stampJs(text: string, v: string): string {
  return text
    .replace(/(\bfrom\s*)(['"])(\.{1,2}\/[^'"]+\.js)\2/g, (_m, a, q, ref) => `${a}${q}${tag(ref, v)}${q}`)
    .replace(/(\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+\.js)\2/g, (_m, a, q, ref) => `${a}${q}${tag(ref, v)}${q}`)
    .replace(/(\bimport\s*)(['"])(\.{1,2}\/[^'"]+\.js)\2/g, (_m, a, q, ref) => `${a}${q}${tag(ref, v)}${q}`);
}

export function stampHtml(text: string, v: string): string {
  return text.replace(/(\b(?:src|href)=)(["'])([^"']+\.(?:js|css|png|svg|jpg|webp))\2/g, (_m, a, q, ref) => `${a}${q}${tag(ref, v)}${q}`);
}

function walk(dir: string, v: string) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, v);
    else if (extname(p) === '.js' && !SKIP.has(name)) writeFileSync(p, stampJs(readFileSync(p, 'utf8'), v));
    else if (extname(p) === '.html') writeFileSync(p, stampHtml(readFileSync(p, 'utf8'), v));
  }
}

export function stampSite(src: string, out: string, v: string) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(src, out, { recursive: true });
  walk(out, v);
  writeFileSync(join(out, 'version.txt'), `${v}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [src, out, version] = process.argv.slice(2);
  if (!src || !out || !version) throw new Error('usage: stamp-site <site folder> <output folder> <version>');
  stampSite(src, out, version.slice(0, 12));
  console.log(`Stamped ${src} as ${version.slice(0, 12)} in ${out}`);
}
