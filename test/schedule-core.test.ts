import { describe, expect, it } from 'vitest';
import { addSkip, createPlan, flipHome, generateRounds, removeSkip, sequence, summarize, swapRounds, swapSlots, teamSchedule, toGames } from '../site/schedule-core.js';

const spring = ['a', 'b', 'c', 'd'];
const fall = ['w', 'g', 't', 'n', 's', 'm', 'x'];

describe('generateRounds', () => {
  it('plays every pair once per rotation, with a bye each week for 7 teams', () => {
    const rounds = generateRounds(fall);
    expect(rounds).toHaveLength(7);
    const seen = new Map<string, number>();
    for (const r of rounds) {
      expect(r).toHaveLength(3);
      const playing = r.flat();
      expect(new Set(playing).size).toBe(6);
      for (const [a, b] of r) seen.set([a, b].sort().join(), (seen.get([a, b].sort().join()) ?? 0) + 1);
    }
    expect(seen.size).toBe(21);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });
  it('has no bye for 4 teams', () => {
    const rounds = generateRounds(spring);
    expect(rounds).toHaveLength(3);
    expect(rounds.every((r) => r.length === 2)).toBe(true);
  });
});

describe('plan', () => {
  it('Fall: 21 weeks, 18 games each, every pair 3 times, 3 byes each', () => {
    const plan = createPlan({ teamIds: fall, rotations: 3, startDate: '2026-08-31' });
    const s = summarize(plan);
    expect(sequence(plan).filter((w) => !w.off)).toHaveLength(21);
    expect(s.pairsEven).toBe(true);
    for (const t of fall) {
      expect(Object.entries(s.pairs[t]!).filter(([o]) => o !== t).every(([, n]) => n === 3)).toBe(true);
      expect(s.byes[t]).toBe(3);
      expect(s.ha[t]!.home + s.ha[t]!.away).toBe(18);
    }
  });
  it('Spring: 12 weeks of 2 games', () => {
    const plan = createPlan({ teamIds: spring, rotations: 4, startDate: '2027-04-05' });
    expect(toGames(plan)).toHaveLength(24);
    expect(plan.slots.map((x) => x.time)).toEqual(['21:00', '22:00']);
  });
  it('swapping slots changes one week only and never breaks the pairings', () => {
    const plan = createPlan({ teamIds: spring, rotations: 4, startDate: '2027-04-05' });
    const before = JSON.stringify(plan.weeks[1]![1]);
    swapSlots(plan, 0, 0, 0, 1);
    expect(JSON.stringify(plan.weeks[1]![1])).toBe(before);
    expect(summarize(plan).pairsEven).toBe(true);
  });
  it('swapping rounds moves that round in every rotation', () => {
    const plan = createPlan({ teamIds: spring, rotations: 3, startDate: '2027-04-05' });
    const matchups = () => sequence(plan).map((w) => w.games!.map((g) => [g.home, g.away].sort().join('')).sort().join('|'));
    const before = matchups();
    swapRounds(plan, 0, 2);
    const after = matchups();
    expect(after.slice(0, 3)).toEqual([before[2], before[1], before[0]]);
    // the same order in every rotation
    expect(after.slice(3, 6)).toEqual(after.slice(0, 3));
    expect(after.slice(6, 9)).toEqual(after.slice(0, 3));
    expect(summarize(plan).pairsEven).toBe(true);
  });
  it('a week off shifts later dates and keeps the number of games', () => {
    const plan = createPlan({ teamIds: spring, rotations: 4, startDate: '2027-04-05' });
    addSkip(plan, 2);
    const seq = sequence(plan);
    expect(seq[2]).toMatchObject({ off: true, date: '2027-04-19' });
    expect(seq[3]).toMatchObject({ week: 3, date: '2027-04-26' });
    expect(toGames(plan)).toHaveLength(24);
    removeSkip(plan, 2);
    expect(sequence(plan)[2]).toMatchObject({ week: 3, date: '2027-04-19' });
  });
  it('flags uneven home/away as a warning, not an error', () => {
    const plan = createPlan({ teamIds: spring, rotations: 4, startDate: '2027-04-05' });
    expect(summarize(plan).issues.some((i) => i.includes('home and away'))).toBe(false);
    for (let c = 0; c < 4; c++) for (const r of [0, 1, 2]) {
      const g = plan.weeks[c]![r]!;
      g.forEach((x, i) => { if (x.away === 'a' ) flipHome(plan, c, r, i); });
    }
    const s = summarize(plan);
    expect(s.balanced).toBe(false);
    expect(s.haOff.a).toBe(12);
  });
  it('team schedule lists byes and weeks off', () => {
    const plan = createPlan({ teamIds: fall, rotations: 3, startDate: '2026-08-31' });
    addSkip(plan, 1);
    const rows = teamSchedule(plan, 'w');
    expect(rows).toHaveLength(22);
    expect(rows.filter((r) => r.bye)).toHaveLength(3);
    expect(rows.filter((r) => r.off)).toHaveLength(1);
  });
});
