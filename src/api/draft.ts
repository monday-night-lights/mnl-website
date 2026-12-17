/**
 * Draft board: who was drafted where (public, read-only), plus the commissioner's
 * notes on each pick (keepers, free text) and pick trades made before the draft.
 *
 * The picks themselves come from roster stints (round, pick, team). Notes and
 * trades hang off the overall pick number.
 */
import type { DraftPickInfo, DraftTrade, RosterStint, SeasonTeam } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { loadPlayers, requireAdmin, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { newId } from './ids.js';
import { forgetCached, getSeason, listTeams } from './read.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const admin = async (event: HttpEvent) => requireAdmin(await requireCaller(event));

const draftRoute: Handler = async (_e, { id }) => {
  const season = await getSeason(id!);
  const [seasonTeams, stints, players, teams, infos, trades] = await Promise.all([
    query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams }),
    query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints }),
    loadPlayers(),
    listTeams(),
    query<DraftPickInfo>(`SEASON#${id}`, { prefix: prefixes.draftPicks }),
    query<DraftTrade>(`SEASON#${id}`, { prefix: prefixes.draftTrades }),
  ]);
  const names = new Map(players.map((p) => [p.id, p.displayName]));
  const order = new Map(seasonTeams.map((t) => [t.teamId, t.order ?? 99]));
  const info = new Map(infos.map((i) => [i.overall, i]));
  // The drafting team is the first stint of the player with a draft round.
  const first = new Map<string, RosterStint>();
  for (const s of stints.filter((x) => x.draftRound !== undefined).sort((a, b) => (a.startDate < b.startDate ? -1 : 1))) {
    if (!first.has(s.playerId)) first.set(s.playerId, s);
  }
  const rank = (r: number | 'G' | undefined) => (r === 'G' ? 1000 : (r ?? 999));
  const picks = [...first.values()]
    .map((s) => {
      const i = s.draftPick ? info.get(s.draftPick) : undefined;
      return {
        round: s.draftRound!,
        pick: s.draftPick,
        teamId: s.teamId,
        playerId: s.playerId,
        displayName: names.get(s.playerId) ?? s.playerId,
        position: s.position,
        jersey: s.jersey,
        ...(i?.keeper ? { keeper: true } : {}),
        ...(i?.note ? { note: i.note } : {}),
        ...(i?.fromTeamId ? { fromTeamId: i.fromTeamId } : {}),
        ...(i?.tradeId ? { tradeId: i.tradeId } : {}),
      };
    })
    .sort((a, b) => rank(a.round) - rank(b.round) || (a.pick ?? 999) - (b.pick ?? 999) || (order.get(a.teamId) ?? 99) - (order.get(b.teamId) ?? 99) || a.displayName.localeCompare(b.displayName));
  const used = seasonTeams.map(strip).sort((a, b) => ((a as SeasonTeam).order ?? 99) - ((b as SeasonTeam).order ?? 99));
  return respond(
    200,
    { season: strip(season), teams: teams.filter((t) => order.has(t.id)).map(strip), order: used, picks, trades: trades.map(strip) },
    0,
  );
};

const overallOf = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw new HttpError(400, 'Pick numbers are whole numbers, 1 and up');
  return n;
};

/** Note, keeper flag or "acquired from" on one pick. Send only what changes; null or empty clears it. */
const patchPickRoute: Handler = async (event, { id, overall }) => {
  await admin(event);
  await getSeason(id!);
  const n = overallOf(overall);
  const b = parseBody(event);
  const cur = (await getItem<DraftPickInfo>(keys.draftPick(id!, n))) ?? ({ seasonId: id!, overall: n } as DraftPickInfo);
  const next: DraftPickInfo = { ...(strip(cur) as DraftPickInfo) };
  if ('keeper' in b) {
    if (b.keeper) next.keeper = true;
    else delete next.keeper;
  }
  if ('note' in b) {
    const t = text(b.note);
    if (t && t.length > 200) throw new HttpError(400, 'note is too long (200 characters at most)');
    if (t) next.note = t;
    else delete next.note;
  }
  if ('fromTeamId' in b) {
    const t = text(b.fromTeamId);
    if (t && !(await getItem<SeasonTeam>(keys.seasonTeam(id!, t)))) throw new HttpError(404, `${t} is not one of this season's teams`);
    if (t) next.fromTeamId = t;
    else {
      delete next.fromTeamId;
      delete next.tradeId;
    }
  }
  const empty = !next.keeper && !next.note && !next.fromTeamId;
  if (empty) await batchWrite([], [keys.draftPick(id!, n)]);
  else await putItem({ ...next, ...keys.draftPick(id!, n) });
  forgetCached('');
  return respond(200, { pick: empty ? { seasonId: id, overall: n } : next });
};

async function saveTrade(seasonId: string, trade: DraftTrade) {
  const puts: Array<{ PK: string; SK: string; [k: string]: unknown }> = [{ ...trade, ...keys.draftTrade(seasonId, trade.id) }];
  for (const p of trade.picks) {
    const cur = await getItem<DraftPickInfo>(keys.draftPick(seasonId, p.overall));
    const base = cur ? (strip(cur) as DraftPickInfo) : { seasonId, overall: p.overall };
    puts.push({ ...base, fromTeamId: p.fromTeamId, tradeId: trade.id, ...keys.draftPick(seasonId, p.overall) });
  }
  await batchWrite(puts);
}

const addTradeRoute: Handler = async (event, { id }) => {
  await admin(event);
  await getSeason(id!);
  const b = parseBody(event);
  const picks = Array.isArray(b.picks) ? (b.picks as Array<Record<string, unknown>>) : [];
  if (!picks.length) throw new HttpError(400, 'A trade needs at least one pick');
  const clean = picks.map((p) => ({ overall: overallOf(p.overall), fromTeamId: String(p.fromTeamId ?? ''), toTeamId: String(p.toTeamId ?? '') }));
  const teamIds = [...new Set(clean.flatMap((p) => [p.fromTeamId, p.toTeamId]))];
  if (teamIds.length !== 2) throw new HttpError(400, 'A pick trade is between exactly two teams');
  for (const t of teamIds) if (!(await getItem<SeasonTeam>(keys.seasonTeam(id!, t)))) throw new HttpError(404, `${t} is not one of this season's teams`);
  if (clean.some((p) => p.fromTeamId === p.toTeamId)) throw new HttpError(400, 'A pick cannot go to the team that gave it up');
  const date = text(b.date);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
  const trade: DraftTrade = {
    id: newId(),
    seasonId: id!,
    teamIds: teamIds as [string, string],
    picks: clean,
    ...(date ? { date } : {}),
    ...(text(b.note) ? { note: text(b.note)!.slice(0, 300) } : {}),
  };
  await saveTrade(id!, trade);
  forgetCached('');
  return respond(201, { trade });
};

const deleteTradeRoute: Handler = async (event, { id, tradeId }) => {
  await admin(event);
  const trade = await getItem<DraftTrade>(keys.draftTrade(id!, tradeId!));
  if (!trade) return respond(200, { removed: false });
  const puts: Array<{ PK: string; SK: string; [k: string]: unknown }> = [];
  const deletes = [keys.draftTrade(id!, tradeId!)];
  for (const p of trade.picks) {
    const cur = await getItem<DraftPickInfo>(keys.draftPick(id!, p.overall));
    if (!cur || cur.tradeId !== tradeId) continue;
    const { fromTeamId: _f, tradeId: _t, ...rest } = strip(cur) as DraftPickInfo;
    if (rest.keeper || rest.note) puts.push({ ...rest, ...keys.draftPick(id!, p.overall) });
    else deletes.push(keys.draftPick(id!, p.overall));
  }
  await batchWrite(puts, deletes);
  forgetCached('');
  return respond(200, { removed: true });
};

/**
 * Find pick swaps: in snake rounds (default 1 to 6, because the 7th round is a random
 * draw and later rounds follow it) a pick that went to a different team than the
 * draft order gives it was traded. One trade is created per pair of teams.
 * Picks that already belong to a trade are left alone.
 */
export function detectSwaps(
  order: string[],
  picks: Array<{ round: number | 'G'; pick?: number; teamId: string }>,
  maxRound = 6,
): Array<{ overall: number; fromTeamId: string; toTeamId: string }> {
  const n = order.length;
  const out: Array<{ overall: number; fromTeamId: string; toTeamId: string }> = [];
  if (!n) return out;
  for (const p of picks) {
    if (typeof p.round !== 'number' || p.round > maxRound || !p.pick) continue;
    const i = (p.pick - 1) % n;
    if (Math.floor((p.pick - 1) / n) + 1 !== p.round) continue; // pick numbers that do not match the round
    const slot = p.round % 2 ? order[i]! : order[n - 1 - i]!;
    if (slot !== p.teamId) out.push({ overall: p.pick, fromTeamId: slot, toTeamId: p.teamId });
  }
  return out;
}

const detectRoute: Handler = async (event, { id }) => {
  await admin(event);
  await getSeason(id!);
  const b = event.body ? parseBody(event) : {};
  const maxRound = Number.isInteger(b.maxRound) ? (b.maxRound as number) : 6;
  const [seasonTeams, stints, infos] = await Promise.all([
    query<SeasonTeam>(`SEASON#${id}`, { prefix: prefixes.teams }),
    query<RosterStint>(`SEASON#${id}`, { prefix: prefixes.stints }),
    query<DraftPickInfo>(`SEASON#${id}`, { prefix: prefixes.draftPicks }),
  ]);
  const order = seasonTeams.filter((t) => t.order).sort((a, b) => a.order! - b.order!).map((t) => t.teamId);
  if (!order.length) throw new HttpError(422, 'Set the draft order first', 'NO_ORDER');
  const taken = new Set(infos.filter((i) => i.tradeId).map((i) => i.overall));
  const swaps = detectSwaps(order, stints.filter((s) => s.draftRound !== undefined).map((s) => ({ round: s.draftRound!, pick: s.draftPick, teamId: s.teamId })), maxRound).filter((s) => !taken.has(s.overall));
  const byPair = new Map<string, typeof swaps>();
  for (const s of swaps) {
    const key = [s.fromTeamId, s.toTeamId].sort().join('|');
    byPair.set(key, [...(byPair.get(key) ?? []), s]);
  }
  const created: DraftTrade[] = [];
  for (const [key, list] of byPair) {
    const trade: DraftTrade = { id: newId(), seasonId: id!, teamIds: key.split('|') as [string, string], picks: list.sort((a, b) => a.overall - b.overall) };
    await saveTrade(id!, trade);
    created.push(trade);
  }
  forgetCached('');
  return respond(200, { created: created.length, trades: created });
};

export const draftRoutes: Array<[string, string, Handler]> = [
  ['GET', '/seasons/:id/draft', draftRoute],
  ['PATCH', '/seasons/:id/draft/picks/:overall', patchPickRoute],
  ['POST', '/seasons/:id/draft/trades', addTradeRoute],
  ['DELETE', '/seasons/:id/draft/trades/:tradeId', deleteTradeRoute],
  ['POST', '/seasons/:id/draft/detect-trades', detectRoute],
];
