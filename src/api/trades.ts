/**
 * In-season player trades (players only, never picks). A trade moves each player:
 * the old roster stint ends the day before the trade date and a new one starts
 * on the date, so earlier games count for the old team and later ones for the new.
 * Undo is allowed until the player plays a game for the new team.
 */
import type { PlayerTrade, RosterStint, SeasonTeam, StatLine } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { addDays } from '../engine/roster.js';
import { loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { batchWrite, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { newId } from './ids.js';
import { forgetCached, getSeason } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const admin = async (event: HttpEvent) => requireAdmin(await requireCaller(event));
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

const listRoute: Handler = async (_e, { id }) => {
  await getSeason(id!);
  const [trades, players] = await Promise.all([query<PlayerTrade>(`SEASON#${id}`, { prefix: prefixes.playerTrades }), loadPlayers()]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const out = trades
    .map((t) => ({ ...strip(t), moves: t.moves.map((m) => ({ ...m, displayName: names.get(m.playerId) ?? m.playerId })) }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  return respond(200, { trades: out }, 0);
};

const addRoute: Handler = async (event, { id }) => {
  await admin(event);
  await getSeason(id!);
  const b = parseBody(event);
  if (!isDate(b.date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
  const raw = Array.isArray(b.moves) ? (b.moves as Array<Record<string, unknown>>) : [];
  if (!raw.length) throw new HttpError(400, 'A trade needs at least one player');
  const [stints, seasonTeams] = await Promise.all([
    query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints }),
    query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams }),
  ]);
  const teams = new Set(seasonTeams.map((t) => t.teamId));
  const seen = new Set<string>();
  const puts: Array<{ PK: string; SK: string; [k: string]: unknown }> = [];
  const moves: PlayerTrade['moves'] = [];
  for (const m of raw) {
    const playerId = text(m.playerId);
    const toTeamId = text(m.toTeamId);
    if (!playerId || !toTeamId) throw new HttpError(400, 'Each move needs a playerId and toTeamId');
    if (seen.has(playerId)) throw new HttpError(400, 'A player can only be listed once');
    seen.add(playerId);
    if (!teams.has(toTeamId)) throw new HttpError(404, `${toTeamId} is not one of this season's teams`);
    const open = stints.find((s) => s.playerId === playerId && s.endDate === null);
    if (!open) throw new HttpError(409, `${playerId} is not on a team this season`, 'NOT_ROSTERED');
    if (open.teamId === toTeamId) throw new HttpError(400, `${playerId} is already on ${toTeamId}`);
    if (b.date <= open.startDate) throw new HttpError(409, `${playerId} joined their team on ${open.startDate}, so the trade date has to be later`, 'DATE_TOO_EARLY');
    const jersey = text(m.jersey)?.slice(0, 4);
    puts.push({ ...(strip(open) as RosterStint), endDate: addDays(b.date, -1), ...keys.stint(id!, playerId, open.startDate, open.teamId) });
    puts.push({
      ...(strip(open) as RosterStint),
      id: `${id}-${playerId}-${b.date}`,
      teamId: toTeamId,
      startDate: b.date,
      endDate: null,
      ...(jersey ? { jersey } : {}),
      ...keys.stint(id!, playerId, b.date, toTeamId),
    });
    moves.push({ playerId, fromTeamId: open.teamId, toTeamId, ...(jersey ? { jersey } : {}), oldStintStart: open.startDate });
  }
  const trade: PlayerTrade = {
    id: newId(),
    seasonId: id!,
    date: b.date,
    teamIds: [...new Set(moves.flatMap((m) => [m.fromTeamId, m.toTeamId]))],
    moves,
    ...(text(b.note) ? { note: text(b.note)!.slice(0, 300) } : {}),
    createdAt: new Date().toISOString(),
  };
  puts.push({ ...trade, ...keys.playerTrade(id!, trade.date, trade.id) });
  await batchWrite(puts);
  forgetCached('');
  return respond(201, { trade });
};

/** Undo a trade, as long as none of its players has played for the new team yet. */
const undoRoute: Handler = async (event, { id, tradeId }) => {
  await admin(event);
  const trade = (await query<PlayerTrade>(`SEASON#${id}`, { prefix: prefixes.playerTrades })).find((t) => t.id === tradeId);
  if (!trade) return respond(200, { removed: false });
  const stints = await query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints });
  const puts: Array<{ PK: string; SK: string; [k: string]: unknown }> = [];
  const deletes = [keys.playerTrade(id!, trade.date, trade.id)];
  for (const m of trade.moves) {
    const next = stints.find((s) => s.playerId === m.playerId && s.teamId === m.toTeamId && s.startDate === trade.date);
    const prev = stints.find((s) => s.playerId === m.playerId && s.teamId === m.fromTeamId && s.startDate === m.oldStintStart);
    if (!next || next.endDate !== null) throw new HttpError(409, `${m.playerId} was traded again since, so undo that trade first`, 'TRADED_AGAIN');
    const lines = await query<StatLine>(`PLAYER#${m.playerId}`, { prefix: prefixes.lines });
    if (lines.some((l) => l.seasonId === id && l.teamId === m.toTeamId && l.date >= trade.date)) {
      throw new HttpError(409, `${m.playerId} has already played for their new team`, 'HAS_PLAYED');
    }
    deletes.push(keys.stint(id!, m.playerId, trade.date, m.toTeamId));
    if (prev) puts.push({ ...(strip(prev) as RosterStint), endDate: null, ...keys.stint(id!, m.playerId, m.oldStintStart, m.fromTeamId) });
  }
  await batchWrite(puts, deletes);
  forgetCached('');
  return respond(200, { removed: true });
};

export const tradeRoutes: Array<[string, string, Handler]> = [
  ['GET', '/seasons/:id/player-trades', listRoute],
  ['POST', '/seasons/:id/player-trades', addRoute],
  ['DELETE', '/seasons/:id/player-trades/:tradeId', undoRoute],
];
