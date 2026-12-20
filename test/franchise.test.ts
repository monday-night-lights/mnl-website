import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module served to the browser
import { carouselItems, gmYears, seasonName } from '../site/franchise.js';
import { playoffResults, roundOf } from '../src/api/franchise.js';
import type { Game } from '../src/model/types.js';
import type { StandingsRow } from '../src/engine/standings.js';

const rows = (...ids: string[]) => ids.map((teamId) => ({ teamId }) as StandingsRow);
const game = (week: string, home: string, away: string, winner?: string): Game => ({
  id: `${week}-${home}-${away}-${winner}`,
  seasonId: '2024-fall',
  type: 'PLAYOFF',
  week,
  date: '2024-03-01',
  homeTeamId: home,
  awayTeamId: away,
  status: winner ? 'FINAL' : 'SCHEDULED',
  result: winner ? 'REG' : undefined,
  winnerTeamId: winner,
});

describe('playoff finishes', () => {
  it('reads rounds from the week name', () => {
    expect(roundOf('Semis Week 1')).toBe('semi');
    expect(roundOf('Finals Week 2')).toBe('final');
    expect(roundOf('Quarterfinals')).toBe('early');
    expect(roundOf(undefined)).toBe('early');
  });
  it('names the champion, runner-up, semifinal losers and teams that missed', () => {
    const games = [
      game('Semis Week 1', 'a', 'b', 'a'),
      game('Semis Week 2', 'b', 'a', 'a'),
      game('Semis Week 1', 'c', 'd', 'd'),
      game('Semis Week 2', 'd', 'c', 'c'),
      game('Semis Week 3', 'c', 'd', 'd'),
      game('Finals Week 1', 'a', 'd', 'a'),
      game('Finals Week 2', 'd', 'a', 'd'),
      game('Finals Week 3', 'a', 'd', 'a'),
    ];
    const r = playoffResults(rows('a', 'b', 'c', 'd', 'e'), games);
    expect(Object.fromEntries(r.finish)).toEqual({ a: 'Champion', b: 'Lost in semifinals', c: 'Lost in semifinals', d: 'Runner-up', e: 'Missed playoffs' });
  });
  it('marks teams in a series still being played', () => {
    const r = playoffResults(rows('a', 'b', 'c'), [game('Semis Week 1', 'a', 'b')]);
    expect(r.finish.get('a')).toBe('In the playoffs');
    expect(r.finish.get('c')).toBe('Missed playoffs');
  });
  it('uses a recorded championship when the final was never scored', () => {
    const r = playoffResults(rows('a', 'b'), [], 'b');
    expect(r.finish.get('b')).toBe('Champion');
  });
});

describe('franchise page helpers', () => {
  it('shows GM years with Present for current GMs', () => {
    expect(gmYears({ from: 2016, to: null, current: true })).toBe('2016\u2013Present');
    expect(gmYears({ from: 2018, to: 2021, current: false })).toBe('2018\u20132021');
    expect(gmYears({ from: 2019, to: 2019, current: false })).toBe('2019');
  });
  it('names seasons from ids', () => {
    expect(seasonName('2024-fall')).toBe('Fall 2024');
  });
  it('lists the main crest first, then extras newest first', () => {
    const items = carouselItems('x', { x: [{ file: 'old.png', kind: 'jersey', from: '2022-fall' }, { file: 'new.png', kind: 'other', label: 'Team photo', from: '2025-fall' }] });
    expect(items.map((i: { title: string }) => i.title)).toEqual(['Main crest', 'Team photo', 'Jersey crest']);
    expect(items[1].years).toBe('Fall 2025 to now');
  });
});
