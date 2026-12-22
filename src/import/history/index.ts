/**
 * Import every old season sheet (data/history/<season>/*.csv) into the
 * league model. See docs/history-import.md.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_POINTS } from '../../model/types.js';
import type {
  Game,
  GameType,
  Player,
  Position,
  RosterStint,
  Season,
  SeasonTotal,
  StatLine,
  Team,
} from '../../model/types.js';
import { scoreFromLines } from '../../engine/scores.js';
import { computeStandings, type StandingsRow } from '../../engine/standings.js';
import { parseCsvObjects } from '../../util/csv.js';
import { gameId, importGameLog, sheetDate, slug, to24h, type GameLogRow, type ScheduleRow } from '../sheet-game-log.js';
import { draftOrderFromPicks } from './draft-order.js';
import { normalizeLog, parseSubName, scheduleRows, type LogIssue } from './gamelogs.js';
import { PLAYOFF_WEEK, parseSchedule, teamKey, type ScheduleGame } from './schedule.js';
import { HISTORY_SEASONS, seasonFor, type SeasonSource } from './seasons.js';
import { parseStatsTab, type StatsRow } from './totals.js';

/** One name per real person: raw spelling (any case) -> chosen display name. */
export type AliasMap = Record<string, string>;

export interface SeasonReport {
  seasonId: string;
  name: string;
  kind: 'totals' | 'log';
  teams: number;
  gamesRegular: number;
  gamesPlayoff: number;
  /** Rows of the Schedule tab that were left out, and why. */
  scheduleSkipped: Array<{ row: string; reason: string }>;
  /** Stat lines (log seasons) or season-total rows (totals seasons). */
  statLines: number;
  totals: number;
  playersRostered: number;
  playersSubOnly: number;
  rosterStints: number;
  issues: string[];
  /** Plain-language list of what this season cannot give. */
  gaps: string[];
  standings: StandingsRow[];
  /** Log seasons: sheet totals vs imported lines. */
  crossCheck?: CrossCheck;
}

export interface CrossCheck {
  sheet: { goals: number; assists: number; pim: number; w: number; ga: number };
  imported: { goals: number; assists: number; pim: number; w: number; ga: number };
  basis: string;
  playerMismatches: Array<{ player: string; sheet: string; imported: string }>;
}

export interface SeasonImport {
  season: Season;
  teams: Team[];
  teamIds: string[];
  games: Game[];
  statLines: StatLine[];
  totals: SeasonTotal[];
  stints: RosterStint[];
  /** Jersey numbers seen for each player id this season (old sheets only; rostered and sub). */
  jerseys: Record<string, string[]>;
  /** Team id -> place in the draft order (first pick), when known. */
  draftPosition?: Record<string, number>;
  report: SeasonReport;
}

export interface HistoryImport {
  seasons: SeasonImport[];
  players: Player[];
  teams: Team[];
}

export class PlayerRegistry {
  readonly players = new Map<string, Player>();
  private readonly aliasByKey = new Map<string, string>();
  private readonly seasonAliasByKey = new Map<string, string>();
  /** Season being imported; spellings written "Name@<season id>" only apply in that season. */
  season: string | undefined;
  constructor(aliases: AliasMap) {
    for (const [raw, name] of Object.entries(aliases)) {
      const at = raw.lastIndexOf('@');
      if (at > 0) this.seasonAliasByKey.set(`${raw.slice(at + 1).trim()}|${slug(raw.slice(0, at))}`, name.trim());
      else this.aliasByKey.set(slug(raw), name.trim());
    }
  }
  /** Resolve a raw spelling to a stable player id. */
  id(raw: string): string {
    const typed = raw.trim();
    let display = this.seasonAliasByKey.get(`${this.season ?? ''}|${slug(typed)}`) ?? typed;
    for (let hops = 0; hops < 5; hops++) {
      const next = this.aliasByKey.get(slug(display));
      if (!next || slug(next) === slug(display)) break;
      display = next;
    }
    const id = slug(display);
    let p = this.players.get(id);
    if (!p) {
      p = { id, displayName: display, aliases: [] };
      this.players.set(id, p);
    }
    if (typed !== display && !p.aliases.includes(typed)) p.aliases.push(typed);
    return id;
  }
}

const read = (dir: string, file: string): string | undefined => {
  const p = join(dir, file);
  return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
};

const roundOf = (r: string): number | 'G' | undefined => {
  if (r === 'G') return 'G';
  const n = Number(r);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

export function importSeason(
  src: SeasonSource,
  dataDir: string,
  players: PlayerRegistry,
): SeasonImport {
  const dir = join(dataDir, src.dir);
  const sched = parseSchedule(parseCsvObjects(read(dir, 'schedule.csv') ?? ''));
  const dates = sched.games.map((g) => g.date).sort();
  const regularGames = sched.games.filter((g) => !g.playoff);
  const perTeam = new Map<string, number>();
  for (const g of regularGames) {
    if (g.homeScore === undefined) continue;
    for (const t of [g.home, g.away]) perTeam.set(t, (perTeam.get(t) ?? 0) + 1);
  }
  const playoffTeams = new Set(sched.games.filter((g) => g.playoff).flatMap((g) => [g.home, g.away]));
  const season = seasonFor(src, {
    games: Math.max(0, ...perTeam.values()),
    playoffTeams: playoffTeams.size,
    ...(dates[0] ? { start: dates[0] } : {}),
    ...(dates.at(-1) ? { end: dates.at(-1)! } : {}),
  });

  const teams: Team[] = sched.teams.map((t) => ({ id: slug(t), name: t }));
  const teamId = (name: string): string | undefined => {
    const hit = sched.teams.find((t) => teamKey(t) === teamKey(name));
    return hit ? slug(hit) : undefined;
  };

  const issues: string[] = [];
  const gaps: string[] = [];
  let statLines: StatLine[] = [];
  const totals: SeasonTotal[] = [];
  const jerseys = new Map<string, Set<string>>();
  const noteJersey = (playerId: string, n: string | undefined) => {
    const v = (n ?? '').trim().replace(/\.0$/, '');
    if (!/^\d{1,3}$/.test(v)) return;
    const set = jerseys.get(playerId) ?? new Set<string>();
    set.add(v);
    jerseys.set(playerId, set);
  };
  const stintSeeds = new Map<string, { teamId: string; playerId: string; round?: number | 'G'; position: Position; first: string; last: string }>();

  // ---- games from the schedule (always) --------------------------------
  const games = new Map<string, Game>();
  for (const g of sched.games) {
    const h = slug(g.home);
    const a = slug(g.away);
    const game: Game = {
      id: gameId(season.id, g.date, h, a),
      seasonId: season.id,
      type: g.playoff ? 'PLAYOFF' : 'REGULAR',
      date: g.date,
      homeTeamId: h,
      awayTeamId: a,
      status: g.homeScore === undefined ? 'SCHEDULED' : 'FINAL',
    };
    if (g.week) game.week = g.week;
    if (g.time) game.time = g.time;
    if (g.rink) game.rink = g.rink;
    if (g.homeScore !== undefined && g.awayScore !== undefined && g.result && g.winner) {
      game.homeScore = g.homeScore;
      game.awayScore = g.awayScore;
      game.result = g.result;
      game.winnerTeamId = g.winner === 'home' ? h : a;
    }
    games.set(game.id, game);
  }

  const statsCsv = read(dir, 'stats.csv');
  const playoffCsv = read(dir, 'playoff-stats.csv');

  if (src.kind === 'totals') {
    gaps.push('No game-by-game log: player stats are season totals only, so there are no per-game stat lines or box scores.');
    gaps.push('Skater games played were not recorded in the regular-season table, so points per game cannot be shown.');
    gaps.push('Subs are listed under "Sub" with no team, so a sub\'s stats cannot be tied to the team they played for.');
    gaps.push('Player-level penalty minutes per game and goalie shutouts per game are not available.');
    for (const [csv, gameType] of [[statsCsv, 'REGULAR'], [playoffCsv, 'PLAYOFF']] as const) {
      if (!csv) continue;
      const parsed = parseStatsTab(csv);
      for (const s of parsed.skipped) issues.push(`${gameType === 'REGULAR' ? 'Regular season' : 'Playoff'} stats row "${s.row}" skipped: ${s.reason}.`);
      for (const r of parsed.rows) noteJersey(players.id(parseSubName(r.name).name), r.number);
      totals.push(...buildTotals(season.id, gameType, parsed.rows, players, teamId, stintSeeds, season, issues));
    }
  } else {
    gaps.push('Overtime-goal and shootout details are limited to what the old log recorded.');
    const style = src.logStyle!;
    const validDates = new Set(sched.games.map((g) => g.date));
    const logCsv = [read(dir, 'game-log.csv'), read(dir, 'playoff-game-log.csv')];
    const allRows = logCsv.flatMap((c) => (c ? parseCsvObjects(c) : []));
    const norm = normalizeLog(style, allRows, sched.games, sched.teams, validDates);
    for (const r of norm.rows) noteJersey(players.id(r.Player), r['#']);
    const logIssues = summarize(norm.issues);
    issues.push(...logIssues);

    const playoffDates = new Set(sched.games.filter((g) => g.playoff).map((g) => g.date));
    const regRows = norm.rows.filter((r) => !playoffDates.has(isoOf(r.Date)));
    const poRows = norm.rows.filter((r) => playoffDates.has(isoOf(r.Date)));
    const aliasFor = (rows: typeof norm.rows) => Object.fromEntries(rows.map((r) => [r.Player.trim(), displayOf(players, r.Player)]));
    const sRows = scheduleRows(sched.games);
    for (const [rows, type] of [[regRows, 'REGULAR'], [poRows, 'PLAYOFF']] as const) {
      if (!rows.length) continue;
      const imp = importGameLog(season, rows, sRows, type, aliasFor(rows));
      for (const g of imp.games) {
        const sg = games.get(g.id);
        if (sg) {
          // keep schedule score; the log is authoritative for who won and how
          games.set(g.id, { ...sg, ...g, type: sg.type });
        } else {
          games.set(g.id, g);
          issues.push(`Game ${g.date} ${g.homeTeamId} vs ${g.awayTeamId} is in the game log but not on the Schedule tab.`);
        }
      }
      statLines.push(...imp.statLines);
    }
    scoreChecks(season.id, [...games.values()], statLines, issues);

    // stat lines come with player ids slugged from display names already
    for (const l of statLines) {
      const k = `${l.playerId}|${l.teamId}`;
      const seed = stintSeeds.get(k);
      if (l.isSub) continue;
      const roundText = [...norm.rounds.entries()].find(([rk]) => slug(rk.split('|')[0]!) === slug(displayNameById(players, l.playerId)) && slug(rk.split('|')[1]!) === l.teamId)?.[1];
      if (!seed) {
        const round = roundText ? roundOf(roundText) : undefined;
        stintSeeds.set(k, { teamId: l.teamId, playerId: l.playerId, ...(round !== undefined ? { round } : {}), position: l.role, first: l.date, last: l.date });
      } else {
        if (l.date < seed.first) seed.first = l.date;
        if (l.date > seed.last) seed.last = l.date;
        if (l.role === 'GOALIE') seed.position = 'GOALIE';
      }
    }
    // players known only from the log: register in registry (importGameLog used slug ids)
    for (const l of statLines) players.id(displayNameById(players, l.playerId));

    if (style === 'legacy' || style === 'legacy-gp') {
      gaps.push('Old log layout: no second assists, no empty-net goals, no shootout/overtime marks per goal.' + (style === 'legacy' ? ' Games played was not tracked; everyone listed for a game is counted as having played.' : ''));
    }
    if (style === 'auction') gaps.push('Auction-draft season: draft round is not applicable (players have salaries instead).');

    const crossCheck = statsCsv ? checkAgainstSheet(statLines, parseStatsTab(statsCsv).rows, players) : undefined;
    return finish(season, teams, dropUnplayed(games, issues), statLines, totals, stintSeeds, issues, gaps, sched, src, jerseys, crossCheck);
  }
  return finish(season, teams, dropUnplayed(games, issues), statLines, totals, stintSeeds, issues, gaps, sched, src, jerseys);
}

function dropUnplayed(games: Map<string, Game>, issues: string[]): Game[] {
  const unplayed = [...games.values()].filter((g) => g.status === 'SCHEDULED');
  if (unplayed.length) {
    issues.push(`${unplayed.length} scheduled games have no score on the Schedule tab or in the game log (cancelled, or a playoff series that ended early) and are not imported: ${unplayed.slice(0, 4).map((g) => `${g.date} ${g.homeTeamId} vs ${g.awayTeamId}`).join('; ')}${unplayed.length > 4 ? '; ...' : ''}.`);
    for (const g of unplayed) games.delete(g.id);
  }
  return [...games.values()];
}

const isoOf = (mdy: string): string => {
  const [m, d, y] = mdy.split('/').map(Number);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

function summarize(list: LogIssue[]): string[] {
  const by = new Map<LogIssue['kind'], string[]>();
  for (const i of list) by.set(i.kind, [...(by.get(i.kind) ?? []), i.detail]);
  const label: Record<LogIssue['kind'], string> = {
    'unknown-team': 'Game log rows with a team name that matches no team on the Schedule tab',
    'no-game-that-day': 'Game log rows on a day the team has no game on the Schedule tab',
    'date-not-on-schedule': 'Stale rows',
    'placeholder-player': 'Rows with a placeholder instead of a player name ("?", "Empty ..."), left out',
    'duplicate-row': 'Duplicate game log rows (identical rows, one kept)',
    'no-goalie-decision': 'Team-games with no goalie win/loss and no single goalie GA to infer it from (rows not imported)',
    'goalie-decision-filled': 'Team-games where the goalie win/loss was blank and was filled in from the Schedule tab score',
  };
  return [...by.entries()].map(([k, d]) =>
    k === 'date-not-on-schedule' ? d.join(' ') : `${label[k]}: ${d.length}${d.length ? ` (e.g. ${d.slice(0, 3).join('; ')})` : ''}.`,
  );
}

function displayOf(players: PlayerRegistry, raw: string): string {
  return players.players.get(players.id(raw))!.displayName;
}
function displayNameById(players: PlayerRegistry, id: string): string {
  return players.players.get(id)?.displayName ?? id;
}

function buildTotals(
  seasonId: string,
  gameType: GameType,
  rows: StatsRow[],
  players: PlayerRegistry,
  teamIdOf: (name: string) => string | undefined,
  seeds: Map<string, { teamId: string; playerId: string; round?: number | 'G'; position: Position; first: string; last: string }>,
  season: Season,
  issues: string[],
): SeasonTotal[] {
  const merged = new Map<string, SeasonTotal>();
  const unknownTeams = new Set<string>();
  for (const r of rows) {
    const parsed = parseSubName(r.name);
    const playerId = players.id(parsed.name);
    const isSub = parsed.sub || r.team.toLowerCase() === 'sub' || /sub/i.test(r.round);
    const tid = isSub ? null : teamIdOf(r.team) ?? null;
    if (!isSub && !tid) unknownTeams.add(r.team);
    const key = `${playerId}|${tid ?? ''}|${isSub}`;
    let t = merged.get(key);
    if (!t) {
      t = {
        seasonId,
        gameType,
        playerId,
        teamId: tid,
        isSub,
        role: r.kind === 'goalie' ? 'GOALIE' : 'SKATER',
        gpRecorded: false,
        gp: 0,
        goals: 0,
        assists: 0,
        pim: 0,
        gs: 0,
        w: 0,
        l: 0,
        ga: 0,
        so: 0,
      };
      merged.set(key, t);
    }
    if (r.kind === 'skater') {
      t.goals += r.goals;
      t.assists += r.assists;
      t.pim += r.pim;
      if (r.gp !== undefined) {
        t.gp = Math.max(t.gp, r.gp);
        t.gpRecorded = true;
      }
    } else {
      t.role = 'GOALIE';
      t.w += r.w;
      t.l += r.l;
      t.ga += r.ga;
      t.so += r.so;
      t.gs = t.w + t.l;
      t.gp = Math.max(t.gp, r.gp ?? 0);
      t.gpRecorded = true;
      // goalies' own skater stats are only used when they are not in the skater table
      t.goals += r.goals;
      t.assists += r.assists;
      t.pim += r.pim;
    }
    if (gameType === 'REGULAR' && !isSub && tid) {
      const k = `${playerId}|${tid}`;
      const round = r.kind === 'goalie' ? 'G' : roundOf(r.round);
      const s = seeds.get(k);
      if (!s) {
        seeds.set(k, {
          teamId: tid,
          playerId,
          ...(round !== undefined ? { round } : {}),
          position: r.kind === 'goalie' ? 'GOALIE' : 'SKATER',
          first: season.startDate ?? '',
          last: season.endDate ?? '',
        });
      } else if (r.kind === 'goalie') s.position = 'GOALIE';
    }
  }
  if (unknownTeams.size) issues.push(`${gameType === 'REGULAR' ? 'Regular season' : 'Playoff'} stats name teams not on the Schedule tab: ${[...unknownTeams].join(', ')}.`);
  return [...merged.values()];
}

/**
 * Compare imported game-log lines with the sheet's own stats table. Some
 * sheets list subs in that table and some keep them on a separate tab, so
 * the comparison uses whichever of "rostered only" or "everyone" is closer
 * to the sheet's goal total.
 */
function checkAgainstSheet(lines: StatLine[], sheet: StatsRow[], players: PlayerRegistry): CrossCheck {
  const reg = lines.filter((l) => l.gameType === 'REGULAR');
  const totalsOf = (ls: StatLine[]) => ({
    goals: ls.reduce((s, l) => s + l.goals, 0),
    assists: ls.reduce((s, l) => s + l.assists + l.assists2, 0),
    pim: ls.reduce((s, l) => s + l.pim, 0),
    w: ls.reduce((s, l) => s + l.w, 0),
    ga: ls.reduce((s, l) => s + l.ga, 0),
  });
  const sh = { goals: 0, assists: 0, pim: 0, w: 0, ga: 0 };
  for (const r of sheet) {
    sh.goals += r.goals;
    sh.assists += r.assists;
    sh.pim += r.pim;
    if (r.kind === 'goalie') {
      sh.w += r.w;
      sh.ga += r.ga;
    }
  }
  const rostered = reg.filter((l) => !l.isSub);
  const useRostered = Math.abs(totalsOf(rostered).goals - sh.goals) < Math.abs(totalsOf(reg).goals - sh.goals);
  const basis = useRostered ? rostered : reg;
  const mine = new Map<string, number>();
  for (const l of basis) mine.set(l.playerId, (mine.get(l.playerId) ?? 0) + l.goals + l.assists + l.assists2);
  const theirs = new Map<string, number>();
  for (const r of sheet) {
    if (r.kind !== 'skater') continue;
    const id = players.id(parseSubName(r.name).name);
    theirs.set(id, (theirs.get(id) ?? 0) + r.goals + r.assists);
  }
  const mism: CrossCheck['playerMismatches'] = [];
  for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
    const a = mine.get(id) ?? 0;
    const b = theirs.get(id) ?? 0;
    if (a !== b) mism.push({ player: displayNameById(players, id), sheet: `${b} pts`, imported: `${a} pts` });
  }
  return { sheet: sh, imported: totalsOf(basis), basis: useRostered ? 'rostered players only' : 'rostered players and subs', playerMismatches: mism };
}

function finish(
  season: Season,
  teams: Team[],
  games: Game[],
  statLines: StatLine[],
  totals: SeasonTotal[],
  seeds: Map<string, { teamId: string; playerId: string; round?: number | 'G'; position: Position; first: string; last: string }>,
  issues: string[],
  gaps: string[],
  sched: { skipped: Array<{ row: string; reason: string }> },
  src: SeasonSource,
  jerseys: Map<string, Set<string>>,
  crossCheck?: CrossCheck,
): SeasonImport {
  // roster stints: a player seen on two teams has been traded between them
  const byPlayer = new Map<string, typeof seeds extends Map<string, infer V> ? V[] : never>();
  for (const s of seeds.values()) byPlayer.set(s.playerId, [...(byPlayer.get(s.playerId) ?? []), s]);
  const stints: RosterStint[] = [];
  let trades = 0;
  for (const list of byPlayer.values()) {
    list.sort((a, b) => (a.first < b.first ? -1 : 1));
    if (list.length > 1) trades++;
    list.forEach((s, i) => {
      const next = list[i + 1];
      const stint: RosterStint = {
        id: `${season.id}_${s.teamId}_${s.playerId}`,
        seasonId: season.id,
        teamId: s.teamId,
        playerId: s.playerId,
        position: s.position,
        startDate: i === 0 ? (season.startDate ?? s.first) : s.first,
        endDate: next ? s.last : null,
      };
      if (s.round !== undefined) stint.draftRound = s.round;
      stints.push(stint);
    });
  }
  if (trades) issues.push(`${trades} players appear on more than one team (trades or a team change); their stints are split at the first and last date seen.`);

  const teamIds = teams.map((t) => t.id);
  const standings = computeStandings(season, teamIds, games, statLines);
  const regular = games.filter((g) => g.type === 'REGULAR');
  const playersRostered = new Set(stints.map((s) => s.playerId)).size;
  const subIds = new Set<string>([...statLines.filter((l) => l.isSub).map((l) => l.playerId), ...totals.filter((t) => t.isSub).map((t) => t.playerId)]);
  for (const id of new Set(stints.map((s) => s.playerId))) subIds.delete(id);
  if (!games.some((g) => g.type === 'PLAYOFF')) gaps.push('No playoff games with scores are recorded on the Schedule tab or in the log, so there are no playoff results or playoff stats for this season.');
  const report: SeasonReport = {
    seasonId: season.id,
    name: season.name,
    kind: src.kind,
    teams: teams.length,
    gamesRegular: regular.length,
    gamesPlayoff: games.length - regular.length,
    scheduleSkipped: sched.skipped,
    statLines: statLines.length,
    totals: totals.length,
    playersRostered,
    playersSubOnly: subIds.size,
    rosterStints: stints.length,
    issues,
    gaps,
    standings,
    ...(crossCheck ? { crossCheck } : {}),
  };
  return { season, teams, teamIds, games, statLines, totals, stints, jerseys: Object.fromEntries([...jerseys].map(([k, v]) => [k, [...v]])), report };
}

export interface HistoryOptions {
  dataDir: string;
  /**
   * Folder holding the in-progress Fall 2026 export (game-log.csv, schedule.csv,
   * draft.csv). When given, that season is imported too, through the same
   * name registry so people keep one id across seasons.
   */
  currentDir?: string;
  aliases?: AliasMap;
  /** Only these season ids (default: all). */
  only?: string[];
  /** Apply data/history/names.csv (First Last names). Default true; the names migration turns it off to rebuild the "before" picture. */
  names?: boolean;
}

export function importHistory(opts: HistoryOptions): HistoryImport {
  const players = new PlayerRegistry(opts.aliases ?? {});
  const seasons: SeasonImport[] = [];
  for (const src of HISTORY_SEASONS) {
    if (opts.only && !opts.only.includes(src.id)) continue;
    players.season = src.id;
    seasons.push(importSeason(src, opts.dataDir, players));
    players.season = undefined;
  }
  if (opts.currentDir) {
    players.season = '2026-fall';
    seasons.push(importFall2026(opts.currentDir, players));
    players.season = undefined;
  }
  applyDraftOrders(seasons, join(opts.dataDir, 'draft-picks.json'));
  const teams = new Map<string, Team>();
  for (const s of seasons) for (const t of s.teams) teams.set(t.id, t);
  const people = [...players.players.values()];
  const namesFile = join(opts.dataDir, 'names.csv');
  if (opts.names !== false && existsSync(namesFile)) applyNames(people, parseCsvObjects(readFileSync(namesFile, 'utf8')));
  return { seasons, players: people, teams: [...teams.values()] };
}

/**
 * data/history/draft-picks.json: who made the first picks of each older snake draft, which gives the draft order.
 * Seasons listed under "auction" had no draft order. Seasons that already have an order (Fall 2026) are left alone.
 */
function applyDraftOrders(seasons: SeasonImport[], file: string): void {
  if (!existsSync(file)) return;
  const data = JSON.parse(readFileSync(file, 'utf8')) as { auction?: string[]; picks?: Record<string, string[]> };
  for (const s of seasons) {
    if (data.auction?.includes(s.season.id)) s.season.auction = true;
    const picks = data.picks?.[s.season.id];
    if (!picks || s.draftPosition) continue;
    const names = Object.fromEntries(s.teams.map((t) => [t.name, t.id]));
    const order = draftOrderFromPicks(picks, Object.keys(names));
    if (!order) {
      s.report.issues.push('Draft order could not be worked out: the teams in data/history/draft-picks.json do not match the season\'s teams.');
      continue;
    }
    s.draftPosition = Object.fromEntries(Object.entries(order).map(([name, place]) => [names[name]!, place]));
  }
}

/**
 * data/history/names.csv (id, FullName, Nickname): everyone's First Last name is their primary name.
 * The old display name stays findable as a nickname or an alias. Players not listed keep their name as is.
 */
export function applyNames(players: Player[], rows: Array<Record<string, string>>): void {
  const byId = new Map(players.map((p) => [p.id, p]));
  for (const r of rows) {
    const p = byId.get((r.id ?? '').trim());
    const full = (r.FullName ?? '').trim();
    if (!p || !full) continue;
    const old = p.displayName;
    p.displayName = full;
    p.fullName = full;
    const nick = (r.Nickname ?? '').trim();
    // "RAllen", "JoeE", "TomP" are just handles for the name, not nicknames
    if (nick && !isHandle(nick, full)) p.nickname = nick;
    if (old !== full && !p.aliases.includes(old)) p.aliases.push(old);
    const akas = akasFrom(full, p.nickname ?? '', p.aliases);
    if (akas.length) p.akas = akas;
  }
}

/** First-name-plus-initial style handles: allanz, rallen, joee, jflo. */
export function isHandle(nick: string, fullName: string): boolean {
  const a = squash(nick);
  const t = fullName.split(/\s+/).map(squash).filter(Boolean);
  if (t.length < 2) return false;
  const first = t[0]!;
  const last = t[t.length - 1]!;
  if (a === first + last) return true;
  for (let k = 1; k < a.length; k++) {
    const x = a.slice(0, k);
    const y = a.slice(k);
    if (first.startsWith(x) && last.startsWith(y)) return true;
    if (first.startsWith(y) && last.startsWith(x)) return true;
  }
  return false;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Old spellings that are really other nicknames (Spicy, Panty Dropper) rather than a respelling of the
 * name (Dragovic, Cam, Jon Gomaere). Those stay in aliases for searching but are not shown as AKAs.
 */
export function akasFrom(fullName: string, nickname: string, aliases: string[]): string[] {
  const fullSq = squash(fullName);
  const tokens = fullName.split(/\s+/).map(squash).filter(Boolean);
  const close = (a: string, b: string) => {
    if (!a || !b) return false;
    if (a === b || a.includes(b) || b.includes(a)) return true;
    // one or two letters off (Gomaere / Goemaere)
    if (Math.abs(a.length - b.length) > 2 || Math.min(a.length, b.length) < 4) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let j = 0;
    while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    return Math.max(a.length, b.length) - i - j <= 2;
  };
  const out: string[] = [];
  for (const a of aliases) {
    const sq = squash(a);
    if (!sq || sq === squash(nickname)) continue;
    if (close(sq, fullSq) || tokens.some((t) => t.length >= 3 && close(sq, t) && sq.length >= t.length - 1) ) continue;
    if (tokens.some((t) => sq === t)) continue;
    if (out.some((o) => squash(o) === sq || squash(o).startsWith(sq) || sq.startsWith(squash(o)))) {
      // keep the longer spelling of near-duplicates (Panty / Panty Dropper)
      const i = out.findIndex((o) => squash(o).startsWith(sq) || sq.startsWith(squash(o)));
      if (i >= 0 && squash(out[i]!).length < sq.length) out[i] = a;
      continue;
    }
    out.push(a);
  }
  return out;
}

export { HISTORY_SEASONS };

/** Compare goals in the game log with the Schedule tab's score. */
function scoreChecks(seasonId: string, games: Game[], lines: StatLine[], issues: string[]): void {
  const byGame = new Map<string, StatLine[]>();
  for (const l of lines) byGame.set(l.gameId, [...(byGame.get(l.gameId) ?? []), l]);
  const bad: string[] = [];
  const noLines: string[] = [];
  for (const g of games) {
    if (g.seasonId !== seasonId || g.status !== 'FINAL') continue;
    const gl = byGame.get(g.id);
    if (!gl) {
      noLines.push(`${g.date} ${g.homeTeamId} vs ${g.awayTeamId}`);
      continue;
    }
    if (g.homeScore === undefined || g.awayScore === undefined) continue;
    const hg = gl.filter((l) => l.teamId === g.homeTeamId).reduce((a, l) => a + l.goals, 0);
    const ag = gl.filter((l) => l.teamId === g.awayTeamId).reduce((a, l) => a + l.goals, 0);
    const so = g.result === 'SO';
    const hs = g.homeScore - (so && g.winnerTeamId === g.homeTeamId ? 1 : 0);
    const as = g.awayScore - (so && g.winnerTeamId === g.awayTeamId ? 1 : 0);
    if (hg !== hs || ag !== as) bad.push(`${g.date} ${g.homeTeamId} ${hs}-${as} ${g.awayTeamId} (log has ${hg}-${ag})`);
  }
  if (bad.length) issues.push(`${bad.length} games where goals in the game log differ from the Schedule tab score: ${bad.slice(0, 5).join('; ')}${bad.length > 5 ? '; ...' : ''}.`);
  if (noLines.length) issues.push(`${noLines.length} played games have a score but no player stat lines: ${noLines.slice(0, 5).join('; ')}${noLines.length > 5 ? '; ...' : ''}.`);
}

/** Fall 2026, read from its Game Log, Schedule and Draft Results tabs. Games already played are final; the rest of the schedule is imported as scheduled. */
export function importFall2026(dir: string, players: PlayerRegistry): SeasonImport {
  const season: Season = {
    id: '2026-fall',
    name: 'Fall 2026',
    type: 'FALL',
    year: 2026,
    gamesPerTeam: 18,
    playoffTeams: 6,
    points: DEFAULT_POINTS,
  };
  const table = (f: string) => parseCsvObjects(readFileSync(join(dir, f), 'utf8'));
  const log = table('game-log.csv') as unknown as GameLogRow[];
  const schedule = table('schedule.csv') as unknown as ScheduleRow[];
  const draft = table('draft.csv');

  const raws = new Set<string>([...log.map((r) => r.Player?.trim() ?? ''), ...draft.map((d) => d.Player?.trim() ?? '')]);
  raws.delete('');
  const names = Object.fromEntries([...raws].map((raw) => [raw, displayOf(players, raw)]));
  const imp = importGameLog(season, log, schedule, 'REGULAR', names);
  const idOf = (raw: string) => slug(names[raw.trim()] ?? raw);

  const draftPosition = Object.fromEntries(draft.filter((d) => d.Round === '1').map((d) => [slug(d.Team!), Number(d.Pick)]));
  const dates = imp.games.filter((g) => g.status === 'FINAL').map((g) => g.date).sort();
  season.startDate = dates[0];
  season.endDate = dates.at(-1);

  for (const g of imp.games) Object.assign(g, scoreFromLines(g, imp.statLines.filter((l) => l.gameId === g.id)));

  // Games still to be played: every scheduled row between two known teams that has no result yet.
  // (Playoff rows whose teams are not known yet are left out until the matchups are set.)
  const known = new Set(imp.teams.map((t) => t.id));
  for (const r of schedule) {
    if (!r.Date?.trim() || !r['Home Team']?.trim() || !r['Away Team']?.trim()) continue;
    const date = sheetDate(r.Date, season);
    const h = slug(r['Home Team']);
    const a = slug(r['Away Team']);
    const id = gameId(season.id, date, h, a);
    if (!known.has(h) || !known.has(a) || imp.games.some((g) => g.id === id)) continue;
    const game: Game = { id, seasonId: season.id, type: PLAYOFF_WEEK.test(r.Week ?? '') ? 'PLAYOFF' : 'REGULAR', date, homeTeamId: h, awayTeamId: a, status: 'SCHEDULED' };
    if (r.Week?.trim()) game.week = r.Week.trim();
    const time = to24h(r.Time);
    if (time) game.time = time;
    if (r.Ice?.trim()) game.rink = r.Ice.trim();
    imp.games.push(game);
  }
  imp.games.sort((x, y) => (x.date + (x.time ?? '') < y.date + (y.time ?? '') ? -1 : 1));

  const goalies = new Set(imp.statLines.filter((l) => l.role === 'GOALIE' && !l.isSub).map((l) => `${l.playerId}|${l.teamId}`));
  const stints: RosterStint[] = [];
  for (const d of draft) {
    if (!d.Player?.trim()) continue;
    const playerId = idOf(d.Player);
    const teamId = slug(d.Team!);
    const round = roundOf(d.Round ?? '');
    const stint: RosterStint = {
      id: `${season.id}_${teamId}_${playerId}`,
      seasonId: season.id,
      teamId,
      playerId,
      position: goalies.has(`${playerId}|${teamId}`) ? 'GOALIE' : 'SKATER',
      startDate: season.startDate!,
      endDate: null,
    };
    if (round !== undefined) stint.draftRound = round;
    if (Number(d.Pick)) stint.draftPick = Number(d.Pick);
    if (d['#']?.trim()) stint.jersey = d['#'].trim();
    stints.push(stint);
  }

  const teamIds = imp.teams.map((t) => t.id);
  const standings = computeStandings(season, teamIds, imp.games, imp.statLines, { draftPosition });
  const report: SeasonReport = {
    seasonId: season.id,
    name: season.name,
    kind: 'log',
    teams: imp.teams.length,
    gamesRegular: imp.games.length,
    gamesPlayoff: 0,
    scheduleSkipped: [],
    statLines: imp.statLines.length,
    totals: 0,
    playersRostered: new Set(stints.map((s) => s.playerId)).size,
    playersSubOnly: new Set(imp.statLines.filter((l) => l.isSub).map((l) => l.playerId)).size,
    rosterStints: stints.length,
    issues: [],
    gaps: ['Fall 2026 is imported as played so far; games not yet played are added as scheduled (playoff matchups are added once the teams are known).'],
    standings,
  };
  return {
    season,
    teams: imp.teams,
    teamIds,
    games: imp.games,
    statLines: imp.statLines,
    totals: [],
    stints,
    jerseys: {},
    report,
    draftPosition,
  };
}
