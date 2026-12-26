import { describe, expect, it } from 'vitest';
import { beforePreshow, isStreamNight, leagueNow, stageHtml } from '../site/live.js';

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

describe('stageHtml', () => {
  const score = { home: 2, away: 1 };
  it('claims LIVE only for a Live game', () => {
    expect(stageHtml('SCHEDULED', score, 'Scouts', 'Tigers')).toMatchObject({ state: 'soon', headline: '' });
    expect(stageHtml('LIVE', score, 'Scouts', 'Tigers').headline).toContain('Live now');
    const over = stageHtml('FINAL', score, 'Scouts', 'Tigers');
    expect(over.state).toBe('final');
    expect(over.headline).not.toContain('Live');
  });
});

describe('preshow', () => {
  const g = { date: '2026-12-28', time: '21:00' };
  const at = (iso: string) => leagueNow(new Date(iso));
  it('opens 30 minutes before puck drop, by the league clock', () => {
    expect(at('2026-12-29T01:29:00Z')).toEqual({ date: '2026-12-28', minutes: 20 * 60 + 29 });
    expect(beforePreshow(g, at('2026-12-29T01:29:00Z'))).toBe(true);
    expect(beforePreshow(g, at('2026-12-29T01:30:00Z'))).toBe(false);
  });
  it('is on all day when the game has no time', () => {
    expect(beforePreshow({ date: '2026-12-28' }, at('2026-12-28T13:00:00Z'))).toBe(false);
  });
});
