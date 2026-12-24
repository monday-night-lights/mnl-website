import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module served to the browser
import { daysBetween, gameStartMs, pickGames, scoreWindowOpen } from '../site/home.js';
// @ts-expect-error plain JavaScript module served to the browser
import { liveLines } from '../site/game.js';
// @ts-expect-error plain JavaScript module served to the browser
import { positionLabel } from '../site/profile.js';

const g = (date: string, status: string, time = '21:00') => ({ date, status, time });

describe('home page games', () => {
  it('picks the next night and the night before it by date', () => {
    const r = pickGames([g('2026-11-30', 'FINAL'), g('2026-12-07', 'FINAL', '22:00'), g('2026-12-07', 'FINAL', '21:00'), g('2026-12-14', 'SCHEDULED', '22:00'), g('2026-12-14', 'LIVE', '21:00'), g('2026-12-21', 'SCHEDULED')], '2026-12-14');
    expect(r.upcoming?.date).toBe('2026-12-14');
    expect(r.upcoming?.games.map((x: { time: string }) => x.time)).toEqual(['21:00', '22:00']);
    expect(r.last?.date).toBe('2026-12-07');
    expect(r.last?.games.map((x: { time: string }) => x.time)).toEqual(['21:00', '22:00']);
  });
  it('shows the last night by date even when no scores are in', () => {
    const r = pickGames([g('2026-12-07', 'FINAL'), g('2026-12-14', 'SCHEDULED'), g('2026-12-21', 'SCHEDULED')], '2026-12-16');
    expect(r.last?.date).toBe('2026-12-14');
    expect(r.upcoming?.date).toBe('2026-12-21');
  });
  it('has no upcoming night once the season is done', () => {
    const r = pickGames([g('2026-12-07', 'FINAL'), g('2026-11-30', 'FINAL')], '2026-12-20');
    expect(r.upcoming).toBeNull();
    expect(r.last?.date).toBe('2026-12-07');
  });
  it('has no last night before the first game', () => {
    const r = pickGames([g('2027-04-05', 'SCHEDULED')], '2027-03-01');
    expect(r.last).toBeNull();
    expect(r.upcoming?.games).toHaveLength(1);
  });
  it('keeps a live game on its own night even when dated before today', () => {
    const r = pickGames([g('2026-12-07', 'FINAL'), g('2026-12-14', 'LIVE'), g('2026-12-21', 'SCHEDULED')], '2026-12-15');
    expect(r.upcoming?.date).toBe('2026-12-14');
    expect(r.last?.date).toBe('2026-12-07');
  });
  it('handles no games', () => {
    expect(pickGames([])).toEqual({ upcoming: null, last: null });
  });
  it('counts days between dates', () => {
    expect(daysBetween('2026-12-14', '2026-12-21')).toBe(7);
    expect(daysBetween('2026-12-21', '2026-12-20')).toBe(-1);
  });
});

describe('live box score', () => {
  const lineups = [
    { teamId: 'a', playerId: 'a1', role: 'SKATER', displayName: 'A1', isSub: false },
    { teamId: 'a', playerId: 'ag', role: 'GOALIE', displayName: 'AG', isSub: false },
    { teamId: 'b', playerId: 'b1', role: 'SKATER', displayName: 'B1', isSub: false },
    { teamId: 'b', playerId: 'bg', role: 'GOALIE', displayName: 'BG', isSub: false },
  ];
  it('credits goals, assists and penalties and charges the other goalie', () => {
    const lines = liveLines(lineups, [
      { type: 'GOAL', teamId: 'a', scorerId: 'a1', assistId: 'ag' },
      { type: 'GOAL', teamId: 'a', scorerId: 'a1', emptyNet: true },
      { type: 'PENALTY', teamId: 'b', penalizedId: 'b1', minutes: 2 },
    ]);
    const by = (id: string) => lines.find((l: { playerId: string }) => l.playerId === id);
    expect(by('a1')).toMatchObject({ goals: 2 });
    expect(by('ag')).toMatchObject({ assists: 1, ga: 0 });
    expect(by('bg')).toMatchObject({ ga: 1, enga: 1 });
    expect(by('b1')).toMatchObject({ pim: 2 });
  });
});

describe('preferred position display', () => {
  it('rolls positions up for display', () => {
    expect(positionLabel(['LW', 'RW'])).toBe('W');
    expect(positionLabel(['LW', 'C', 'RW'])).toBe('F');
    expect(positionLabel(['LD', 'RD'])).toBe('D');
    expect(positionLabel(['LW', 'C', 'RW', 'LD', 'RD'])).toBe('Any');
    expect(positionLabel(['LW', 'C', 'RW', 'LD', 'RD', 'G'])).toBe('Any, G');
    expect(positionLabel(['C', 'RD'])).toBe('C, RD');
    expect(positionLabel(['G'])).toBe('G');
    expect(positionLabel(['LW', 'RD', 'RW', 'LD'])).toBe('W, D');
  });
});

describe('keep score window', () => {
  // 9:00 PM Eastern on Dec 14 (EST, UTC-5) is 02:00 UTC the next day; in July (EDT, UTC-4) it is 01:00 UTC.
  it('reads the game time on the league clock', () => {
    expect(gameStartMs('2026-12-14', '21:00')).toBe(Date.UTC(2026, 11, 15, 2, 0));
    expect(gameStartMs('2026-07-13', '21:00')).toBe(Date.UTC(2026, 6, 14, 1, 0));
  });
  it('is open from 15 minutes before to 15 minutes after the start', () => {
    const game = { date: '2026-12-14', time: '21:00', status: 'SCHEDULED' };
    const start = Date.UTC(2026, 11, 15, 2, 0);
    expect(scoreWindowOpen(game, start - 16 * 60000)).toBe(false);
    expect(scoreWindowOpen(game, start - 15 * 60000)).toBe(true);
    expect(scoreWindowOpen({ ...game, status: 'LIVE' }, start + 15 * 60000)).toBe(true);
    expect(scoreWindowOpen(game, start + 16 * 60000)).toBe(false);
    expect(scoreWindowOpen({ ...game, status: 'FINAL' }, start)).toBe(false);
  });
});
