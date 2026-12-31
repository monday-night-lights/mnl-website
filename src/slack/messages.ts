/**
 * The league's Slack posts, built as Slack blocks. Pure: games and ratings in, message out.
 */
import { ELO_START, type EloNight } from '../engine/elo.js';
import type { Game, ScheduleSlot } from '../model/types.js';

export interface SlackMessage {
  /** Shown in notifications and by clients that cannot draw blocks. */
  text: string;
  blocks: object[];
}

/** The workspace's custom emoji for each team. A team without one is shown by name only. */
const TEAM_EMOJI: Record<string, string> = {
  'North Stars': ':north_stars:',
  Nordiques: ':nordiques:',
  Whalers: ':whalers:',
  'Golden Seals': ':seals:',
  Americans: ':america:',
  Tigers: ':tigers:',
  Scouts: ':scouts:',
};

type TeamName = (teamId: string) => string;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const label = (name: string) => (TEAM_EMOJI[name] ? `${TEAM_EMOJI[name]} ${escape(name)}` : escape(name));

/** "Monday, September 7" */
export function longDate(date: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${date}T12:00:00Z`));
}

/** "21:00" as "9:00 PM". */
function clock(time: string | undefined): string {
  if (!time) return 'Time TBD';
  const [h, m] = time.split(':').map(Number);
  return `${h! % 12 || 12}:${String(m ?? 0).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`;
}

const header = (text: string) => ({ type: 'header', text: { type: 'plain_text', text, emoji: true } });
const section = (text: string) => ({ type: 'section', text: { type: 'mrkdwn', text } });
const context = (text: string) => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] });

/** The day's games. `slots` are scheduled playoff or event games whose matchup is not set yet. */
export function scheduleMessage(date: string, games: Game[], slots: ScheduleSlot[], teamName: TeamName): SlackMessage | undefined {
  const rows = [
    ...games.map((g) => ({
      time: g.time,
      rink: g.rink,
      title: `${label(teamName(g.awayTeamId))} @ ${label(teamName(g.homeTeamId))}`,
      plain: `${teamName(g.awayTeamId)} @ ${teamName(g.homeTeamId)}`,
    })),
    ...slots.map((s) => {
      const side = (id?: string) => (id ? teamName(id) : 'TBD');
      const known = s.homeTeamId || s.awayTeamId ? `: ${side(s.awayTeamId)} @ ${side(s.homeTeamId)}` : '';
      const plain = `${s.name}${s.label ? ` (${s.label})` : ''}${known}`;
      return { time: s.time, rink: s.rink, title: escape(plain), plain };
    }),
  ].sort((a, b) => ((a.time ?? '') < (b.time ?? '') ? -1 : 1));
  if (!rows.length) return undefined;

  const week = games.find((g) => g.week)?.week;
  const title = week ? `${week} Games - ${longDate(date)}` : `MNLHL Schedule - ${longDate(date)}`;
  return {
    text: [title, ...rows.map((r) => r.plain)].join('\n'),
    blocks: [header(title), { type: 'divider' }, ...rows.flatMap((r) => [section(`*${r.title}*`), context(`${clock(r.time)}  ·  ${escape(r.rink ?? 'Rink TBD')}`)])],
  };
}

/** The ratings after one game night, best first, with what each team gained or lost that night. */
export function eloMessage(nights: EloNight[], date: string, teamIds: string[], teamName: TeamName, siteUrl?: string): SlackMessage | undefined {
  const i = nights.findIndex((n) => n.date === date);
  if (i < 0) return undefined;
  const night = nights[i]!;
  const before = nights[i - 1]?.ratings;

  const results = night.games.map((g) => {
    const winnerHome = g.winnerTeamId === g.homeTeamId;
    const loser = winnerHome ? g.awayTeamId : g.homeTeamId;
    const score =
      g.result !== 'FORFEIT' && g.homeScore !== undefined && g.awayScore !== undefined
        ? ` ${Math.max(g.homeScore, g.awayScore)}-${Math.min(g.homeScore, g.awayScore)}`
        : '';
    const how = g.result === 'REG' ? '' : g.result === 'FORFEIT' ? ' (forfeit)' : ` (${g.result})`;
    return `${label(teamName(g.winnerTeamId))} beat ${label(teamName(loser))}${score}${how}`;
  });

  const table = teamIds
    .map((id) => ({ id, rating: night.ratings[id] ?? ELO_START, was: before?.[id] ?? ELO_START }))
    .sort((a, b) => b.rating - a.rating || (teamName(a.id) < teamName(b.id) ? -1 : 1))
    .map((t, n) => {
      const change = Math.round(t.rating) - Math.round(t.was);
      const moved = change === 0 ? '' : `  (${change > 0 ? '+' : ''}${change})`;
      return `${n + 1}. ${label(teamName(t.id))}  *${Math.round(t.rating)}*${moved}`;
    });

  const title = `Elo ratings after ${longDate(date)}`;
  return {
    text: title,
    blocks: [
      header(title),
      section(results.join('\n')),
      { type: 'divider' },
      section(table.join('\n')),
      ...(siteUrl ? [context(`<${siteUrl}/#/standings|Standings and the season chart>`)] : []),
    ],
  };
}
