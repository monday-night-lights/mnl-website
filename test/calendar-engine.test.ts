import { describe, expect, it } from 'vitest';
import { buildCalendar, fold, teamOnDate, zonedToUtc } from '../src/engine/calendar.js';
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
    expect(out).toContain('LOCATION:Olympic\\, Rink 1');
    expect(out).toContain('SUMMARY:MNL: B at A');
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
