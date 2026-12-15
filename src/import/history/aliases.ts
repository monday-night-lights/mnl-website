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
  // seasons each name has, so the most-used spelling wins when groups join
  const weight = new Map<string, number>();
  const root = (name: string): string => {
    let n = name;
    for (let i = 0; i < 20 && out[n] && out[n] !== n; i++) n = out[n]!;
    return n;
  };
  for (const r of a.maybe) {
    const [na, nb] = [(r['Name A'] ?? '').trim(), (r['Name B'] ?? '').trim()];
    const [ca = 0, cb = 0] = (r['Seasons (A / B)'] ?? '').split('/').map((x) => Number(x.trim()));
    if (na) weight.set(na, Math.max(weight.get(na) ?? 0, ca));
    if (nb) weight.set(nb, Math.max(weight.get(nb) ?? 0, cb));
  }
  // join SAME pairs into groups, then keep the most-used spelling of each group
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let n = x;
    while (parent.has(n) && parent.get(n) !== n) n = parent.get(n)!;
    return n;
  };
  for (const r of a.maybe) {
    if ((r['YOUR ANSWER (SAME / DIFFERENT)'] ?? '').trim().toUpperCase() !== 'SAME') continue;
    const [na, nb] = [(r['Name A'] ?? '').trim(), (r['Name B'] ?? '').trim()];
    if (!na || !nb) continue;
    const ra = find(root(na));
    const rb = find(root(nb));
    if (ra !== rb) parent.set(ra, rb);
    if (!parent.has(rb)) parent.set(rb, rb);
  }
  const groups = new Map<string, string[]>();
  for (const name of parent.keys()) groups.set(find(name), [...(groups.get(find(name)) ?? []), name]);
  for (const members of groups.values()) {
    const best = members.reduce((x, y) => ((weight.get(y) ?? 0) > (weight.get(x) ?? 0) ? y : x));
    for (const m of members) if (m !== best) out[m] = best;
  }
  for (const r of a.players) {
    const from = (r['Name on the new site'] ?? '').trim();
    const to = (r['CORRECT NAME (if wrong)'] ?? '').trim();
    if (from && to && from !== to) out[from] = to;
  }
  // point every spelling straight at its final name
  for (const k of Object.keys(out)) {
    const r = root(k);
    if (r === k) delete out[k];
    else out[k] = r;
  }
  return out;
}

export function aliasesToCsv(map: AliasMap): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = Object.entries(map).sort((x, y) => x[1].toLowerCase().localeCompare(y[1].toLowerCase()) || x[0].localeCompare(y[0]));
  return ['Spelling,Player', ...rows.map(([k, v]) => `${q(k)},${q(v)}`)].join('\n') + '\n';
}
