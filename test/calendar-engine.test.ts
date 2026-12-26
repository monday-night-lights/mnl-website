import { describe, expect, it } from 'vitest';
import { buildCalendar, fold, location, scoreTitle, teamOnDate, zonedToUtc } from '../src/engine/calendar.js';
import type { Game, RosterStint } from '../src/model/types.js';

describe('calendar engine', () => {
  it('converts league time to UTC across daylight saving', () => {
    expect(zonedToUtc('2027-01-04', '21:00').toISOString()).toBe('2027-01-05T02:00:00.000Z');
    expect(zonedToUtc('2027-04-05', '21:00').toISOString()).toBe('2027-04-06T01:00:00.000Z');
  });

  it('folds long lines at 75 bytes', () => {
    for (const l of fold('X:' + 'é'.repeat(100)).split('\r\n')) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75);
  });

  it('writes events with escaped text and a stable id', () => {
    const g = { id: 'g1', date: '2027-04-05', time: '21:00', rink: 'Olympic, Rink 1', homeTeamId: 'a', awayTeamId: 'b', type: 'REGULAR' } as Game;
    const out = buildCalendar([g], { name: 'T', teamName: (i) => i.toUpperCase(), now: new Date('2027-01-01T00:00:00Z') });
    expect(out).toContain('UID:g1@mnlhl.com');
    expect(out).toContain('DTSTART:20270406T010000Z');
    expect(out).toContain('LOCATION:Hazel Park Ice Arena\\, Olympic\\, Rink 1 Ice');
    expect(out).toContain('SUMMARY:MNL: B at A');
  });

  it('names the arena, then the ice, in the location', () => {
    expect(location('Olympic')).toBe('Hazel Park Ice Arena, Olympic Ice');
    expect(location('NHL')).toBe('Hazel Park Ice Arena, NHL Ice');
    expect(location('NHL Ice')).toBe('Hazel Park Ice Arena, NHL Ice');
    expect(location(undefined)).toBe('Hazel Park Ice Arena');
  });

  it('puts the score in the title once a game is final, winner first', () => {
    const base = { id: 'g', date: '2027-04-05', time: '21:00', homeTeamId: 'ns', awayTeamId: 'nq', type: 'REGULAR', status: 'FINAL' } as Game;
    expect(scoreTitle({ ...base, homeScore: 4, awayScore: 5, winnerTeamId: 'nq', result: 'REG' }, 'North Stars', 'Nordiques')).toBe('Nordiques 5, North Stars 4');
    expect(scoreTitle({ ...base, homeScore: 3, awayScore: 2, winnerTeamId: 'ns', result: 'OT' }, 'North Stars', 'Nordiques')).toBe('North Stars 3, Nordiques 2 (OT)');
    const out = buildCalendar([{ ...base, homeScore: 4, awayScore: 5, winnerTeamId: 'nq', result: 'REG' }], { name: 'T', teamName: (i) => ({ ns: 'North Stars', nq: 'Nordiques' }[i] ?? i) });
    expect(out).toContain('SUMMARY:Nordiques 5\\, North Stars 4');
    const open = buildCalendar([{ ...base, status: 'SCHEDULED' }], { name: 'T', teamName: (i) => i });
    expect(open).toContain('SUMMARY:MNL: nq at ns');
  });

  it('does not say Week twice', () => {
    const g = { id: 'g1', date: '2027-04-05', time: '21:00', homeTeamId: 'a', awayTeamId: 'b', type: 'REGULAR', week: 'Week 3' } as Game;
    const out = buildCalendar([g], { name: 'T', teamName: (i) => i });
    expect(out).toContain('Week 3');
    expect(out).not.toContain('Week Week');
  });

  it('adds a reminder only when asked', () => {
    const g = { id: 'g1', date: '2027-04-05', time: '21:00', homeTeamId: 'a', awayTeamId: 'b', type: 'REGULAR' } as Game;
    const base = { name: 'T', teamName: (i: string) => i };
    expect(buildCalendar([g], base)).not.toContain('VALARM');
    expect(buildCalendar([g], { ...base, alertMinutes: 60 })).toContain('TRIGGER:-PT60M');
  });

  it('follows a trade by date', () => {
    const stints = [
      { teamId: 'a', startDate: '2027-01-01', endDate: '2027-02-01' },
      { teamId: 'b', startDate: '2027-02-02', endDate: null },
    ] as RosterStint[];
    expect(teamOnDate(stints, '2027-01-15')).toBe('a');
    expect(teamOnDate(stints, '2027-03-01')).toBe('b');
    expect(teamOnDate(stints, '2026-12-01')).toBeUndefined();
  });
});
