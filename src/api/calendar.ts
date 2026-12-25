/**
 * Subscribable calendars (.ics), see src/engine/calendar.ts.
 *
 *   GET /calendar/league.ics            every game, every team
 *   GET /calendar/players/:id.ics       one player's team's games; follows trades and new seasons.
 *                                       ?alert=30|60|120 adds a reminder that many minutes before each game
 *
 * Public and read-only, like the schedule itself. The player feed is addressed by the player id, which
 * is the same id in their public page address, so there is nothing secret to leak or rotate.
 */
import type { RosterStint } from '../model/types.js';
import { prefixes } from '../model/keys.js';
import { buildCalendar, teamOnDate } from '../engine/calendar.js';
import { loadPlayers } from './auth.js';
import { query } from './db.js';
import { HttpError, type HttpEvent, type HttpResult } from './http.js';
import { cached, listSeasons, listTeams, seasonGames } from './read.js';

type Handler = (event: HttpEvent, params: Record<string, string>) => Promise<HttpResult>;

const CACHE_SECONDS = 300;
/** A season stays on the calendar until its last game is this many days old. */
const KEEP_DAYS = 14;

const ics = (body: string): HttpResult => ({
  statusCode: 200,
  headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': `public, max-age=${CACHE_SECONDS}`, 'content-disposition': 'inline; filename="mnl.ics"' },
  body,
});

/** Games from the public seasons that are current or upcoming, with their season id. */
async function calendarSeasons() {
  return cached('calendar:seasons', CACHE_SECONDS * 1000, async () => {
    const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    const seasons = (await listSeasons()).filter((s) => !s.unlisted).slice(0, 4);
    const out = [];
    for (const s of seasons) {
      const games = await seasonGames(s.id);
      if (games.some((g) => g.date >= cutoff)) out.push({ season: s, games });
    }
    return out;
  });
}

const leagueRoute: Handler = async () => {
  const [seasons, teams] = await Promise.all([calendarSeasons(), listTeams()]);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const games = seasons.flatMap((s) => s.games);
  return ics(buildCalendar(games, { name: 'MNL Hockey (all teams)', teamName: (id) => names.get(id) ?? id }));
};

/** Reminder choices a player can ask for with ?alert=<minutes>. The all-teams feed never has one. */
export const ALERT_CHOICES = [30, 60, 120];

const playerRoute: Handler = async (event, { id }) => {
  const asked = Number(event.queryStringParameters?.alert);
  const alertMinutes = ALERT_CHOICES.includes(asked) ? asked : undefined;
  const playerId = id!.replace(/\.ics$/i, '');
  const player = (await loadPlayers()).find((p) => p.id === playerId);
  if (!player || player.hidden) throw new HttpError(404, 'No such player');
  const [seasons, teams] = await Promise.all([calendarSeasons(), listTeams()]);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const games = [];
  const mine = new Map<string, string>();
  for (const { season, games: all } of seasons) {
    const stints = (await query<RosterStint>(`SEASON#${season.id}`, { prefix: prefixes.stints })).filter((s) => s.playerId === playerId);
    for (const g of all) {
      const team = teamOnDate(stints, g.date);
      if (team && (team === g.homeTeamId || team === g.awayTeamId)) {
        games.push(g);
        mine.set(g.id, team);
      }
    }
  }
  return ics(
    buildCalendar(games, { name: `MNL Hockey (${player.displayName})`, teamName: (t) => names.get(t) ?? t, forTeam: (g) => mine.get(g.id), alertMinutes }),
  );
};

export const calendarRoutes: Array<[string, string, Handler]> = [
  ['GET', '/calendar/league.ics', leagueRoute],
  ['GET', '/calendar/players/:id', playerRoute],
];
