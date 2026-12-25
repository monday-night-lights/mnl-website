import { describe, expect, it } from 'vitest';
import { isStreamNight } from '../site/live.js';

const game = (week: string, date: string, status = 'SCHEDULED') => ({ id: `${week}-${date}`, seasonId: 's', type: 'PLAYOFF', week, date, status, homeTeamId: 'a', awayTeamId: 'b' });
const on = (g: ReturnType<typeof game>, today: string) => isStreamNight(g, [g], today);

describe('isStreamNight', () => {
  it('is only for a Finals game played today', () => {
    expect(on(game('Finals', '2026-12-28'), '2026-12-28')).toBe(true);
    expect(on(game('Finals', '2026-12-28', 'FINAL'), '2026-12-28')).toBe(true);
    expect(on(game('Finals', '2026-12-28'), '2026-12-27')).toBe(false);
    expect(on(game('Semifinals', '2026-12-28'), '2026-12-28')).toBe(false);
  });
  it('stays on for a game still Live just after midnight, not one left Live longer', () => {
    expect(on(game('Finals', '2026-12-31', 'LIVE'), '2027-01-01')).toBe(true);
    expect(on(game('Finals', '2026-12-21', 'LIVE'), '2026-12-28')).toBe(false);
  });
});
