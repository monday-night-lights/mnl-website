import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module served to the browser
import { matchupNotes, lastMeeting } from '../site/matchup.js';

const t = (name: string, rank: number, points: number, streak = 0) => ({ name, rank, points, streak });
const tags = (notes: Array<{ tag: string }>) => notes.map((n) => n.tag);

describe('matchup notes', () => {
  it('flags first place against second place', () => {
    expect(tags(matchupNotes(t('A', 1, 26), t('B', 2, 24), { playoffTeams: 6 }))).toContain('Top of the table');
  });
  it('flags the teams either side of the playoff cut', () => {
    expect(tags(matchupNotes(t('A', 7, 8), t('B', 6, 9), { playoffTeams: 6 }))).toContain('Playoff line');
    expect(tags(matchupNotes(t('A', 5, 9), t('B', 6, 9), { playoffTeams: 6 }))).not.toContain('Playoff line');
  });
  it('flags matching streaks in the same or different directions', () => {
    const win = matchupNotes(t('A', 2, 20, 3), t('B', 3, 18, 2), { playoffTeams: 6 });
    expect(win.find((n: { tag: string }) => n.tag === 'Streaks')?.text).toContain('winning streaks');
    const slump = matchupNotes(t('A', 5, 10, -2), t('B', 6, 9, -5), { playoffTeams: 6 });
    expect(slump.find((n: { tag: string }) => n.tag === 'Streaks')?.text).toContain('slump');
    const mixed = matchupNotes(t('A', 2, 20, 3), t('B', 6, 9, -2), { playoffTeams: 6 });
    expect(mixed.find((n: { tag: string }) => n.tag === 'Streaks')?.text).toContain('A have won 3 straight');
  });
  it('flags a big streak for one team, but not a small one', () => {
    expect(tags(matchupNotes(t('A', 1, 30, 5), t('B', 4, 15, 1), { playoffTeams: 6 }))).toContain('Streak');
    expect(tags(matchupNotes(t('A', 1, 30, 3), t('B', 4, 15, 1), { playoffTeams: 6 }))).not.toContain('Streak');
  });
  it('flags a win that would move a team up the standings', () => {
    const note = (hi: number, lo: number) => matchupNotes(t('A', 3, hi), t('B', 4, lo), { playoffTeams: 6 }).find((n: { tag: string }) => n.tag === 'Move up')?.text;
    expect(note(20, 20)).toContain('A win moves them ahead');
    expect(note(20, 19)).toContain('Any win');
    expect(note(20, 18)).toContain('win in regulation moves them ahead');
    expect(note(20, 17)).toContain('pulls them level');
    expect(note(20, 16)).toBeUndefined();
  });
  it('calls out an overtime, high-scoring or lopsided last meeting', () => {
    const w = (meeting: { winner: string; loser: string; ws: number; ls: number; result: string }) => matchupNotes({ id: 'a', ...t('A', 3, 20) }, { id: 'b', ...t('B', 4, 5) }, { playoffTeams: 6, meeting }).find((n: { tag: string }) => n.tag === 'Last meeting')?.text;
    expect(w({ winner: 'a', loser: 'b', ws: 4, ls: 3, result: 'OT' })).toContain('A beat B 4-3 in overtime');
    expect(w({ winner: 'b', loser: 'a', ws: 3, ls: 2, result: 'SO' })).toContain('B beat A 3-2 in a shootout');
    expect(w({ winner: 'a', loser: 'b', ws: 6, ls: 1, result: 'REG' })).toContain('A beat B 6-1 by 5');
    expect(w({ winner: 'a', loser: 'b', ws: 6, ls: 5, result: 'REG' })).toContain('an 11-goal game');
    expect(w({ winner: 'a', loser: 'b', ws: 3, ls: 2, result: 'REG' })).toBeUndefined();
  });
  it('finds the most recent meeting of two teams', () => {
    const g = (date: string, h: string, a: string, hs: number, as: number, result = 'REG') => ({ date, status: 'FINAL', homeTeamId: h, awayTeamId: a, homeScore: hs, awayScore: as, result });
    const games = [g('2026-11-02', 'x', 'y', 1, 2), g('2026-11-09', 'z', 'x', 5, 0), g('2026-11-16', 'y', 'x', 3, 2, 'OT')];
    expect(lastMeeting(games, 'x', 'y', '2026-12-01')).toEqual({ date: '2026-11-16', winner: 'y', loser: 'x', ws: 3, ls: 2, result: 'OT' });
    expect(lastMeeting(games, 'x', 'y', '2026-11-16')?.winner).toBe('y');
    expect(lastMeeting(games, 'x', 'y', '2026-11-01')).toBeNull();
  });
  it('says nothing about the table once the regular season is over', () => {
    expect(tags(matchupNotes(t('A', 1, 26), t('B', 2, 25), { playoffTeams: 6, inSeason: false }))).toEqual([]);
  });
});

// @ts-expect-error plain JavaScript module served to the browser
import { extraLogos, logoFile, seasonOrder, SEASON_COLORS, TEAM_COLORS, setTeamStyles, setCurrentSeason, teamColors, logoSrc, primaryFile } from '../site/teams.js';
import { existsSync } from 'node:fs';
import { teamStyleSeed } from '../src/import/team-styles-seed.js';

describe('team logos', () => {
  const extras = {
    whalers: [
      { file: 'w-jersey-2024.png', kind: 'jersey', from: '2024-fall' },
      { file: 'w-jersey-2026.png', kind: 'jersey', from: '2026-spring' },
      { file: 'w-alt-2024.png', kind: 'alternate', from: '2024-fall', to: '2025-fall' },
    ],
  };
  it('orders spring before fall of the same year', () => {
    expect(seasonOrder('2025-spring')).toBeLessThan(seasonOrder('2025-fall'));
  });
  it('always uses the primary logo unless a kind is asked for', () => {
    expect(logoFile('whalers', '2026-fall', 'primary', extras)).toBe('whalers.png');
    expect(logoFile('whalers', '', 'jersey', extras)).toBe('whalers.png');
  });
  it('with no season, uses a main logo only if it covers the current season', () => {
    const cur = { whalers: [{ file: 'w-now.png', kind: 'jersey', from: '2024-fall' }, { file: 'w-old.png', kind: 'jersey', from: '2022-fall', to: '2024-spring' }] };
    expect(logoFile('whalers', '', 'primary', cur)).toBe('whalers.png'); // no current season known
    setCurrentSeason('2026-fall');
    expect(logoFile('whalers', '', 'primary', cur)).toBe('w-now.png');
    expect(logoFile('whalers', '', 'primary', { whalers: [cur.whalers[1]] })).toBe('whalers.png');
    expect(logoFile('whalers', '', 'primary', { whalers: [{ file: 'w-25.png', kind: 'jersey', from: '2025-fall', to: '2025-fall' }] })).toBe('whalers.png');
    expect(logoFile('whalers', '2026-fall', 'primary', cur)).toBe('whalers.png');
    setCurrentSeason('');
  });
  it('uses the newest extra of a kind that applies to the season, else the primary', () => {
    expect(logoFile('whalers', '2023-fall', 'jersey', extras)).toBe('whalers.png');
    expect(logoFile('whalers', '2025-fall', 'jersey', extras)).toBe('w-jersey-2024.png');
    expect(logoFile('whalers', '2026-fall', 'jersey', extras)).toBe('w-jersey-2026.png');
    expect(logoFile('tigers', '2026-fall', 'jersey', extras)).toBe('tigers.png');
  });
  it('keeps each kind separate and honours an end season', () => {
    expect(logoFile('whalers', '2025-fall', 'alternate', extras)).toBe('w-alt-2024.png');
    expect(logoFile('whalers', '2026-fall', 'alternate', extras)).toBe('whalers.png');
    expect(extraLogos('whalers', '2025-fall', undefined, extras).map((l: { file: string }) => l.file).sort()).toEqual(['w-alt-2024.png', 'w-jersey-2024.png']);
  });
});


describe('team styles from the database', () => {
  it('turns entries into seasonal logos, seasonal colors and all-time overrides', () => {
    setTeamStyles([
      { id: 'a', teamId: 'whalers', kind: 'jersey', from: '2024-fall', logo: 'team-logos/a-x.png' },
      { id: 'b', teamId: 'whalers', kind: 'colors', from: '2026-fall', to: '2026-fall', primary: '#111111', alternate: '#222222' },
      { id: 'c', teamId: 'tigers', kind: 'colors', primary: '#abcdef' },
      { id: 'd', teamId: 'tigers', kind: 'primary', logo: 'team-logos/t-x.png' },
    ]);
    expect(logoFile('whalers', '2025-fall', 'jersey')).toBe('team-logos/a-x.png');
    expect(logoSrc('team-logos/a-x.png')).toBe('team-logos/a-x.png');
    expect(logoSrc('whalers.png')).toBe('img/teams/whalers.png');
    expect(teamColors('whalers', '2026-fall').primary).toBe('#111111');
    expect(teamColors('whalers', '2025-fall').primary).toBe(TEAM_COLORS.whalers.primary);
    expect(teamColors('tigers').primary).toBe('#abcdef');
    expect(primaryFile('tigers')).toBe('team-logos/t-x.png');
    setTeamStyles([]);
    expect(SEASON_COLORS.whalers).toBeUndefined();
    expect(primaryFile('tigers')).toBe('tigers.png');
  });
  it('the seed only points at logo files that exist', () => {
    const seed = teamStyleSeed();
    expect(seed.length).toBeGreaterThan(20);
    for (const s of seed.filter((x) => x.logo)) expect(existsSync(`site/img/teams/${s.logo}`), s.logo).toBe(true);
  });
});
