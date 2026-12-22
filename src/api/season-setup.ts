/**
 * Commissioner tools for setting up a season: create it, pick its teams and
 * draft order, choose who is in (the "pool"), and put each player on a team.
 *
 * - Who is in the season: SeasonEntry (SEASON#id / ENTRY#player).
 * - Which team a player is on: the player's open RosterStint, which also holds
 *   draft round, pick and jersey. Draft order is SeasonTeam.order.
 * - A new season stays unlisted (hidden from the public site) until published.
 */
import type { Player, RosterStint, Season, SeasonEntry, SeasonTeam, SeasonTotal, Team } from '../model/types.js';
import { DEFAULT_POINTS } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { forgetPlayers, loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { slug } from './ids.js';
import { forgetCached, getSeason, listSeasons, listTeams, seasonGames, seasonTotals } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const admin = async (event: HttpEvent) => requireAdmin(await requireCaller(event));
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Roster stints that begin on the season's start are draft assignments. Later ones are trades. */
export const draftDate = (s: Season) => s.startDate ?? `${s.year}-01-01`;

async function adminSeason(id: string): Promise<Season> {
  return getSeason(id);
}

async function saveSeason(s: Season) {
  await putItem({ ...s, ...keys.season(s.id) });
  await putItem({ ...s, ...keys.seasonList(s.id) });
  forgetCached('');
}

// ---------------------------------------------------------------------------
// Seasons and teams
// ---------------------------------------------------------------------------

const adminSeasonsRoute: Handler = async (event) => {
  await admin(event);
  const seasons = await listSeasons();
  const rows = await Promise.all(
    seasons.map(async (s) => {
      const [seasonTeams, entries, stints, games, totals] = await Promise.all([
        query<SeasonTeam>(`SEASON#${s.id}`, { prefix: prefixes.teams }),
        query<SeasonEntry>(`SEASON#${s.id}`, { prefix: prefixes.entries }),
        query<RosterStint>(`SEASON#${s.id}`, { prefix: prefixes.stints }),
        seasonGames(s.id),
        seasonTotals(s.id),
      ]);
      return { ...strip(s), warnings: setupWarnings(s, seasonTeams, entries, stints, games, totals) };
    }),
  );
  return respond(200, { seasons: rows });
};

/** Fewest GMs a team may have: two in the Fall, one in the Spring. */
export const minGms = (season: Pick<Season, 'type'>) => (season.type === 'FALL' ? 2 : 1);

/** What is still missing before a season can start. Empty when everything key is filled in. */
export function setupWarnings(
  season: Season,
  seasonTeams: SeasonTeam[],
  entries: SeasonEntry[],
  stints: RosterStint[],
  games: unknown[],
  totals: Array<Pick<SeasonTotal, 'playerId' | 'teamId' | 'isSub'>> = [],
): string[] {
  const out: string[] = [];
  if (!season.startDate) out.push('No start date');
  if (!seasonTeams.length) out.push('No teams');
  else {
    const min = minGms(season);
    const short = seasonTeams.filter((t) => (t.gmPlayerIds?.length ?? 0) < min).length;
    if (short) out.push(`${short} of ${seasonTeams.length} teams need ${min === 2 ? '2 GMs' : 'a GM'}`);
    if (seasonTeams.some((t) => t.order == null)) out.push('No draft order');
  }
  // Seasons before 2021 have no roster stints, but their season totals still say who played for which team.
  const onTeam = new Set([...stints.map((x) => x.playerId), ...totals.filter((t) => !t.isSub && t.teamId).map((t) => t.playerId)]);
  const pool = new Set([...entries.map((e) => e.playerId), ...onTeam]);
  if (!pool.size) out.push('No player list');
  else {
    const un = [...pool].filter((id) => !onTeam.has(id)).length;
    if (un === pool.size) out.push('No rosters yet (draft not done)');
    else if (un) out.push(`${un} player${un === 1 ? '' : 's'} not on a team`);
    // Jersey numbers are only kept on roster stints, so older totals-only seasons can't be checked.
    if (stints.length) {
      const numbered = new Set(stints.filter((x) => x.jersey).map((x) => x.playerId));
      const noNum = [...new Set(stints.map((x) => x.playerId))].filter((id) => !numbered.has(id)).length;
      if (noNum) out.push(`${noNum} player${noNum === 1 ? '' : 's'} without a jersey number`);
    }
  }
  if (!games.length) out.push('No schedule');
  return out;
}

const createSeasonRoute: Handler = async (event) => {
  await admin(event);
  const b = parseBody(event);
  const type = b.type === 'SPRING' ? 'SPRING' : b.type === 'FALL' ? 'FALL' : undefined;
  const year = Number(b.year);
  if (!type) throw new HttpError(400, 'type must be FALL or SPRING');
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'year must be a four-digit year');
  const id = `${year}-${type.toLowerCase()}`;
  if (await getItem<Season>(keys.season(id))) throw new HttpError(409, `${id} already exists`, 'SEASON_EXISTS');
  if (b.startDate !== undefined && b.startDate !== null && !isDate(b.startDate)) throw new HttpError(400, 'startDate must be YYYY-MM-DD');
  const season: Season = {
    id,
    name: text(b.name) ?? `${type === 'FALL' ? 'Fall' : 'Spring'} ${year}`,
    type,
    year,
    ...(isDate(b.startDate) ? { startDate: b.startDate } : {}),
    gamesPerTeam: Number.isInteger(b.gamesPerTeam) && (b.gamesPerTeam as number) > 0 ? (b.gamesPerTeam as number) : type === 'FALL' ? 18 : 12,
    playoffTeams: Number.isInteger(b.playoffTeams) && (b.playoffTeams as number) > 0 ? (b.playoffTeams as number) : type === 'FALL' ? 6 : 4,
    points: DEFAULT_POINTS,
    unlisted: true,
  };
  await saveSeason(season);
  return respond(201, { season });
};

const patchSeasonRoute: Handler = async (event, { id }) => {
  await admin(event);
  const cur = await adminSeason(id!);
  const b = parseBody(event);
  const next: Season = { ...(strip(cur) as Season) };
  if (text(b.name)) next.name = text(b.name)!;
  for (const k of ['startDate', 'endDate'] as const) {
    if (k in b) {
      if (b[k] === null || b[k] === '') delete next[k];
      else if (isDate(b[k])) next[k] = b[k] as string;
      else throw new HttpError(400, `${k} must be YYYY-MM-DD`);
    }
  }
  for (const k of ['gamesPerTeam', 'playoffTeams'] as const) {
    if (k in b) {
      if (!Number.isInteger(b[k]) || (b[k] as number) < 1) throw new HttpError(400, `${k} must be a whole number`);
      next[k] = b[k] as number;
    }
  }
  if ('unlisted' in b) {
    if (typeof b.unlisted !== 'boolean') throw new HttpError(400, 'unlisted must be true or false');
    if (b.unlisted) next.unlisted = true;
    else delete next.unlisted;
  }
  // Moving the start date would strand the draft assignments, which begin on it.
  if (next.startDate !== cur.startDate) {
    const stints = await query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints });
    const old = draftDate(cur);
    const moved = stints.filter((s) => s.startDate === old);
    const newDate = draftDate(next);
    const puts = moved.map((s) => ({ ...(strip(s) as RosterStint), startDate: newDate, ...keys.stint(id!, s.playerId, newDate, s.teamId) }));
    await batchWrite(puts, moved.map((s) => keys.stint(id!, s.playerId, s.startDate, s.teamId)));
  }
  await saveSeason(next);
  return respond(200, { season: next });
};

/** New team the league has not had before. Existing teams are reused across seasons. */
const createTeamRoute: Handler = async (event) => {
  await admin(event);
  const b = parseBody(event);
  const name = text(b.name);
  if (!name) throw new HttpError(400, 'name is required');
  const id = slug(name);
  if (!id) throw new HttpError(400, 'name needs letters or numbers');
  const colors = Array.isArray(b.colors) ? b.colors.map(String).slice(0, 4) : undefined;
  const team: Team = { id, name, ...(colors?.length ? { colors } : {}) };
  try {
    await putItem({ ...team, ...keys.team(id) }, { onlyIfNew: true });
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') throw new HttpError(409, `${name} already exists. Pick it from the list.`, 'TEAM_EXISTS');
    throw e;
  }
  return respond(201, { team });
};

/** Set the season's teams, listed in draft order (first = picks first in round 1). */
const setTeamsRoute: Handler = async (event, { id }) => {
  await admin(event);
  await adminSeason(id!);
  const b = parseBody(event);
  if (!Array.isArray(b.teams)) throw new HttpError(400, 'teams must be a list, in draft order');
  const entries = (b.teams as Array<string | { teamId: string; gmPlayerIds?: string[] }>).map((t) =>
    typeof t === 'string' ? { teamId: t } : { teamId: t.teamId, gmPlayerIds: t.gmPlayerIds },
  );
  const ids = entries.map((e) => e.teamId);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'A team is listed twice');
  const [known, current, stints] = await Promise.all([
    listTeams(),
    query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams }),
    query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints }),
  ]);
  const have = new Set(known.map((t) => t.id));
  const bad = ids.find((t) => !have.has(t));
  if (bad) throw new HttpError(404, `No team ${bad}. Create it first.`);
  const dropped = current.filter((c) => !ids.includes(c.teamId));
  const busy = dropped.find((c) => stints.some((s) => s.teamId === c.teamId));
  if (busy) throw new HttpError(409, `${busy.teamId} has players on it. Move them off first.`, 'TEAM_HAS_PLAYERS');
  const puts = entries.map((e, i) => {
    const prev = current.find((c) => c.teamId === e.teamId);
    const st: SeasonTeam = {
      seasonId: id!,
      teamId: e.teamId,
      order: i + 1,
      ...((e.gmPlayerIds ?? prev?.gmPlayerIds)?.length ? { gmPlayerIds: e.gmPlayerIds ?? prev!.gmPlayerIds } : {}),
    };
    return { ...st, ...keys.seasonTeam(id!, e.teamId) };
  });
  await batchWrite(puts, dropped.map((d) => keys.seasonTeam(id!, d.teamId)));
  forgetCached(`season:${id}:`);
  return respond(200, { teams: puts.map(strip) });
};

// ---------------------------------------------------------------------------
// The pool: who is in this season
// ---------------------------------------------------------------------------

async function loadSetup(id: string) {
  let [season, seasonTeams, entries, stints, players, teams] = await Promise.all([
    adminSeason(id),
    query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams }),
    query<SeasonEntry>(`SEASON#${id}`, { prefix: prefixes.entries }),
    query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints }),
    loadPlayers(0),
    listTeams(),
  ]);
  if (!entries.length && stints.length) {
    // An imported season has rosters but no signup list yet: build it from the rosters so it can be edited.
    const now = new Date().toISOString();
    const pool = new Map<string, SeasonEntry>();
    for (const s of stints) {
      const cur = pool.get(s.playerId);
      if (!cur) pool.set(s.playerId, { seasonId: id, playerId: s.playerId, position: s.position, addedAt: now });
      else if (s.position === 'GOALIE') cur.position = 'GOALIE';
    }
    const made = [...pool.values()];
    await batchWrite(made.map((e) => ({ ...e, ...keys.entry(id, e.playerId) })));
    entries = made.map((e) => ({ ...e, ...keys.entry(id, e.playerId) }));
  }
  const names = new Map(players.map((p) => [p.id, p]));
  const open = new Map<string, RosterStint>();
  for (const s of stints) if (s.endDate === null) open.set(s.playerId, s);
  const rows = entries
    .map((e) => {
      const s = open.get(e.playerId);
      const p = names.get(e.playerId);
      return {
        playerId: e.playerId,
        displayName: p?.displayName ?? e.playerId,
        fullName: p?.fullName,
        position: e.position,
        salary: e.salary,
        note: e.note,
        teamId: s?.teamId ?? null,
        draftRound: s?.draftRound,
        draftPick: s?.draftPick,
        jersey: s?.jersey,
        // True when the player was traded after the draft; the team can only change by trade.
        traded: Boolean(s && s.startDate !== draftDate(season)),
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  return {
    season: strip(season),
    seasonTeams: seasonTeams.map(strip).sort((a, b) => ((a as SeasonTeam).order ?? 99) - ((b as SeasonTeam).order ?? 99)),
    teams: teams.map(strip),
    entries: rows,
  };
}

const setupRoute: Handler = async (event, { id }) => {
  await admin(event);
  return respond(200, await loadSetup(id!));
};

/** Players who played for a team (not as a sub) in another season, with their position. */
async function previousPool(fromSeasonId: string): Promise<Map<string, 'SKATER' | 'GOALIE'>> {
  const pool = new Map<string, 'SKATER' | 'GOALIE'>();
  const stints = await query<RosterStint>(`SEASON#${fromSeasonId}`, { prefix: prefixes.stints });
  for (const s of stints) if (!pool.has(s.playerId) || s.position === 'GOALIE') pool.set(s.playerId, s.position);
  if (!pool.size) {
    // Seasons before 2021 have season totals only.
    const totals = await query<SeasonTotal>(`SEASON#${fromSeasonId}`, { prefix: prefixes.totals });
    for (const t of totals) if (!t.isSub && !pool.has(t.playerId)) pool.set(t.playerId, t.role ?? (t.gs > 0 ? 'GOALIE' : 'SKATER'));
  }
  return pool;
}

const importRoute: Handler = async (event, { id }) => {
  await admin(event);
  await adminSeason(id!);
  const b = parseBody(event);
  let from = text(b.fromSeasonId);
  if (!from) {
    // Default: the season before this one.
    const all = (await listSeasons()).filter((s) => s.id !== id);
    const me = await getSeason(id!);
    from = all.find((s) => s.year < me.year || (s.year === me.year && s.type === 'SPRING' && me.type === 'FALL'))?.id;
  }
  if (!from) throw new HttpError(404, 'There is no earlier season to import from');
  await getSeason(from);
  const [pool, existing] = await Promise.all([previousPool(from), query<SeasonEntry>(`SEASON#${id}`, { prefix: prefixes.entries })]);
  const have = new Set(existing.map((e) => e.playerId));
  const now = new Date().toISOString();
  const added = [...pool].filter(([pid]) => !have.has(pid));
  await batchWrite(
    added.map(([playerId, position]) => ({ ...({ seasonId: id!, playerId, position, addedAt: now } satisfies SeasonEntry), ...keys.entry(id!, playerId) })),
  );
  return respond(200, { fromSeasonId: from, added: added.length, skipped: pool.size - added.length });
};

const addEntryRoute: Handler = async (event, { id }) => {
  await admin(event);
  await adminSeason(id!);
  const b = parseBody(event);
  const playerId = text(b.playerId);
  if (!playerId || !(await getItem<Player>(keys.player(playerId)))) throw new HttpError(404, `No player ${playerId}`);
  const position = b.position === 'GOALIE' ? 'GOALIE' : 'SKATER';
  const entry: SeasonEntry = { seasonId: id!, playerId, position, addedAt: new Date().toISOString() };
  try {
    await putItem({ ...entry, ...keys.entry(id!, playerId) }, { onlyIfNew: true });
  } catch (e) {
    if ((e as Error).name === 'ConditionalCheckFailedException') throw new HttpError(409, 'That player is already in this season', 'ALREADY_ENTERED');
    throw e;
  }
  return respond(201, { entry });
};

const parseRound = (v: unknown): number | 'G' | undefined => {
  if (v === null || v === '' || v === undefined) return undefined;
  if (v === 'G') return 'G';
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 30) throw new HttpError(400, 'draftRound must be a round number or G');
  return n;
};

/** Change a player's position, salary, note, or put them on (or take them off) a team. */
const updateEntryRoute: Handler = async (event, { id, playerId }) => {
  await admin(event);
  const season = await adminSeason(id!);
  const entry = await getItem<SeasonEntry>(keys.entry(id!, playerId!));
  if (!entry) throw new HttpError(404, 'That player is not in this season');
  const b = parseBody(event);
  const has = (k: string) => k in b;
  const next: SeasonEntry = { ...(strip(entry) as SeasonEntry) };
  if (has('position')) {
    if (b.position !== 'SKATER' && b.position !== 'GOALIE') throw new HttpError(400, 'position must be SKATER or GOALIE');
    next.position = b.position;
  }
  if (has('salary')) {
    if (b.salary === null || b.salary === '') delete next.salary;
    else if (typeof b.salary === 'number' && b.salary >= 0 && b.salary < 1_000_000) next.salary = b.salary;
    else throw new HttpError(400, 'salary must be a number, or empty');
  }
  if (has('note')) {
    const n = text(b.note);
    if (n && n.length > 200) throw new HttpError(400, 'note is too long');
    if (n) next.note = n;
    else delete next.note;
  }
  await putItem({ ...next, ...keys.entry(id!, playerId!) });

  const touchesTeam = ['teamId', 'draftRound', 'draftPick', 'jersey'].some(has) || has('position');
  if (touchesTeam) {
    const stints = (await query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints })).filter((s) => s.playerId === playerId);
    const open = stints.find((s) => s.endDate === null);
    const start = draftDate(season);
    if (open && open.startDate !== start && (has('teamId') && b.teamId !== open.teamId)) {
      throw new HttpError(409, 'This player was traded mid-season. Use a trade to move them again.', 'TRADED');
    }
    const wantTeam = has('teamId') ? text(b.teamId) : open?.teamId;
    if (has('teamId') && b.teamId !== null && !wantTeam) throw new HttpError(400, 'teamId must be a team id or null');
    if (!wantTeam) {
      // Off a team: only a draft-day assignment can simply be removed.
      if (open && open.startDate === start) await batchWrite([], [keys.stint(id!, playerId!, open.startDate, open.teamId)]);
    } else {
      const st = await getItem<SeasonTeam>(keys.seasonTeam(id!, wantTeam));
      if (!st) throw new HttpError(404, `${wantTeam} is not one of this season's teams. Add it under Teams first.`);
      const stint: RosterStint = {
        ...(open ? (strip(open) as RosterStint) : { id: `${id}-${playerId}-${start}`, seasonId: id!, teamId: wantTeam, playerId: playerId!, startDate: start, endDate: null, position: next.position }),
        teamId: wantTeam,
        position: next.position,
      };
      if (has('draftRound')) {
        const r = parseRound(b.draftRound);
        if (r === undefined) delete stint.draftRound;
        else stint.draftRound = r;
      }
      if (has('draftPick')) {
        if (b.draftPick === null || b.draftPick === '') delete stint.draftPick;
        else if (Number.isInteger(b.draftPick) && (b.draftPick as number) > 0) stint.draftPick = b.draftPick as number;
        else throw new HttpError(400, 'draftPick must be a whole number');
      }
      if (has('jersey')) {
        const j = text(b.jersey);
        if (j) stint.jersey = j.slice(0, 4);
        else delete stint.jersey;
      }
      const deletes = open && open.teamId !== wantTeam ? [keys.stint(id!, playerId!, open.startDate, open.teamId)] : [];
      await batchWrite([{ ...stint, ...keys.stint(id!, playerId!, stint.startDate, wantTeam) }], deletes);
    }
  }
  forgetCached(`season:${id}:`);
  const setup = await loadSetup(id!);
  return respond(200, { entry: setup.entries.find((e) => e.playerId === playerId) });
};

/** Set a team's GMs (up to two players) for the season. Done with the teams, before the draft. */
const setGmsRoute: Handler = async (event, { id, teamId }) => {
  await admin(event);
  await adminSeason(id!);
  const st = await getItem<SeasonTeam>(keys.seasonTeam(id!, teamId!));
  if (!st) throw new HttpError(404, `${teamId} is not one of this season's teams`);
  const raw = parseBody(event).gmPlayerIds;
  if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string')) throw new HttpError(400, 'gmPlayerIds must be a list of player ids');
  const ids = [...new Set(raw as string[])];
  if (ids.length > 2) throw new HttpError(400, 'A team has two GMs at most');
  const known = new Set((await loadPlayers()).map((p) => p.id));
  const bad = ids.find((x) => !known.has(x));
  if (bad) throw new HttpError(404, `No player ${bad}`);
  const next = { ...(strip(st) as SeasonTeam) };
  if (ids.length) next.gmPlayerIds = ids;
  else delete next.gmPlayerIds;
  await putItem({ ...next, ...keys.seasonTeam(id!, teamId!) });
  forgetCached(`season:${id}:`);
  return respond(200, { team: next });
};

const removeEntryRoute: Handler = async (event, { id, playerId }) => {
  await admin(event);
  await adminSeason(id!);
  const entry = await getItem<SeasonEntry>(keys.entry(id!, playerId!));
  if (!entry) return respond(200, { removed: false });
  // A player who has already played a game this season stays in it.
  const games = (await seasonGames(id!)).filter((g) => g.status !== 'SCHEDULED');
  for (const g of games) {
    const lineups = await query<{ playerId: string }>(`GAME#${g.id}`, { prefix: prefixes.lineups });
    if (lineups.some((l) => l.playerId === playerId)) {
      throw new HttpError(409, 'This player is in a game lineup already, so they stay in the season.', 'HAS_PLAYED');
    }
  }
  const stints = (await query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints })).filter((s) => s.playerId === playerId);
  await batchWrite([], [keys.entry(id!, playerId!), ...stints.map((s) => keys.stint(id!, playerId!, s.startDate, s.teamId))]);
  forgetCached(`season:${id}:`);
  forgetPlayers();
  return respond(200, { removed: true });
};

export const seasonSetupRoutes: Array<[string, string, Handler]> = [
  ['GET', '/admin/seasons', adminSeasonsRoute],
  ['POST', '/seasons', createSeasonRoute],
  ['PATCH', '/seasons/:id', patchSeasonRoute],
  ['POST', '/teams', createTeamRoute],
  ['POST', '/seasons/:id/teams', setTeamsRoute],
  ['PATCH', '/seasons/:id/teams/:teamId', setGmsRoute],
  ['GET', '/seasons/:id/setup', setupRoute],
  ['POST', '/seasons/:id/entries/import', importRoute],
  ['POST', '/seasons/:id/entries', addEntryRoute],
  ['PATCH', '/seasons/:id/entries/:playerId', updateEntryRoute],
  ['DELETE', '/seasons/:id/entries/:playerId', removeEntryRoute],
];
