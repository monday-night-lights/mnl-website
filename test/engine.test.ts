import { describe, expect, it } from 'vitest';
import { DEFAULT_POINTS, type Game, type Lineup, type PlayEvent, type PlayFields, type RosterStint, type Season, type StatLine } from '../src/model/types.js';
import { applyEvents, possibleDuplicateGoals, score } from '../src/engine/plays.js';
import { finalizeGame } from '../src/engine/statlines.js';
import { applyTrade, isSubFor } from '../src/engine/roster.js';
import { aggregatePlayerStats } from '../src/engine/player-stats.js';
import { computeStandings } from '../src/engine/standings.js';

const season: Season = {
  id: '2027-spring',
  name: 'Spring 2027',
  type: 'SPRING',
  year: 2027,
  gamesPerTeam: 10,
  playoffTeams: 2,
  points: DEFAULT_POINTS,
};

const game = (id: string, date: string, home: string, away: string): Game => ({
  id,
  seasonId: season.id,
  type: 'REGULAR',
  date,
  homeTeamId: home,
  awayTeamId: away,
  status: 'LIVE',
});

let seq = 0;
const add = (gameId: string, play: PlayFields, by = 'scorer-a'): PlayEvent => {
  seq++;
  const id = String(seq).padStart(6, '0');
  return { kind: 'ADD', eventId: id, gameId, playId: `p${id}`, play, enteredBy: by, enteredAt: `2027-04-05T21:${String(seq % 60).padStart(2, '0')}:00Z` };
};
const goal = (teamId: string, scorerId: string, assistId?: string, assist2Id?: string, emptyNet = false): PlayFields => {
  const p: PlayFields = { type: 'GOAL', teamId, scorerId, emptyNet };
  if (assistId) p.assistId = assistId;
  if (assist2Id) p.assist2Id = assist2Id;
  return p;
};

const lineup = (gameId: string, teamId: string, players: string[], goalie: string, subs: string[] = []): Lineup[] => [
  ...players.map((playerId) => ({ gameId, teamId, playerId, role: 'SKATER' as const, isSub: subs.includes(playerId) })),
  { gameId, teamId, playerId: goalie, role: 'GOALIE' as const, isSub: subs.includes(goalie) },
];

describe('play log', () => {
  it('applies edits and deletes from any scorekeeper, in event order', () => {
    const g = 'g1';
    const e1 = add(g, goal('red', 'ann', 'bob'));
    const e2 = add(g, goal('blue', 'cal'), 'scorer-b');
    const e3: PlayEvent = { kind: 'EDIT', eventId: '999998', gameId: g, playId: e1.playId, play: goal('red', 'ann', 'bob', 'dee'), enteredBy: 'scorer-b', enteredAt: 'x' };
    const e4: PlayEvent = { kind: 'DELETE', eventId: '999999', gameId: g, playId: e2.playId, enteredBy: 'scorer-a', enteredAt: 'y' };
    // delivered out of order and with a duplicate
    const plays = applyEvents([e4, e1, e3, e2, e1]);
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatchObject({ scorerId: 'ann', assistId: 'bob', assist2Id: 'dee', enteredBy: 'scorer-a', updatedBy: 'scorer-b' });
  });

  it('spots a goal entered twice', () => {
    const plays = applyEvents([add('g', goal('red', 'ann', 'bob')), add('g', goal('red', 'ann', 'bob'), 'scorer-b')]);
    expect(possibleDuplicateGoals(plays)).toHaveLength(1);
  });
});

describe('finalizeGame', () => {
  const g = game('g2', '2027-04-05', 'red', 'blue');
  const lu = [...lineup(g.id, 'red', ['ann', 'bob', 'dee'], 'gus'), ...lineup(g.id, 'blue', ['cal', 'eve', 'sub1'], 'hal', ['sub1'])];

  it('computes lines, goalie W/L, GA without empty-net goals, and shutouts', () => {
    const plays = applyEvents([
      add(g.id, goal('red', 'ann', 'bob', 'dee')),
      add(g.id, goal('red', 'bob', 'ann')),
      add(g.id, goal('red', 'dee', undefined, undefined, true)),
      add(g.id, { type: 'PENALTY', teamId: 'blue', penalizedId: 'sub1', minutes: 2 }),
    ]);
    expect(score(g, plays)).toEqual({ home: 3, away: 0 });
    const { game: done, statLines } = finalizeGame(g, lu, plays, { result: 'REG' });
    expect(done).toMatchObject({ status: 'FINAL', result: 'REG', winnerTeamId: 'red' });
    const line = (p: string) => statLines.find((l) => l.playerId === p)!;
    expect(line('ann')).toMatchObject({ goals: 1, assists: 1, assists2: 0, gp: true });
    expect(line('bob')).toMatchObject({ goals: 1, assists: 1 });
    expect(line('dee')).toMatchObject({ goals: 1, assists: 0, assists2: 1 });
    expect(line('sub1')).toMatchObject({ isSub: true, pim: 2 });
    expect(line('gus')).toMatchObject({ w: 1, l: 0, ga: 0, so: 1 });
    expect(line('hal')).toMatchObject({ w: 0, l: 1, ga: 2, enga: 1, so: 0 });

    const stats = aggregatePlayerStats(statLines);
    const dee = stats.find((s) => s.playerId === 'dee')!;
    expect(dee.rostered).toMatchObject({ gp: 1, goals: 1, assists: 1, points: 2 });
    const sub1 = stats.find((s) => s.playerId === 'sub1')!;
    expect(sub1.rostered.gp).toBe(0);
    expect(sub1.sub).toMatchObject({ gp: 1, pim: 2 });
    const hal = stats.find((s) => s.playerId === 'hal')!;
    expect(hal.rostered).toMatchObject({ gs: 1, l: 1, ga: 2, gaa: 2 });
  });

  it('needs a tie and a winner for a shootout', () => {
    const plays = applyEvents([add(g.id, goal('red', 'ann')), add(g.id, goal('blue', 'cal'))]);
    expect(() => finalizeGame(g, lu, plays, { result: 'SO' })).toThrow(/winning team/);
    expect(() => finalizeGame(g, lu, plays, { result: 'REG' })).toThrow(/tied/);
    const { game: done } = finalizeGame(g, lu, plays, { result: 'SO', winnerTeamId: 'blue' });
    expect(done.winnerTeamId).toBe('blue');
  });

  it('needs exactly one goalie per team', () => {
    const noGoalie = lu.filter((l) => l.playerId !== 'hal');
    expect(() => finalizeGame(g, noGoalie, [], { result: 'FORFEIT', winnerTeamId: 'red' })).toThrow(/goalie/);
  });
});

describe('rosters, subs and trades', () => {
  const stints: RosterStint[] = [
    { id: 's1', seasonId: season.id, teamId: 'red', playerId: 'ann', position: 'SKATER', startDate: '2027-04-01', endDate: null },
  ];

  it('marks a player as a sub on a team they are not rostered on', () => {
    expect(isSubFor(stints, 'ann', 'red', '2027-04-05')).toBe(false);
    expect(isSubFor(stints, 'ann', 'blue', '2027-04-05')).toBe(true);
    expect(isSubFor(stints, 'zed', 'red', '2027-04-05')).toBe(true);
  });

  it('keeps stats with the team the player was on that night after a trade', () => {
    const traded = applyTrade(stints, { playerId: 'ann', toTeamId: 'blue', date: '2027-05-03', newStintId: 's2' });
    expect(traded).toHaveLength(2);
    expect(traded[0]!.endDate).toBe('2027-05-02');
    expect(isSubFor(traded, 'ann', 'red', '2027-04-26')).toBe(false);
    expect(isSubFor(traded, 'ann', 'blue', '2027-05-03')).toBe(false);
    expect(isSubFor(traded, 'ann', 'red', '2027-05-10')).toBe(true);

    const before = game('g3', '2027-04-26', 'red', 'blue');
    const after = game('g4', '2027-05-10', 'blue', 'red');
    const lines = [
      ...finalizeGame(before, [...lineup(before.id, 'red', ['ann'], 'gr'), ...lineup(before.id, 'blue', [], 'gb')],
        applyEvents([add(before.id, goal('red', 'ann'))]), { result: 'REG' }).statLines,
      ...finalizeGame(after, [...lineup(after.id, 'blue', ['ann'], 'gb'), ...lineup(after.id, 'red', [], 'gr')],
        applyEvents([add(after.id, goal('blue', 'ann')), add(after.id, goal('blue', 'ann'))]), { result: 'REG' }).statLines,
    ];
    const perTeam = aggregatePlayerStats(lines, { groupBy: 'player-team' }).filter((s) => s.playerId === 'ann');
    expect(perTeam.map((s) => [s.teamId, s.rostered.goals])).toEqual([['red', 1], ['blue', 2]]);
    const total = aggregatePlayerStats(lines).find((s) => s.playerId === 'ann')!;
    expect(total.rostered).toMatchObject({ gp: 2, goals: 3 });
  });
});

describe('standings', () => {
  it('scores 3/2/1/0, counts sub goals for their team, and tracks streaks', () => {
    const teams = ['red', 'blue', 'green'];
    const games: Game[] = [];
    const lines: StatLine[] = [];
    const play = (id: string, date: string, home: string, away: string, goals: [string, string][], result: 'REG' | 'OT' | 'SO', so?: string) => {
      const g = game(id, date, home, away);
      const lu = [...lineup(id, home, [`${home}1`], `${home}G`), ...lineup(id, away, [`${away}1`, 'ringer'], `${away}G`, ['ringer'])];
      const done = finalizeGame(g, lu, applyEvents(goals.map(([t, p]) => add(id, goal(t, p)))), so ? { result, winnerTeamId: so } : { result });
      games.push(done.game);
      lines.push(...done.statLines);
    };
    play('a', '2027-04-05', 'red', 'blue', [['red', 'red1'], ['red', 'red1'], ['blue', 'ringer']], 'REG');
    play('b', '2027-04-12', 'blue', 'green', [['blue', 'blue1'], ['green', 'green1']], 'SO', 'green');
    play('c', '2027-04-19', 'green', 'red', [['green', 'green1'], ['red', 'red1'], ['red', 'ringer']], 'OT');

    const rows = computeStandings(season, teams, games, lines);
    const r = (t: string) => rows.find((x) => x.teamId === t)!;
    expect(r('red')).toMatchObject({ gp: 2, w: 1, otw: 1, points: 5, gf: 4, ga: 2, streak: 2 });
    expect(r('green')).toMatchObject({ gp: 2, otw: 1, otl: 1, points: 3, gf: 2, ga: 3, streak: -1 });
    expect(r('blue')).toMatchObject({ gp: 2, l: 1, otl: 1, points: 1, gf: 2, ga: 3, streak: -2 });
    expect(r('red').pointsPct).toBeCloseTo(5 / 6);
    expect(rows.map((x) => x.teamId)).toEqual(['red', 'green', 'blue']);
    expect(r('red')).toMatchObject({ gamesRemaining: 8, maxPoints: 29, playoffStatus: 'In the Hunt' });
  });
});

describe('standings tiebreakers', () => {
  const build = (results: Array<[string, string, string, string]>) => {
    const games: Game[] = [];
    const lines: StatLine[] = [];
    results.forEach(([home, away, scorer, result], i) => {
      const id = `t${i}`;
      const g = game(id, `2027-04-${String(5 + i * 7).padStart(2, '0')}`, home, away);
      const lu = [...lineup(id, home, [`${home}1`], `${home}G`), ...lineup(id, away, [`${away}1`], `${away}G`)];
      const plays = applyEvents([add(id, goal(scorer, `${scorer}1`))]);
      const done = finalizeGame(g, lu, plays, { result: result as 'REG' | 'OT' });
      games.push(done.game);
      lines.push(...done.statLines);
    });
    return { games, lines };
  };

  it('uses head to head, then restarts for whoever is still tied', () => {
    // a beats b, b beats c, a beats c in OT: points a 5, b 3, c 1, no ties
    const { games, lines } = build([['a', 'b', 'a', 'REG'], ['b', 'c', 'b', 'REG'], ['a', 'c', 'a', 'OT']]);
    expect(computeStandings(season, ['a', 'b', 'c'], games, lines).map((r) => r.teamId)).toEqual(['a', 'b', 'c']);
  });

  it('falls through every rule to draft position in a circular three-way tie', () => {
    const { games, lines } = build([['a', 'b', 'a', 'REG'], ['b', 'c', 'b', 'REG'], ['c', 'a', 'c', 'REG']]);
    const rows = (draftPosition: Record<string, number>) =>
      computeStandings(season, ['a', 'b', 'c'], games, lines, { draftPosition }).map((r) => r.teamId);
    expect(rows({ c: 1, a: 2, b: 3 })).toEqual(['c', 'a', 'b']);
    expect(rows({ b: 1, c: 2, a: 3 })).toEqual(['b', 'c', 'a']);
  });

  it('breaks a two-team tie on head to head before anything else', () => {
    // a and b both finish on 3 points, but b beat a, so b ranks first even though a leads on goal difference
    const { games, lines } = build([['a', 'b', 'b', 'REG'], ['a', 'c', 'a', 'REG'], ['a', 'c', 'a', 'REG'], ['c', 'b', 'b', 'REG']]);
    const rows = computeStandings(season, ['a', 'b', 'c'], games, lines);
    expect(rows.map((r) => [r.teamId, r.points])).toEqual([['b', 6], ['a', 6], ['c', 0]]);
  });
});

describe('playoff picture with tiebreakers', () => {
  it('eliminates a team that can at best tie and has lost the head to head, and sets a magic number', () => {
    const tiny: Season = { ...season, gamesPerTeam: 2, playoffTeams: 1 };
    const g = game('h1', '2027-04-05', 'a', 'b');
    const lu = [...lineup('h1', 'a', ['a1'], 'aG'), ...lineup('h1', 'b', ['b1'], 'bG')];
    const done = finalizeGame(g, lu, applyEvents([add('h1', goal('a', 'a1'))]), { result: 'REG' });
    const later = [game('s1', '2027-04-12', 'a', 'c'), game('s2', '2027-04-19', 'b', 'c')].map((x) => ({ ...x, status: 'SCHEDULED' as const }));
    const rows = computeStandings(tiny, ['a', 'b', 'c'], [done.game, ...later], done.statLines);
    const r = (t: string) => rows.find((x) => x.teamId === t)!;
    expect(r('b').playoffStatus).toBe('Eliminated'); // best case ties a on 3 points, but a won head to head
    expect(r('a').playoffStatus).toBe('In the Hunt'); // c can still pass with a 6-point best case
    expect(r('c').playoffStatus).toBe('In the Hunt');
    // a has 3 and c can reach 6, with the tie unsettled: a needs 7 points between its own wins and c's losses
    expect(r('a').magicNumber).toBe(4);
  });
});
