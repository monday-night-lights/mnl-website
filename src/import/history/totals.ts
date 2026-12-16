/**
 * Parse an old "Regular Season Stats" / "Playoff Stats" tab. The tab is two
 * tables side by side on one header row: skaters (Rank, Player, [GP],
 * Round, Team, [#], Goals, Assists, Points, PIMs), a blank column, then
 * goalies (Name, Team, [#], GP, W, L, GA, GAA, [Saves, Shots, SV%], SO,
 * G, A, PIMs).
 */
import { parseCsv } from '../../util/csv.js';

export interface StatsRow {
  kind: 'skater' | 'goalie';
  name: string;
  /** Draft round as written ("1".."11", "G", "Sub", "0"). Empty for goalies. */
  round: string;
  team: string;
  number?: string;
  /** Undefined when the table has no games-played column for this player. */
  gp?: number;
  goals: number;
  assists: number;
  pim: number;
  // goalies
  w: number;
  l: number;
  ga: number;
  so: number;
}

const n = (s: string | undefined): number => {
  const v = Number((s ?? '').trim());
  return Number.isFinite(v) ? v : 0;
};

const JUNK_NAMES = new Set(['name', 'player', 'team', 'rank', '[redacted]', '']);

export interface StatsParse {
  rows: StatsRow[];
  skipped: Array<{ row: string; reason: string }>;
}

export function parseStatsTab(csv: string): StatsParse {
  const grid = parseCsv(csv);
  const hi = grid.findIndex((r) => r[0]?.trim() === 'Rank');
  if (hi < 0) return { rows: [], skipped: [{ row: '(whole tab)', reason: 'no header row starting with Rank' }] };
  const header = grid[hi]!.map((h) => h.trim());
  const split = header.indexOf('', 1);
  const skHead = header.slice(0, split);
  let gStart = split + 1;
  while (gStart < header.length && header[gStart] === '') gStart++;
  const goHead = header.slice(gStart);
  // newer tabs call the skater column "Name" instead of "Player"
  const nameCol = skHead.includes('Player') ? 'Player' : 'Name';
  const skIdx = (name: string) => skHead.indexOf(name);
  const goIdx = (name: string, from = 0) => goHead.indexOf(name, from);

  const rows: StatsRow[] = [];
  const skipped: StatsParse['skipped'] = [];
  for (const raw of grid.slice(hi + 1)) {
    const sk = raw.slice(0, split);
    const go = raw.slice(gStart);

    const name = (sk[skIdx(nameCol)] ?? '').trim();
    if (name && !JUNK_NAMES.has(name.toLowerCase())) {
      const gp = skIdx('GP') >= 0 ? sk[skIdx('GP')] : undefined;
      const r: StatsRow = {
        kind: 'skater',
        name,
        round: (sk[skIdx('Round')] ?? '').trim(),
        team: (sk[skIdx('Team')] ?? '').trim(),
        goals: n(sk[skIdx('Goals')]),
        assists: n(sk[skIdx('Assists')]),
        pim: n(sk[skIdx('PIMs')]),
        w: 0,
        l: 0,
        ga: 0,
        so: 0,
      };
      if (skIdx('#') >= 0 && sk[skIdx('#')]) r.number = sk[skIdx('#')]!.trim();
      if (gp !== undefined && gp.trim() !== '') r.gp = n(gp);
      rows.push(r);
    } else if (name) skipped.push({ row: name, reason: 'header artifact or redacted name in the skater table' });

    const gname = (go[goIdx('Name')] ?? '').trim();
    if (gname && !JUNK_NAMES.has(gname.toLowerCase())) {
      const lastG = goHead.lastIndexOf('G');
      const r: StatsRow = {
        kind: 'goalie',
        name: gname,
        round: '',
        team: (go[goIdx('Team')] ?? '').trim(),
        gp: n(go[goIdx(goIdx('GP') >= 0 ? 'GP' : 'GS')]),
        goals: n(go[lastG]),
        assists: n(go[lastG + 1]),
        pim: n(go[lastG + 2]),
        w: n(go[goIdx('W')]),
        l: n(go[goIdx('L')]),
        ga: n(go[goIdx('GA')]),
        so: n(go[goIdx('SO')]),
      };
      if (goIdx('#') >= 0 && go[goIdx('#')]) r.number = go[goIdx('#')]!.trim();
      rows.push(r);
    } else if (gname) skipped.push({ row: gname, reason: 'header artifact or redacted name in the goalie table' });
  }
  return { rows, skipped };
}
