/**
 * Import every old season sheet and write the report.
 *
 *   npm run import:history -- [--data data/history] [--aliases data/history/aliases.csv]
 *                             [--report docs/history-import-report.md] [--json out/history.json]
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory } from '../src/import/history/index.js';
import { renderReport } from '../src/import/history/report.js';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');

const dataDir = resolve(args.get('data') ?? 'data/history');
const aliasPath = resolve(args.get('aliases') ?? `${dataDir}/aliases.csv`);
const aliases = existsSync(aliasPath) ? loadAliases(aliasPath) : {};
const history = importHistory({ dataDir, aliases });

const reportPath = resolve(args.get('report') ?? 'docs/history-import-report.md');
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, renderReport(history, { aliasCount: Object.keys(aliases).length }));

const jsonPath = args.get('json');
if (jsonPath) {
  mkdirSync(dirname(resolve(jsonPath)), { recursive: true });
  writeFileSync(resolve(jsonPath), JSON.stringify(history));
}

for (const s of history.seasons) {
  const r = s.report;
  console.log(`${r.name.padEnd(12)} ${r.kind.padEnd(6)} games ${String(r.gamesRegular + r.gamesPlayoff).padStart(3)}  ${r.kind === 'log' ? `${r.statLines} lines` : `${r.totals} totals`}  open items ${r.issues.length}`);
}
console.log(`${history.players.length} people; report written to ${reportPath}`);
