/**
 * Turn the different Game Log tab layouts used since Fall 2021 into the rows
 * the Fall 2026 importer reads (GameLogRow), filling in what older layouts
 * left out: the opponent and the overtime flag come from the Schedule tab,
 * subs are recognised from how they were typed.
 */
import type { GameLogRow, ScheduleRow } from '../sheet-game-log.js';
import type { ScheduleGame } from './schedule.js';
import { teamKey } from './schedule.js';
import type { LogStyle } from './seasons.js';

export interface LogIssue {
  kind:
    | 'unknown-team'
    | 'no-game-that-day'
    | 'date-not-on-schedule'
    | 'duplicate-row'
    | 'no-goalie-decision'
    | 'goalie-decision-filled'
    | 'placeholder-player';
  detail: string;
}

export interface NormalizedLog {
  rows: GameLogRow[];
  issues: LogIssue[];
  /** Draft round by "player name|team" as typed, for building roster stints. */
  rounds: Map<string, string>;
}

const mdy = (iso: string): string => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}/${d}/${y}`;
};

/** "Sub (Cam - for 35)" / "Sub (Ian for 52)" / "Tom (Sub)" / "Kimmel (Sub)" */
export function parseSubName(raw: string): { name: string; sub: boolean } {
  const t = raw.trim();
  let m = /^sub\s*\(\s*(.+?)\s*\)$/i.exec(t);
  if (m) return { name: m[1]!.replace(/\s*-?\s*for\s+#?\w+\s*$/i, '').replace(/\s*-\s*$/, '').trim(), sub: true };
  m = /^(.+?)\s*\(\s*sub\b[^)]*\)$/i.exec(t);
  if (m) return { name: m[1]!.trim(), sub: true };
  return { name: t, sub: false };
}

export function scheduleRows(games: ScheduleGame[]): ScheduleRow[] {
  return games.map((g) => ({
    Week: g.week,
    Date: mdy(g.date),
    Time: g.time ?? '',
    Ice: g.rink ?? '',
    'Home Team': g.home,
    'Away Team': g.away,
    'Home Score': g.homeScore === undefined ? '' : String(g.homeScore),
    'Away Score': g.awayScore === undefined ? '' : String(g.awayScore),
  }));
}

const RESULT_TEXT = { REG: 'Regulation', OT: 'Overtime', SO: 'Shootout', FORFEIT: 'Forfeit' } as const;

/** Entries typed in as jokes, not real players. */
const IGNORED_PLAYERS = new Set(["cipps' ghost"]);

export function normalizeLog(
  style: LogStyle,
  csvRows: Record<string, string>[],
  games: ScheduleGame[],
  teams: string[],
  /** Only keep rows on these dates (a stale copy of another season is dropped). */
  validDates: Set<string>,
): NormalizedLog {
  const issues: LogIssue[] = [];
  const rounds = new Map<string, string>();
  const byKey = new Map(teams.map((t) => [teamKey(t), t]));
  const opp = new Map<string, ScheduleGame>(); // "date|team" -> game
  for (const g of games) {
    opp.set(`${g.date}|${g.home}`, g);
    opp.set(`${g.date}|${g.away}`, g);
  }
  const out: GameLogRow[] = [];
  const seen = new Set<string>();
  let staleRows = 0;
  let byeRows = 0;

  for (const r of csvRows) {
    const date = (r.Date ?? '').slice(0, 10);
    if (!r.Player?.trim()) continue;
    if (/^(\?|empty\b.*)$/i.test(r.Player.trim())) {
      issues.push({ kind: 'placeholder-player', detail: `${(r.Date ?? '').slice(0, 10)}: "${r.Player.trim()}"` });
      continue;
    }
    if (IGNORED_PLAYERS.has(r.Player.trim().toLowerCase())) {
      issues.push({ kind: 'placeholder-player', detail: `${date}: "${r.Player.trim()}" (joke entry, dropped)` });
      continue;
    }
    if (!validDates.has(date)) {
      staleRows++;
      continue;
    }
    const team = byKey.get(teamKey(r.Team ?? ''));
    if (!team) {
      issues.push({ kind: 'unknown-team', detail: `${date}: "${r.Team}"` });
      continue;
    }
    const game = opp.get(`${date}|${team}`);
    const hasStats = ['Goals', 'Assists', '2nd Assist', 'PIMs', 'W', 'L', 'GA'].some((k) => (r[k] ?? '').trim() !== '');
    if (!game && !hasStats) {
      byeRows++;
      continue;
    }
    let vs = r.VS?.trim() ? byKey.get(teamKey(r.VS)) : undefined;
    if (!vs && game) vs = game.home === team ? game.away : game.home;
    if (!vs) {
      issues.push({ kind: 'no-game-that-day', detail: `${date}: ${team} has no game on the schedule` });
      continue;
    }

    let player = r.Player.trim();
    let isSub = false;
    const parsed = parseSubName(player);
    if (parsed.sub || (style === 'legacy' && (r['#'] ?? '').trim().toUpperCase() === 'X')) {
      player = parsed.name;
      isSub = true;
    }

    let round = (r.Round ?? '').trim().replace(/\.0$/, '');
    let gp: string;
    switch (style) {
      case 'legacy':
        gp = 'TRUE';
        round = isSub ? 'Sub' : (r['#'] ?? '').trim() === 'G' ? 'G' : '1';
        break;
      case 'legacy-gp':
        gp = (r.GP ?? '').trim() ? 'TRUE' : 'FALSE';
        round = isSub ? 'Sub' : '1';
        break;
      case 'auction':
        gp = (r.GP ?? '').trim().toUpperCase() === 'TRUE' ? 'TRUE' : (r.GP ?? '').trim() === '' ? '' : 'FALSE';
        round = (r.Salary ?? '').trim() === 'Sub' || isSub ? 'Sub' : (r.Pos ?? '').trim() === 'G' ? 'G' : '1';
        break;
      default:
        gp = (r.GP ?? '').trim().toUpperCase() === 'TRUE' ? 'TRUE' : (r.GP ?? '').trim() === '' ? '' : 'FALSE';
        if (isSub) round = 'Sub';
    }
    if (style === 'auction' && (r.Pos ?? '').trim() === 'G' && round === 'Sub') round = 'Sub';

    const row: GameLogRow = {
      Date: mdy(date),
      Team: team,
      VS: vs,
      Player: player,
      Round: round,
      '#': (r['#'] ?? '').trim(),
      GP: gp,
      Goals: r.Goals ?? '',
      Assists: r.Assists ?? '',
      '2nd Assist': r['2nd Assist'] ?? '',
      PIMs: r.PIMs ?? '',
      W: r.W ?? '',
      L: r.L ?? '',
      'Overtime?': r['Overtime?'] ?? '',
      GA: r.GA ?? '',
      ENGA: r.ENGA ?? '',
      SO: r.SO ?? '',
    };
    const isDecision = Number(row.W) > 0 || Number(row.L) > 0;
    if (isDecision && !row['Overtime?'] && game?.result) row['Overtime?'] = RESULT_TEXT[game.result];

    const key = JSON.stringify(row);
    if (seen.has(key)) {
      issues.push({ kind: 'duplicate-row', detail: `${date} ${team} ${player}` });
      continue;
    }
    seen.add(key);
    out.push(row);
    if (!isSub && /^(\d+|G)$/.test(round)) rounds.set(`${player}|${team}`, round);
  }
  fillMissingDecisions(out, opp, issues);
  void byeRows; // roster rows for a team on a bye or already eliminated: no stats, nothing to import
  if (staleRows > 0) {
    issues.push({
      kind: 'date-not-on-schedule',
      detail: `${staleRows} rows are dated outside this season's schedule (a leftover copy of another season's log) and were left out.`,
    });
  }
  return { rows: out, issues, rounds };
}

/**
 * Some team-games have the goalie's GA but no W or L ticked. When exactly
 * one row has a GA entered and the Schedule tab says who won, the decision
 * is filled in from the schedule.
 */
function fillMissingDecisions(rows: GameLogRow[], opp: Map<string, ScheduleGame>, issues: LogIssue[]): void {
  const groups = new Map<string, GameLogRow[]>();
  for (const r of rows) groups.set(`${r.Date}|${r.Team}`, [...(groups.get(`${r.Date}|${r.Team}`) ?? []), r]);
  for (const [k, list] of groups) {
    if (list.some((r) => Number(r.W) > 0 || Number(r.L) > 0)) continue;
    const [md, team] = k.split('|') as [string, string];
    const [m, d, y] = md.split('/').map(Number);
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const game = opp.get(`${iso}|${team}`);
    const played = list.some((r) => r.GP === 'TRUE' || r.Goals !== '' || r.Assists !== '');
    if (!game?.winner || !played) {
      issues.push({ kind: 'no-goalie-decision', detail: `${iso} ${team}` });
      continue;
    }
    let pick = list.filter((r) => r.GA.trim() !== '');
    let how = 'goalie win/loss was blank and was filled in from the Schedule tab score';
    if (pick.length !== 1) {
      pick = list.filter((r) => r.Round === 'G' && r.GP === 'TRUE');
      how = 'no goalie win/loss or GA was entered; the roster goalie marked as playing got the decision from the Schedule tab score, and GA was taken from the other team\'s goals';
    }
    if (pick.length !== 1) {
      issues.push({ kind: 'no-goalie-decision', detail: `${iso} ${team}` });
      continue;
    }
    const row = pick[0]!;
    const won = (game.winner === 'home' ? game.home : game.away) === team;
    row[won ? 'W' : 'L'] = '1';
    if (game.result) row['Overtime?'] = RESULT_TEXT[game.result];
    if (row.GA.trim() === '') {
      const other = game.home === team ? game.away : game.home;
      const so = game.result === 'SO' && !won ? 1 : 0;
      const ga = rows.filter((r) => r.Date === md && r.Team === other).reduce((s, r) => s + (Number(r.Goals) || 0), 0);
      row.GA = String(ga + so * 0);
    }
    issues.push({ kind: 'goalie-decision-filled', detail: `${iso} ${team}: ${how}` });
  }
}
