/**
 * Single-table DynamoDB layout.
 *
 * Every page on the site is one Query on one partition:
 *
 *   PK               SK                                        Item
 *   ---------------  ----------------------------------------  ------------------
 *   LEAGUE           TEAM#<teamId>                             Team
 *   LEAGUE           TSTYLE#<teamId>#<styleId>                 TeamStyle (logos and colors per season)
 *   LEAGUE           PLAYER#<playerId>                         Player (directory)
 *   LEAGUE           SEASON#<seasonId>                         Season (list)
 *   SEASON#<id>      META                                      Season
 *   SEASON#<id>      TEAM#<teamId>                             SeasonTeam
 *   SEASON#<id>      ENTRY#<playerId>                          SeasonEntry (signed up for the season)
 *   SEASON#<id>      LOTTERY                                   Draft lottery balls, in the order drawn
 *   SEASON#<id>      DPICK#<overall>                           DraftPickInfo (keeper, note, acquired from)
 *   SEASON#<id>      DTRADE#<tradeId>                          DraftTrade
 *   SEASON#<id>      PTRADE#<date>#<tradeId>                   PlayerTrade (in-season player trade)
 *   SEASON#<id>      STINT#<playerId>#<startDate>#<teamId>     RosterStint
 *   SEASON#<id>      GAME#<date>#<gameId>                      Game (schedule copy)
 *   SEASON#<id>      SLOT#<date>#<slotId>                      ScheduleSlot (a published playoff or event game with no matchup yet)
 *   SEASON#<id>      SCHED#DRAFT                               ScheduleDraft (the commissioner's schedule builder, saved as they work)
 *   SEASON#<id>      TOTAL#<playerId>#<teamId>#<R|S>#<G|P>         SeasonTotal (old seasons)
 *   GAME#<id>        META                                      Game
 *   GAME#<id>        LINEUP#<teamId>#<playerId>                Lineup
 *   GAME#<id>        EVENT#<eventId>                           PlayEvent
 *   GAME#<id>        LINE#<teamId>#<playerId>                  StatLine
 *   SEASON#<id>      STARS#<date>#<voterPlayerId>              StarVote (stars of the week ballot)
 *   SEASON#<id>      FPICKS#<date>#<playerId>                  FantasyPicks (one entrant's picks for one game night)
 *   SEASON#<id>      FENTRY#<playerId>                         FantasyEntry (signed up and agreed to pay, paid, payout)
 *   SEASON#<id>      FSETTINGS                                 FantasySettings (entry fee, weekly prize, how to pay)
 *   SEASON#<id>      PSETTINGS                                 Pick'Em entry fee (0 = free)
 *   SEASON#<id>      PENTRY#<playerId>                         Who signed up for a paid Pick'Em
 *   SEASON#<id>      PAYOUT#<playerId>                         A player's fantasy and Pick'Em prizes, once paid
 *   SEASON#<id>      PICKEM#<date>#<playerId>                  PickemPicks (one player's winner picks for a game night)
 *   DUES             <playerId>#<date>#<entryId>               DuesEntry (a charge or payment; private, only the player and admins can read it)
 *   DUESIN           PENDING#<provider>#<transactionId>        PendingPayment (a Venmo or PayPal email waiting to be approved)
 *   DUESIN           PAYER#<provider>#<name>                   Payer name already matched to a player
 *   DUESIN           GONE#<entryId>                            Imported entry since moved or removed
 *   LEAGUE           AWARD#<year>#<awardId>                    Award (awards page list)
 *   PLAYER#<id>      AWARD#<year>#<awardId>                    Award (copy, shown on the player page)
 *   PLAYER#<id>      META                                      Player
 *   PLAYER#<id>      LINE#<date>#<gameId>#<teamId>             StatLine (copy)
 *   PLAYER#<id>      TOTAL#<seasonId>#<teamId>#<R|S>#<G|P>         SeasonTotal (copy)
 *
 * Event ids sort by time (e.g. ULIDs), so live polling is
 * Query(PK = GAME#id, SK > EVENT#<last seen eventId>).
 *
 * Standings and leaderboards are computed from the season's games and
 * StatLines by the engine rather than stored, so they can never drift.
 * A season is under 1,000 StatLines, well inside one Query page set.
 */

import type { GameType } from './types.js';

export const LEAGUE_PK = 'LEAGUE';
export const DUES_PK = 'DUES';
/** Payment emails waiting for the commissioner, and the payer names already matched to players. Never public. */
export const DUES_INBOX_PK = 'DUESIN';

const subFlag = (isSub: boolean) => (isSub ? 'S' : 'R');

export const keys = {
  team: (teamId: string) => ({ PK: LEAGUE_PK, SK: `TEAM#${teamId}` }),
  teamStyle: (teamId: string, id: string) => ({ PK: LEAGUE_PK, SK: `TSTYLE#${teamId}#${id}` }),
  playerDirectory: (playerId: string) => ({ PK: LEAGUE_PK, SK: `PLAYER#${playerId}` }),
  seasonList: (seasonId: string) => ({ PK: LEAGUE_PK, SK: `SEASON#${seasonId}` }),

  season: (seasonId: string) => ({ PK: `SEASON#${seasonId}`, SK: 'META' }),
  seasonTeam: (seasonId: string, teamId: string) => ({ PK: `SEASON#${seasonId}`, SK: `TEAM#${teamId}` }),
  stint: (seasonId: string, playerId: string, startDate: string, teamId: string) => ({
    PK: `SEASON#${seasonId}`,
    SK: `STINT#${playerId}#${startDate}#${teamId}`,
  }),
  entry: (seasonId: string, playerId: string) => ({ PK: `SEASON#${seasonId}`, SK: `ENTRY#${playerId}` }),
  draftPick: (seasonId: string, overall: number) => ({ PK: `SEASON#${seasonId}`, SK: `DPICK#${String(overall).padStart(3, '0')}` }),
  draftTrade: (seasonId: string, tradeId: string) => ({ PK: `SEASON#${seasonId}`, SK: `DTRADE#${tradeId}` }),
  playerTrade: (seasonId: string, date: string, tradeId: string) => ({ PK: `SEASON#${seasonId}`, SK: `PTRADE#${date}#${tradeId}` }),
  scheduleSlot: (seasonId: string, date: string, slotId: string) => ({ PK: `SEASON#${seasonId}`, SK: `SLOT#${date}#${slotId}` }),
  lottery: (seasonId: string) => ({ PK: `SEASON#${seasonId}`, SK: 'LOTTERY' }),
  scheduleDraft: (seasonId: string) => ({ PK: `SEASON#${seasonId}`, SK: 'SCHED#DRAFT' }),
  seasonGame: (seasonId: string, date: string, gameId: string) => ({
    PK: `SEASON#${seasonId}`,
    SK: `GAME#${date}#${gameId}`,
  }),
  seasonTotal: (seasonId: string, playerId: string, teamId: string, isSub: boolean, gameType: GameType = 'REGULAR') => ({
    PK: `SEASON#${seasonId}`,
    SK: `TOTAL#${playerId}#${teamId}#${subFlag(isSub)}#${gameType === 'PLAYOFF' ? 'P' : 'G'}`,
  }),

  game: (gameId: string) => ({ PK: `GAME#${gameId}`, SK: 'META' }),
  lineup: (gameId: string, teamId: string, playerId: string) => ({
    PK: `GAME#${gameId}`,
    SK: `LINEUP#${teamId}#${playerId}`,
  }),
  announcers: () => ({ PK: LEAGUE_PK, SK: 'BROADCAST#ANNOUNCERS' }),
  stream: (gameId: string) => ({ PK: `GAME#${gameId}`, SK: 'STREAM' }),
  playEvent: (gameId: string, eventId: string) => ({ PK: `GAME#${gameId}`, SK: `EVENT#${eventId}` }),
  gameStatLine: (gameId: string, teamId: string, playerId: string) => ({
    PK: `GAME#${gameId}`,
    SK: `LINE#${teamId}#${playerId}`,
  }),

  starVote: (seasonId: string, date: string, voterId: string) => ({ PK: `SEASON#${seasonId}`, SK: `STARS#${date}#${voterId}` }),

  fantasyPicks: (seasonId: string, date: string, playerId: string) => ({ PK: `SEASON#${seasonId}`, SK: `FPICKS#${date}#${playerId}` }),
  pickem: (seasonId: string, date: string, playerId: string) => ({ PK: `SEASON#${seasonId}`, SK: `PICKEM#${date}#${playerId}` }),
  fantasySettings: (seasonId: string) => ({ PK: `SEASON#${seasonId}`, SK: 'FSETTINGS' }),
  pickemSettings: (seasonId: string) => ({ PK: `SEASON#${seasonId}`, SK: 'PSETTINGS' }),
  pickemEntry: (seasonId: string, playerId: string) => ({ PK: `SEASON#${seasonId}`, SK: `PENTRY#${playerId}` }),
  payout: (seasonId: string, playerId: string) => ({ PK: `SEASON#${seasonId}`, SK: `PAYOUT#${playerId}` }),
  fantasyEntry: (seasonId: string, playerId: string) => ({ PK: `SEASON#${seasonId}`, SK: `FENTRY#${playerId}` }),

  award: (year: number, awardId: string) => ({ PK: LEAGUE_PK, SK: `AWARD#${year}#${awardId}` }),
  playerAward: (playerId: string, year: number, awardId: string) => ({ PK: `PLAYER#${playerId}`, SK: `AWARD#${year}#${awardId}` }),

  /** Dues live in their own partition so no public read of a player or the league can ever return them. */
  dues: (playerId: string, date: string, entryId: string) => ({ PK: DUES_PK, SK: `${playerId}#${date}#${entryId}` }),

  pendingPayment: (provider: string, transactionId: string) => ({ PK: DUES_INBOX_PK, SK: `PENDING#${provider}#${transactionId}` }),
  payerAlias: (provider: string, name: string) => ({ PK: DUES_INBOX_PK, SK: `PAYER#${provider}#${name}` }),
  /** An imported entry that was moved, split or removed, so pasting the history again does not bring it back. */
  goneEntry: (entryId: string) => ({ PK: DUES_INBOX_PK, SK: `GONE#${entryId}` }),
  inboxNotice: (id: string) => ({ PK: DUES_INBOX_PK, SK: `NOTICE#${id}` }),

  player: (playerId: string) => ({ PK: `PLAYER#${playerId}`, SK: 'META' }),
  playerStatLine: (playerId: string, date: string, gameId: string, teamId: string) => ({
    PK: `PLAYER#${playerId}`,
    SK: `LINE#${date}#${gameId}#${teamId}`,
  }),
  playerSeasonTotal: (playerId: string, seasonId: string, teamId: string, isSub: boolean, gameType: GameType = 'REGULAR') => ({
    PK: `PLAYER#${playerId}`,
    SK: `TOTAL#${seasonId}#${teamId}#${subFlag(isSub)}#${gameType === 'PLAYOFF' ? 'P' : 'G'}`,
  }),
} as const;

/** SK prefixes for begins_with queries. */
export const prefixes = {
  teams: 'TEAM#',
  teamStyles: 'TSTYLE#',
  players: 'PLAYER#',
  seasons: 'SEASON#',
  stints: 'STINT#',
  entries: 'ENTRY#',
  draftPicks: 'DPICK#',
  playerTrades: 'PTRADE#',
  draftTrades: 'DTRADE#',
  games: 'GAME#',
  slots: 'SLOT#',
  totals: 'TOTAL#',
  lineups: 'LINEUP#',
  events: 'EVENT#',
  lines: 'LINE#',
  votes: 'STARS#',
  fantasyPicks: 'FPICKS#',
  pickems: 'PICKEM#',
  pickemEntries: 'PENTRY#',
  payouts: 'PAYOUT#',
  fantasyEntries: 'FENTRY#',
  awards: 'AWARD#',
} as const;
