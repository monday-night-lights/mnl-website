/**
 * Parse an old season's Schedule tab (data/history/<season>/schedule.csv,
 * columns Week, Date, Time, Ice, Home Team, Away Team, Home Score,
 * Away Score) into games with results.
 */
import type { GameResult, ISODate } from '../../model/types.js';
import { slug, to24h } from '../sheet-game-log.js';

export interface ScheduleGame {
  week: string;
  date: ISODate;
  time?: string;
  rink?: string;
  home: string;
  away: string;
  homeScore?: number;
  awayScore?: number;
  result?: GameResult;
  /** The team that won, from the higher score. Undefined for a tie or no score. */
  winner?: 'home' | 'away';
  playoff: boolean;
}

export interface ScheduleParse {
  /** Games between this season's teams, with or without a score. */
  games: ScheduleGame[];
  /** Rows left out, with the reason, for the report. */
  skipped: Array<{ row: string; reason: string }>;
  teams: string[];
}

export const PLAYOFF_WEEK = /semi|final|playoff|bracket|champ|quarter|round|bye|wild/i;

export function cleanTeam(name: string): string {
  return name.replace(/^#\d+\s*/, '').trim();
}

/** Key that matches the same team spelled slightly differently in other tabs. */
export function teamKey(name: string): string {
  return slug(cleanTeam(name).replace(/^the\s+/i, '').replace(/[’']/g, ''))
    .replace(/-/g, '')
    .replace(/s$/, '');
}

function parseScore(raw: string): { n: number; extra?: 'OT' | 'SO' } | undefined {
  const m = /^\s*(\d+)\s*(?:\((OT|SO)\))?\s*$/i.exec(raw);
  if (!m) return undefined;
  const extra = m[2]?.toUpperCase() as 'OT' | 'SO' | undefined;
  return extra ? { n: Number(m[1]), extra } : { n: Number(m[1]) };
}

export function parseSchedule(rows: Record<string, string>[]): ScheduleParse {
  const skipped: ScheduleParse['skipped'] = [];
  const cand: ScheduleGame[] = [];
  let week = '';
  for (const r of rows) {
    const date = (r.Date ?? '').slice(0, 10);
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) continue;
    if ((r.Week ?? '').trim()) week = r.Week!.trim();
    const home = cleanTeam(r['Home Team'] ?? '');
    const away = cleanTeam(r['Away Team'] ?? '');
    const label = `${date} ${home || '?'} vs ${away || '?'}`;
    if (!home || !away) {
      if (home || away) skipped.push({ row: label, reason: 'one team missing (placeholder or bye)' });
      continue;
    }
    const hs = parseScore(r['Home Score'] ?? '');
    const as = parseScore(r['Away Score'] ?? '');
    const g: ScheduleGame = {
      week,
      date,
      home,
      away,
      playoff: PLAYOFF_WEEK.test(week),
    };
    const t = to24h(r.Time ?? '');
    if (t) g.time = t;
    if (r.Ice?.trim()) g.rink = r.Ice.trim();
    if (hs && as) {
      g.homeScore = hs.n;
      g.awayScore = as.n;
      const extra = hs.extra ?? as.extra;
      g.result = extra ?? 'REG';
      if (hs.n !== as.n) g.winner = hs.n > as.n ? 'home' : 'away';
    }
    cand.push(g);
  }

  // The regular-season teams define the league. Anything else (scrimmages,
  // drop-ins, all-star games, "#1 vs #2" placeholders) is not a league game.
  const regular = cand.filter((g) => !g.playoff && g.homeScore !== undefined);
  const keys = new Map<string, string>();
  for (const g of regular) {
    for (const t of [g.home, g.away]) if (!keys.has(teamKey(t))) keys.set(teamKey(t), t);
  }
  const games: ScheduleGame[] = [];
  for (const g of cand) {
    const label = `${g.date} ${g.home} vs ${g.away}`;
    if (!keys.has(teamKey(g.home)) || !keys.has(teamKey(g.away))) {
      skipped.push({ row: label, reason: 'not between two league teams (scrimmage, drop-in or placeholder)' });
      continue;
    }
    g.home = keys.get(teamKey(g.home))!;
    g.away = keys.get(teamKey(g.away))!;
    if (g.homeScore !== undefined && !g.winner) {
      skipped.push({ row: label, reason: `tied score ${g.homeScore}-${g.awayScore}, no winner recorded` });
      continue;
    }
    games.push(g);
  }
  return { games, skipped, teams: [...keys.values()] };
}
