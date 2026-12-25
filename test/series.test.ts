import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module served to the browser
import { seriesInfo, roundName } from '../site/matchup.js';

const g = (id: string, week: string, date: string, home: string, away: string, hs?: number, as?: number) => ({
  id, seasonId: 's', type: 'PLAYOFF', week, date, time: '21:00', homeTeamId: home, awayTeamId: away,
  status: hs === undefined ? 'SCHEDULED' : 'FINAL', homeScore: hs, awayScore: as, winnerTeamId: hs === undefined ? undefined : hs! > as! ? home : away,
});
const names = { A: 'Aces', B: 'Bears', C: 'Cats', D: 'Dogs' };

describe('playoff series', () => {
  it('reads the round from the week name', () => {
    expect(roundName('Semifinals: 1 v 4')).toBe('Semifinals');
    expect(roundName('Semifinals Game 2')).toBe('Semifinals');
    expect(roundName(undefined)).toBe('Playoffs');
  });
  it('treats wildcard and finals as a single game', () => {
    const games = [g('1', 'Wildcard', '2027-03-01', 'A', 'B')];
    const s = seriesInfo(games[0], games, names);
    expect(s.bestOf).toBe(1);
    expect(s.status).toBe('Winner takes all');
  });
  it('tracks a best-of-3 semifinal lead', () => {
    const games = [
      g('1', 'Semifinals', '2027-03-08', 'A', 'B', 3, 1),
      g('2', 'Semifinals', '2027-03-15', 'B', 'A'),
      g('3', 'Semifinals', '2027-03-08', 'C', 'D'),
    ];
    const g2 = seriesInfo(games[1], games, names);
    expect(g2.bestOf).toBe(3);
    expect(g2.gameNumber).toBe(2);
    expect(g2.status).toBe('Aces lead 1-0 · Aces can clinch');
    expect(seriesInfo(games[0], games, names).status).toBe('Aces lead 1-0');
  });
  it('shows a tied series and a clinched one', () => {
    const tied = [g('1', 'Semifinals', '2027-03-08', 'A', 'B', 3, 1), g('2', 'Semifinals', '2027-03-15', 'B', 'A', 4, 2), g('3', 'Semifinals', '2027-03-22', 'A', 'B')];
    expect(seriesInfo(tied[2], tied, names).status).toBe('Series tied 1-1 · Winner takes all');
    expect(seriesInfo(tied[2], tied, names).gameNumber).toBe(3);
    const done = [g('1', 'Semifinals', '2027-03-08', 'A', 'B', 3, 1), g('2', 'Semifinals', '2027-03-15', 'B', 'A', 1, 2)];
    expect(seriesInfo(done[1], done, names)).toMatchObject({ over: true, winnerId: 'A', status: 'Aces win the series 2-0' });
  });
  it('marks the finals, not the semifinals, as the streamed round', () => {
    const f = [g('1', 'Finals', '2027-03-29', 'A', 'C')];
    expect(seriesInfo(f[0], f, names).isFinals).toBe(true);
    const sf = [g('2', 'Semifinals', '2027-03-08', 'A', 'B')];
    expect(seriesInfo(sf[0], sf, names).isFinals).toBe(false);
  });
  it('ignores regular season games', () => {
    expect(seriesInfo({ ...g('1', 'Week 1', '2027-01-01', 'A', 'B'), type: 'REGULAR' }, [], names)).toBeNull();
  });
});
