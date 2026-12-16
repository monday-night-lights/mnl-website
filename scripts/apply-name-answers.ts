/**
 * Fold the answers from the name-matching Sheet into data/history/aliases.csv.
 * Export the Sheet's three tabs as CSV, then:
 *
 *   npm run apply:names -- --maybe maybe.csv --merged merged.csv --players players.csv
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { aliasesToCsv, applyNameAnswers, loadAliases } from '../src/import/history/aliases.js';
import { parseCsvObjects } from '../src/util/csv.js';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');
const read = (k: string) => (args.get(k) ? parseCsvObjects(readFileSync(args.get(k)!, 'utf8')) : []);

const path = args.get('aliases') ?? 'data/history/aliases.csv';
const next = applyNameAnswers(loadAliases(path), { maybe: read('maybe'), merged: read('merged'), players: read('players') });
writeFileSync(path, aliasesToCsv(next));
console.log(`${Object.keys(next).length} spelling merges written to ${path}`);
