// The stream overlay (docs/broadcast.md): one public read that the overlay polls, and the few
// things a scorekeeper sets for it that are not plays.
import type { Game, Lineup, Play, PlayEvent, SeasonTotal, StatLine } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { applyEvents, score } from '../engine/plays.js';
import { aggregatePlayerStats, type Totals } from '../engine/player-stats.js';
import { loadPlayers, requireCaller } from './auth.js';
import { getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { cached, forgetCached, listSeasons, listTeams, seasonGames, seasonStatLines, seasonTotals } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

export interface StreamState {
  /** 1-3, or 4 for overtime. */
  period: number;
  /** Skaters on the ice, not counting the goalie: 5 is full strength, 6 means the goalie is pulled. */
  homeSkaters: number;
  awaySkaters: number;
  /** Which lower third is on screen. */
  lower: LowerThird;
  /** Who is being interviewed, typed on the night. */
  interview: { name: string; title: string; subtitle: string };
  announcement: { title: string; text: string };
  /** Whose photo and stats the spotlight shows. */
  spotlight: { playerId: string };
}

const LOWER = ['off', 'announcers', 'goal', 'penalty', 'spotlight', 'matchup', 'summary', 'interview', 'announcement'] as const;
export type LowerThird = (typeof LOWER)[number];

/** A saved announcer. The list is league-wide and reused every game. */
export interface Announcer {
  name: string;
  title: string;
  subtitle: string;
  show: boolean;
}
const MAX_ANNOUNCERS = 4;

/** Keep the named text fields, trimmed and short enough to fit on screen. */
function words<K extends string>(value: unknown, limits: Record<K, number>): Record<K, string> {
  const v = (value ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries<number>(limits).map(([k, max]) => [k, typeof v[k] === 'string' ? (v[k] as string).trim().slice(0, max) : ''])) as Record<K, string>;
}
const PERSON = { name: 40, title: 40, subtitle: 60 };
const ANNOUNCEMENT = { title: 50, text: 90 };
const SPOTLIGHT = { playerId: 80 };

async function savedAnnouncers(): Promise<Announcer[]> {
  return (await getItem<{ announcers: Announcer[] }>(keys.announcers()))?.announcers ?? [];
}

const DEFAULT_STATE: StreamState = { period: 1, homeSkaters: 5, awaySkaters: 5, lower: 'off', interview: words(undefined, PERSON), announcement: words(undefined, ANNOUNCEMENT), spotlight: words(undefined, SPOTLIGHT) };
const LIMITS: Record<'period' | 'homeSkaters' | 'awaySkaters', [number, number]> = { period: [1, 4], homeSkaters: [3, 6], awaySkaters: [3, 6] };

export async function streamState(gameId: string): Promise<StreamState> {
  const item = await getItem<StreamState>(keys.stream(gameId));
  return {
    period: item?.period ?? DEFAULT_STATE.period,
    homeSkaters: item?.homeSkaters ?? DEFAULT_STATE.homeSkaters,
    awaySkaters: item?.awaySkaters ?? DEFAULT_STATE.awaySkaters,
    lower: item?.lower ?? DEFAULT_STATE.lower,
    interview: item?.interview ?? DEFAULT_STATE.interview,
    announcement: item?.announcement ?? DEFAULT_STATE.announcement,
    spotlight: item?.spotlight ?? DEFAULT_STATE.spotlight,
  };
}

/** Today's date where the league plays; a 9 pm game is already tomorrow in UTC. */
export const leagueDate = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Detroit' }).format(now);

/**
 * The game to put on the stream when the overlay is not told one: the live game, else
 * today's finished game (the score stays up after Final), else today's upcoming game.
 * A game left Live from an earlier night is ignored; one that ran past midnight is not.
 */
export function featuredGame(games: Game[], today: string): Game | undefined {
  const [y, m, d] = today.split('-').map(Number);
  const yesterday = new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
  const latest = (list: Game[]) => [...list].sort((a, b) => (`${a.date} ${a.time ?? ''}` < `${b.date} ${b.time ?? ''}` ? 1 : -1))[0];
  return (
    latest(games.filter((g) => g.status === 'LIVE' && g.date >= yesterday && g.date <= today)) ??
    latest(games.filter((g) => g.status === 'FINAL' && g.date === today)) ??
    latest(games.filter((g) => g.status === 'SCHEDULED' && g.date === today))
  );
}

/** Playoff games already won by each side of this matchup in the season. */
export function seriesWins(game: Game, games: Game[]): { home: number; away: number } | null {
  if (game.type !== 'PLAYOFF') return null;
  const teams = [game.homeTeamId, game.awayTeamId];
  const series = games.filter((g) => g.type === 'PLAYOFF' && g.status === 'FINAL' && teams.includes(g.homeTeamId) && teams.includes(g.awayTeamId));
  const wins = (t: string) => series.filter((g) => g.winnerTeamId === t).length;
  return { home: wins(game.homeTeamId), away: wins(game.awayTeamId) };
}

/**
 * A player's goals or assists in this game's kind of play (playoffs for a playoff game) this season,
 * through this game. Sub and rostered stats stay apart, as everywhere else.
 */
export function runningTotal(stat: 'goals' | 'assists', playerId: string, isSub: boolean, earlier: StatLine[], plays: Play[]): number {
  const before = earlier
    .filter((l) => l.playerId === playerId && l.isSub === isSub)
    .reduce((n, l) => n + (stat === 'goals' ? l.goals : l.assists + l.assists2), 0);
  const tonight = plays.filter((p) => p.type === 'GOAL' && (stat === 'goals' ? p.scorerId === playerId : p.assistId === playerId || p.assist2Id === playerId));
  return before + tonight.length;
}

/** Stat lines from the season's finished games of the same type, before this game. */
function earlierLines(game: Game, games: Game[]): Promise<StatLine[]> {
  // Under `season:<id>:` so saving any game in the season drops it.
  return cached(`season:${game.seasonId}:stream-lines:${game.id}`, 60_000, async () => {
    const before = games.filter((g) => g.id !== game.id && g.type === game.type && g.status === 'FINAL' && g.date <= game.date);
    const lines = await Promise.all(before.map((g) => query<StatLine>(`GAME#${g.id}`, { prefix: prefixes.lines })));
    return lines.flat();
  });
}

/** What the lower third says about the latest goal entered. */
async function goalCard(game: Game, games: Game[], plays: Play[]) {
  const goal = plays.filter((p) => p.type === 'GOAL').at(-1);
  if (!goal?.scorerId) return null;
  const [lineups, earlier, players] = await Promise.all([
    query<Lineup>(`GAME#${game.id}`, { prefix: prefixes.lineups }),
    earlierLines(game, games),
    loadPlayers(),
  ]);
  const person = (playerId: string, stat: 'goals' | 'assists') => {
    const line = lineups.find((l) => l.playerId === playerId);
    return {
      id: playerId,
      name: players.find((p) => p.id === playerId)?.displayName ?? playerId,
      jersey: line?.jersey ?? null,
      total: runningTotal(stat, playerId, line?.isSub ?? false, earlier, plays),
    };
  };
  return {
    id: goal.id,
    teamId: goal.teamId,
    hatTrick: isHatTrick(goal, plays),
    scorer: person(goal.scorerId, 'goals'),
    assists: [goal.assistId, goal.assist2Id].filter((a): a is string => !!a).map((a) => person(a, 'assists')),
  };
}

/** True for a player's third (or later) goal of the night. */
export function isHatTrick(goal: Play, plays: Play[]): boolean {
  const theirs = plays.filter((p) => p.type === 'GOAL' && p.scorerId === goal.scorerId);
  return !!goal.scorerId && theirs.findIndex((p) => p.id === goal.id) >= 2;
}

const lineupsOf = (gameId: string) => query<Lineup>(`GAME#${gameId}`, { prefix: prefixes.lineups });

/** A player's name and jersey as they are in this game. */
async function who(playerId: string, lineups: Lineup[]) {
  const players = await loadPlayers();
  return { id: playerId, name: players.find((p) => p.id === playerId)?.displayName ?? playerId, jersey: lineups.find((l) => l.playerId === playerId)?.jersey ?? null };
}

async function penaltyCard(game: Game, plays: Play[]) {
  const penalty = plays.filter((p) => p.type === 'PENALTY').at(-1);
  if (!penalty?.penalizedId) return null;
  return {
    id: penalty.id,
    teamId: penalty.teamId,
    player: await who(penalty.penalizedId, await lineupsOf(game.id)),
    minutes: penalty.minutes ?? 0,
    infraction: penalty.infraction ?? '',
  };
}

/** The numbers shown for a skater or a goalie, as [label, value] pairs. */
function statCells(t: Totals, goalie: boolean): [string, string][] {
  const cells: [string, number | string][] = goalie
    ? [['GP', t.gp], ['W', t.w], ['L', t.l], ['GAA', t.gaa.toFixed(2)], ['SO', t.so]]
    : [['GP', t.gp], ['G', t.goals], ['A', t.assists], ['PTS', t.points], ['PIM', t.pim]];
  return cells.map(([label, v]) => [label, String(v)]);
}

/**
 * This season and career for one player in tonight's lineup. Career is Fall or Spring, matching the
 * season, and sub stats stay apart. Before Final, a skater's numbers include tonight so far.
 */
async function spotlightCard(game: Game, games: Game[], plays: Play[], playerId: string) {
  const lineups = await lineupsOf(game.id);
  const line = lineups.find((l) => l.playerId === playerId);
  if (!line) return null;
  const goalie = line.role === 'GOALIE';
  const [mine, seasons, lines, totals] = await Promise.all([
    cached(`player:${playerId}:stream`, 30_000, () => query<Record<string, unknown>>(`PLAYER#${playerId}`)),
    cached('stream:seasons', 60_000, listSeasons),
    seasonStatLines(game.seasonId, games),
    cached(`season:${game.seasonId}:stream-totals`, 60_000, () => seasonTotals(game.seasonId)),
  ]);
  const type = seasons.find((s) => s.id === game.seasonId)?.type;
  const sameType = new Set(seasons.filter((s) => s.type === type).map((s) => s.id));
  const career = <T extends { seasonId: string }>(prefix: string) =>
    mine.filter((i) => String(i.SK).startsWith(prefix) && sameType.has((i as unknown as T).seasonId)) as unknown as T[];

  const stats = (l: StatLine[], t: SeasonTotal[]) => {
    const found = aggregatePlayerStats(l.filter((x) => x.playerId === playerId), { gameType: 'ALL' }, t.filter((x) => x.playerId === playerId))[0];
    const sum = { ...(found ?? aggregatePlayerStats([blankLine(game, line)], { gameType: 'ALL' })[0]!)[line.isSub ? 'sub' : 'rostered'] };
    if (!goalie && game.status !== 'FINAL') {
      const goals = plays.filter((p) => p.type === 'GOAL');
      const g = goals.filter((p) => p.scorerId === playerId).length;
      const a = goals.filter((p) => p.assistId === playerId || p.assist2Id === playerId).length;
      sum.gp++;
      sum.goals += g;
      sum.assists += a;
      sum.points += g + a;
      sum.pim += plays.filter((p) => p.type === 'PENALTY' && p.penalizedId === playerId).reduce((n, p) => n + (p.minutes ?? 0), 0);
    }
    return statCells(sum, goalie);
  };
  return {
    teamId: line.teamId,
    player: await who(playerId, lineups),
    rows: [
      { label: line.isSub ? 'Season (sub)' : 'This season', stats: stats(lines, totals) },
      { label: 'Career', stats: stats(career<StatLine>(prefixes.lines), career<SeasonTotal>(prefixes.totals)) },
    ],
  };
}

/** An empty line, so a player with no games yet still gets a row of zeros. */
const blankLine = (game: Game, l: Lineup): StatLine => ({
  playerId: l.playerId, teamId: l.teamId, opponentId: '', isSub: l.isSub, gameId: game.id, seasonId: game.seasonId, date: game.date, gameType: game.type,
  role: l.role, gp: false, goals: 0, assists: 0, assists2: 0, pim: 0, w: 0, l: 0, ga: 0, enga: 0, so: 0, gameResult: 'REG',
});

/** Win, regulation loss and overtime or shootout loss from the season's finished regular games. */
export function teamRecord(teamId: string, games: Game[]): string {
  const played = games.filter((g) => g.type === 'REGULAR' && g.status === 'FINAL' && (g.homeTeamId === teamId || g.awayTeamId === teamId));
  const wins = played.filter((g) => g.winnerTeamId === teamId).length;
  const late = played.filter((g) => g.winnerTeamId !== teamId && (g.result === 'OT' || g.result === 'SO')).length;
  return `${wins}-${played.length - wins - late}-${late}`;
}

/** A team's goalie tonight with their goals-against average over these lines; '' before their first decision. */
function goalieOf(teamId: string, lineups: Lineup[], lines: StatLine[], name: (id: string) => string) {
  const goalie = lineups.find((l) => l.teamId === teamId && l.role === 'GOALIE');
  if (!goalie) return null;
  const totals = aggregatePlayerStats(lines.filter((l) => l.playerId === goalie.playerId), { gameType: 'ALL' })[0]?.[goalie.isSub ? 'sub' : 'rostered'];
  return { name: name(goalie.playerId), gaa: totals && totals.gs > 0 ? totals.gaa.toFixed(2) : '' };
}

/** Each team's record, top three scorers and goalie going into the game. */
async function matchupCard(game: Game, games: Game[]) {
  const [lines, players, lineups] = await Promise.all([seasonStatLines(game.seasonId, games), loadPlayers(), lineupsOf(game.id)]);
  const name = (id: string) => players.find((p) => p.id === id)?.displayName ?? id;
  const earlier = lines.filter((l) => l.gameId !== game.id);
  const before = games.filter((g) => g.id !== game.id && g.date <= game.date);
  const side = (teamId: string) => ({
    record: teamRecord(teamId, before),
    leaders: aggregatePlayerStats(earlier.filter((l) => l.teamId === teamId && !l.isSub), { gameType: 'ALL' })
      .filter((s) => s.rostered.points > 0)
      .sort((a, b) => b.rostered.points - a.rostered.points || b.rostered.goals - a.rostered.goals)
      .slice(0, 3)
      .map((s) => ({ name: name(s.playerId), points: s.rostered.points })),
    goalie: goalieOf(teamId, lineups, earlier, name),
  });
  return { home: side(game.homeTeamId), away: side(game.awayTeamId) };
}

const ORDINALS = ['1st', '2nd', '3rd'];

/** Scorers and goalies, for between periods and after the game. */
async function summaryCard(state: StreamState, game: Game, games: Game[], plays: Play[]) {
  const [lineups, players, lines] = await Promise.all([lineupsOf(game.id), loadPlayers(), seasonStatLines(game.seasonId, games)]);
  const name = (id: string) => players.find((p) => p.id === id)?.displayName ?? id;
  const side = (teamId: string) => {
    const goals = new Map<string, number>();
    for (const p of plays) if (p.type === 'GOAL' && p.teamId === teamId && p.scorerId) goals.set(p.scorerId, (goals.get(p.scorerId) ?? 0) + 1);
    return { scorers: [...goals].map(([id, n]) => ({ name: name(id), goals: n })), goalie: goalieOf(teamId, lineups, lines, name) };
  };
  const late = game.result === 'OT' || game.result === 'SO' ? ` (${game.result})` : '';
  const label = game.status === 'FINAL' ? `Final${late}` : `End of ${ORDINALS[state.period - 1] ?? 'OT'}`;
  return { label, home: side(game.homeTeamId), away: side(game.awayTeamId) };
}

/** What the overlay draws in the lower third, or null when there is nothing to show. */
async function lowerThird(state: StreamState, game: Game, games: Game[], plays: Play[]) {
  if (state.lower === 'goal') {
    const goal = await goalCard(game, games, plays);
    return goal && { type: 'goal' as const, ...goal };
  }
  if (state.lower === 'penalty') {
    const penalty = await penaltyCard(game, plays);
    return penalty && { type: 'penalty' as const, ...penalty };
  }
  if (state.lower === 'spotlight') {
    const card = state.spotlight.playerId ? await spotlightCard(game, games, plays, state.spotlight.playerId) : null;
    return card && { type: 'spotlight' as const, ...card };
  }
  if (state.lower === 'matchup') return { type: 'matchup' as const, ...(await matchupCard(game, games)) };
  if (state.lower === 'summary') return { type: 'summary' as const, ...(await summaryCard(state, game, games, plays)) };
  if (state.lower === 'announcers') {
    const people = (await cached('stream:announcers', 3000, savedAnnouncers)).filter((a) => a.show && a.name);
    return people.length ? { type: 'announcers' as const, people: people.map(({ show: _s, ...p }) => p) } : null;
  }
  if (state.lower === 'interview') return state.interview.name ? { type: 'interview' as const, ...state.interview } : null;
  if (state.lower === 'announcement') return state.announcement.title ? { type: 'announcement' as const, ...state.announcement } : null;
  return null;
}

const gamesOf = (seasonId: string) => cached(`season:${seasonId}:stream-games`, 5000, () => seasonGames(seasonId));

async function pickGame(id: string | undefined): Promise<Game | undefined> {
  if (id) {
    const g = await getItem<Game>(keys.game(id));
    if (!g) throw new HttpError(404, `No game ${id}`);
    return strip(g) as Game;
  }
  const seasons = (await cached('stream:seasons', 60_000, listSeasons)).slice(0, 3);
  const games = (await Promise.all(seasons.map((s) => gamesOf(s.id)))).flat();
  const pick = featuredGame(games, leagueDate());
  if (!pick) return undefined;
  const g = await getItem<Game>(keys.game(pick.id));
  return g ? (strip(g) as Game) : pick;
}

/** The saved settings, with the previewed lower third (and spotlight player) swapped in. */
function previewing(state: StreamState, preview?: string, player?: string): StreamState {
  if (!preview || preview === 'off' || !LOWER.includes(preview as LowerThird)) return state;
  return { ...state, lower: preview as LowerThird, spotlight: player ? { playerId: player.slice(0, SPOTLIGHT.playerId) } : state.spotlight };
}

/**
 * GET /broadcast/now?game=<id>: everything the overlay draws. Public and read-only.
 * `preview=<lower third>` returns that lower third whether or not it is switched on (`player=<id>`
 * picks who the spotlight preview shows).
 */
const nowRoute: Handler = async (event) => {
  const { preview, player } = event.queryStringParameters ?? {};
  const game = await pickGame(event.queryStringParameters?.game || undefined);
  if (!game) return respond(200, { game: null });
  const [events, state, games, teams] = await Promise.all([
    query<PlayEvent>(`GAME#${game.id}`, { prefix: prefixes.events }),
    streamState(game.id),
    gamesOf(game.seasonId),
    cached('stream:teams', 60_000, listTeams),
  ]);
  const plays = applyEvents(events);
  const totals = score(game, plays);
  const wins = seriesWins(game, games);
  const team = (teamId: string, side: 'home' | 'away') => ({
    id: teamId,
    name: teams.find((t) => t.id === teamId)?.name ?? teamId,
    score: totals[side] + (game.status === 'FINAL' && game.result === 'SO' && game.winnerTeamId === teamId ? 1 : 0),
    skaters: side === 'home' ? state.homeSkaters : state.awaySkaters,
    seriesWins: wins ? wins[side] : null,
  });
  return respond(200, {
    game: { id: game.id, seasonId: game.seasonId, type: game.type, status: game.status, result: game.result ?? null },
    period: state.period,
    home: team(game.homeTeamId, 'home'),
    away: team(game.awayTeamId, 'away'),
    goals: plays.filter((p) => p.type === 'GOAL').map((p) => ({ id: p.id, teamId: p.teamId, hatTrick: isHatTrick(p, plays) })),
    lower: await lowerThird(previewing(state, preview, player), game, games, plays),
  });
};

/** PUT /games/:id/stream: change the period, skaters on ice, or the lower third. Any signed-in player, like scoring. */
const setStreamRoute: Handler = async (event, { id }) => {
  await requireCaller(event);
  const game = await getItem<Game>(keys.game(id!));
  if (!game) throw new HttpError(404, `No game ${id}`);
  const body = parseBody(event);
  const next = await streamState(id!);
  for (const [field, [min, max]] of Object.entries(LIMITS) as [keyof typeof LIMITS, [number, number]][]) {
    const v = body[field];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new HttpError(400, `${field} must be ${min} to ${max}`);
    next[field] = v as number;
  }
  if (body.lower !== undefined) {
    if (!LOWER.includes(body.lower as LowerThird)) throw new HttpError(400, `lower must be one of ${LOWER.join(', ')}`);
    next.lower = body.lower as LowerThird;
  }
  if (body.interview !== undefined) next.interview = words(body.interview, PERSON);
  if (body.announcement !== undefined) next.announcement = words(body.announcement, ANNOUNCEMENT);
  if (body.spotlight !== undefined) next.spotlight = words(body.spotlight, SPOTLIGHT);
  await putItem({ ...next, ...keys.stream(id!) });
  return respond(200, { stream: next });
};

const announcersRoute: Handler = async () => respond(200, { announcers: await savedAnnouncers() });

/** PUT /broadcast/announcers: replace the saved list. Any signed-in player, like the rest of the stream. */
const setAnnouncersRoute: Handler = async (event) => {
  await requireCaller(event);
  const list = parseBody(event).announcers;
  if (!Array.isArray(list) || list.length > MAX_ANNOUNCERS) throw new HttpError(400, `announcers must be a list of up to ${MAX_ANNOUNCERS}`);
  const announcers: Announcer[] = list.map((a) => ({ ...words(a, PERSON), show: (a as Announcer)?.show === true }));
  const item = { announcers, ...keys.announcers() };
  await putItem(item);
  forgetCached('stream:announcers');
  return respond(200, { announcers });
};

export const broadcastRoutes: [string, string, Handler][] = [
  ['GET', '/broadcast/now', nowRoute],
  ['PUT', '/games/:id/stream', setStreamRoute],
  ['GET', '/broadcast/announcers', announcersRoute],
  ['PUT', '/broadcast/announcers', setAnnouncersRoute],
];
