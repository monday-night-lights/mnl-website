// The stream overlay (docs/broadcast.md): one public read that the overlay polls, and the few
// things a scorekeeper sets for it that are not plays.
import type { Game, Lineup, Play, PlayEvent, StatLine } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { applyEvents, score } from '../engine/plays.js';
import { loadPlayers, requireCaller } from './auth.js';
import { getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { cached, forgetCached, listSeasons, listTeams, seasonGames } from './read.js';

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
}

const LOWER = ['off', 'announcers', 'goal', 'interview', 'announcement'] as const;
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

async function savedAnnouncers(): Promise<Announcer[]> {
  return (await getItem<{ announcers: Announcer[] }>(keys.announcers()))?.announcers ?? [];
}

const DEFAULT_STATE: StreamState = { period: 1, homeSkaters: 5, awaySkaters: 5, lower: 'off', interview: words(undefined, PERSON), announcement: words(undefined, ANNOUNCEMENT) };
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
    scorer: person(goal.scorerId, 'goals'),
    assists: [goal.assistId, goal.assist2Id].filter((a): a is string => !!a).map((a) => person(a, 'assists')),
  };
}

/** What the overlay draws in the lower third, or null when there is nothing to show. */
async function lowerThird(state: StreamState, game: Game, games: Game[], plays: Play[]) {
  if (state.lower === 'goal') {
    const goal = await goalCard(game, games, plays);
    return goal && { type: 'goal' as const, ...goal };
  }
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

/**
 * GET /broadcast/now?game=<id>: everything the overlay draws. Public and read-only.
 * `preview=goal` or `preview=announcers` returns that lower third whether or not it is switched on.
 */
const nowRoute: Handler = async (event) => {
  const preview = event.queryStringParameters?.preview;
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
    goals: plays.filter((p) => p.type === 'GOAL').map((p) => ({ id: p.id, teamId: p.teamId })),
    lower: await lowerThird(preview === 'goal' || preview === 'announcers' ? { ...state, lower: preview } : state, game, games, plays),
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
