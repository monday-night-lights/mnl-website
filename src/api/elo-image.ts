/**
 * GET /seasons/:id/elo.png?date=YYYY-MM-DD
 * The team Elo chart as a picture, up to and including that night (the latest night without a date).
 * Public, like the standings it comes from. The Slack post links to it.
 */
import { accentColor, logoFile, logoSrc, setTeamStyles } from '../../site/teams.js';
import { eloChartSvg, type ChartTeam } from '../chart/elo-svg.js';
import { svgToPng } from '../chart/png.js';
import { computeElo } from '../engine/elo.js';
import { prefixes } from '../model/keys.js';
import type { SeasonTeam } from '../model/types.js';
import { query } from './db.js';
import { HttpError, type HttpEvent, type HttpResult } from './http.js';
import { cached, getSeason, listTeams, seasonGames, seasonStatLines } from './read.js';
import { listTeamStyles } from './team-styles.js';

/** A team logo from the public site as a data: URI, or nothing if it cannot be had. */
async function logoData(path: string): Promise<string | undefined> {
  const site = process.env.SITE_URL;
  if (!site) return undefined;
  try {
    const res = await fetch(new URL(path, `${site}/`), { signal: AbortSignal.timeout(2000) });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/')) return undefined;
    return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
  } catch {
    return undefined;
  }
}

async function draw(seasonId: string, date: string | undefined): Promise<string> {
  const season = await getSeason(seasonId);
  if (season.unlisted) throw new HttpError(404, `No season ${seasonId}`);
  const [seasonTeams, games, teams, styles] = await Promise.all([
    query<SeasonTeam>(`SEASON#${seasonId}`, { prefix: prefixes.teams }),
    seasonGames(seasonId),
    listTeams(),
    listTeamStyles(),
  ]);
  const ids = seasonTeams.map((t) => t.teamId);
  const nights = computeElo(ids, games, await seasonStatLines(seasonId, games)).filter((n) => !date || n.date <= date);
  if (!nights.length) throw new HttpError(404, 'No ratings yet');

  setTeamStyles(styles);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const chartTeams: ChartTeam[] = await Promise.all(
    ids.map(async (id) => ({
      id,
      name: names.get(id) ?? id,
      color: accentColor(id, seasonId),
      logo: await logoData(logoSrc(logoFile(id, seasonId))),
    })),
  );
  const png = await svgToPng(eloChartSvg(nights, chartTeams, `MNL Elo ratings · ${season.name}`));
  return png.toString('base64');
}

export async function eloImageRoute(event: HttpEvent, { id }: Record<string, string>): Promise<HttpResult> {
  const date = event.queryStringParameters?.date;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'date must look like 2027-04-05');
  const body = await cached(`season:${id}:elo-image:${date ?? ''}`, 60_000, () => draw(id!, date));
  return { statusCode: 200, headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=300' }, body, isBase64Encoded: true };
}
