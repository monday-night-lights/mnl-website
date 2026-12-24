// The stream overlay (docs/broadcast.md): one public read that the overlay polls, and the few
// things a scorekeeper sets for it that are not plays.
import type { Game, Lineup, Play, PlayEvent, StatLine } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { applyEvents, score } from '../engine/plays.js';
import { loadPlayers, requireCaller } from './auth.js';
import { getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { cached, listSeasons, listTeams, seasonGames } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

export interface StreamState {
  /** 1-3, or 4 for overtime. */
  period: number;
  /** Skaters on the ice, not counting the goalie: 5 is full strength, 6 means the goalie is pulled. */
  homeSkaters: number;
  awaySkaters: number;
  /** The lower third about the latest goal is on screen. */
  lastGoal: boolean;
}

const DEFAULT_STATE: StreamState = { period: 1, homeSkaters: 5, awaySkaters: 5, lastGoal: false };
const LIMITS: Record<'period' | 'homeSkaters' | 'awaySkaters', [number, number]> = { period: [1, 4], homeSkaters: [3, 6], awaySkaters: [3, 6] };

export async function streamState(gameId: string): Promise<StreamState> {
  const item = await getItem<StreamState>(keys.stream(gameId));
  return {
    period: item?.period ?? DEFAULT_STATE.period,
    homeSkaters: item?.homeSkaters ?? DEFAULT_STATE.homeSkaters,
    awaySkaters: item?.awaySkaters ?? DEFAULT_STATE.awaySkaters,
    lastGoal: item?.lastGoal ?? DEFAULT_STATE.lastGoal,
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

/** GET /broadcast/now?game=<id>: everything the scorebug draws. Public and read-only. */
const nowRoute: Handler = async (event) => {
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
    lastGoal: state.lastGoal ? await goalCard(game, games, plays) : null,
  });
};

/** PUT /games/:id/stream: change the period, a team's skaters on ice, or the goal lower third. Any signed-in player, like scoring. */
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
  if (body.lastGoal !== undefined) {
    if (typeof body.lastGoal !== 'boolean') throw new HttpError(400, 'lastGoal must be true or false');
    next.lastGoal = body.lastGoal;
  }
  await putItem({ ...next, ...keys.stream(id!) });
  return respond(200, { stream: next });
};

export const broadcastRoutes: [string, string, Handler][] = [
  ['GET', '/broadcast/now', nowRoute],
  ['PUT', '/games/:id/stream', setStreamRoute],
];
