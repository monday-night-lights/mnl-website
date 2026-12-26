/**
 * Calendar feeds (iCalendar / .ics) for the league schedule. Pure: games in, text out.
 * Calendar apps poll the feed address, so a player subscribes once and later games, trades and
 * new seasons show up on their own.
 */
import type { Game, RosterStint } from '../model/types.js';

export const LEAGUE_ZONE = 'America/Detroit';
/** Games are put on the calendar as one hour long. */
export const GAME_MINUTES = 60;

/** The UTC instant of a wall-clock time in the league's time zone (handles daylight saving). */
export function zonedToUtc(date: string, time: string, zone = LEAGUE_ZONE): Date {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y!, mo! - 1, d!, h, mi ?? 0);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(guess));
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  const shown = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
  return new Date(guess - (shown - guess));
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const dayStamp = (iso: string) => iso.replace(/-/g, '');
const escapeText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Fold a line at 75 bytes (RFC 5545), never splitting a character. */
export function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > limit) {
      out.push(cur);
      cur = ' ';
      bytes = 1;
      limit = 75;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n');
}

export interface CalendarOptions {
  name: string;
  teamName: (teamId: string) => string;
  /** Marks one team as "ours", so the title reads from that team's side. */
  forTeam?: (game: Game) => string | undefined;
  now?: Date;
  /** Adds a reminder this many minutes before each timed game. */
  alertMinutes?: number;
}

export const ARENA = 'Hazel Park Ice Arena';

/** The arena, then the sheet of ice: "Hazel Park Ice Arena, Olympic Ice". */
export function location(rink?: string): string {
  const r = (rink ?? '').trim();
  if (!r) return ARENA;
  return `${ARENA}, ${/\bice$/i.test(r) ? r : `${r} Ice`}`;
}

/** A finished game's title is its score, winner first: "Nordiques 5, North Stars 4 (OT)". */
export function scoreTitle(g: Game, home: string, away: string): string {
  const hs = g.homeScore!;
  const as = g.awayScore!;
  const awayWon = g.winnerTeamId ? g.winnerTeamId === g.awayTeamId : as > hs;
  const first = awayWon ? `${away} ${as}` : `${home} ${hs}`;
  const second = awayWon ? `${home} ${hs}` : `${away} ${as}`;
  const how = g.result === 'OT' || g.result === 'SO' ? ` (${g.result})` : g.result === 'FORFEIT' ? ' (forfeit)' : '';
  return `${first}, ${second}${how}`;
}

export function buildCalendar(games: Game[], opts: CalendarOptions): string {
  const now = stamp(opts.now ?? new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MNL Hockey League//Schedule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(opts.name)}`,
    `X-WR-TIMEZONE:${LEAGUE_ZONE}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
    'X-PUBLISHED-TTL:PT6H',
  ];
  for (const g of games) {
    const home = opts.teamName(g.homeTeamId);
    const away = opts.teamName(g.awayTeamId);
    const mine = opts.forTeam?.(g);
    const final = g.status === 'FINAL' && g.homeScore !== undefined && g.awayScore !== undefined;
    const title = final
      ? scoreTitle(g, home, away)
      : mine
      ? mine === g.homeTeamId
        ? `MNL: ${home} vs ${away}`
        : `MNL: ${away} at ${home}`
      : `MNL: ${away} at ${home}`;
    const desc = [`${away} at ${home}`, g.type === 'PLAYOFF' ? 'Playoffs' : '', g.week ? (/^week\b/i.test(g.week) ? g.week : `Week ${g.week}`) : ''].filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT', `UID:${g.id}@mnlhl.com`, `DTSTAMP:${now}`);
    if (g.time) {
      const start = zonedToUtc(g.date, g.time);
      lines.push(`DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + GAME_MINUTES * 60_000))}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${dayStamp(g.date)}`);
    }
    lines.push(`SUMMARY:${escapeText(title)}`, `DESCRIPTION:${escapeText(desc)}`);
    lines.push(`LOCATION:${escapeText(location(g.rink))}`);
    if (opts.alertMinutes && g.time) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(title)}`, `TRIGGER:-PT${opts.alertMinutes}M`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** The team a player is on for a game: the stint that covers the game's date. */
export function teamOnDate(stints: RosterStint[], date: string): string | undefined {
  return stints.find((s) => s.startDate <= date && (s.endDate === null || s.endDate === undefined || date <= s.endDate))?.teamId;
}
