/**
 * Import a season sheet's "Game Log" tab (one row per player per team per
 * game) into Games and StatLines.
 *
 * The import is faithful: every row with a player becomes a StatLine, even
 * rows that look like data-entry slips, so the engine reproduces the
 * sheet's own totals. auditGameLog() lists the slips to clean up before the
 * data is loaded for real.
 */
import type { Game, GameResult, ISODate, Player, Season, StatLine, Team } from '../model/types.js';

/** Column headers of the Game Log tab. */
export interface GameLogRow {
  Date: string; // "8/31"
  Team: string;
  VS: string;
  Player: string;
  Round: string; // "1".."11", "G" or "Sub"
  '#': string;
  GP: string; // "TRUE" / "FALSE" / ""
  Goals: string;
  Assists: string;
  '2nd Assist': string;
  PIMs: string;
  W: string;
  L: string;
  'Overtime?': string; // Regulation / Overtime / Shootout / Forfeit
  GA: string;
  ENGA: string;
  SO: string;
}

/** Columns of the Schedule tab. */
export interface ScheduleRow {
  Week: string;
  Date: string; // "8/31/26"
  Time: string; // "9:00 PM"
  Ice: string;
  'Home Team': string;
  'Away Team': string;
  'Home Score': string; // "3", "3 (SO)", "2 (OT)"
  'Away Score': string;
}

export interface ImportedSeason {
  teams: Team[];
  players: Player[];
  games: Game[];
  statLines: StatLine[];
}

export function slug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const num = (s: string | undefined): number => {
  const n = Number((s ?? '').trim());
  return Number.isFinite(n) ? n : 0;
};
const bit = (s: string | undefined): 0 | 1 => (num(s) > 0 ? 1 : 0);

/**
 * "8/31" -> "2026-08-31" for a Fall 2026 season. Months before July belong
 * to the next calendar year (a Fall season runs into the winter).
 */
export function sheetDate(md: string, season: Pick<Season, 'year' | 'type'>): ISODate {
  const [m, d, y] = md.split('/').map((x) => Number(x));
  if (!m || !d) throw new Error(`Bad date "${md}"`);
  let year: number;
  if (y) year = y < 100 ? 2000 + y : y;
  else year = season.type === 'FALL' && m < 7 ? season.year + 1 : season.year;
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function to24h(t: string): string | undefined {
  const plain = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t.trim());
  if (plain) return `${plain[1]!.padStart(2, '0')}:${plain[2]}`;
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(t.trim());
  if (!m) return undefined;
  let h = Number(m[1]) % 12;
  if (m[3]!.toUpperCase() === 'PM') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

const RESULT: Record<string, GameResult> = {
  Regulation: 'REG',
  Overtime: 'OT',
  Shootout: 'SO',
  Forfeit: 'FORFEIT',
};

export function gameId(seasonId: string, date: ISODate, homeTeamId: string, awayTeamId: string): string {
  return `${seasonId}_${date}_${homeTeamId}_${awayTeamId}`;
}

/**
 * Build Games and StatLines from Game Log rows. A team-game is imported
 * when one of its rows carries a goalie W or L (the game was played and
 * entered); template rows for future weeks are skipped.
 */
export function importGameLog(
  season: Season,
  rows: GameLogRow[],
  schedule: ScheduleRow[] = [],
  gameType: 'REGULAR' | 'PLAYOFF' = 'REGULAR',
  /** Other spellings seen in the sheet -> the name to use, e.g. { Leroy: 'LeRoy' }. */
  aliases: Record<string, string> = {},
): ImportedSeason {
  const teams = new Map<string, Team>();
  const players = new Map<string, Player>();
  const games = new Map<string, Game>();
  const statLines: StatLine[] = [];

  const teamOf = (name: string) => {
    const id = slug(name);
    if (!teams.has(id)) teams.set(id, { id, name: name.trim() });
    return id;
  };
  const playerOf = (rawName: string) => {
    const raw = rawName.trim();
    const name = aliases[raw] ?? raw;
    const id = slug(name);
    let p = players.get(id);
    if (!p) {
      p = { id, displayName: name, aliases: [] };
      players.set(id, p);
    }
    if (name !== raw && !p.aliases.includes(raw)) p.aliases.push(raw);
    return id;
  };

  // Group rows by team-game.
  const byTeamGame = new Map<string, GameLogRow[]>();
  for (const r of rows) {
    if (!r.Player?.trim() || !r.Team?.trim() || !r.VS?.trim() || !r.Date?.trim()) continue;
    const k = `${r.Date}|${r.Team}|${r.VS}`;
    const list = byTeamGame.get(k) ?? [];
    list.push(r);
    byTeamGame.set(k, list);
  }

  for (const [k, list] of byTeamGame) {
    const decision = list.find((r) => bit(r.W) || bit(r.L));
    if (!decision) continue; // not played / not entered yet
    const [md, teamName, vsName] = k.split('|') as [string, string, string];
    const date = sheetDate(md, season);
    const teamId = teamOf(teamName);
    const opponentId = teamOf(vsName);

    const sched = schedule.find(
      (s) =>
        s.Date &&
        sheetDate(s.Date, season) === date &&
        ((s['Home Team'] === teamName && s['Away Team'] === vsName) ||
          (s['Home Team'] === vsName && s['Away Team'] === teamName)),
    );
    const homeTeamId = sched ? slug(sched['Home Team']) : [teamId, opponentId].sort()[0]!;
    const awayTeamId = homeTeamId === teamId ? opponentId : teamId;
    const id = gameId(season.id, date, homeTeamId, awayTeamId);

    const result = RESULT[decision['Overtime?'].trim()] ?? 'REG';
    const winnerTeamId = bit(decision.W) ? teamId : opponentId;
    if (!games.has(id)) {
      const g: Game = {
        id,
        seasonId: season.id,
        type: gameType,
        date,
        homeTeamId,
        awayTeamId,
        status: 'FINAL',
        result,
        winnerTeamId,
      };
      if (sched?.Week) g.week = sched.Week;
      const time = sched ? to24h(sched.Time) : undefined;
      if (time) g.time = time;
      if (sched?.Ice) g.rink = sched.Ice;
      games.set(id, g);
    }

    for (const r of list) {
      const isGoalieLine = bit(r.W) === 1 || bit(r.L) === 1;
      statLines.push({
        seasonId: season.id,
        gameId: id,
        gameType,
        date,
        playerId: playerOf(r.Player),
        teamId,
        opponentId,
        isSub: r.Round.trim() === 'Sub',
        role: isGoalieLine || r.Round.trim() === 'G' ? 'GOALIE' : 'SKATER',
        gp: r.GP.trim().toUpperCase() === 'TRUE',
        goals: num(r.Goals),
        assists: num(r.Assists),
        assists2: num(r['2nd Assist']),
        pim: num(r.PIMs),
        w: bit(r.W),
        l: bit(r.L),
        gameResult: result,
        ga: num(r.GA),
        enga: num(r.ENGA),
        so: bit(r.SO),
      });
    }
  }

  return {
    teams: [...teams.values()],
    players: [...players.values()],
    games: [...games.values()],
    statLines,
  };
}

export interface AuditIssue {
  kind:
    | 'stats-without-gp'
    | 'duplicate-player-in-game'
    | 'goalie-ga-mismatch'
    | 'schedule-score-mismatch'
    | 'decision-count'
    | 'round-column-shifted'
    | 'not-on-roster';
  date: string;
  team?: string;
  player?: string;
  detail: string;
}

/**
 * Data-entry checks on a sheet before import. None of these stop the
 * import; they are the list to review and fix by hand.
 */
export function auditGameLog(
  rows: GameLogRow[],
  schedule: ScheduleRow[],
  rosterNames: Set<string>,
): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const byTeamGame = new Map<string, GameLogRow[]>();
  for (const r of rows) {
    if (!r.Player?.trim() || !r.VS?.trim()) continue;
    const k = `${r.Date}|${r.Team}|${r.VS}`;
    byTeamGame.set(k, [...(byTeamGame.get(k) ?? []), r]);
  }
  const played = [...byTeamGame.entries()].filter(([, list]) => list.some((r) => bit(r.W) || bit(r.L) || r.GP === 'TRUE'));
  const goalsFor = (date: string, team: string, vs: string) =>
    (byTeamGame.get(`${date}|${team}|${vs}`) ?? []).reduce((s, r) => s + num(r.Goals), 0);

  for (const [k, list] of played) {
    const [date, team, vs] = k.split('|') as [string, string, string];

    const decisions = list.filter((r) => bit(r.W) || bit(r.L)).length;
    if (decisions !== 1) issues.push({ kind: 'decision-count', date, team, detail: `${decisions} goalie W/L rows (expected 1)` });

    const seen = new Map<string, number>();
    for (const r of list) seen.set(r.Player, (seen.get(r.Player) ?? 0) + 1);
    for (const [player, n] of seen) {
      if (n > 1) issues.push({ kind: 'duplicate-player-in-game', date, team, player, detail: `${n} rows` });
    }

    for (const r of list) {
      const hasStats = num(r.Goals) || num(r.Assists) || num(r['2nd Assist']) || num(r.PIMs) || bit(r.W) || bit(r.L);
      if (hasStats && r.GP.trim().toUpperCase() !== 'TRUE') {
        issues.push({ kind: 'stats-without-gp', date, team, player: r.Player, detail: 'has stats but GP is not checked' });
      }
      if (r['#'].trim() === 'Sub' && r.Round.trim() !== 'Sub') {
        issues.push({
          kind: 'round-column-shifted',
          date,
          team,
          player: r.Player,
          detail: `Round "${r.Round}" with "#" = "Sub"; counted as rostered`,
        });
      }
      if (r.Round.trim() === 'Sub' && r.GP === 'TRUE' && !rosterNames.has(r.Player.trim().toLowerCase())) {
        issues.push({
          kind: 'not-on-roster',
          date,
          team,
          player: r.Player,
          detail: 'sub name matches no rostered player; the sheet drops these stats',
        });
      }
    }

    const decision = list.find((r) => bit(r.W) || bit(r.L));
    if (decision) {
      const oppGoals = goalsFor(date, vs, team);
      const ga = list.reduce((s, r) => s + num(r.GA), 0);
      const enga = list.reduce((s, r) => s + num(r.ENGA), 0);
      if (ga + enga !== oppGoals) {
        issues.push({
          kind: 'goalie-ga-mismatch',
          date,
          team,
          player: decision.Player,
          detail: `GA ${ga} + ENGA ${enga} but ${vs} skaters have ${oppGoals} goals (likely an empty-net goal missing from ENGA)`,
        });
      }
    }

    const sched = schedule.find(
      (s) => s.Date?.split('/').slice(0, 2).join('/') === date && s['Home Team'] === team && s['Away Team'] === vs,
    );
    if (sched && sched['Home Score'] !== '') {
      const hs = num(/\d+/.exec(sched['Home Score'])?.[0]);
      const as = num(/\d+/.exec(sched['Away Score'])?.[0]);
      const isSO = /SO/.test(sched['Home Score'] + sched['Away Score']);
      const gf = goalsFor(date, team, vs) + (isSO && hs > as ? 1 : 0);
      const ga = goalsFor(date, vs, team) + (isSO && as > hs ? 1 : 0);
      if (gf !== hs || ga !== as) {
        issues.push({
          kind: 'schedule-score-mismatch',
          date,
          team,
          detail: `Schedule ${hs}-${as}, game log ${gf}-${ga}`,
        });
      }
    }
  }
  return issues;
}
