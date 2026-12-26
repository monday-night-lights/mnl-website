/**
 * Proves the engine reproduces the Fall 2026 season sheet exactly.
 *
 * Fixtures in test/fixtures/fall-2026 are exports of "MNL - Fall 2026":
 *   game-log.csv   Game Log tab, columns A:Q (the input)
 *   stats.csv      the sheet's Stats table (Game Log R19:AT97), every player
 *   standings.csv  the sheet's Standings table (Game Log U3:AG10)
 *   standings-tab.csv  the Standings tab (games left, max points, status)
 *   schedule.csv   Schedule tab
 *   draft.csv      Draft Results tab
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POINTS, type Season } from '../src/model/types.js';
import { parseCsvObjects } from '../src/util/csv.js';
import {
  auditGameLog,
  importGameLog,
  slug,
  type GameLogRow,
  type ScheduleRow,
} from '../src/import/sheet-game-log.js';
import { aggregatePlayerStats, type Totals } from '../src/engine/player-stats.js';
import { computeStandings, formatStreak } from '../src/engine/standings.js';

const dir = join(import.meta.dirname, 'fixtures', 'fall-2026');
const load = (f: string) => parseCsvObjects(readFileSync(join(dir, f), 'utf8'));

const season: Season = {
  id: '2026-fall',
  name: 'Fall 2026',
  type: 'FALL',
  year: 2026,
  gamesPerTeam: 18,
  playoffTeams: 6,
  points: DEFAULT_POINTS,
};

const gameLog = load('game-log.csv') as unknown as GameLogRow[];
const schedule = load('schedule.csv') as unknown as ScheduleRow[];
const draft = load('draft.csv');
const sheetStats = load('stats.csv');
const sheetStandings = load('standings.csv');
const standingsTab = load('standings-tab.csv');

const imported = importGameLog(season, gameLog, schedule);

/** Format engine totals the way the sheet displays them. */
function asSheet(t: Totals, suffix: string): Record<string, string> {
  return {
    [`GP (${suffix})`]: String(t.gp),
    [`Goals (${suffix})`]: String(t.goals),
    [`Assists (${suffix})`]: String(t.assists),
    [`Points (${suffix})`]: String(t.points),
    [`P/GP (${suffix})`]: t.pointsPerGame.toFixed(1),
    [`PIMs (${suffix})`]: String(t.pim),
    [`GS (${suffix})`]: String(t.gs),
    [`W (${suffix})`]: String(t.w),
    [`L (${suffix})`]: String(t.l),
    [`GA (${suffix})`]: String(t.ga),
    [`GAA (${suffix})`]: t.gaa.toFixed(2),
    [`SO (${suffix})`]: String(t.so),
  };
}
const pick = (row: Record<string, string>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, row[k]]));

describe('Fall 2026 import', () => {
  it('finds every game entered so far (15 weeks, 45 games)', () => {
    expect(imported.games).toHaveLength(45);
    expect(imported.teams.map((t) => t.name).sort()).toEqual(
      ['Americans', 'Golden Seals', 'Nordiques', 'North Stars', 'Scouts', 'Tigers', 'Whalers'],
    );
  });

  it('gives each game one winner that matches the schedule', () => {
    for (const g of imported.games) {
      const s = schedule.find(
        (r) => slug(r['Home Team']) === g.homeTeamId && slug(r['Away Team']) === g.awayTeamId && r.Date.startsWith(
          `${Number(g.date.slice(5, 7))}/${Number(g.date.slice(8, 10))}/`,
        ),
      );
      expect(s, g.id).toBeDefined();
      const hs = Number(/\d+/.exec(s!['Home Score'])![0]);
      const as = Number(/\d+/.exec(s!['Away Score'])![0]);
      expect(g.winnerTeamId, g.id).toBe(hs > as ? g.homeTeamId : g.awayTeamId);
      const marker = /\((OT|SO)\)/.exec(s!['Home Score'] + s!['Away Score'])?.[1];
      expect(g.result, g.id).toBe(marker ?? 'REG');
    }
  });
});

describe('Fall 2026 player stats match the sheet', () => {
  // The sheet divides GAA by games played; reproduce that here to prove
  // every number. The league rule (GA / GS) is checked separately below.
  const stats = aggregatePlayerStats(imported.statLines, { gaaDenominator: 'GP' });
  const byPlayer = new Map(stats.map((s) => [s.playerId, s]));
  const columns = Object.keys(sheetStats[0]!).filter((k) => /\((Rostered|Sub)\)$/.test(k));

  it('covers all 78 players in the sheet', () => {
    expect(sheetStats).toHaveLength(78);
  });

  it.each(sheetStats.map((r) => [r.Player!, r] as const))('%s', (name, row) => {
    const s = byPlayer.get(slug(name));
    expect(s, `no stats for ${name}`).toBeDefined();
    const actual = { ...asSheet(s!.rostered, 'Rostered'), ...asSheet(s!.sub, 'Sub') };
    expect(pick(actual, columns)).toEqual(pick(row, columns));
  });

  it('league totals match: goals, assists, PIMs, goalie W/L/GA/SO', () => {
    const sum = (col: string) => sheetStats.reduce((n, r) => n + Number(r[col]), 0);
    const players = new Set(sheetStats.map((r) => slug(r.Player!)));
    const ours = stats.filter((s) => players.has(s.playerId));
    const tot = (f: (s: (typeof ours)[number]) => number) => ours.reduce((n, s) => n + f(s), 0);
    expect(tot((s) => s.rostered.goals)).toBe(sum('Goals (Rostered)'));
    expect(tot((s) => s.sub.goals)).toBe(sum('Goals (Sub)'));
    expect(tot((s) => s.rostered.assists)).toBe(sum('Assists (Rostered)'));
    expect(tot((s) => s.sub.assists)).toBe(sum('Assists (Sub)'));
    expect(tot((s) => s.rostered.pim + s.sub.pim)).toBe(sum('PIMs (Rostered)') + sum('PIMs (Sub)'));
    expect(tot((s) => s.rostered.w + s.sub.w)).toBe(sum('W (Rostered)') + sum('W (Sub)'));
    expect(tot((s) => s.rostered.l + s.sub.l)).toBe(sum('L (Rostered)') + sum('L (Sub)'));
    expect(tot((s) => s.rostered.ga + s.sub.ga)).toBe(sum('GA (Rostered)') + sum('GA (Sub)'));
    expect(tot((s) => s.rostered.so + s.sub.so)).toBe(sum('SO (Rostered)') + sum('SO (Sub)'));
  });

  it('GAA under the league rule (GA / GS) differs from the sheet only where GP and GS differ', () => {
    const rule = new Map(aggregatePlayerStats(imported.statLines).map((s) => [s.playerId, s]));
    const diffs: string[] = [];
    for (const row of sheetStats) {
      for (const k of ['Rostered', 'Sub'] as const) {
        if (Number(row[`GS (${k})`]) === 0) continue;
        const t = rule.get(slug(row.Player!))![k === 'Rostered' ? 'rostered' : 'sub'];
        if (t.gaa.toFixed(2) !== row[`GAA (${k})`]) {
          diffs.push(`${row.Player} ${k}: sheet ${row[`GAA (${k})`]} (GA/GP), rule ${t.gaa.toFixed(2)} (GA/GS)`);
        }
      }
    }
    expect(diffs).toEqual([
      'Keila Rostered: sheet 3.30 (GA/GP), rule 3.67 (GA/GS)',
      'Coan Sub: sheet 0.75 (GA/GP), rule 1.50 (GA/GS)',
    ]);
  });
});

describe('Fall 2026 standings match the sheet', () => {
  const teamIds = imported.teams.map((t) => t.id);
  const standings = computeStandings(season, teamIds, imported.games, imported.statLines);
  const byTeam = new Map(standings.map((r) => [r.teamId, r]));

  it.each(sheetStandings.map((r) => [r.Team!, r] as const))('%s', (team, row) => {
    const r = byTeam.get(slug(team))!;
    expect({
      Team: team,
      Points: String(r.points),
      Streak: formatStreak(r.streak),
      GP: String(r.gp),
      W: String(r.w),
      L: String(r.l),
      OTW: String(r.otw),
      OTL: String(r.otl),
      GF: String(r.gf),
      GA: String(r.ga),
      GD: String(r.gd),
      'P%': `${(r.pointsPct * 100).toFixed(2)}%`,
      PIMs: String(r.pim),
    }).toEqual(row);
  });

  it.each(standingsTab.map((r) => [r.Team!, r] as const))('%s games left, max points, playoff status', (team, row) => {
    const r = byTeam.get(slug(team))!;
    expect({
      'Games Remaining': String(r.gamesRemaining),
      'Potential Points Remaining': String(r.potentialPointsRemaining),
      'Potential Max Points': String(r.maxPoints),
    }).toEqual(pick(row, ['Games Remaining', 'Potential Points Remaining', 'Potential Max Points']));
  });

  // The sheet decides playoff status on points alone. We also use the tiebreakers, so a team can be
  // clinched earlier: the Whalers have 26 points and the 7th-place Scouts can at best tie them at 26,
  // but the Whalers hold the head-to-head edge and the teams do not meet again.
  it('playoff status and magic number use the tiebreakers', () => {
    const status = Object.fromEntries(standings.map((r) => [r.teamId, [r.playoffStatus, r.magicNumber]]));
    expect(status.whalers).toEqual(['Clinched', 0]);
    expect(status.tigers?.[0]).toBe('In the Hunt');
  });
});

describe('Fall 2026 standings order follows the league tiebreakers', () => {
  const teamIds = imported.teams.map((t) => t.id);
  const draftPosition = Object.fromEntries(
    // a team's draft position is where it picks in the draft (its round 1 pick)
    draft.filter((d) => d.Round === '1').map((d) => [slug(d.Team!), Number(d.Pick)]),
  );
  const order = computeStandings(season, teamIds, imported.games, imported.statLines, { draftPosition }).map((r) => r.teamId);

  it('breaks the three-way tie at 24 points by the league rules (Nordiques, Americans, Tigers)', () => {
    // The sheet lists the three tied teams in the order Tigers, Nordiques, Americans;
    // the engine applies the tiebreakers, which gives the order below.
    expect(order).toEqual(['whalers', 'nordiques', 'americans', 'tigers', 'north-stars', 'golden-seals', 'scouts']);
  });
});

describe('importing with name aliases', () => {
  it('merges the spellings Jeremy identified and keeps them as aliases', () => {
    const aliased = importGameLog(season, gameLog, schedule, 'REGULAR', { JFemm: 'Jake Femm' });
    const ids = aliased.players.map((p) => p.id);
    expect(ids).not.toContain('jfemm');
    expect(aliased.players.find((p) => p.id === 'jake-femm')!.aliases).toEqual(['JFemm']);
    // "Leroy" and "LeRoy" are the same name to the sheet (matching ignores case), so nothing changes
    expect(aliasedStats(aliased).get('leroy')!.sub).toMatchObject({ gp: 2, assists: 2 });
    expect(aliasedStats(aliased).get('jake-femm')!.sub).toMatchObject({ gp: 4 });
  });
});

function aliasedStats(imp: ReturnType<typeof importGameLog>) {
  return new Map(aggregatePlayerStats(imp.statLines).map((s) => [s.playerId, s]));
}

describe('outsiders who sub still get sub stats', () => {
  // The sheet's Stats table is typed by hand and only lists drafted players, so
  // outside subs drop out of it. The engine builds stats from every game log row.
  const stats = new Map(aggregatePlayerStats(imported.statLines).map((s) => [s.playerId, s]));
  const drafted = new Set(draft.map((d) => slug(d.Player!)));
  // Spider is a rostered goalie who is not in the draft sheet, so outsiders are
  // the players who only ever appear as subs.
  const outsiders = imported.players.filter(
    (p) => !drafted.has(p.id) && !imported.statLines.some((l) => l.playerId === p.id && !l.isSub),
  );

  it('finds every outsider in the game log', () => {
    expect(outsiders.map((p) => p.displayName).sort()).toEqual(['Hetes', 'JFemm', 'Rooks Jim']);
  });

  it('gives them sub stats and no rostered stats', () => {
    for (const p of outsiders) {
      const s = stats.get(p.id)!;
      expect(s.sub.gp, p.displayName).toBeGreaterThan(0);
      expect(s.rostered.gp, p.displayName).toBe(0);
    }
    // Rooks Jim played goal as a sub on 11/23: that game is a sub goalie line
    const rooks = stats.get('rooks-jim')!;
    expect(rooks.sub).toMatchObject({ gp: 1, gs: 1, w: 0, l: 1, ga: 8 });
  });
});

describe('Fall 2026 data-entry audit', () => {
  const roster = new Set([...draft.map((r) => r.Player!), ...sheetStats.map((r) => r.Player!)].map((n) => n.toLowerCase()));
  const issues = auditGameLog(gameLog, schedule, roster);
  const summary = issues.map((i) => `${i.kind} ${i.date} ${i.team ?? ''} ${i.player ?? ''}: ${i.detail}`.replace(/\s+/g, ' '));

  it('lists the slips found in the sheet', () => {
    expect(summary).toMatchSnapshot();
  });

  it('finds no scoring or lineup errors once the sheet is corrected', () => {
    const kinds = (k: string) => issues.filter((i) => i.kind === k);
    expect(kinds('decision-count')).toHaveLength(0);
    expect(kinds('schedule-score-mismatch')).toHaveLength(0);
    expect(kinds('goalie-ga-mismatch')).toHaveLength(0);
    expect(kinds('duplicate-player-in-game')).toHaveLength(0);
    expect(kinds('stats-without-gp')).toHaveLength(0);
    expect(kinds('round-column-shifted')).toHaveLength(0);
  });
});
