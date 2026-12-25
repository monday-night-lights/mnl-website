/**
 * The league record book.
 *
 *   GET /records     single-game, season and career records, franchise honours and team rivalries,
 *                    Fall and Spring kept apart (see src/engine/records.ts)
 *
 * Read-only. Built from every public season, kept for a minute in memory like the franchise pages.
 */
import { FALL_WINNERS } from '../model/league-history.js';
import { buildRecordBook, type RecordSeason } from '../engine/records.js';
import { loadPlayers } from './auth.js';
import { allSeasons } from './franchise.js';
import { respond, type HttpEvent, type HttpResult } from './http.js';
import { cached, listTeams } from './read.js';

type Handler = (event: HttpEvent, params: Record<string, string>) => Promise<HttpResult>;

const CACHE_SECONDS = 60;

const recordsRoute: Handler = async () => {
  const body = await cached('records:book', CACHE_SECONDS * 1000, async () => {
    const [data, teams, players] = await Promise.all([allSeasons(), listTeams(), loadPlayers()]);
    const teamNames = new Map(teams.map((t) => [t.id, t.name]));
    const teamByName = new Map(teams.map((t) => [t.name, t.id]));
    const byPlayer = new Map(players.map((p) => [p.id, p]));
    const seasons: RecordSeason[] = data.map((d) => ({
      season: d.season,
      games: d.games,
      lines: d.lines,
      totals: d.totals,
      standings: d.standings,
      finish: d.playoff.finish,
      inProgress: d.standings.some((r) => r.gamesRemaining > 0),
      winners: FALL_WINNERS[d.season.id]
        ? { champion: teamByName.get(FALL_WINNERS[d.season.id]!.keg), firstPlace: teamByName.get(FALL_WINNERS[d.season.id]!.presidents) }
        : undefined,
    }));
    return buildRecordBook(seasons, {
      playerName: (id) => byPlayer.get(id)?.displayName ?? id,
      teamName: (id) => teamNames.get(id) ?? id,
      hiddenPlayer: (id) => byPlayer.get(id)?.hidden === true,
    });
  });
  return respond(200, body, CACHE_SECONDS);
};

export const recordsRoutes: Array<[string, string, Handler]> = [['GET', '/records', recordsRoute]];
