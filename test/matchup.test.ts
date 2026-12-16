import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module served to the browser
import { matchupNotes } from '../site/matchup.js';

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
  it('says nothing about the table once the regular season is over', () => {
    expect(tags(matchupNotes(t('A', 1, 26), t('B', 2, 25), { playoffTeams: 6, inSeason: false }))).toEqual([]);
  });
});
