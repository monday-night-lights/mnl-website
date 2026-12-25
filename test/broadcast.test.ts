import { describe, expect, it } from 'vitest';
import type { Game, Play, StatLine } from '../src/model/types.js';
import { featuredGame, leagueDate, runningTotal, seriesWins, teamRecord } from '../src/api/broadcast.js';

const game = (id: string, date: string, status: Game['status'], more: Partial<Game> = {}): Game => ({
  id,
  seasonId: '2026-fall',
  type: 'REGULAR',
  date,
  homeTeamId: 'tigers',
  awayTeamId: 'scouts',
  status,
  ...more,
});

describe('featuredGame', () => {
  const today = '2026-12-21';
  it('prefers the live game, then a finished one, then an upcoming one', () => {
    const live = game('live', today, 'LIVE');
    const done = game('done', today, 'FINAL');
    const next = game('next', today, 'SCHEDULED');
    expect(featuredGame([next, done, live], today)?.id).toBe('live');
    expect(featuredGame([next, done], today)?.id).toBe('done');
    expect(featuredGame([next], today)?.id).toBe('next');
    expect(featuredGame([game('other', '2026-12-28', 'SCHEDULED')], today)).toBeUndefined();
  });
  it('keeps a game that ran past midnight and ignores one left live earlier', () => {
    expect(featuredGame([game('late', '2026-12-20', 'LIVE')], today)?.id).toBe('late');
    expect(featuredGame([game('stale', '2026-12-07', 'LIVE')], today)).toBeUndefined();
  });
  it('dates a late game by the league clock, not UTC', () => {
    expect(leagueDate(new Date('2026-12-22T03:00:00Z'))).toBe('2026-12-21');
  });
});

describe('seriesWins', () => {
  it('counts finished playoff games between the two teams, either way round', () => {
    const g3 = game('g3', '2026-12-21', 'LIVE', { type: 'PLAYOFF' });
    const games = [
      game('g1', '2026-12-07', 'FINAL', { type: 'PLAYOFF', winnerTeamId: 'tigers' }),
      game('g2', '2026-12-14', 'FINAL', { type: 'PLAYOFF', homeTeamId: 'scouts', awayTeamId: 'tigers', winnerTeamId: 'tigers' }),
      game('regular', '2026-10-05', 'FINAL', { winnerTeamId: 'scouts' }),
      game('semi', '2026-11-30', 'FINAL', { type: 'PLAYOFF', awayTeamId: 'whalers', winnerTeamId: 'tigers' }),
      g3,
    ];
    expect(seriesWins(g3, games)).toEqual({ home: 2, away: 0 });
    expect(seriesWins(game('r', '2026-10-05', 'LIVE'), games)).toBeNull();
  });
});

describe('runningTotal', () => {
  const line = (playerId: string, isSub: boolean, goals: number, assists: number, assists2: number) => ({ playerId, isSub, goals, assists, assists2 }) as StatLine;
  const goal = (scorerId: string, assistId?: string, assist2Id?: string) => ({ type: 'GOAL', scorerId, assistId, assist2Id }) as Play;
  it('adds tonight to earlier games, counting both assists and keeping sub stats apart', () => {
    const earlier = [line('ann', false, 2, 1, 1), line('ann', true, 5, 5, 0), line('bo', false, 1, 0, 0)];
    const plays = [goal('ann', 'bo'), goal('bo', 'cy', 'ann')];
    expect(runningTotal('goals', 'ann', false, earlier, plays)).toBe(3);
    expect(runningTotal('assists', 'ann', false, earlier, plays)).toBe(3);
  });
});

describe('teamRecord', () => {
  it('counts wins, regulation losses and overtime or shootout losses in regular games', () => {
    const final = (id: string, winnerTeamId: string, result: Game['result']) => game(id, '2026-10-05', 'FINAL', { winnerTeamId, result });
    const games = [final('a', 'tigers', 'REG'), final('b', 'scouts', 'REG'), final('c', 'scouts', 'SO'), { ...final('d', 'tigers', 'REG'), type: 'PLAYOFF' as const }];
    expect(teamRecord('tigers', games)).toBe('1-1-1');
    expect(teamRecord('scouts', games)).toBe('2-1-0');
  });
});
