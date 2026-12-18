/**
 * Turn an imported history into DynamoDB items (key plus body), using the
 * same keys the API writes. Pure: nothing here talks to AWS.
 */
import { keys } from '../../model/keys.js';
import type { DraftPickInfo, DraftTrade, SeasonTeam } from '../../model/types.js';
import type { HistoryImport } from './index.js';

export interface TableItem {
  PK: string;
  SK: string;
  [field: string]: unknown;
}

const at = (key: { PK: string; SK: string }, body: object): TableItem => ({ ...body, ...key });

export function historyItems(history: HistoryImport): TableItem[] {
  const out: TableItem[] = [];
  for (const p of history.players) {
    out.push(at(keys.playerDirectory(p.id), p), at(keys.player(p.id), p));
  }
  for (const t of history.teams) out.push(at(keys.team(t.id), t));
  for (const s of history.seasons) {
    out.push(at(keys.seasonList(s.season.id), s.season), at(keys.season(s.season.id), s.season));
    for (const teamId of s.teamIds) {
      const st: SeasonTeam = { seasonId: s.season.id, teamId };
      const order = s.draftPosition?.[teamId];
      if (order) st.order = order;
      out.push(at(keys.seasonTeam(s.season.id, teamId), st));
    }
    for (const stint of s.stints) {
      out.push(at(keys.stint(s.season.id, stint.playerId, stint.startDate, stint.teamId), stint));
    }
    for (const g of s.games) {
      out.push(at(keys.game(g.id), g), at(keys.seasonGame(g.seasonId, g.date, g.id), g));
    }
    for (const l of s.statLines) {
      out.push(at(keys.gameStatLine(l.gameId, l.teamId, l.playerId), l));
      out.push(at(keys.playerStatLine(l.playerId, l.date, l.gameId, l.teamId), l));
    }
    for (const t of s.totals) {
      const team = t.teamId ?? 'sub';
      out.push(at(keys.seasonTotal(t.seasonId, t.playerId, team, t.isSub, t.gameType), t));
      out.push(at(keys.playerSeasonTotal(t.playerId, t.seasonId, team, t.isSub, t.gameType), t));
    }
  }
  // the same key twice would make one write silently win
  const seen = new Map<string, TableItem>();
  for (const i of out) seen.set(`${i.PK}\u0000${i.SK}`, i);
  return [...seen.values()];
}

/** Pick trades recorded once from the draft sheets (data/history/draft-trades.json), with the "acquired from" mark on each pick. */
export function draftTradeItems(trades: DraftTrade[]): TableItem[] {
  const out: TableItem[] = [];
  for (const t of trades) {
    out.push(at(keys.draftTrade(t.seasonId, t.id), t));
    for (const p of t.picks) {
      const info: DraftPickInfo = { seasonId: t.seasonId, overall: p.overall, fromTeamId: p.fromTeamId, tradeId: t.id };
      out.push(at(keys.draftPick(t.seasonId, p.overall), info));
    }
  }
  return out;
}
