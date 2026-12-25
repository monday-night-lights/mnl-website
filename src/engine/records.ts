/**
 * The record book: single-game, season and career records, franchise honours and team rivalries.
 *
 * Pure functions over data already loaded by the API. Only Fall seasons count (Spring is left out entirely), and
 * rostered and sub stats are never mixed. Old seasons that only have season totals (no game log)
 * count toward season and career records but cannot have single-game player records; the
 * coverage block says which seasons are which so the page can be honest about it.
 */
import type { Game, GameType, Season, SeasonTotal, SeasonType, StatLine } from '../model/types.js';
import { aggregatePlayerStats, type Totals } from './player-stats.js';
import type { StandingsRow } from './standings.js';

export interface RecordSeason {
  season: Season;
  games: Game[];
  lines: StatLine[];
  totals: SeasonTotal[];
  standings: StandingsRow[];
  /** teamId to finish ("Champion", "Runner-up", ...), from the playoff games. */
  finish: Map<string, string>;
  /** Regular season still has games left, so its numbers are not final. */
  inProgress: boolean;
  /** Commissioner's record of the champion (Keg) and first place finisher (President's Trophy), by team id. Wins over the games. */
  winners?: { champion?: string; firstPlace?: string };
}

export interface Lookup {
  playerName: (id: string) => string;
  teamName: (id: string) => string;
  hiddenPlayer: (id: string) => boolean;
}

/** One line of a record table. Ties share a rank. */
export interface RecordEntry {
  rank: number;
  value: number;
  playerId?: string;
  name: string;
  teamId?: string;
  teamName?: string;
  seasonId?: string;
  seasonName?: string;
  gameId?: string;
  date?: string;
  /** Short extra text, e.g. "vs Tigers" or "12 GP". */
  detail?: string;
  /** More than one season or game behind this (career lines). */
  seasons?: number;
}

/**
 * Minimums so a lucky short stint cannot hold a rate record. Season ones are a share of the season's team games
 * (Fall seasons run 18 to 20 games, Spring seasons about 9 to 12); career and rivalry ones depend on the season type.
 */
export const MIN = {
  seasonPpgShare: 0.6,
  seasonGoalieShare: 0.5,
  teamSeasonGp: 8,
  career: { FALL: { ppgGp: 50, goalieGs: 40, rivalryGames: 8 }, SPRING: { ppgGp: 30, goalieGs: 20, rivalryGames: 3 } },
};
type Mins = (typeof MIN.career)[SeasonType];
const TOP = 10;

/** Highest first (or lowest first), ties kept together, cut off after TOP unless a tie runs on. */
function rankEntries<T extends { value: number }>(items: T[], low = false): Array<T & { rank: number }> {
  const sorted = [...items].sort((a, b) => (low ? a.value - b.value : b.value - a.value));
  const out: Array<T & { rank: number }> = [];
  let rank = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i === 0 || sorted[i]!.value !== sorted[i - 1]!.value) rank = i + 1;
    if (rank > TOP) break;
    out.push({ ...sorted[i]!, rank });
  }
  return out.slice(0, 25);
}

const seasonOf = (ss: RecordSeason[]) => new Map(ss.map((s) => [s.season.id, s.season]));

// ---------------------------------------------------------------------------
// Goals in a game
// ---------------------------------------------------------------------------

/** Goals for each side of a finished game, from stat lines or else the old schedule score (shootout goal left out). */
export function gameGoals(g: Game, lines: StatLine[]): { home: number; away: number } | null {
  if (lines.length) {
    return {
      home: lines.filter((l) => l.teamId === g.homeTeamId).reduce((n, l) => n + l.goals, 0),
      away: lines.filter((l) => l.teamId === g.awayTeamId).reduce((n, l) => n + l.goals, 0),
    };
  }
  if (g.homeScore === undefined || g.awayScore === undefined) return null;
  const so = g.result === 'SO';
  return { home: g.homeScore - (so && g.winnerTeamId === g.homeTeamId ? 1 : 0), away: g.awayScore - (so && g.winnerTeamId === g.awayTeamId ? 1 : 0) };
}

function linesByGame(lines: StatLine[]) {
  const m = new Map<string, StatLine[]>();
  for (const l of lines) (m.get(l.gameId) ?? m.set(l.gameId, []).get(l.gameId)!).push(l);
  return m;
}

// ---------------------------------------------------------------------------
// Single game
// ---------------------------------------------------------------------------

function playerGameRecords(ss: RecordSeason[], gameType: GameType, isSub: boolean, lk: Lookup) {
  const names = seasonOf(ss);
  const pick = (value: (l: StatLine) => number) =>
    rankEntries(
      ss.flatMap((s) =>
        s.lines
          .filter((l) => l.gameType === gameType && l.isSub === isSub && l.role !== 'GOALIE' && !lk.hiddenPlayer(l.playerId) && value(l) > 0)
          .map((l) => ({
            value: value(l),
            playerId: l.playerId,
            name: lk.playerName(l.playerId),
            teamId: l.teamId,
            teamName: lk.teamName(l.teamId),
            seasonId: l.seasonId,
            seasonName: names.get(l.seasonId)?.name,
            gameId: l.gameId,
            date: l.date,
            detail: `vs ${lk.teamName(l.opponentId)}`,
          })),
      ),
    );
  return {
    goals: pick((l) => l.goals),
    assists: pick((l) => l.assists + l.assists2),
    points: pick((l) => l.goals + l.assists + l.assists2),
    pim: pick((l) => l.pim),
  };
}

function teamGameRecords(ss: RecordSeason[], gameType: GameType, lk: Lookup) {
  type Row = { goals: number; against: number; teamId: string; oppId: string; g: Game; season: Season };
  const rows: Row[] = [];
  for (const s of ss) {
    const by = linesByGame(s.lines);
    for (const g of s.games) {
      if (g.status !== 'FINAL' || g.type !== gameType || g.result === 'FORFEIT') continue;
      const goals = gameGoals(g, by.get(g.id) ?? []);
      if (!goals) continue;
      rows.push({ goals: goals.home, against: goals.away, teamId: g.homeTeamId, oppId: g.awayTeamId, g, season: s.season });
      rows.push({ goals: goals.away, against: goals.home, teamId: g.awayTeamId, oppId: g.homeTeamId, g, season: s.season });
    }
  }
  const entry = (r: Row, value: number, detail: string): RecordEntry & { value: number } => ({
    rank: 0,
    value,
    name: lk.teamName(r.teamId),
    teamId: r.teamId,
    teamName: lk.teamName(r.teamId),
    seasonId: r.season.id,
    seasonName: r.season.name,
    gameId: r.g.id,
    date: r.g.date,
    detail,
  });
  const score = (r: Row) => `${r.goals}-${r.against} vs ${lk.teamName(r.oppId)}`;
  return {
    mostGoals: rankEntries(rows.map((r) => entry(r, r.goals, score(r)))),
    biggestWin: rankEntries(rows.filter((r) => r.goals > r.against).map((r) => entry(r, r.goals - r.against, score(r)))),
    // One entry per game: count each game once, from the home side.
    highestScoring: rankEntries(rows.filter((r) => r.g.homeTeamId === r.teamId).map((r) => entry(r, r.goals + r.against, `${score(r)}`))),
  };
}

// ---------------------------------------------------------------------------
// Per-season and career totals
// ---------------------------------------------------------------------------

/**
 * Early seasons never tracked games played: count a rostered player as playing every team game.
 * (Same rule as the franchise page.) Such seasons cannot rank per-game rates.
 */
function fillGp(s: RecordSeason): SeasonTotal[] {
  return s.totals.map((t) => {
    if (t.gp !== 0 || t.isSub || t.gameType !== 'REGULAR' || t.gs !== 0) return t;
    return { ...t, gp: s.standings.find((r) => r.teamId === t.teamId)?.gp ?? 0 };
  });
}

function goalieIds(ss: RecordSeason[]) {
  const ids = new Set<string>();
  for (const s of ss) {
    for (const l of s.lines) if (l.role === 'GOALIE') ids.add(l.playerId);
    for (const t of s.totals) if (t.gs > 0 || t.role === 'GOALIE') ids.add(t.playerId);
  }
  return ids;
}

type Pick = (t: Totals) => number;

function playerSeasonRecords(ss: RecordSeason[], which: 'rostered' | 'sub', lk: Lookup) {
  const teamGames = (s: RecordSeason) => Math.max(0, ...s.standings.map((r) => r.gp));
  const goalies = goalieIds(ss);
  type Row = { playerId: string; s: RecordSeason; t: Totals };
  const rows: Row[] = [];
  for (const s of ss) {
    for (const p of aggregatePlayerStats(s.lines, { gameType: 'REGULAR' }, fillGp(s))) {
      if (lk.hiddenPlayer(p.playerId)) continue;
      rows.push({ playerId: p.playerId, s, t: p[which] });
    }
  }
  const make = (r: Row, value: number, detail?: string): RecordEntry => ({
    rank: 0,
    value,
    playerId: r.playerId,
    name: lk.playerName(r.playerId),
    seasonId: r.s.season.id,
    seasonName: r.s.season.name,
    detail,
  });
  const skaters = rows.filter((r) => !goalies.has(r.playerId));
  const top = (list: Row[], pick: Pick, detail?: (r: Row) => string, low = false) =>
    rankEntries(list.filter((r) => Number.isFinite(pick(r.t)) && (low || pick(r.t) > 0)).map((r) => make(r, pick(r.t), detail?.(r))), low);
  const gp = (r: Row) => (r.t.gp ? `${r.t.gp} GP` : '');
  const out = {
    goals: top(skaters, (t) => t.goals, gp),
    assists: top(skaters, (t) => t.assists, gp),
    points: top(skaters, (t) => t.points, gp),
    pim: top(skaters, (t) => t.pim, gp),
    // Only seasons with a real game log know who played each game.
    pointsPerGame: rankEntries(
      skaters.filter((r) => r.s.lines.length > 0 && r.t.gp >= Math.max(5, MIN.seasonPpgShare * teamGames(r.s))).map((r) => make(r, r.t.points / r.t.gp, `${r.t.points} PTS in ${r.t.gp} GP`)),
    ),
  };
  const gk = rows.filter((r) => goalies.has(r.playerId) && r.t.gs > 0);
  return {
    ...out,
    goalieWins: top(gk, (t) => t.w, (r) => `${r.t.w}-${r.t.l}`),
    goalieShutouts: top(gk, (t) => t.so, (r) => `${r.t.gs} GS`),
    goalieGaa: rankEntries(
      gk.filter((r) => r.t.gs >= Math.max(4, MIN.seasonGoalieShare * teamGames(r.s))).map((r) => make(r, r.t.ga / r.t.gs, `${r.t.gs} GS`)),
      true,
    ),
  };
}

function careerRecords(ss: RecordSeason[], gameType: GameType, which: 'rostered' | 'sub', lk: Lookup, min: Mins) {
  const goalies = goalieIds(ss);
  const lines = ss.flatMap((s) => s.lines);
  const totals = ss.flatMap((s) => (gameType === 'REGULAR' ? fillGp(s) : s.totals));
  const seasonsOf = new Map<string, Set<string>>();
  const mark = (id: string, season: string) => (seasonsOf.get(id) ?? seasonsOf.set(id, new Set()).get(id)!).add(season);
  for (const s of ss) {
    for (const l of s.lines) if (l.gameType === gameType && l.isSub === (which === 'sub') && (l.gp || l.goals || l.assists || l.assists2)) mark(l.playerId, s.season.id);
    for (const t of s.totals) if (t.gameType === gameType && t.isSub === (which === 'sub')) mark(t.playerId, s.season.id);
  }
  const stats = aggregatePlayerStats(lines, { gameType }, totals)
    .filter((p) => !lk.hiddenPlayer(p.playerId))
    .map((p) => ({ playerId: p.playerId, t: p[which], seasons: seasonsOf.get(p.playerId)?.size ?? 0 }))
    .filter((p) => p.t.gp > 0 || p.t.goals > 0 || p.t.assists > 0 || p.t.gs > 0);
  const make = (p: (typeof stats)[number], value: number, detail?: string): RecordEntry => ({
    rank: 0,
    value,
    playerId: p.playerId,
    name: lk.playerName(p.playerId),
    seasons: p.seasons,
    detail,
  });
  const skaters = stats.filter((p) => !goalies.has(p.playerId));
  const gk = stats.filter((p) => goalies.has(p.playerId) && p.t.gs > 0);
  const top = (list: typeof stats, pick: Pick, detail?: (p: (typeof stats)[number]) => string) =>
    rankEntries(list.filter((p) => pick(p.t) > 0).map((p) => make(p, pick(p.t), detail?.(p))));
  const yrs = (p: (typeof stats)[number]) => `${p.seasons} season${p.seasons === 1 ? '' : 's'}`;
  const base = {
    goals: top(skaters, (t) => t.goals, yrs),
    assists: top(skaters, (t) => t.assists, yrs),
    points: top(skaters, (t) => t.points, yrs),
    pim: top(skaters, (t) => t.pim, yrs),
  };
  if (which === 'sub' || gameType === 'PLAYOFF') {
    return {
      ...base,
      gamesPlayed: which === 'sub' || gameType === 'REGULAR' ? top(skaters, (t) => t.gp, yrs) : [],
      goalieWins: which === 'sub' ? [] : top(gk, (t) => t.w, (p) => `${p.t.w}-${p.t.l}`),
      goalieShutouts: which === 'sub' ? [] : top(gk, (t) => t.so, (p) => `${p.t.gs} GS`),
    };
  }
  return {
    ...base,
    gamesPlayed: top(skaters, (t) => t.gp, yrs),
    pointsPerGame: rankEntries(skaters.filter((p) => p.t.gp >= min.ppgGp).map((p) => make(p, p.t.points / p.t.gp, `${p.t.points} PTS in ${p.t.gp} GP`))),
    goalieWins: top(gk, (t) => t.w, (p) => `${p.t.w}-${p.t.l}`),
    goalieShutouts: top(gk, (t) => t.so, (p) => `${p.t.gs} GS`),
    goalieGaa: rankEntries(gk.filter((p) => p.t.gs >= min.goalieGs).map((p) => make(p, p.t.ga / p.t.gs, `${p.t.gs} GS`)), true),
  };
}

// ---------------------------------------------------------------------------
// Teams: season, streaks, honours
// ---------------------------------------------------------------------------

function teamSeasonRecords(ss: RecordSeason[], lk: Lookup) {
  const done = ss.filter((s) => !s.inProgress);
  const rows = done.flatMap((s) => s.standings.filter((r) => r.gp >= MIN.teamSeasonGp).map((r) => ({ s, r })));
  const make = ({ s, r }: (typeof rows)[number], value: number, detail: string): RecordEntry => ({
    rank: 0,
    value,
    name: lk.teamName(r.teamId),
    teamId: r.teamId,
    teamName: lk.teamName(r.teamId),
    seasonId: s.season.id,
    seasonName: s.season.name,
    detail,
  });
  const rec = ({ r }: (typeof rows)[number]) => `${r.w + r.otw}-${r.l + r.otl} in ${r.gp} GP`;
  const list = (value: (x: (typeof rows)[number]) => number, low = false, detail: (x: (typeof rows)[number]) => string = rec) =>
    rankEntries(rows.map((x) => make(x, value(x), detail(x))), low);
  return {
    pointsPct: list((x) => x.r.pointsPct, false, (x) => `${x.r.points} PTS, ${rec(x)}`),
    wins: list((x) => x.r.w + x.r.otw),
    goalsFor: list((x) => x.r.gf, false, (x) => `${(x.r.gf / x.r.gp).toFixed(2)} per game`),
    goalsAgainst: list((x) => x.r.ga, true, (x) => `${(x.r.ga / x.r.gp).toFixed(2)} per game`),
    goalDifferential: list((x) => x.r.gd, false, rec),
    worstPointsPct: list((x) => x.r.pointsPct, true, (x) => `${x.r.points} PTS, ${rec(x)}`),
  };
}

/** Longest run of regular-season wins (OT and shootout wins count) or losses inside one season. */
function streakRecords(ss: RecordSeason[], lk: Lookup) {
  const wins: Array<RecordEntry> = [];
  const losses: Array<RecordEntry> = [];
  for (const s of ss.filter((x) => !x.inProgress)) {
    const teamIds = new Set(s.standings.map((r) => r.teamId));
    for (const teamId of teamIds) {
      let w = 0;
      let l = 0;
      let bestW = 0;
      let bestL = 0;
      const mine = s.games.filter((g) => g.type === 'REGULAR' && g.status === 'FINAL' && g.winnerTeamId && (g.homeTeamId === teamId || g.awayTeamId === teamId));
      for (const g of mine) {
        if (g.winnerTeamId === teamId) {
          w++;
          l = 0;
        } else {
          l++;
          w = 0;
        }
        bestW = Math.max(bestW, w);
        bestL = Math.max(bestL, l);
      }
      const base = { rank: 0, name: lk.teamName(teamId), teamId, teamName: lk.teamName(teamId), seasonId: s.season.id, seasonName: s.season.name };
      if (bestW) wins.push({ ...base, value: bestW });
      if (bestL) losses.push({ ...base, value: bestL });
    }
  }
  return { winStreak: rankEntries(wins), loseStreak: rankEntries(losses) };
}

function franchiseRecords(ss: RecordSeason[], lk: Lookup) {
  const m = new Map<string, { teamId: string; seasons: number; titles: number; finals: number; presidents: number; w: number; l: number; points: number; gp: number; titleSeasons: string[] }>();
  const get = (id: string) => m.get(id) ?? m.set(id, { teamId: id, seasons: 0, titles: 0, finals: 0, presidents: 0, w: 0, l: 0, points: 0, gp: 0, titleSeasons: [] }).get(id)!;
  for (const s of ss) {
    for (const [i, r] of s.standings.entries()) {
      const f = get(r.teamId);
      f.seasons++;
      f.w += r.w + r.otw;
      f.l += r.l + r.otl;
      f.points += r.points;
      f.gp += r.gp;
      if (s.winners?.firstPlace ? s.winners.firstPlace === r.teamId : !s.inProgress && i === 0) f.presidents++;
      const fin = s.winners?.champion ? (s.winners.champion === r.teamId ? 'Champion' : s.finish.get(r.teamId) === 'Champion' ? 'Runner-up' : s.finish.get(r.teamId)) : s.finish.get(r.teamId);
      if (fin === 'Champion') {
        f.titles++;
        f.finals++;
        f.titleSeasons.push(s.season.name);
      } else if (fin === 'Runner-up') f.finals++;
    }
  }
  const all = [...m.values()];
  const make = (f: (typeof all)[number], value: number, detail: string): RecordEntry => ({
    rank: 0,
    value,
    name: lk.teamName(f.teamId),
    teamId: f.teamId,
    teamName: lk.teamName(f.teamId),
    detail,
    seasons: f.seasons,
  });
  const yrs = (f: (typeof all)[number]) => `${f.seasons} season${f.seasons === 1 ? '' : 's'}`;
  return {
    titles: rankEntries(all.filter((f) => f.titles > 0).map((f) => make(f, f.titles, f.titleSeasons.join(', ')))),
    finals: rankEntries(all.filter((f) => f.finals > 0).map((f) => make(f, f.finals, `${f.titles} won`))),
    presidents: rankEntries(all.filter((f) => f.presidents > 0).map((f) => make(f, f.presidents, yrs(f)))),
    wins: rankEntries(all.filter((f) => f.w > 0).map((f) => make(f, f.w, `${f.w}-${f.l} in ${f.gp} GP`))),
  };
}


// ---------------------------------------------------------------------------
// Hat tricks, scoring streaks, champions by year
// ---------------------------------------------------------------------------

/** Games with a game log only. Rostered players, regular season. */
function scoringRecords(ss: RecordSeason[], lk: Lookup) {
  const lines = ss
    .flatMap((s) => s.lines)
    .filter((l) => l.gameType === 'REGULAR' && !l.isSub && l.role !== 'GOALIE' && !lk.hiddenPlayer(l.playerId))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const hat = new Map<string, number>();
  const byPlayer = new Map<string, StatLine[]>();
  for (const l of lines) {
    if (l.goals >= 3) hat.set(l.playerId, (hat.get(l.playerId) ?? 0) + 1);
    if (l.gp) (byPlayer.get(l.playerId) ?? byPlayer.set(l.playerId, []).get(l.playerId)!).push(l);
  }
  // A streak is games played in a row; a game missed does not break it.
  const streak = (hit: (l: StatLine) => boolean) => {
    const out: RecordEntry[] = [];
    for (const [id, ls] of byPlayer) {
      let run = 0;
      let best = 0;
      let end: StatLine | undefined;
      let bestEnd: StatLine | undefined;
      for (const l of ls) {
        run = hit(l) ? run + 1 : 0;
        end = l;
        if (run > best) {
          best = run;
          bestEnd = end;
        }
      }
      if (best > 0) out.push({ rank: 0, value: best, playerId: id, name: lk.playerName(id), seasonId: bestEnd?.seasonId, date: bestEnd?.date });
    }
    return rankEntries(out);
  };
  // Hat tricks by one team in one game.
  const teamHat = new Map<string, { n: number; l: StatLine }>();
  for (const l of lines) {
    if (l.goals < 3) continue;
    const k = `${l.gameId}|${l.teamId}`;
    const cur = teamHat.get(k);
    teamHat.set(k, { n: (cur?.n ?? 0) + 1, l });
  }
  return {
    careerHatTricks: rankEntries(
      [...hat].map(([id, n]) => ({ rank: 0, value: n, playerId: id, name: lk.playerName(id) }) as RecordEntry),
    ),
    teamHatTricks: rankEntries(
      [...teamHat.values()]
        .filter((x) => x.n >= 2)
        .map(({ n, l }) => ({ rank: 0, value: n, name: lk.teamName(l.teamId), teamId: l.teamId, teamName: lk.teamName(l.teamId), seasonId: l.seasonId, gameId: l.gameId, date: l.date, detail: `vs ${lk.teamName(l.opponentId)}` }) as RecordEntry),
    ),
    goalStreak: streak((l) => l.goals > 0),
    pointStreak: streak((l) => l.goals + l.assists + l.assists2 > 0),
  };
}

/** Champion (Stanley Keg) and first place regular season finisher (President's Trophy), newest first. */
function seasonWinners(ss: RecordSeason[], lk: Lookup) {
  return [...ss]
    .sort((a, b) => b.season.year - a.season.year)
    .map((s) => {
      const champ = s.winners?.champion ?? [...s.finish].find(([, f]) => f === 'Champion')?.[0];
      const first = s.winners?.firstPlace ?? (s.inProgress ? undefined : s.standings[0]?.teamId);
      return {
        seasonId: s.season.id,
        seasonName: s.season.name,
        champion: champ ? { teamId: champ, name: lk.teamName(champ) } : null,
        firstPlace: first ? { teamId: first, name: lk.teamName(first) } : null,
      };
    });
}

// ---------------------------------------------------------------------------
// Rivalries
// ---------------------------------------------------------------------------

export interface Rivalry {
  teamA: string;
  nameA: string;
  teamB: string;
  nameB: string;
  gp: number;
  winsA: number;
  winsB: number;
  /** Games that went to overtime or a shootout. */
  extra: number;
  goalsA: number;
  goalsB: number;
  /** Games with a known score (the goal totals only cover these). */
  scored: number;
  playoffGp: number;
  playoffWinsA: number;
  playoffWinsB: number;
  first: number;
  last: number;
}

function rivalryRecords(ss: RecordSeason[], lk: Lookup, minGames: number) {
  const m = new Map<string, Rivalry>();
  for (const s of ss) {
    const by = linesByGame(s.lines);
    for (const g of s.games) {
      if (g.status !== 'FINAL' || !g.winnerTeamId) continue;
      const [a, b] = [g.homeTeamId, g.awayTeamId].sort() as [string, string];
      const key = `${a}|${b}`;
      const r =
        m.get(key) ??
        m.set(key, { teamA: a, nameA: lk.teamName(a), teamB: b, nameB: lk.teamName(b), gp: 0, winsA: 0, winsB: 0, extra: 0, goalsA: 0, goalsB: 0, scored: 0, playoffGp: 0, playoffWinsA: 0, playoffWinsB: 0, first: s.season.year, last: s.season.year }).get(key)!;
      r.first = Math.min(r.first, s.season.year);
      r.last = Math.max(r.last, s.season.year);
      const aWon = g.winnerTeamId === a;
      if (g.type === 'PLAYOFF') {
        r.playoffGp++;
        if (aWon) r.playoffWinsA++;
        else r.playoffWinsB++;
      }
      r.gp++;
      if (aWon) r.winsA++;
      else r.winsB++;
      if (g.result === 'OT' || g.result === 'SO') r.extra++;
      const goals = g.result === 'FORFEIT' ? null : gameGoals(g, by.get(g.id) ?? []);
      if (goals) {
        r.scored++;
        r.goalsA += g.homeTeamId === a ? goals.home : goals.away;
        r.goalsB += g.homeTeamId === a ? goals.away : goals.home;
      }
    }
  }
  const all = [...m.values()].filter((r) => r.gp > 0);
  const eligible = all.filter((r) => r.gp >= minGames);
  const byGp = (a: Rivalry, b: Rivalry) => b.gp - a.gp || a.nameA.localeCompare(b.nameA);
  return {
    minGames,
    mostPlayed: [...all].sort(byGp).slice(0, TOP),
    // Closest series: the smallest gap in wins among teams that have met often enough.
    closest: [...eligible].sort((a, b) => Math.abs(a.winsA - a.winsB) - Math.abs(b.winsA - b.winsB) || byGp(a, b)).slice(0, TOP),
    mostLopsided: [...eligible].sort((a, b) => Math.abs(b.winsA - b.winsB) / b.gp - Math.abs(a.winsA - a.winsB) / a.gp || byGp(a, b)).slice(0, TOP),
    mostOvertime: [...eligible].sort((a, b) => b.extra / b.gp - a.extra / a.gp || byGp(a, b)).slice(0, TOP),
    highestScoring: [...eligible].filter((r) => r.scored >= minGames).sort((a, b) => (b.goalsA + b.goalsB) / b.scored - (a.goalsA + a.goalsB) / a.scored || byGp(a, b)).slice(0, TOP),
    playoff: [...all].filter((r) => r.playoffGp > 0).sort((a, b) => b.playoffGp - a.playoffGp || byGp(a, b)).slice(0, TOP),
  };
}

// ---------------------------------------------------------------------------
// The book
// ---------------------------------------------------------------------------

export function buildRecordBook(all: RecordSeason[], lk: Lookup) {
  const scope = (type: SeasonType) => {
    const min = MIN.career[type];
    const ss = all.filter((s) => s.season.type === type).sort((a, b) => a.season.year - b.season.year);
    const gameLog = ss.filter((s) => s.lines.length > 0);
    const totalsOnly = ss.filter((s) => s.lines.length === 0 && s.totals.length > 0);
    const singleGame = (gameType: GameType) => ({
      players: playerGameRecords(ss, gameType, false, lk),
      subs: playerGameRecords(ss, gameType, true, lk),
      teams: teamGameRecords(ss, gameType, lk),
    });
    return {
      coverage: {
        seasons: ss.map((s) => s.season.name),
        gameLog: gameLog.map((s) => s.season.name),
        totalsOnly: totalsOnly.map((s) => s.season.name),
        inProgress: ss.filter((s) => s.inProgress).map((s) => s.season.name),
        minimums: { seasonPpgShare: MIN.seasonPpgShare, seasonGoalieShare: MIN.seasonGoalieShare, teamSeasonGp: MIN.teamSeasonGp, ...min },
      },
      singleGame: { regular: singleGame('REGULAR'), playoffs: singleGame('PLAYOFF') },
      season: { players: playerSeasonRecords(ss, 'rostered', lk), subs: playerSeasonRecords(ss, 'sub', lk), teams: teamSeasonRecords(ss, lk), streaks: streakRecords(ss, lk) },
      career: {
        regular: { players: careerRecords(ss, 'REGULAR', 'rostered', lk, min), subs: careerRecords(ss, 'REGULAR', 'sub', lk, min) },
        playoffs: { players: careerRecords(ss, 'PLAYOFF', 'rostered', lk, min), subs: careerRecords(ss, 'PLAYOFF', 'sub', lk, min) },
      },
      scoring: scoringRecords(gameLog, lk),
      winners: seasonWinners(ss, lk),
      franchises: franchiseRecords(ss, lk),
      rivalries: rivalryRecords(ss, lk, min.rivalryGames),
    };
  };
  // Spring is tracked on its own and never counts toward league records.
  return { fall: scope('FALL') };
}
