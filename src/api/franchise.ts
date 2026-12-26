/**
 * Franchise history: everything a team has done across every public season.
 *
 *   GET /teams/seasons                    which seasons each team played in (for the season picker)
 *   GET /teams/:teamId/history            the franchise page: season by season results, totals,
 *                                         head to head records, GMs and franchise leaders
 *
 * Fall and Spring teams never overlap (a Fall franchise never plays in Spring and every Spring team
 * plays one season), so a team's history is just all the seasons it played.
 */
import type { Award, Game, Season, SeasonTeam, SeasonTotal, StatLine } from '../model/types.js';
import { LEAGUE_PK, prefixes } from '../model/keys.js';
import { aggregatePlayerStats } from '../engine/player-stats.js';
import { computeStandings, type StandingsRow } from '../engine/standings.js';
import { loadPlayers } from './auth.js';
import { query } from './db.js';
import { HttpError, respond, type HttpEvent, type HttpResult } from './http.js';
import { cached, listSeasons, listTeams, seasonGames, seasonStatLines, seasonTotals } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

const CACHE_SECONDS = 60;

export interface SeasonData {
  season: Season;
  seasonTeams: SeasonTeam[];
  games: Game[];
  lines: StatLine[];
  totals: SeasonTotal[];
  standings: StandingsRow[];
  playoff: PlayoffResults;
}

/** How each team did in a season's playoffs. */
interface PlayoffResults {
  /** Playoff games exist (played or scheduled). */
  any: boolean;
  /** teamId to how far they got. */
  finish: Map<string, Finish>;
}
export type Finish = 'Champion' | 'Runner-up' | 'Lost in semifinals' | 'Lost in first round' | 'In the playoffs' | 'Missed playoffs';

type Round = 'final' | 'semi' | 'early';
/** "Semis Week 1" is a semifinal; "Finals Week 2" the final; anything else playoff-like is an earlier round. */
export function roundOf(week: string | undefined): Round {
  const w = (week ?? '').toLowerCase();
  if (/quarter/.test(w)) return 'early';
  if (/semi/.test(w)) return 'semi';
  if (/final|champ/.test(w)) return 'final';
  return 'early';
}

/**
 * Work out each playoff team's finish from the playoff games. Games between the same two teams in the same
 * round are one series; the team with more wins takes it. Teams not in any playoff game missed (or, for a
 * season still in progress, may not have been decided yet).
 */
export function playoffResults(standings: StandingsRow[], games: Game[], championTeamId?: string): PlayoffResults {
  const teamIds = new Set(standings.map((r) => r.teamId));
  const playoff = games.filter((g) => g.type === 'PLAYOFF' && teamIds.has(g.homeTeamId) && teamIds.has(g.awayTeamId));
  const finish = new Map<string, Finish>();
  if (!playoff.length) {
    if (championTeamId) {
      for (const id of teamIds) finish.set(id, id === championTeamId ? 'Champion' : 'Missed playoffs');
    }
    return { any: Boolean(championTeamId), finish };
  }

  const series = new Map<string, { round: Round; a: string; b: string; wins: Map<string, number>; open: boolean }>();
  for (const g of playoff) {
    const [a, b] = [g.homeTeamId, g.awayTeamId].sort() as [string, string];
    const round = roundOf(g.week);
    const key = `${round}|${a}|${b}`;
    const s = series.get(key) ?? { round, a, b, wins: new Map(), open: false };
    if (g.status === 'FINAL' && g.winnerTeamId) s.wins.set(g.winnerTeamId, (s.wins.get(g.winnerTeamId) ?? 0) + 1);
    else s.open = true;
    series.set(key, s);
  }

  const order: Record<Round, number> = { early: 0, semi: 1, final: 2 };
  const best = new Map<string, { round: Round; won: boolean; open: boolean }>();
  for (const s of series.values()) {
    const wa = s.wins.get(s.a) ?? 0;
    const wb = s.wins.get(s.b) ?? 0;
    for (const [id, mine, theirs] of [
      [s.a, wa, wb],
      [s.b, wb, wa],
    ] as const) {
      const cur = best.get(id);
      if (cur && order[cur.round] > order[s.round]) continue;
      best.set(id, { round: s.round, won: mine > theirs && !s.open, open: s.open });
    }
  }
  for (const id of teamIds) {
    const b = best.get(id);
    if (!b) finish.set(id, 'Missed playoffs');
    else if (b.open) finish.set(id, 'In the playoffs');
    else if (b.round === 'final') finish.set(id, b.won ? 'Champion' : 'Runner-up');
    else if (b.round === 'semi') finish.set(id, b.won ? 'In the playoffs' : 'Lost in semifinals');
    else finish.set(id, b.won ? 'In the playoffs' : 'Lost in first round');
  }
  // A recorded championship fills in a final that was never scored on the schedule.
  if (championTeamId && ![...finish.values()].includes('Champion')) finish.set(championTeamId, 'Champion');
  return { any: true, finish };
}

async function loadSeason(season: Season, champions: Map<string, string>): Promise<SeasonData> {
  const [seasonTeams, games, totals] = await Promise.all([
    query<SeasonTeam>(`SEASON#${season.id}`, { prefix: prefixes.teams }),
    seasonGames(season.id),
    seasonTotals(season.id),
  ]);
  const lines = await seasonStatLines(season.id, games);
  const draftPosition = Object.fromEntries(seasonTeams.filter((t) => t.order).map((t) => [t.teamId, t.order!]));
  const standings = computeStandings(season, seasonTeams.map((t) => t.teamId), games, lines, { draftPosition });
  return { season, seasonTeams, games, lines, totals, standings, playoff: playoffResults(standings, games, champions.get(season.id)) };
}

/** Every public season, read once and shared by every team's franchise page for a minute. */
export const allSeasons = () =>
  cached('franchise:all', CACHE_SECONDS * 1000, async () => {
    const seasons = (await listSeasons()).filter((s) => !s.unlisted);
    const awards = await query<Award>(LEAGUE_PK, { prefix: prefixes.awards });
    const champions = new Map(awards.filter((a) => a.kind === 'CHAMPION' && a.seasonId && a.teamId).map((a) => [a.seasonId!, a.teamId!]));
    const out: SeasonData[] = [];
    // A few seasons at a time keeps the table happy and a cold start well under the timeout.
    for (let i = 0; i < seasons.length; i += 3) out.push(...(await Promise.all(seasons.slice(i, i + 3).map((s) => loadSeason(s, champions)))));
    return out;
  });

const emptyRecord = () => ({ gp: 0, w: 0, l: 0, otw: 0, otl: 0, points: 0, gf: 0, ga: 0 });
type Record_ = ReturnType<typeof emptyRecord>;

/** Goals for each side of a finished game, from the stat lines or else the old schedule score (shootout goal left out). */
function gameGoals(g: Game, lines: StatLine[]): { home: number; away: number } | null {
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

function addGame(r: Record_, g: Game, teamId: string, goals: { home: number; away: number } | null, season: Season) {
  const won = g.winnerTeamId === teamId;
  const extra = g.result === 'OT' || g.result === 'SO';
  r.gp++;
  if (won && extra) r.otw++;
  else if (won) r.w++;
  else if (extra) r.otl++;
  else r.l++;
  const p = season.points;
  r.points += won ? (extra ? p.overtimeWin : p.regulationWin) : extra ? p.overtimeLoss : p.regulationLoss;
  if (goals) {
    const home = g.homeTeamId === teamId;
    r.gf += home ? goals.home : goals.away;
    r.ga += home ? goals.away : goals.home;
  }
}

const yearOf = (d: SeasonData) => d.season.year;

async function buildHistory(teamId: string) {
  const [data, teams, players] = await Promise.all([allSeasons(), listTeams(), loadPlayers()]);
  const team = teams.find((t) => t.id === teamId);
  const mine = data.filter((d) => d.seasonTeams.some((t) => t.teamId === teamId)).sort((a, b) => a.season.year - b.season.year || (a.season.type < b.season.type ? -1 : 1));
  if (!team && !mine.length) throw new HttpError(404, `No team ${teamId}`);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const byPlayer = new Map(players.map((p) => [p.id, p]));

  // Season by season, newest first.
  const seasons = [...mine].reverse().map((d) => {
    const place = d.standings.findIndex((r) => r.teamId === teamId);
    const row = d.standings[place]!;
    const live = d.standings.some((r) => r.gamesRemaining > 0);
    const finish = d.playoff.finish.get(teamId);
    return {
      seasonId: d.season.id,
      name: d.season.name,
      type: d.season.type,
      year: d.season.year,
      teams: d.standings.length,
      place: place + 1,
      gp: row.gp,
      w: row.w,
      l: row.l,
      otw: row.otw,
      otl: row.otl,
      points: row.points,
      pointsPct: row.pointsPct,
      gf: row.gf,
      ga: row.ga,
      gd: row.gd,
      inProgress: live,
      finish: live && !d.playoff.any ? undefined : d.playoff.any ? finish : place < d.season.playoffTeams ? undefined : 'Missed playoffs',
    };
  });

  const scoped = mine;

  // Totals and head to head.
  const totals = { seasons: scoped.length, titles: [] as string[], titleYears: [] as number[], finalYears: [] as number[], presidentsYears: [] as number[], regular: emptyRecord(), playoffs: emptyRecord(), firstYear: 0, lastYear: 0 };
  const h2h = new Map<string, { regular: Record_; playoffs: Record_ }>();
  for (const d of scoped) {
    const row = d.standings.find((r) => r.teamId === teamId)!;
    const place = d.standings.indexOf(row) + 1;
    totals.regular.gp += row.gp;
    totals.regular.w += row.w;
    totals.regular.l += row.l;
    totals.regular.otw += row.otw;
    totals.regular.otl += row.otl;
    totals.regular.points += row.points;
    totals.regular.gf += row.gf;
    totals.regular.ga += row.ga;
    // Presidents Trophy: first place in a regular season that is finished.
    if (place === 1 && !d.standings.some((r) => r.gamesRemaining > 0)) totals.presidentsYears.push(d.season.year);
    const f = d.playoff.finish.get(teamId);
    if (f === 'Champion') {
      totals.titles.push(d.season.name);
      totals.titleYears.push(d.season.year);
    }
    if (f === 'Champion' || f === 'Runner-up') totals.finalYears.push(d.season.year);

    const byGame = new Map<string, StatLine[]>();
    for (const l of d.lines) (byGame.get(l.gameId) ?? byGame.set(l.gameId, []).get(l.gameId)!).push(l);
    for (const g of d.games) {
      if (g.status !== 'FINAL' || !g.winnerTeamId || !g.result) continue;
      if (g.homeTeamId !== teamId && g.awayTeamId !== teamId) continue;
      const opp = g.homeTeamId === teamId ? g.awayTeamId : g.homeTeamId;
      const rec = h2h.get(opp) ?? { regular: emptyRecord(), playoffs: emptyRecord() };
      h2h.set(opp, rec);
      const goals = gameGoals(g, byGame.get(g.id) ?? []);
      addGame(g.type === 'PLAYOFF' ? rec.playoffs : rec.regular, g, teamId, goals, d.season);
      if (g.type === 'PLAYOFF') addGame(totals.playoffs, g, teamId, goals, d.season);
    }
  }
  totals.firstYear = scoped.length ? yearOf(scoped[0]!) : 0;
  totals.lastYear = scoped.length ? yearOf(scoped[scoped.length - 1]!) : 0;

  const headToHead = [...h2h.entries()]
    .map(([id, r]) => ({ teamId: id, name: names.get(id) ?? id, ...r }))
    .sort((a, b) => b.regular.gp + b.playoffs.gp - (a.regular.gp + a.playoffs.gp) || a.name.localeCompare(b.name));

  // GMs: current ones are those named for the newest public season this team played in (and that is the newest season).
  const newest = [...data].sort((a, b) => (b.season.startDate ?? '').localeCompare(a.season.startDate ?? '') || b.season.year - a.season.year)[0];
  const gmYears = new Map<string, { years: number[]; current: boolean }>();
  for (const d of mine) {
    const st = d.seasonTeams.find((t) => t.teamId === teamId);
    for (const id of st?.gmPlayerIds ?? []) {
      const g = gmYears.get(id) ?? { years: [], current: false };
      g.years.push(d.season.year);
      if (d === newest) g.current = true;
      gmYears.set(id, g);
    }
  }
  const gms = [...gmYears.entries()]
    .map(([id, g]) => ({ playerId: id, displayName: byPlayer.get(id)?.displayName ?? id, from: Math.min(...g.years), to: g.current ? null : Math.max(...g.years), current: g.current }))
    .sort((a, b) => Number(b.current) - Number(a.current) || a.from - b.from);

  return { team: { id: teamId, name: names.get(teamId) ?? teamId }, seasons, totals, headToHead, gms, leaders: leaders(scoped, teamId, byPlayer) };
}

const MIN_GOALIE_GS = 5;
const TOP = 5;

function leaders(scoped: SeasonData[], teamId: string, byPlayer: Map<string, { displayName: string; hidden?: boolean }>) {
  const lines = scoped.flatMap((d) => d.lines.filter((l) => l.teamId === teamId));
  // Early seasons (totals only) never tracked games played: count everyone on the roster as playing every team game.
  const totals = scoped.flatMap((d) => {
    const teamGp = d.standings.find((r) => r.teamId === teamId)?.gp ?? 0;
    return d.totals.filter((t) => t.teamId === teamId).map((t) => (t.gp === 0 && !t.isSub && t.gameType === 'REGULAR' && t.gs === 0 ? { ...t, gp: teamGp } : t));
  });
  const goalies = new Set<string>();
  for (const l of lines) if (l.role === 'GOALIE') goalies.add(l.playerId);
  for (const t of totals) if (t.gs > 0) goalies.add(t.playerId);
  const seasonsOf = new Map<string, Set<number>>();
  for (const d of scoped) {
    for (const l of d.lines) if (l.teamId === teamId && !l.isSub) (seasonsOf.get(l.playerId) ?? seasonsOf.set(l.playerId, new Set()).get(l.playerId)!).add(d.season.year);
    for (const t of d.totals) if (t.teamId === teamId && !t.isSub) (seasonsOf.get(t.playerId) ?? seasonsOf.set(t.playerId, new Set()).get(t.playerId)!).add(d.season.year);
  }
  const stats = aggregatePlayerStats(lines, { gameType: 'REGULAR', groupBy: 'player' }, totals)
    .filter((s) => byPlayer.get(s.playerId)?.hidden !== true)
    .map((s) => ({ playerId: s.playerId, displayName: byPlayer.get(s.playerId)?.displayName ?? s.playerId, years: [...(seasonsOf.get(s.playerId) ?? [])].sort(), t: s.rostered, isGoalie: goalies.has(s.playerId) }));
  const row = (x: (typeof stats)[number], value: number) => ({ playerId: x.playerId, displayName: x.displayName, value, gp: x.t.gp, gs: x.t.gs, seasons: x.years.length });
  const top = (list: typeof stats, pick: (t: (typeof stats)[number]['t']) => number, desc = true) =>
    list
      .map((x) => ({ x, v: pick(x.t) }))
      .filter(({ x, v }) => (x.t.gp > 0 || x.t.gs > 0 || v > 0) && Number.isFinite(v))
      .sort((a, b) => (desc ? b.v - a.v : a.v - b.v) || a.x.displayName.localeCompare(b.x.displayName))
      .slice(0, TOP)
      .map(({ x, v }) => row(x, v));
  const skaters = stats.filter((s) => !s.isGoalie);
  const gk = stats.filter((s) => s.isGoalie && s.t.gs > 0);
  return {
    skaters: {
      points: top(skaters, (t) => t.points),
      goals: top(skaters, (t) => t.goals),
      assists: top(skaters, (t) => t.assists),
      gp: top(skaters, (t) => t.gp),
      pim: top(skaters, (t) => t.pim),
    },
    goalies: {
      wins: top(gk, (t) => t.w),
      shutouts: top(gk, (t) => t.so),
      gaa: top(gk.filter((s) => s.t.gs >= MIN_GOALIE_GS), (t) => t.gaa, false),
    },
    minGoalieStarts: MIN_GOALIE_GS,
  };
}

const historyRoute: Handler = async (event, { teamId }) => {
  void event;
  const body = await cached(`franchise:${teamId}`, CACHE_SECONDS * 1000, () => buildHistory(teamId!));
  return respond(200, body, CACHE_SECONDS);
};

/** Which seasons each team played in, so pickers only offer seasons the team existed. */
const teamSeasonsRoute: Handler = async () => {
  const body = await cached('franchise:team-seasons', CACHE_SECONDS * 1000, async () => {
    const seasons = (await listSeasons()).filter((s) => !s.unlisted);
    const per = await Promise.all(seasons.map(async (s) => ({ id: s.id, teams: (await query<SeasonTeam>(`SEASON#${s.id}`, { prefix: prefixes.teams })).map((t) => t.teamId) })));
    const out: Record<string, string[]> = {};
    for (const s of per) for (const t of s.teams) (out[t] ??= []).push(s.id);
    return { teamSeasons: out };
  });
  return respond(200, body, CACHE_SECONDS);
};

export const franchiseRoutes: Array<[string, string, Handler]> = [
  ['GET', '/teams/seasons', teamSeasonsRoute],
  ['GET', '/teams/:teamId/history', historyRoute],
];
