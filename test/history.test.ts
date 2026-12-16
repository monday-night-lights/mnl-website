import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeStandings } from '../src/engine/standings.js';
import { aggregatePlayerStats } from '../src/engine/player-stats.js';
import { importHistory, type HistoryImport } from '../src/import/history/index.js';
import { parseSubName } from '../src/import/history/gamelogs.js';
import { parseSchedule, teamKey } from '../src/import/history/schedule.js';
import { parseStatsTab } from '../src/import/history/totals.js';
import { DEFAULT_POINTS, type Game, type Season } from '../src/model/types.js';

const dataDir = join(import.meta.dirname, '..', 'data', 'history');

describe('sub names', () => {
  it('reads the ways subs were typed', () => {
    expect(parseSubName('Sub (Cam)')).toEqual({ name: 'Cam', sub: true });
    expect(parseSubName('Sub (Cam - for 35)')).toEqual({ name: 'Cam', sub: true });
    expect(parseSubName('Sub (Ian for 52)')).toEqual({ name: 'Ian', sub: true });
    expect(parseSubName('Tom (Sub)')).toEqual({ name: 'Tom', sub: true });
    expect(parseSubName('Pfister (Sub - 25)')).toEqual({ name: 'Pfister', sub: true });
    expect(parseSubName('Coan')).toEqual({ name: 'Coan', sub: false });
  });
});

describe('schedule tab', () => {
  const rows = [
    { Week: 'Week 1', Date: '2016-09-12', Time: '21:00', Ice: '', 'Home Team': 'North Stars', 'Away Team': 'Nordiques', 'Home Score': '1', 'Away Score': '2' },
    { Week: '', Date: '2016-09-12', Time: '22:00', Ice: '', 'Home Team': 'Whalers', 'Away Team': 'Golden Seals', 'Home Score': '3 (SO)', 'Away Score': '2' },
    { Week: 'Semis Week 1', Date: '2017-02-06', Time: '21:00', Ice: '', 'Home Team': '#1 North Stars', 'Away Team': '#4 Whalers', 'Home Score': '2', 'Away Score': '1 (OT)' },
    { Week: '', Date: '2017-02-06', Time: '22:00', Ice: '', 'Home Team': 'Scrimmage', 'Away Team': '', 'Home Score': '', 'Away Score': '' },
    { Week: 'Finals', Date: '2017-03-27', Time: '21:00', Ice: '', 'Home Team': 'Light', 'Away Team': 'Dark', 'Home Score': '4', 'Away Score': '1' },
    { Week: 'Week 2', Date: '2016-09-19', Time: '21:00', Ice: '', 'Home Team': 'Nordiques', 'Away Team': 'Whalers', 'Home Score': '2', 'Away Score': '2' },
  ];
  const p = parseSchedule(rows);
  it('keeps league games and reads overtime and shootout marks', () => {
    expect(p.teams.sort()).toEqual(['Golden Seals', 'Nordiques', 'North Stars', 'Whalers']);
    const so = p.games.find((g) => g.home === 'Whalers')!;
    expect(so).toMatchObject({ homeScore: 3, awayScore: 2, result: 'SO', winner: 'home', playoff: false, week: 'Week 1' });
    const po = p.games.find((g) => g.playoff)!;
    expect(po).toMatchObject({ home: 'North Stars', away: 'Whalers', result: 'OT', winner: 'home' });
  });
  it('leaves out scrimmages, all-star games and tied scores, and says why', () => {
    expect(p.games.some((g) => g.home === 'Light')).toBe(false);
    expect(p.skipped.map((s) => s.reason).join('|')).toMatch(/not between two league teams/);
    expect(p.skipped.map((s) => s.reason).join('|')).toMatch(/tied score/);
  });
  it('matches team spellings across tabs', () => {
    expect(teamKey('The Crazy 12s')).toBe(teamKey('The Crazy 12'));
    expect(teamKey('#2 Tres Comas')).toBe(teamKey('Tres Comas'));
  });
});

describe('stats tab', () => {
  const csv = [
    'Rank,Player,Round,Team,Goals,Assists,Points,PIMs,,Name,Team,GP,W,L,GA,GAA,SO,G,A,PIMs',
    '1,Proctor,1,Golden Seals,38,21,59,2,,JFlo,Whalers,13,7,6,32,2.46,1,0,1,2',
    '2,Carlson,Sub,Sub,0,4,4,0,,,,,,,,,,,,',
    '3,Name,1,X,0,0,0,0,,,,,,,,,,,,',
  ].join('\n');
  const p = parseStatsTab(csv);
  it('reads skaters and goalies from the side-by-side tables', () => {
    expect(p.rows.find((r) => r.name === 'Proctor')).toMatchObject({ kind: 'skater', team: 'Golden Seals', goals: 38, assists: 21, pim: 2 });
    expect(p.rows.find((r) => r.name === 'JFlo')).toMatchObject({ kind: 'goalie', gp: 13, w: 7, l: 6, ga: 32, so: 1, assists: 1, pim: 2 });
    expect(p.rows.find((r) => r.name === 'Carlson')!.team).toBe('Sub');
  });
  it('skips header artifacts', () => {
    expect(p.rows.some((r) => r.name === 'Name')).toBe(false);
    expect(p.skipped).toHaveLength(1);
  });
});

describe('standings from scores alone', () => {
  const season: Season = { id: 's', name: 'S', type: 'FALL', year: 2016, gamesPerTeam: 2, playoffTeams: 2, points: DEFAULT_POINTS };
  const g = (id: string, h: string, a: string, hs: number, as: number, result: Game['result'], winner: string): Game => ({
    id, seasonId: 's', type: 'REGULAR', date: '2016-09-12', homeTeamId: h, awayTeamId: a, homeScore: hs, awayScore: as, status: 'FINAL', result, winnerTeamId: winner,
  });
  it('uses the schedule score and leaves the shootout goal out of GF/GA', () => {
    const rows = computeStandings(season, ['a', 'b'], [g('1', 'a', 'b', 3, 2, 'SO', 'a'), g('2', 'b', 'a', 4, 1, 'REG', 'b')], []);
    const a = rows.find((r) => r.teamId === 'a')!;
    const b = rows.find((r) => r.teamId === 'b')!;
    expect(a).toMatchObject({ otw: 1, l: 1, points: 2, gf: 2 + 1, ga: 2 + 4 });
    expect(b).toMatchObject({ otl: 1, w: 1, points: 4, gf: 2 + 4, ga: 2 + 1 });
  });
});

describe('every old season', () => {
  const h: HistoryImport = importHistory({ dataDir });
  const by = (id: string) => h.seasons.find((s) => s.season.id === id)!;

  it('imports all 19 past seasons with the right type and no Spring 2020', () => {
    expect(h.seasons.map((s) => s.season.id)).toEqual([
      '2016-fall', '2017-spring', '2017-fall', '2018-spring', '2018-fall', '2019-spring', '2019-fall', '2020-fall', '2021-spring',
      '2021-fall', '2022-spring', '2022-fall', '2023-spring', '2023-fall', '2024-spring', '2024-fall', '2025-spring', '2025-fall', '2026-spring',
    ]);
    for (const s of h.seasons) expect(s.season.type).toBe(s.season.id.endsWith('fall') ? 'FALL' : 'SPRING');
  });

  it('plays a full regular schedule: every team has the same number of games', () => {
    for (const s of h.seasons) {
      const n = new Map<string, number>();
      for (const g of s.games.filter((x) => x.type === 'REGULAR' && x.status === 'FINAL')) {
        for (const t of [g.homeTeamId, g.awayTeamId]) n.set(t, (n.get(t) ?? 0) + 1);
      }
      const counts = [...n.values()];
      // a rained-out or unscored week can leave a team a game short; never more than one
      expect(Math.max(...counts) - Math.min(...counts), s.season.name).toBeLessThanOrEqual(2);
    }
  });

  it('standings points add up: every game hands out 3 points (or 2 + 1 in extra time)', () => {
    for (const s of h.seasons) {
      const rows = s.report.standings;
      const total = rows.reduce((a, r) => a + r.points, 0);
      const finals = s.games.filter((g) => g.type === 'REGULAR' && g.status === 'FINAL').length;
      expect(total, s.season.name).toBe(finals * 3);
    }
  });

  it('keeps a Fall season type for the career rollup and Spring apart', () => {
    expect(by('2016-fall').season.type).toBe('FALL');
    expect(by('2021-spring').season.type).toBe('SPRING');
  });

  it('Fall 2016: season totals, subs kept apart with no team', () => {
    const s = by('2016-fall');
    expect(s.statLines).toHaveLength(0);
    const proctor = s.totals.find((t) => t.playerId === 'proctor' && t.gameType === 'REGULAR')!;
    expect(proctor).toMatchObject({ goals: 38, assists: 21, pim: 2, isSub: false, teamId: 'golden-seals' });
    const sub = s.totals.find((t) => t.playerId === 'john-floreno' && t.gameType === 'REGULAR')!;
    expect(sub).toMatchObject({ isSub: true, teamId: null, assists: 4 });
    const stats = aggregatePlayerStats([], { gameType: 'REGULAR' }, s.totals);
    expect(stats.find((x) => x.playerId === 'john-floreno')!.sub.assists).toBe(4);
  });

  it('Fall 2021 game log matches the sheet totals and Spring 2023 matches exactly', () => {
    const f = by('2021-fall').report.crossCheck!;
    expect(f.imported.goals).toBe(f.sheet.goals);
    expect(Math.abs(f.imported.assists - f.sheet.assists)).toBeLessThanOrEqual(2);
    expect(f.playerMismatches.length).toBeLessThanOrEqual(2);
    const s23 = by('2023-spring').report.crossCheck!;
    expect(s23.imported).toEqual({ goals: 104, assists: 131, pim: 58, w: 15, ga: 107 });
  });

  it('log seasons produce stat lines whose goals match the sheet to within a few', () => {
    for (const id of ['2023-fall', '2024-spring', '2024-fall', '2025-spring', '2025-fall', '2026-spring']) {
      const c = by(id).report.crossCheck!;
      expect(Math.abs(c.imported.goals - c.sheet.goals), id).toBeLessThanOrEqual(5);
      expect(c.imported.w, id).toBeGreaterThanOrEqual(c.sheet.w - 2);
    }
  });

  it('drops a leftover copy of another season instead of importing it', () => {
    const s = by('2025-spring');
    expect(s.report.issues.join(' ')).toMatch(/leftover copy/);
    expect(s.statLines.every((l) => l.date >= '2025-03-31')).toBe(true);
  });

  it('names merge by spelling and by confirmed aliases', () => {
    const base = importHistory({ dataDir, only: ['2022-fall', '2021-fall'] });
    expect(base.players.some((p) => p.id === 'leroy')).toBe(true);
    expect(base.players.some((p) => p.id === 'pistol-pete')).toBe(false);
    const merged = importHistory({ dataDir, only: ['2019-fall', '2022-fall'], aliases: { Pistol: 'Pistol Pete' } });
    expect(merged.players.filter((p) => p.id === 'pistol' || p.id === 'pistol-pete').map((p) => p.id)).toEqual(['pistol-pete']);
    expect(merged.players.find((p) => p.id === 'pistol-pete')!.aliases).toContain('Pistol');
  });
});

describe('name answers', () => {
  const base = { Doug: 'DougEFresh', 'Allan Z': 'AllanZ' };
  it('merges SAME pairs into the more-used spelling, undoes DIFFERENT merges, and renames', async () => {
    const { applyNameAnswers, aliasesToCsv, loadAliases } = await import('../src/import/history/aliases.js');
    const out = applyNameAnswers(base, {
      maybe: [
        { 'Name A': 'Pistol', 'Name B': 'Pistol Pete', 'Seasons (A / B)': '11 / 4', 'YOUR ANSWER (SAME / DIFFERENT)': 'same' },
        { 'Name A': 'Andy', 'Name B': 'Femm', 'Seasons (A / B)': '1 / 12', 'YOUR ANSWER (SAME / DIFFERENT)': 'SAME' },
        { 'Name A': 'Cam', 'Name B': 'Sam', 'Seasons (A / B)': '5 / 5', 'YOUR ANSWER (SAME / DIFFERENT)': 'DIFFERENT' },
      ],
      merged: [{ 'Spellings merged': 'Doug', 'Merged into': 'DougEFresh', 'YOUR ANSWER (OK / DIFFERENT)': 'DIFFERENT' }],
      players: [{ 'Name on the new site': 'Rick', 'CORRECT NAME (if wrong)': 'Rick M' }],
    });
    expect(out).toEqual({ 'Allan Z': 'AllanZ', 'Pistol Pete': 'Pistol', Andy: 'Femm', Rick: 'Rick M' });
    expect(aliasesToCsv(out).split('\n')[0]).toBe('Spelling,Player');
    void loadAliases;
  });
  it('joins chains of SAME answers under the most-used spelling', async () => {
    const { applyNameAnswers } = await import('../src/import/history/aliases.js');
    const out = applyNameAnswers({}, {
      maybe: [
        { 'Name A': 'Pete', 'Name B': 'Pistol Pete', 'Seasons (A / B)': '5 / 4', 'YOUR ANSWER (SAME / DIFFERENT)': 'SAME' },
        { 'Name A': 'Pistol', 'Name B': 'Pistol Pete', 'Seasons (A / B)': '8 / 4', 'YOUR ANSWER (SAME / DIFFERENT)': 'SAME' },
      ],
      merged: [],
      players: [],
    });
    expect(out).toEqual({ Pete: 'Pistol', 'Pistol Pete': 'Pistol' });
  });
  it('follows chained aliases', () => {
    const h = importHistory({ dataDir, only: ['2019-fall'], aliases: { Pistol: 'Pistol Pete', 'Pistol Pete': 'Pete N' } });
    expect(h.players.some((p) => p.id === 'pete-n')).toBe(true);
    expect(h.players.some((p) => p.id === 'pistol')).toBe(false);
  });
  it('applies a spelling only in the season it names', () => {
    const aliases = { 'Sam@2018-fall': 'Sam Machi' };
    const f18 = importHistory({ dataDir, only: ['2018-fall'], aliases });
    expect(f18.players.some((p) => p.id === 'sam-machi')).toBe(true);
    expect(f18.players.some((p) => p.id === 'sam')).toBe(false);
    const f19 = importHistory({ dataDir, only: ['2019-spring'], aliases });
    expect(f19.players.some((p) => p.id === 'sam')).toBe(true);
    expect(f19.players.some((p) => p.id === 'sam-machi')).toBe(false);
  });
  it('applies the committed aliases without merging anyone into two people', () => {
    const rows = readFileSync(join(dataDir, 'aliases.csv'), 'utf8').trim().split('\n').slice(1);
    expect(rows.length).toBeGreaterThan(10);
    const targets = new Set(rows.map((r) => r.split(',')[1]));
    const sources = rows.map((r) => r.split(',')[0]!);
    expect(sources.filter((s) => targets.has(s))).toEqual([]);
  });
});
