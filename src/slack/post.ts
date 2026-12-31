/**
 * The league's Slack posts, run once each morning by a schedule (infra/slack.tf):
 *   - Elo ratings, the morning after a regular-season game night.
 *   - Today's games, on days that have any.
 *
 * Run it by hand with { "dryRun": true } to get the messages back without posting them, and
 * { "date": "YYYY-MM-DD" } to act as if it were that morning.
 */
import { computeElo } from '../engine/elo.js';
import { prefixes } from '../model/keys.js';
import type { SeasonTeam } from '../model/types.js';
import { query } from '../api/db.js';
import { listSeasons, listTeams, seasonGames, seasonSlots, seasonStatLines } from '../api/read.js';
import { eloMessage, scheduleMessage, type SlackMessage } from './messages.js';

/** The league's time zone, which decides what "today" is. */
const ZONE = 'America/Detroit';

export interface SlackEvent {
  date?: string;
  dryRun?: boolean;
}

const dayInZone = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const dayBefore = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The address of the Elo picture, asked for once before posting: that draws it while there is time to
 * spare, and a picture that cannot be drawn leaves the post with a list of ratings instead.
 */
async function eloPicture(apiUrl: string | undefined, seasonId: string, date: string): Promise<string | undefined> {
  if (!apiUrl) return undefined;
  const url = `${apiUrl.replace(/\/$/, '')}/seasons/${seasonId}/elo.png?date=${date}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (res.ok) return url;
    console.error(`Elo picture: HTTP ${res.status}`);
  } catch (e) {
    console.error('Elo picture:', e);
  }
  return undefined;
}

/** Everything there is to say on the morning of `today`, in the order it should be posted. */
export async function morningMessages(today: string, siteUrl?: string, apiUrl?: string): Promise<SlackMessage[]> {
  const [seasons, teams] = await Promise.all([listSeasons(), listTeams()]);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const teamName = (id: string) => names.get(id) ?? id;
  const lastNight = dayBefore(today);
  const elo: SlackMessage[] = [];
  const schedule: SlackMessage[] = [];

  // Only the newest few seasons can have a game today; unpublished ones are never posted.
  for (const season of seasons.filter((s) => !s.unlisted).slice(0, 4)) {
    const games = await seasonGames(season.id);

    if (games.some((g) => g.date === lastNight && g.type === 'REGULAR' && g.status === 'FINAL')) {
      const [seasonTeams, lines] = await Promise.all([
        query<SeasonTeam>(`SEASON#${season.id}`, { prefix: prefixes.teams }),
        seasonStatLines(season.id, games),
      ]);
      const ids = seasonTeams.map((t) => t.teamId);
      const imageUrl = await eloPicture(apiUrl, season.id, lastNight);
      const message = eloMessage(computeElo(ids, games, lines), lastNight, ids, teamName, { siteUrl, imageUrl });
      if (message) elo.push(message);
    }

    const tonight = games.filter((g) => g.date === today && g.status !== 'FINAL');
    const slots = (await seasonSlots(season.id)).filter((s) => s.date === today);
    const message = scheduleMessage(today, tonight, slots, teamName);
    if (message) schedule.push(message);
  }
  return [...elo, ...schedule];
}

async function send(webhook: string, message: SlackMessage): Promise<void> {
  const res = await fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(message) });
  // The webhook address is a secret, so it stays out of the error.
  if (!res.ok) throw new Error(`Slack refused the post: HTTP ${res.status} ${await res.text()}`);
}

export async function handler(event: SlackEvent = {}) {
  const today = event.date ?? dayInZone(new Date());
  const messages = await morningMessages(today, process.env.SITE_URL || undefined, process.env.API_URL || undefined);
  if (event.dryRun) return { today, posted: 0, messages };

  const webhook = process.env.SLACK_WEBHOOK_URL;
  if (messages.length && !webhook) throw new Error('SLACK_WEBHOOK_URL is not set');
  for (const message of messages) await send(webhook!, message);
  console.log(`${today}: posted ${messages.length} message(s)`);
  return { today, posted: messages.length };
}
