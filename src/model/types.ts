/**
 * MNL league data model.
 *
 * Hierarchy: Season > SeasonTeam > Game > Lineup / Play > StatLine.
 * Teams and Players live outside any one season and are reused year to year.
 * Every stat is tied to the team a player suited up for that night, so trades
 * and subs fall out of the data without special cases.
 *
 * Dates are ISO calendar dates (YYYY-MM-DD). Timestamps are ISO 8601 strings.
 */

export type ISODate = string;
export type ISOTimestamp = string;

// ---------------------------------------------------------------------------
// Seasons
// ---------------------------------------------------------------------------

/**
 * Fall is the main season and rolls into all-time stats and records.
 * Spring is tracked the same way but kept in its own career line.
 */
export type SeasonType = 'FALL' | 'SPRING';

/** Standings points per result. Defaults: 3 / 2 / 1 / 0. */
export interface PointsRules {
  regulationWin: number;
  overtimeWin: number;
  overtimeLoss: number;
  regulationLoss: number;
}

export const DEFAULT_POINTS: PointsRules = {
  regulationWin: 3,
  overtimeWin: 2,
  overtimeLoss: 1,
  regulationLoss: 0,
};

export interface Season {
  id: string; // e.g. "2026-fall"
  name: string; // e.g. "Fall 2026"
  type: SeasonType;
  year: number;
  startDate?: ISODate;
  endDate?: ISODate;
  /** Regular-season games each team plays (18 in Fall 2026). */
  gamesPerTeam: number;
  /** How many teams make the playoffs (6 of 7 in Fall 2026). */
  playoffTeams: number;
  points: PointsRules;
  /** Hidden from the public site while the commissioner sets up rosters. Cleared to publish. */
  unlisted?: boolean;
  /** Players were bought at an auction (with salaries) instead of drafted in order, so there is no draft order. */
  auction?: boolean;
}

// ---------------------------------------------------------------------------
// Teams and players
// ---------------------------------------------------------------------------

export interface Team {
  id: string; // e.g. "whalers"
  name: string; // e.g. "Whalers"
  colors?: string[];
  logoUrl?: string;
}

/**
 * A team's look, per team and (optionally) per season. Stored at LEAGUE / TSTYLE#<teamId>#<id>.
 * kind 'colors' holds primary and alternate colors; the others hold a logo image (site-relative path).
 * `from` and `to` are season ids like "2024-fall"; leave both out for all time, `to` out for "still current".
 */
export type TeamStyleKind = 'primary' | 'jersey' | 'alternate' | 'other' | 'colors';
export interface TeamStyle {
  id: string;
  teamId: string;
  kind: TeamStyleKind;
  from?: string;
  to?: string;
  label?: string;
  logo?: string;
  primary?: string;
  alternate?: string;
}

/** A team taking part in a given season. */
export interface SeasonTeam {
  seasonId: string;
  teamId: string;
  /** The team's general managers this season (up to two; they draft and run the team). Set before the draft. */
  gmPlayerIds?: string[];
  /** Display order used by the old sheet (1-7); optional. */
  order?: number;
}

export interface Player {
  id: string; // stable slug, e.g. "keith-jones"
  displayName: string; // First Last, what shows on the site, e.g. "Pete Niphoratos"
  /** The nickname people know them by, e.g. "Pistol". Secondary to displayName; this one shows up beside the name. */
  nickname?: string;
  /** Other nicknames (vanities). Shown on the players page as "aka", and searchable. */
  akas?: string[];
  fullName?: string;
  email?: string; // used to link a login to the player record
  /** Commissioner rights for the login linked by email. Granted and revoked by other admins. */
  isAdmin?: boolean;
  /** Hidden from the players list and season leaders. Stats and box scores keep them. */
  hidden?: boolean;
  /** Listed under Subs on the players page even though old seasons put them on a roster. Stats are untouched. */
  subOnly?: boolean;
  /** Other spellings seen in old sheets, e.g. ["Pistol Pete"]. */
  aliases: string[];
  /** Optional details the player fills in themselves; shown on their public page. */
  profile?: PlayerProfile;
}

export interface PlayerProfile {
  /** Free text, e.g. 5'11" */
  height?: string;
  /** Free text, e.g. 185 lb */
  weight?: string;
  shoots?: 'L' | 'R';
  hometown?: string;
  /** Positions the player likes to play. Display rolls these up (LW+RW = W, LW+C+RW = F, LD+RD = D, all skater spots = Any). */
  positions?: PreferredPosition[];
  goalSong?: { song: string; artist?: string };
  /** Nights of the week the player skates, in the league or elsewhere. */
  skateNights?: SkateNight[];
}

export const PREFERRED_POSITIONS = ['LW', 'C', 'RW', 'LD', 'RD', 'G'] as const;
export type PreferredPosition = (typeof PREFERRED_POSITIONS)[number];
export const SKATE_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

export interface SkateNight {
  day: (typeof SKATE_DAYS)[number];
  location?: string;
  team?: string;
  /** Free text, optional (for example "Intermediate" or "A/B"). */
  skill?: string;
}

export type Position = 'SKATER' | 'GOALIE';

/**
 * One continuous stretch of a player on a team within a season.
 * A trade closes one stint (endDate) and opens another on the new team.
 * endDate is inclusive; null means still on the team.
 */
export interface RosterStint {
  id: string;
  seasonId: string;
  teamId: string;
  playerId: string;
  /** Draft round 1-11, or "G" for the goalie pick. */
  draftRound?: number | 'G';
  draftPick?: number;
  jersey?: string;
  position: Position;
  startDate: ISODate;
  endDate: ISODate | null;
}

/**
 * A player signed up for a season ("in the pool"), before or after the draft.
 * The team comes from the player's RosterStint; salary only matters for
 * auction drafts and is left out when unused.
 */
export interface SeasonEntry {
  seasonId: string;
  playerId: string;
  position: Position;
  /** Auction price or similar. Optional. */
  salary?: number;
  note?: string;
  addedAt: ISOTimestamp;
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

export type GameType = 'REGULAR' | 'PLAYOFF';
export type GameStatus = 'SCHEDULED' | 'LIVE' | 'FINAL';

/**
 * How the game ended. FORFEIT counts in the standings like a regulation
 * result but is left out of goalie W/L.
 */
export type GameResult = 'REG' | 'OT' | 'SO' | 'FORFEIT';

export interface Game {
  id: string;
  seasonId: string;
  type: GameType;
  week?: string;
  date: ISODate;
  time?: string; // "21:00"
  rink?: string;
  homeTeamId: string;
  awayTeamId: string;
  /**
   * Final score as written on the old Schedule tab, for seasons with no
   * game log. A shootout winner's score includes the shootout goal.
   */
  homeScore?: number;
  awayScore?: number;
  status: GameStatus;
  /** Set at Final. */
  result?: GameResult;
  /**
   * Set at Final. For REG and OT it must match the score computed from
   * plays; for SO and FORFEIT it is the only record of who won, because the
   * shootout goal is not a play and does not count in GF/GA.
   */
  winnerTeamId?: string;
}

/**
 * A game on the published schedule whose matchup is not set yet (playoff games waiting for seeding),
 * or a special event such as an All-Star game. It shows publicly with its name, date, time and rink.
 * Once both teams of a playoff game are known it is replaced by a real Game.
 */
export interface ScheduleSlot {
  id: string;
  seasonId: string;
  kind: 'PLAYOFF' | 'EVENT';
  /** Shown as the game's title, e.g. "Semifinals" or "All-Star Game". */
  name: string;
  /** Optional name for the one game, e.g. "1 v 4". */
  label?: string;
  date: ISODate;
  time?: string;
  rink?: string;
  /** Either side that is already known. */
  homeTeamId?: string;
  awayTeamId?: string;
}

/**
 * The schedule builder's work in progress for a season. `plan` is the builder's own
 * structure (see site/schedule-core.js); it is stored as sent, after basic checks.
 */
export interface ScheduleDraft {
  seasonId: string;
  plan: Record<string, unknown>;
  updatedAt: ISOTimestamp;
  updatedBy?: string;
}

/** Who dressed for a team in a game. */
export interface Lineup {
  gameId: string;
  teamId: string;
  playerId: string;
  role: Position;
  jersey?: string;
  /**
   * True when the player has no roster stint on this team on the game date.
   * Computed with isSubFor() when the lineup is saved; stored so history
   * stays stable if rosters are edited later.
   */
  isSub: boolean;
}

// ---------------------------------------------------------------------------
// Live play log (append-only)
// ---------------------------------------------------------------------------

export type PlayType = 'GOAL' | 'PENALTY';

export interface PlayFields {
  type: PlayType;
  teamId: string;
  // goal
  scorerId?: string;
  assistId?: string;
  assist2Id?: string;
  emptyNet?: boolean;
  // penalty
  penalizedId?: string;
  minutes?: number;
  /** What a penalty was for, e.g. "Tripping". Optional. */
  infraction?: string;
  // optional for both
  period?: number;
  /** Game clock, "mm:ss". */
  time?: string;
}

/**
 * Each tap on the scorekeeper page appends one event; nothing is updated in
 * place, so several people can score at once without overwriting each other.
 * An edit or delete is a new event that points at the play it changes.
 */
export type PlayEvent =
  | { kind: 'ADD'; eventId: string; gameId: string; playId: string; play: PlayFields; enteredBy: string; enteredAt: ISOTimestamp }
  | { kind: 'EDIT'; eventId: string; gameId: string; playId: string; play: PlayFields; enteredBy: string; enteredAt: ISOTimestamp }
  | { kind: 'DELETE'; eventId: string; gameId: string; playId: string; enteredBy: string; enteredAt: ISOTimestamp };

/** A play as it stands after all events are applied. */
export interface Play extends PlayFields {
  id: string;
  gameId: string;
  enteredBy: string;
  enteredAt: ISOTimestamp;
  updatedBy: string;
  updatedAt: ISOTimestamp;
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

/**
 * One player's line for one game and one team. Computed at Final from the
 * lineup and plays, or imported from a season sheet for history.
 */
export interface StatLine {
  seasonId: string;
  gameId: string;
  gameType: GameType;
  date: ISODate;
  playerId: string;
  teamId: string;
  opponentId: string;
  /** Sub stats are always reported apart from rostered stats. */
  isSub: boolean;
  role: Position;
  /** Dressed and played. Goals, assists and PIMs count even if false. */
  gp: boolean;
  goals: number;
  assists: number;
  /** Second assists; reported added to assists. */
  assists2: number;
  pim: number;
  // goalie of record only; zero for everyone else
  w: 0 | 1;
  l: 0 | 1;
  /** Copied from the game so a goalie line can drop forfeits on its own. */
  gameResult: GameResult;
  /** Goals against, excluding empty-net goals and the shootout. */
  ga: number;
  enga: number;
  so: 0 | 1;
}

/**
 * Season totals for old seasons that have no game-by-game log
 * (Fall 2016 to 2020). Same fields as summed StatLines.
 */
export interface SeasonTotal {
  seasonId: string;
  gameType: GameType;
  playerId: string;
  /** Null for subs in old sheets, which list them under "Sub" with no team. */
  teamId: string | null;
  isSub: boolean;
  role?: Position;
  /** False when the old sheet had no games-played column for this player. */
  gpRecorded?: boolean;
  gp: number;
  goals: number;
  assists: number; // already includes second assists
  pim: number;
  gs: number;
  w: number;
  l: number;
  ga: number;
  so: number;
}

/**
 * Commissioner notes on a draft pick, keyed by overall pick number: a keeper
 * spot, a free-text note, or "acquired from" another team through a pick trade.
 */
export interface DraftPickInfo {
  seasonId: string;
  overall: number;
  keeper?: boolean;
  note?: string;
  /** Team the pick was acquired from, when it changed hands before the draft. */
  fromTeamId?: string;
  tradeId?: string;
}

/** A trade of draft picks between two teams, made before or during the draft. */
export interface DraftTrade {
  id: string;
  seasonId: string;
  date?: ISODate;
  teamIds: [string, string];
  /** `fromTeamId` gives the pick up and `toTeamId` receives it. */
  picks: Array<{ overall: number; fromTeamId: string; toTeamId: string }>;
  note?: string;
}

/**
 * An in-season trade of players (never picks). Each move closes the player's open
 * roster stint the day before `date` and opens a new one on the new team.
 */
export interface PlayerTrade {
  id: string;
  seasonId: string;
  date: ISODate;
  teamIds: string[];
  moves: Array<{ playerId: string; fromTeamId: string; toTeamId: string; jersey?: string; oldStintStart: ISODate }>;
  note?: string;
  createdAt: ISOTimestamp;
}

export type AwardKind = 'WEEKLY' | 'ANNUAL' | 'CHAMPION';

/**
 * An accolade for one player: a weekly star, an award from the annual ceremony,
 * or a championship (Stanley Keg for Fall, Mini Keg for Spring; one per player on the winning team).
 * Stored under the player (their page) and in the league list (the awards page).
 */
export interface Award {
  /** Deterministic from kind, name, year, season, date and player, so saving the same award twice changes nothing. */
  id: string;
  kind: AwardKind;
  /** e.g. "Star of the Week", "MVP", "Stanley Keg". */
  name: string;
  year: number;
  seasonId?: string;
  /** Weekly stars: the game night (YYYY-MM-DD). */
  date?: ISODate;
  playerId: string;
  teamId?: string;
  note?: string;
  createdAt: ISOTimestamp;
}

/** One line in a player's dues ledger. A charge raises what they owe, a payment lowers it. Amounts are whole cents. */
export interface DuesEntry {
  id: string;
  playerId: string;
  kind: 'CHARGE' | 'PAYMENT';
  amountCents: number;
  /** YYYY-MM-DD the charge was made or the payment was received. */
  date: string;
  /** What it is for, e.g. "Fall 2026 dues". */
  label: string;
  /** For payments: how it was paid (Venmo, cash, ...). */
  method?: string;
  note?: string;
  seasonId?: string;
  /** Set when the commissioner moved or split an entry: where it came from. Admins only. */
  movedFrom?: { playerId: string; entryId: string };
  createdAt: string;
  createdBy: string;
}

/** A payment found in a Venmo or PayPal email. It counts for nothing until the commissioner approves it. */
export interface PendingPayment {
  id: string;
  provider: 'VENMO' | 'PAYPAL';
  /** The name on the email, e.g. "Pat Example". */
  payerName: string;
  amountCents: number;
  date: string;
  transactionId: string;
  /** The note the payer wrote, if any. */
  note?: string;
  /** A guess at who paid, from a name already matched before or an exact name match. */
  suggestedPlayerId?: string;
  /** Everyone this payer's money was split between last time, when it was more than one person. */
  lastSplit?: string[];
  status: 'PENDING' | 'APPROVED' | 'DISMISSED';
  receivedAt: string;
}
