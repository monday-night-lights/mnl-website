import type {
  Game,
  GameResult,
  Lineup,
  Player,
  PlayerProfile,
  PlayEvent,
  RosterStint,
  SeasonEntry,
  SeasonTeam,
  SeasonTotal,
  SkateNight,
  StatLine,
} from '../model/types.js';
import { PREFERRED_POSITIONS, SKATE_DAYS } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { scoreFromLines } from '../engine/scores.js';
import { aggregatePlayerStats, skaterOrder, type PlayerStats } from '../engine/player-stats.js';
import { milestonesFor, sortMilestones } from '../engine/milestones.js';
import { applyEvents, possibleDuplicateGoals, score } from '../engine/plays.js';
import { isSubFor } from '../engine/roster.js';
import { computeStandings } from '../engine/standings.js';
import { computeElo } from '../engine/elo.js';
import { eloImageRoute } from './elo-image.js';
import { finalizeGame } from '../engine/statlines.js';
import { threeStars, type StarVote } from '../engine/stars.js';
import { forgetPlayers, loadPlayers, requireAdmin, requireCaller, type Caller } from './auth.js';
import { batchWrite, getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { newId, slug } from './ids.js';
import { decodeJpeg, removePhoto, savePhoto } from './photos.js';
import { ensureLogin } from './logins.js';
import {
  cached,
  forgetCached,
  getSeason,
  listSeasons,
  listTeams,
  publicPlayer,
  seasonGames,
  seasonSlots,
  seasonStatLines,
  seasonTotals,
} from './read.js';
import { cleanPlay } from './validate.js';
import { scheduleRoutes } from './schedule.js';
import { seasonSetupRoutes } from './season-setup.js';
import { draftRoutes } from './draft.js';
import { tradeRoutes } from './trades.js';
import { awardRoutes } from './awards.js';
import { duesRoutes } from './dues.js';
import { paymentEmailRoutes } from './payment-email.js';
import { paymentHistoryRoutes } from './payment-history.js';
import { seasonDuesRoutes } from './season-dues.js';
import { fantasyAdminRoutes } from './fantasy-admin.js';
import { teamStyleRoutes } from './team-styles.js';
import { franchiseRoutes } from './franchise.js';
import { recordsRoutes } from './records.js';
import { fantasyRoutes } from './fantasy.js';
import { pickemRoutes } from './pickems.js';
import { calendarRoutes } from './calendar.js';
import { broadcastRoutes, streamState } from './broadcast.js';
import { lotteryRoutes } from './lottery.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

const READ_CACHE_SECONDS = 15;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

// ---------------------------------------------------------------------------
// Public reads
// ---------------------------------------------------------------------------

const listSeasonsRoute: Handler = async () =>
  respond(200, { seasons: (await listSeasons()).filter((s) => !s.unlisted).map(strip) }, 60);

const standingsRoute: Handler = async (_e, { id }) => {
  const season = await getSeason(id!);
  const data = await cached(`season:${id}:standings`, READ_CACHE_SECONDS * 1000, async () => {
    const [seasonTeams, games, teams] = await Promise.all([
      query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams }),
      seasonGames(id!),
      listTeams(),
    ]);
    const lines = await seasonStatLines(id!, games);
    // SeasonTeam.order is the team's place in the draft order (tiebreaker of last resort).
    const draftPosition = Object.fromEntries(seasonTeams.filter((t) => t.order).map((t) => [t.teamId, t.order!]));
    const standings = computeStandings(season, seasonTeams.map((t) => t.teamId), games, lines, { draftPosition });
    const elo = computeElo(seasonTeams.map((t) => t.teamId), games, lines);
    return { standings, elo, teams: teams.map(strip) };
  });
  return respond(200, { season: strip(season), ...data }, READ_CACHE_SECONDS);
};

const seasonPlayersRoute: Handler = async (event, { id }) => {
  const season = await getSeason(id!);
  const gameType = event.queryStringParameters?.gameType === 'PLAYOFF' ? 'PLAYOFF' : 'REGULAR';
  const data = await cached(`season:${id}:players:${gameType}`, READ_CACHE_SECONDS * 1000, async () => {
    const [games, totals, players] = await Promise.all([seasonGames(id!), seasonTotals(id!), loadPlayers()]);
    const lines = await seasonStatLines(id!, games);
    const stats = aggregatePlayerStats(lines, { gameType, groupBy: 'player-team' }, totals);
    const goalies = new Set(lines.filter((l) => l.role === 'GOALIE').map((l) => l.playerId));
    for (const t of totals) if (t.gs > 0) goalies.add(t.playerId);
    const byId = new Map(players.map((p) => [p.id, p]));
    const rows = stats
      .filter((s) => byId.get(s.playerId)?.hidden !== true)
      .map((s) => ({ ...s, displayName: byId.get(s.playerId)?.displayName ?? s.playerId, isGoalie: goalies.has(s.playerId) }))
      .sort((a, b) => skaterOrder(a.rostered, b.rostered));
    return rows;
  });
  return respond(200, { season: strip(season), gameType, players: data }, READ_CACHE_SECONDS);
};

/**
 * A game marked LIVE before its night with no plays logged was started by mistake (for example a lineup set
 * on an old version of the app). Put it back to Scheduled so nobody has to fix it by hand.
 */
async function healFutureLive<T extends Game>(game: T): Promise<T> {
  if (game.status !== 'LIVE' || game.date <= todayET()) return game;
  if ((await loadEvents(game.id)).length) return game;
  const back = { ...(strip(game) as Game), status: 'SCHEDULED' as const };
  await saveGame(back);
  return { ...game, status: 'SCHEDULED' };
}

const seasonGamesRoute: Handler = async (_e, { id }) => {
  const [rawGames, slots] = await Promise.all([seasonGames(id!), seasonSlots(id!)]);
  const games = await Promise.all(rawGames.map((g) => healFutureLive(g)));
  return respond(200, { games: games.map(strip), slots: slots.map(strip) }, READ_CACHE_SECONDS);
};

/** Roster stints for a season with player names, so the scorekeeper page can offer each team's players. */
const seasonRostersRoute: Handler = async (_e, { id }) => {
  await getSeason(id!);
  const data = await cached(`season:${id}:rosters`, READ_CACHE_SECONDS * 1000, async () => {
    const [stints, players, entries, seasonTeams] = await Promise.all([
      query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints }),
      loadPlayers(),
      query<SeasonEntry>(`SEASON#${id}`, { prefix: prefixes.entries }),
      query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams }),
    ]);
    const salary = new Map(entries.filter((e) => e.salary !== undefined).map((e) => [e.playerId, e.salary]));
    const names = new Map(players.map((p) => [p.id, p.displayName]));
    const gms = Object.fromEntries(seasonTeams.filter((t) => t.gmPlayerIds?.length).map((t) => [t.teamId, t.gmPlayerIds]));
    const rosters = stints.map((s) => ({
      teamId: s.teamId,
      playerId: s.playerId,
      displayName: names.get(s.playerId) ?? s.playerId,
      position: s.position,
      jersey: s.jersey,
      ...(salary.has(s.playerId) ? { salary: salary.get(s.playerId) } : {}),
      draftRound: s.draftRound,
      draftPick: s.draftPick,
      startDate: s.startDate,
      endDate: s.endDate,
    }));
    return { rosters, gms };
  });
  return respond(200, data, READ_CACHE_SECONDS);
};

/** Everyone who has been on a team's roster in any season (that is, drafted). Everyone else is a sub. */
const rosteredPlayerIds = () =>
  cached('players:rostered', 60_000, async () => {
    const seasons = await listSeasons();
    const all = await Promise.all(seasons.map((s) => query<RosterStint>(`SEASON#${s.id}`, { prefix: prefixes.stints })));
    return new Set(all.flat().map((st) => st.playerId));
  });

/** Everyone on a roster in the newest public season (by start date). */
const activePlayerIds = () =>
  cached('players:active', 60_000, async () => {
    const seasons = (await listSeasons()).filter((s) => !s.unlisted);
    const current = [...seasons].sort((a, b) => ((a.startDate ?? '') < (b.startDate ?? '') ? 1 : -1))[0];
    if (!current) return new Set<string>();
    return new Set((await query<RosterStint>(`SEASON#${current.id}`, { prefix: prefixes.stints })).map((st) => st.playerId));
  });

const listPlayersRoute: Handler = async () => {
  const [players, rostered, active] = await Promise.all([loadPlayers(), rosteredPlayerIds(), activePlayerIds()]);
  return respond(
    200,
    {
      players: players
        .filter((p) => !p.hidden)
        .map((p) => ({ ...publicPlayer(p), rostered: rostered.has(p.id) && !p.subOnly, active: active.has(p.id) && !p.subOnly }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    },
    60,
  );
};

type SeasonLine = { regular: PlayerStats[]; playoffs: PlayerStats[] };

const PLAYER_CACHE_SECONDS = 30;

const playerRoute: Handler = async (_e, { id }) => {
  // One player page reads their whole partition (every game line); keep a short copy so repeat visits are instant.
  const body = await cached(`player:${id}`, PLAYER_CACHE_SECONDS * 1000, () => buildPlayer(id!));
  return respond(200, body, PLAYER_CACHE_SECONDS);
};

async function buildPlayer(id: string) {
  const items = await query<Record<string, unknown>>(`PLAYER#${id}`);
  const meta = items.find((i) => i.SK === 'META') as (Player & { SK: string }) | undefined;
  if (!meta) throw new HttpError(404, `No player ${id}`);
  const awards = items
    .filter((i) => String(i.SK).startsWith(prefixes.awards))
    .sort((a, b) => (String(a.SK) < String(b.SK) ? 1 : -1)) // newest year first
    .map((i) => strip(i));
  const lines = items.filter((i) => String(i.SK).startsWith(prefixes.lines)) as unknown as StatLine[];
  const totals = items.filter((i) => String(i.SK).startsWith(prefixes.totals)) as unknown as SeasonTotal[];
  const [seasons, allTeams] = await Promise.all([listSeasons(), cached('teams:all', 5 * 60_000, listTeams)]);
  const bySeason = new Map(seasons.map((s) => [s.id, s]));

  const seasonIds = [...new Set([...lines.map((l) => l.seasonId), ...totals.map((t) => t.seasonId)])];
  const perSeason = seasonIds
    .map((sid) => {
      const l = lines.filter((x) => x.seasonId === sid);
      const t = totals.filter((x) => x.seasonId === sid);
      const season = bySeason.get(sid);
      const one = (gameType: 'REGULAR' | 'PLAYOFF'): PlayerStats[] =>
        aggregatePlayerStats(l, { gameType, groupBy: 'player-team' }, t);
      const line: SeasonLine = { regular: one('REGULAR'), playoffs: one('PLAYOFF') };
      return { seasonId: sid, name: season?.name ?? sid, type: season?.type, year: season?.year ?? 0, ...line };
    })
    .sort((a, b) => b.year - a.year);

  // Fall rolls into all-time stats; Spring has its own career line.
  const career = (type: 'FALL' | 'SPRING') => {
    const sids = new Set(perSeason.filter((s) => s.type === type).map((s) => s.seasonId));
    const l = lines.filter((x) => sids.has(x.seasonId));
    const t = totals.filter((x) => sids.has(x.seasonId));
    const pick = (gameType: 'REGULAR' | 'PLAYOFF') => aggregatePlayerStats(l, { gameType }, t)[0] ?? null;
    return { regular: pick('REGULAR'), playoffs: pick('PLAYOFF') };
  };

  return {
    player: publicPlayer(strip(meta) as Player),
    career: { FALL: career('FALL'), SPRING: career('SPRING') },
    seasons: perSeason,
    awards,
    teams: Object.fromEntries(allTeams.map((t) => [t.id, t.name])),
    games: lines.sort((a, b) => (a.date < b.date ? 1 : -1)),
  };
}

async function loadGame(id: string) {
  const game = await getItem<Game>(keys.game(id));
  if (!game) throw new HttpError(404, `No game ${id}`);
  return strip(game) as Game;
}

async function loadEvents(id: string, after?: string) {
  return query<PlayEvent>(`GAME#${id}`, after ? { prefix: prefixes.events, after: `${prefixes.events}${after}` } : { prefix: prefixes.events });
}

const gameRoute: Handler = async (_e, { id }) => {
  const game = await healFutureLive(await loadGame(id!));
  const [lineups, events, players, stream, lines] = await Promise.all([
    query<Lineup>(`GAME#${id}`, { prefix: prefixes.lineups }),
    loadEvents(id!),
    loadPlayers(),
    streamState(id!),
    // Finished games carry each player's box score line (also on older seasons that have a game log).
    game.status === 'FINAL' ? query<StatLine>(`GAME#${id}`, { prefix: prefixes.lines }) : Promise.resolve([] as StatLine[]),
  ]);
  const plays = applyEvents(events);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  return respond(200, {
    game: strip(game),
    lineups: lineups.map((l) => ({ ...strip(l), displayName: names.get(l.playerId) ?? l.playerId })),
    lines: lines.map((l) => ({ ...strip(l), displayName: names.get(l.playerId) ?? l.playerId })),
    // Who entered a play is an email address; the public page does not need it.
    plays: plays.map(({ enteredBy: _a, updatedBy: _b, ...rest }) => rest),
    score: score(game, plays),
    stream,
    possibleDuplicates: possibleDuplicateGoals(plays).map(([a, b]) => [a.id, b.id]),
    lastEventId: events.length ? strip(events[events.length - 1]!).eventId : null,
  });
};

/** Career milestones the players on a game's two teams are close to, for the game preview. */
const gameMilestonesRoute: Handler = async (_e, { id }) => {
  const game = await loadGame(id!);
  const body = await cached(`game:${id}:milestones`, PLAYER_CACHE_SECONDS * 1000, async () => {
    if (game.status === 'FINAL') return { milestones: [] };
    const [stints, season] = await Promise.all([query<RosterStint>(`SEASON#${game.seasonId}`, { prefix: prefixes.stints }), getSeason(game.seasonId)]);
    const mine = stints.filter((s) => (s.teamId === game.homeTeamId || s.teamId === game.awayTeamId) && !s.endDate);
    const type = season.type === 'SPRING' ? 'SPRING' : 'FALL';
    const found = await Promise.all(
      mine.map(async (s) => {
        const p = await cached(`player:${s.playerId}`, PLAYER_CACHE_SECONDS * 1000, () => buildPlayer(s.playerId));
        return milestonesFor(s.playerId, s.teamId, p.career[type].regular?.rostered ?? null, s.position === 'GOALIE').map((m) => ({ ...m, displayName: p.player.displayName }));
      }),
    );
    return { milestones: sortMilestones(found.flat()) };
  });
  return respond(200, body, PLAYER_CACHE_SECONDS);
};

/** Polling: only events newer than the last one a phone has seen. */
const eventsRoute: Handler = async (event, { id }) => {
  const events = await loadEvents(id!, text(event.queryStringParameters?.after));
  return respond(200, {
    events: events.map(strip),
    lastEventId: events.length ? strip(events[events.length - 1]!).eventId : null,
  });
};

// ---------------------------------------------------------------------------
// Scorekeeping (any signed-in league player)
// ---------------------------------------------------------------------------

const meRoute: Handler = async (event) => {
  const c = await requireCaller(event);
  return respond(200, { email: c.email, name: c.name, player: c.player ? publicPlayer(c.player) : null, isAdmin: c.isAdmin });
};

const who = (c: Caller) => c.player?.id ?? c.email;

async function openGame(id: string): Promise<Game> {
  const game = await loadGame(id);
  if (game.status === 'FINAL') throw new HttpError(409, 'This game is final. Reopen it to make changes.', 'GAME_FINAL');
  return game;
}

/** Keep the season's schedule copy of a game in step with the game record. */
async function saveGame(game: Game) {
  await putItem({ ...game, ...keys.game(game.id) });
  await putItem({ ...game, ...keys.seasonGame(game.seasonId, game.date, game.id) });
  forgetCached(`season:${game.seasonId}:`);
  forgetCached('player:');
}

/** Today's date in the league's time zone (YYYY-MM-DD). */
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

/** A game only goes live on its own night or later; setting a lineup ahead of time must not make it LIVE. */
const goLive = async (game: Game) => {
  if (game.status === 'SCHEDULED' && game.date <= todayET()) await saveGame({ ...game, status: 'LIVE' });
};

const startRoute: Handler = async (event, { id }) => {
  await requireCaller(event);
  const game = await openGame(id!);
  if (game.date > todayET()) throw new HttpError(409, `This game is on ${game.date}. It can be started on game night.`, 'GAME_NOT_YET');
  await goLive(game);
  return respond(200, { game: { ...game, status: 'LIVE' } });
};

const setLineupRoute: Handler = async (event, { id }) => {
  await requireCaller(event);
  const game = await openGame(id!);
  const b = parseBody(event);
  const teamId = text(b.teamId);
  const playerId = text(b.playerId);
  const role = b.role === 'GOALIE' ? 'GOALIE' : 'SKATER';
  if (teamId !== game.homeTeamId && teamId !== game.awayTeamId) throw new HttpError(400, 'teamId is not in this game');
  if (!playerId || !(await getItem<Player>(keys.player(playerId)))) throw new HttpError(404, `No player ${playerId}`);
  await goLive(game);

  const stints = await query<RosterStint>(`SEASON#${game.seasonId}`, { prefix: prefixes.stints });
  const existing = await query<Lineup>(`GAME#${id}`, { prefix: prefixes.lineups });
  // A player is on one side per game.
  const other = existing.find((l) => l.playerId === playerId && l.teamId !== teamId);
  if (other) throw new HttpError(409, 'That player is already in the lineup for the other team', 'ALREADY_IN_GAME');

  const lineup: Lineup = {
    gameId: game.id,
    teamId,
    playerId,
    role,
    jersey: text(b.jersey),
    isSub: isSubFor(stints, playerId, teamId, game.date),
  };
  await putItem({ ...lineup, ...keys.lineup(game.id, teamId, playerId) });
  return respond(200, { lineup });
};

const removeLineupRoute: Handler = async (event, { id, teamId, playerId }) => {
  await requireCaller(event);
  const game = await openGame(id!);
  const events = applyEvents(await loadEvents(game.id));
  const used = events.some(
    (p) =>
      p.teamId === teamId &&
      [p.scorerId, p.assistId, p.assist2Id, p.penalizedId].includes(playerId),
  );
  if (used) throw new HttpError(409, 'That player is on a goal or penalty. Remove those plays first.', 'IN_USE');
  await batchWrite([], [keys.lineup(game.id, teamId!, playerId!)]);
  return respond(200, { removed: true });
};

/** Add, edit or delete a play. The log is append-only, so two phones never overwrite each other. */
const addEventRoute: Handler = async (event, { id }) => {
  const caller = await requireCaller(event);
  const game = await openGame(id!);
  const b = parseBody(event);
  const kind = b.kind;
  if (kind !== 'ADD' && kind !== 'EDIT' && kind !== 'DELETE') throw new HttpError(400, 'kind must be ADD, EDIT or DELETE');
  if (game.date > todayET()) throw new HttpError(409, `This game is on ${game.date}. Plays can be added on game night.`, 'GAME_NOT_YET');
  await goLive(game);

  const eventId = newId();
  const base = { eventId, gameId: game.id, enteredBy: who(caller), enteredAt: new Date().toISOString() };
  let ev: PlayEvent;
  if (kind === 'ADD') {
    const lineups = await query<Lineup>(`GAME#${id}`, { prefix: prefixes.lineups });
    // A phone may send its own playId so a retried tap cannot add the play twice.
    const playId = text(b.playId) ?? newId();
    ev = { kind, ...base, playId, play: cleanPlay(b.play, game, lineups) };
  } else {
    const playId = text(b.playId);
    if (!playId) throw new HttpError(400, 'playId is required');
    const plays = applyEvents(await loadEvents(game.id));
    if (!plays.some((p) => p.id === playId)) throw new HttpError(404, 'That play no longer exists');
    if (kind === 'EDIT') {
      const lineups = await query<Lineup>(`GAME#${id}`, { prefix: prefixes.lineups });
      ev = { kind, ...base, playId, play: cleanPlay(b.play, game, lineups) };
    } else {
      ev = { kind, ...base, playId };
    }
  }
  await putItem({ ...ev, ...keys.playEvent(game.id, eventId) }, { onlyIfNew: true });
  return respond(201, { event: ev });
};

const finalizeRoute: Handler = async (event, { id }) => {
  await requireCaller(event);
  const game = await openGame(id!);
  const b = parseBody(event);
  const result = b.result as GameResult;
  if (!['REG', 'OT', 'SO', 'FORFEIT'].includes(result)) throw new HttpError(400, 'result must be REG, OT, SO or FORFEIT');
  const [lineups, events] = await Promise.all([
    query<Lineup>(`GAME#${id}`, { prefix: prefixes.lineups }),
    loadEvents(game.id),
  ]);
  let done;
  try {
    done = finalizeGame(game, lineups.map(strip) as Lineup[], applyEvents(events), {
      result,
      winnerTeamId: text(b.winnerTeamId),
    });
  } catch (e) {
    throw new HttpError(422, (e as Error).message, 'CANNOT_FINALIZE');
  }
  const puts = done.statLines.flatMap((l) => [
    { ...l, ...keys.gameStatLine(l.gameId, l.teamId, l.playerId) },
    { ...l, ...keys.playerStatLine(l.playerId, l.date, l.gameId, l.teamId) },
  ]);
  await batchWrite(puts);
  const scored: Game = { ...done.game, ...scoreFromLines(done.game, done.statLines) };
  await saveGame(scored);
  forgetCached(`season:${game.seasonId}:`);
  forgetCached('player:');
  return respond(200, { game: scored, statLines: done.statLines });
};

/** Undo Final so a mistake can be fixed: stat lines are removed and the game goes back to Live. */
const reopenRoute: Handler = async (event, { id }) => {
  await requireCaller(event);
  const game = await loadGame(id!);
  if (game.status !== 'FINAL') return respond(200, { game });
  const lines = await query<StatLine>(`GAME#${id}`, { prefix: prefixes.lines });
  await batchWrite(
    [],
    lines.flatMap((l) => [keys.gameStatLine(l.gameId, l.teamId, l.playerId), keys.playerStatLine(l.playerId, l.date, l.gameId, l.teamId)]),
  );
  const { result: _r, winnerTeamId: _w, homeScore: _h, awayScore: _a, ...rest } = game;
  const reopened: Game = { ...(strip(rest) as Game), status: 'LIVE' };
  await saveGame(reopened);
  return respond(200, { game: reopened });
};

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

/** Add a player who is on no roster, e.g. an outside sub. Their stats are kept as sub stats automatically. */
const addPlayerRoute: Handler = async (event) => {
  await requireCaller(event);
  const b = parseBody(event);
  const displayName = text(b.displayName);
  if (!displayName) throw new HttpError(400, 'displayName is required');
  const players = await loadPlayers(0);
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const clash = players.filter((p) =>
    [p.displayName, p.fullName, ...(p.aliases ?? [])].filter(Boolean).some((n) => norm(n!) === norm(displayName)),
  );
  if (clash.length && b.force !== true) {
    throw new HttpError(409, `${clash.map((p) => p.displayName).join(', ')} already exists. Use them, or send force: true for a different person with the same name.`, 'DUPLICATE_NAME');
  }
  let id = slug(displayName) || 'player';
  const taken = new Set(players.map((p) => p.id));
  for (let n = 2; taken.has(id); n++) id = `${slug(displayName)}-${n}`;
  const player: Player = { id, displayName, fullName: text(b.fullName), aliases: [] };
  await putItem({ ...player, ...keys.playerDirectory(id) }, { onlyIfNew: true });
  await putItem({ ...player, ...keys.player(id) }, { onlyIfNew: true });
  forgetPlayers();
  return respond(201, { player: publicPlayer(player) });
};

/** Commissioner only: link a login email to a player, fix names and aliases. */
const patchPlayerRoute: Handler = async (event, { id }) => {
  const caller = await requireCaller(event);
  requireAdmin(caller);
  const cur = await getItem<Player>(keys.player(id!));
  if (!cur) throw new HttpError(404, `No player ${id}`);
  const b = parseBody(event);
  if ('isAdmin' in b && typeof b.isAdmin !== 'boolean') throw new HttpError(400, 'isAdmin must be true or false');
  if (typeof b.isAdmin === 'boolean' && b.isAdmin !== (cur.isAdmin === true) && caller.player?.id === id) {
    throw new HttpError(409, 'Ask another admin to change your own admin rights', 'OWN_ADMIN');
  }
  if ('hidden' in b && typeof b.hidden !== 'boolean') throw new HttpError(400, 'hidden must be true or false');
  if ('subOnly' in b && typeof b.subOnly !== 'boolean') throw new HttpError(400, 'subOnly must be true or false');
  const next: Player = {
    ...(strip(cur) as Player),
    displayName: text(b.displayName) ?? cur.displayName,
    fullName: b.fullName === null ? undefined : (text(b.fullName) ?? cur.fullName),
    email: b.email === null ? undefined : (text(b.email)?.toLowerCase() ?? cur.email),
    aliases: Array.isArray(b.aliases) ? b.aliases.map(String) : cur.aliases,
    isAdmin: typeof b.isAdmin === 'boolean' ? b.isAdmin : cur.isAdmin,
  };
  if (!next.isAdmin) delete next.isAdmin;
  if (typeof b.hidden === 'boolean') next.hidden = b.hidden;
  if (!next.hidden) delete next.hidden;
  if (typeof b.subOnly === 'boolean') next.subOnly = b.subOnly;
  if (!next.subOnly) delete next.subOnly;
  if (next.isAdmin && !next.email) {
    throw new HttpError(422, 'Link an email to this player first; admin rights belong to the sign-in with that email', 'NEEDS_EMAIL');
  }
  if (next.email) {
    const other = (await loadPlayers(0)).find((p) => p.id !== id && p.email?.toLowerCase() === next.email);
    if (other) throw new HttpError(409, `${next.email} is already linked to ${other.displayName}`);
  }
  await putItem({ ...next, ...keys.playerDirectory(id!) });
  await putItem({ ...next, ...keys.player(id!) });
  forgetCached('player:');
  forgetPlayers();
  // Linking an email also creates the login, so there is nothing for the player to set up.
  const login = next.email && next.email !== cur.email ? await ensureLogin(next.email) : undefined;
  return respond(200, { login, player: { ...publicPlayer(next), hasEmail: Boolean(next.email), isAdmin: next.isAdmin === true, hidden: next.hidden === true, subOnly: next.subOnly === true } });
};

/**
 * Nicknames. Anyone signed in with a player record can add one to anyone (it goes in as an AKA). The player
 * themselves, or the commissioner, can remove an AKA. Only the commissioner chooses the primary nickname that shows beside the name.
 * Body: { add?: "Spicy", remove?: "Spicy", primary?: "Spicy" | null }
 */
const nicknamesRoute: Handler = async (event, { id }) => {
  const caller = await requireCaller(event);
  if (!caller.player && !caller.isAdmin) throw new HttpError(403, 'Only league players can add nicknames', 'NOT_LINKED');
  const cur = await getItem<Player>(keys.player(id!));
  if (!cur) throw new HttpError(404, `No player ${id}`);
  const b = parseBody(event);
  const own = caller.player?.id === id || caller.isAdmin;
  const same = (a: string, c: string) => a.trim().toLowerCase() === c.trim().toLowerCase();
  const clean = (v: unknown, what: string): string => {
    if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${what} must be some text`);
    const t = v.trim().replace(/\s+/g, ' ');
    if (t.length > 30) throw new HttpError(400, `${what} is too long (30 characters at most)`);
    return t;
  };
  let nickname = cur.nickname;
  let akas = [...(cur.akas ?? [])];
  if ('add' in b) {
    const t = clean(b.add, 'The nickname');
    const known = [nickname ?? '', ...akas];
    if (!known.some((k) => k && same(k, t))) {
      if (akas.length >= 8) throw new HttpError(409, 'That player already has plenty of nicknames', 'TOO_MANY');
      akas.push(t);
    }
  }
  if ('remove' in b) {
    const t = clean(b.remove, 'The nickname');
    if (!own || (nickname && same(nickname, t) && !caller.isAdmin)) throw new HttpError(403, 'Only the commissioner can remove the main nickname; a player can remove their own AKAs', 'ADMIN_ONLY');
    akas = akas.filter((a) => !same(a, t));
    if (nickname && same(nickname, t)) nickname = undefined;
  }
  if ('primary' in b) {
    if (!caller.isAdmin) throw new HttpError(403, 'Only the commissioner can choose the main nickname', 'ADMIN_ONLY');
    const old = nickname;
    if (b.primary === null) nickname = undefined;
    else {
      const t = clean(b.primary, 'The nickname');
      nickname = t;
      akas = akas.filter((a) => !same(a, t));
    }
    if (old && (!nickname || !same(old, nickname)) && !akas.some((a) => same(a, old))) akas.push(old);
  }
  const next: Player = { ...(strip(cur) as Player) };
  if (nickname) next.nickname = nickname;
  else delete next.nickname;
  if (akas.length) next.akas = akas;
  else delete next.akas;
  await putItem({ ...next, ...keys.playerDirectory(id!) });
  await putItem({ ...next, ...keys.player(id!) });
  forgetCached('player:');
  forgetPlayers();
  return respond(200, { nickname: next.nickname ?? null, akas: next.akas ?? [] });
};

/** A player changes their own photo; the commissioner can change anyone's. The page sends a small square JPEG. */
const photoRoute: Handler = async (event, { id }) => {
  const caller = await requireCaller(event);
  if (caller.player?.id !== id) requireAdmin(caller);
  if (!(await getItem<Player>(keys.player(id!)))) throw new HttpError(404, `No player ${id}`);
  if (event.requestContext.http.method === 'DELETE') await removePhoto(id!);
  else await savePhoto(id!, decodeJpeg(parseBody(event).image));
  return respond(200, { ok: true });
};

/** A signed-in player edits their own public details. Send only the fields to change; null or empty clears one. */
const patchMyProfileRoute: Handler = async (event) => {
  const caller = await requireCaller(event);
  if (!caller.player) throw new HttpError(409, 'Your email is not linked to a player yet. Ask the commissioner.', 'NOT_LINKED');
  const b = parseBody(event);
  const cur = await getItem<Player>(keys.player(caller.player.id));
  if (!cur) throw new HttpError(404, `No player ${caller.player.id}`);
  const profile: PlayerProfile = { ...(cur.profile ?? {}) };
  const has = (k: string) => k in b;
  const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
  const clip = (v: unknown, name: string, max = 40): string | undefined => {
    if (empty(v)) return undefined;
    if (typeof v !== 'string') throw new HttpError(400, `${name} must be text`);
    if (v.trim().length > max) throw new HttpError(400, `${name} is too long (${max} characters at most)`);
    return v.trim() || undefined;
  };
  const set = <K extends keyof PlayerProfile>(k: K, v: PlayerProfile[K] | undefined) => {
    if (v === undefined) delete profile[k];
    else profile[k] = v;
  };
  for (const k of ['height', 'weight', 'hometown'] as const) if (has(k)) set(k, clip(b[k], k));
  if (has('shoots')) {
    if (!empty(b.shoots) && b.shoots !== 'L' && b.shoots !== 'R') throw new HttpError(400, 'shoots must be L or R');
    set('shoots', empty(b.shoots) ? undefined : (b.shoots as 'L' | 'R'));
  }
  if (has('positions')) {
    if (empty(b.positions)) set('positions', undefined);
    else {
      if (!Array.isArray(b.positions) || b.positions.some((x) => !(PREFERRED_POSITIONS as readonly unknown[]).includes(x))) {
        throw new HttpError(400, `positions must be from ${PREFERRED_POSITIONS.join(', ')}`);
      }
      set('positions', PREFERRED_POSITIONS.filter((x) => (b.positions as string[]).includes(x)));
    }
  }
  if (has('goalSong')) {
    const g = b.goalSong as { song?: unknown; artist?: unknown } | null;
    const song = g && typeof g === 'object' ? clip(g.song, 'song', 80) : undefined;
    const artist = g && typeof g === 'object' ? clip(g.artist, 'artist', 80) : undefined;
    set('goalSong', song ? { song, ...(artist ? { artist } : {}) } : undefined);
  }
  if (has('skateNights')) {
    if (empty(b.skateNights)) set('skateNights', undefined);
    else {
      if (!Array.isArray(b.skateNights) || b.skateNights.length > 14) throw new HttpError(400, 'skateNights must be a list of at most 14 nights');
      const nights = (b.skateNights as Array<Record<string, unknown>>).map((n) => {
        if (!n || !(SKATE_DAYS as readonly unknown[]).includes(n.day)) throw new HttpError(400, `day must be one of ${SKATE_DAYS.join(', ')}`);
        const location = clip(n.location, 'location');
        const team = clip(n.team, 'team');
        const skill = clip(n.skill, 'skill');
        return { day: n.day as SkateNight['day'], ...(location ? { location } : {}), ...(team ? { team } : {}), ...(skill ? { skill } : {}) };
      });
      set('skateNights', nights.sort((x, y) => SKATE_DAYS.indexOf(x.day) - SKATE_DAYS.indexOf(y.day)));
    }
  }
  const next: Player = { ...(strip(cur) as Player), profile };
  if (!Object.keys(profile).length) delete next.profile;
  await putItem({ ...next, ...keys.playerDirectory(next.id) });
  await putItem({ ...next, ...keys.player(next.id) });
  forgetCached('player:');
  forgetPlayers();
  return respond(200, { player: publicPlayer(next) });
};

/** Commissioner only: every player with whether an email is linked and whether they are an admin. Emails stay private. */
const adminPlayersRoute: Handler = async (event) => {
  requireAdmin(await requireCaller(event));
  const players = await loadPlayers(0);
  return respond(200, {
    players: players
      .map((p) => ({ ...publicPlayer(p), hasEmail: Boolean(p.email), isAdmin: p.isAdmin === true, hidden: p.hidden === true, subOnly: p.subOnly === true }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
  });
};

// ---------------------------------------------------------------------------
// Stars of the week: one ballot per game night (any signed-in league player votes)
// ---------------------------------------------------------------------------

/**
 * Voting for a game night closes for good once any game on a later night has started,
 * so each week's stars are locked in permanently.
 */
const votingOpen = (games: Game[], date: string) => !games.some((g) => g.date > date && g.status !== 'SCHEDULED');

/** The finished games on a game night, and everyone who played in them. */
async function gameNight(seasonId: string, date: string) {
  await getSeason(seasonId);
  const all = await seasonGames(seasonId);
  const games = all.filter((g) => g.date === date && g.status === 'FINAL');
  if (!games.length) throw new HttpError(404, `No finished games on ${date}`);
  const names = new Map((await loadPlayers()).map((p) => [p.id, p.displayName]));
  // One entry per player per team: someone who played for their own team and then subbed
  // for another team that night is two different candidates.
  const entries = new Map<string, { playerId: string; displayName: string; teamId: string; role: string; stats?: { g: number; a: number; pim: number; so: number; ga: number } }>();
  for (const g of games) {
    const [lineups, lines] = await Promise.all([
      query<Lineup>(`GAME#${g.id}`, { prefix: prefixes.lineups }),
      query<StatLine>(`GAME#${g.id}`, { prefix: prefixes.lines }),
    ]);
    // Only people who actually played: the stat lines once they exist, otherwise the lineup.
    const played: Array<{ playerId: string; teamId: string; role?: string } & Partial<StatLine>> = lines.length ? lines.filter((x) => x.gp) : lineups;
    for (const l of played) {
      const key = `${l.playerId}@${l.teamId}`;
      if (!entries.has(key)) {
        entries.set(key, { playerId: l.playerId, displayName: names.get(l.playerId) ?? l.playerId, teamId: l.teamId, role: l.role ?? 'SKATER' });
      }
      // A player can play more than one game in a night: add their lines up.
      if (lines.length && l.goals !== undefined) {
        const e = entries.get(key)!;
        const t = e.stats ?? { g: 0, a: 0, pim: 0, so: 0, ga: 0 };
        t.g += l.goals; t.a += l.assists! + (l.assists2 ?? 0); t.pim += l.pim ?? 0; t.so += l.so ?? 0; t.ga += l.ga ?? 0;
        e.stats = t;
      }
    }
  }
  const teamsPer = new Map<string, number>();
  for (const e of entries.values()) teamsPer.set(e.playerId, (teamsPer.get(e.playerId) ?? 0) + 1);
  // The ballot id is the plain player id, or player@team when they played for more than one team.
  const players = [...entries.values()].map((e) => ({ ...e, pickId: (teamsPer.get(e.playerId) ?? 0) > 1 ? `${e.playerId}@${e.teamId}` : e.playerId }));
  return { games, players, open: votingOpen(all, date) };
}

const withNames = async (stars: ReturnType<typeof threeStars>['stars']) => {
  const names = new Map((await loadPlayers()).map((p) => [p.id, p.displayName]));
  return (
    stars?.map((s) => {
      const [playerId, teamId] = s.playerId.split('@');
      return { ...s, playerId: playerId!, ...(teamId ? { teamId } : {}), displayName: names.get(playerId!) ?? playerId! };
    }) ?? null
  );
};

/** Every game night with finished games, newest first, with the stars once enough people have voted. */
const starNightsRoute: Handler = async (_e, { id }) => {
  await getSeason(id!);
  const [games, votes] = await Promise.all([seasonGames(id!), query<StarVote & { date: string }>(`SEASON#${id}`, { prefix: prefixes.votes })]);
  const dates = [...new Set(games.filter((g) => g.status === 'FINAL').map((g) => g.date))].sort().reverse();
  const nights = [];
  for (const date of dates) {
    const result = threeStars(votes.filter((v) => v.date === date));
    nights.push({ date, open: votingOpen(games, date), voteCount: result.voteCount, minVotes: result.minVotes, stars: await withNames(result.stars) });
  }
  return respond(200, { nights });
};

/** One night: who can be voted for (grouped by the client into teams). */
const starNightRoute: Handler = async (_e, { id, date }) => {
  const night = await gameNight(id!, date!);
  return respond(200, {
    date,
    open: night.open,
    teamIds: [...new Set(night.games.flatMap((g) => [g.awayTeamId, g.homeTeamId]))],
    players: night.players,
  });
};

const myStarVoteRoute: Handler = async (event, { id, date }) => {
  const c = await requireCaller(event);
  const vote = c.player ? await getItem<StarVote>(keys.starVote(id!, date!, c.player.id)) : undefined;
  return respond(200, { canVote: !!c.player, playerId: c.player?.id ?? null, picks: vote?.picks ?? null });
};

const castStarVoteRoute: Handler = async (event, { id, date }) => {
  const c = await requireCaller(event);
  if (!c.player) throw new HttpError(403, 'Link your email to a league player to vote', 'NOT_LINKED');
  const night = await gameNight(id!, date!);
  if (!night.open) throw new HttpError(409, 'Voting for that week is closed', 'VOTING_CLOSED');
  const picks = (parseBody(event).picks as unknown[]) ?? [];
  if (!Array.isArray(picks) || picks.length !== 3 || picks.some((p) => typeof p !== 'string')) {
    throw new HttpError(400, 'Pick three players, first star first');
  }
  const ids = picks as string[];
  if (new Set(ids).size !== 3) throw new HttpError(400, 'Pick three different players');
  if (ids.some((p) => p.split('@')[0] === c.player!.id)) throw new HttpError(400, 'You cannot vote for yourself', 'SELF_VOTE');
  const played = new Set(night.players.map((p) => p.pickId));
  if (ids.some((p) => !played.has(p))) throw new HttpError(400, 'You can only pick players who played that night');
  const vote = { seasonId: id!, date: date!, voterId: c.player.id, picks: ids, votedAt: new Date().toISOString() };
  await putItem({ ...vote, ...keys.starVote(id!, date!, c.player.id) });
  return respond(200, { picks: ids });
};

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const routes: Array<[method: string, pattern: string, handler: Handler]> = [
  ['GET', '/seasons', listSeasonsRoute],
  ['GET', '/seasons/:id/standings', standingsRoute],
  ['GET', '/seasons/:id/elo.png', eloImageRoute],
  ['GET', '/seasons/:id/players', seasonPlayersRoute],
  ['GET', '/seasons/:id/games', seasonGamesRoute],
  ['GET', '/seasons/:id/rosters', seasonRostersRoute],
  ['GET', '/players', listPlayersRoute],
  ['GET', '/players/:id', playerRoute],
  ['GET', '/games/:id', gameRoute],
  ['GET', '/games/:id/milestones', gameMilestonesRoute],
  ['GET', '/games/:id/events', eventsRoute],
  ['GET', '/seasons/:id/stars', starNightsRoute],
  ['GET', '/seasons/:id/stars/:date', starNightRoute],
  ['GET', '/seasons/:id/stars/:date/my-vote', myStarVoteRoute],
  ['POST', '/seasons/:id/stars/:date/vote', castStarVoteRoute],
  ['GET', '/me', meRoute],
  ['POST', '/games/:id/start', startRoute],
  ['POST', '/games/:id/lineup', setLineupRoute],
  ['DELETE', '/games/:id/lineup/:teamId/:playerId', removeLineupRoute],
  ['POST', '/games/:id/events', addEventRoute],
  ['POST', '/games/:id/finalize', finalizeRoute],
  ['POST', '/games/:id/reopen', reopenRoute],
  ['POST', '/players', addPlayerRoute],
  ['PATCH', '/me/profile', patchMyProfileRoute],
  ['PUT', '/players/:id/photo', photoRoute],
  ['DELETE', '/players/:id/photo', photoRoute],
  ['PATCH', '/players/:id/nicknames', nicknamesRoute],
  ['PATCH', '/players/:id', patchPlayerRoute],
  ['GET', '/admin/players', adminPlayersRoute],
  ...seasonSetupRoutes,
  ...scheduleRoutes,
  ...draftRoutes,
  ...tradeRoutes,
  ...awardRoutes,
  ...paymentEmailRoutes, // before duesRoutes: /admin/dues/pending must win over /admin/dues/:id
  ...paymentHistoryRoutes,
  ...seasonDuesRoutes,
  ...fantasyAdminRoutes,
  ...duesRoutes,
  ...teamStyleRoutes,
  ...franchiseRoutes,
  ...recordsRoutes,
  ...fantasyRoutes,
  ...pickemRoutes,
  ...broadcastRoutes, ...lotteryRoutes,
  ...calendarRoutes,
];

export function match(method: string, path: string): { handler: Handler; params: Params } | 'METHOD' | undefined {
  const parts = path.replace(/\/+$/, '').split('/').filter(Boolean);
  let pathMatched = false;
  for (const [m, pattern, handler] of routes) {
    const pp = pattern.split('/').filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params: Params = {};
    const ok = pp.every((seg, i) => {
      if (seg.startsWith(':')) {
        params[seg.slice(1)] = decodeURIComponent(parts[i]!);
        return true;
      }
      return seg === parts[i];
    });
    if (!ok) continue;
    pathMatched = true;
    if (m === method) return { handler, params };
  }
  return pathMatched ? 'METHOD' : undefined;
}
