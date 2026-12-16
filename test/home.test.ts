import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module served to the browser
import { pickSlate } from '../site/home.js';

const g = (date: string, status: string, time = '21:00') => ({ date, status, time });

describe('home page slate', () => {
  it('features every game on the next date with unplayed games', () => {
    const s = pickSlate([g('2026-12-07', 'FINAL'), g('2026-12-14', 'SCHEDULED', '22:00'), g('2026-12-14', 'SCHEDULED', '21:00'), g('2026-12-14', 'SCHEDULED', '21:15'), g('2026-12-21', 'SCHEDULED')]);
    expect(s.mode).toBe('upcoming');
    expect(s.date).toBe('2026-12-14');
    expect(s.games.map((x: { time: string }) => x.time)).toEqual(['21:00', '21:15', '22:00']);
  });
  it('falls back to the latest night played', () => {
    const s = pickSlate([g('2026-12-07', 'FINAL'), g('2026-11-30', 'FINAL'), g('2026-12-07', 'FINAL', '22:00')]);
    expect(s.mode).toBe('results');
    expect(s.games).toHaveLength(2);
  });
  it('handles no games', () => {
    expect(pickSlate([]).mode).toBe('none');
  });
});
