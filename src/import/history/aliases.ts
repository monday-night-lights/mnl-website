import { readFileSync } from 'node:fs';
import { parseCsvObjects } from '../../util/csv.js';
import type { AliasMap } from './index.js';

/**
 * Read data/history/aliases.csv: one row per old spelling, `Spelling` and
 * `Player` (the name to use on the new site). Blank rows are ignored.
 */
export function loadAliases(path: string): AliasMap {
  const out: AliasMap = {};
  for (const r of parseCsvObjects(readFileSync(path, 'utf8'))) {
    const from = (r.Spelling ?? '').trim();
    const to = (r.Player ?? '').trim();
    if (from && to && from !== to) out[from] = to;
  }
  return out;
}

export interface NameAnswers {
  /** "Maybe the same person" tab rows: Name A, Name B, "Seasons (A / B)", YOUR ANSWER. */
  maybe: Array<Record<string, string>>;
  /** "Already merged" tab rows: Spellings merged, Merged into, YOUR ANSWER. */
  merged: Array<Record<string, string>>;
  /** "All players" tab rows: Name on the new site, CORRECT NAME. */
  players: Array<Record<string, string>>;
}

/**
 * Apply the answers typed into the name-matching Sheet to the alias map.
 * SAME merges the less-used spelling into the more-used one, DIFFERENT on a
 * merged row undoes it, and a CORRECT NAME renames a player everywhere.
 */
export function applyNameAnswers(current: AliasMap, a: NameAnswers): AliasMap {
  const out: AliasMap = { ...current };
  for (const r of a.merged) {
    if ((r['YOUR ANSWER (OK / DIFFERENT)'] ?? '').trim().toUpperCase() !== 'DIFFERENT') continue;
    for (const raw of (r['Spellings merged'] ?? '').split(',').map((x) => x.trim()).filter(Boolean)) delete out[raw];
  }
  for (const r of a.maybe) {
    if ((r['YOUR ANSWER (SAME / DIFFERENT)'] ?? '').trim().toUpperCase() !== 'SAME') continue;
    const [na, nb] = [(r['Name A'] ?? '').trim(), (r['Name B'] ?? '').trim()];
    const [ca = 0, cb = 0] = (r['Seasons (A / B)'] ?? '').split('/').map((x) => Number(x.trim()));
    if (!na || !nb) continue;
    if (ca >= cb) out[nb] = na;
    else out[na] = nb;
  }
  for (const r of a.players) {
    const from = (r['Name on the new site'] ?? '').trim();
    const to = (r['CORRECT NAME (if wrong)'] ?? '').trim();
    if (from && to && from !== to) out[from] = to;
  }
  return out;
}

export function aliasesToCsv(map: AliasMap): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = Object.entries(map).sort((x, y) => x[1].toLowerCase().localeCompare(y[1].toLowerCase()) || x[0].localeCompare(y[0]));
  return ['Spelling,Player', ...rows.map(([k, v]) => `${q(k)},${q(v)}`)].join('\n') + '\n';
}
