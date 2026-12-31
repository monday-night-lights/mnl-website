/**
 * The team Elo chart as a picture, for places that cannot run the site's own chart (Slack).
 * Same lines and colors as the chart under Standings, with each team's name and rating at the end of its line.
 */
import { eloSeries, spreadLabels } from '../../site/elo.js';
import { ELO_START, type EloNight } from '../engine/elo.js';

export interface ChartTeam {
  id: string;
  name: string;
  color: string;
  /** A data: URI. Without one the label shows a dot in the team's color. */
  logo?: string;
}

export const CHART_WIDTH = 1200;
export const CHART_HEIGHT = 700;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const shortDate = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00Z`));

export function eloChartSvg(nights: EloNight[], teams: ChartTeam[], title: string): string {
  const series = eloSeries(nights, teams.map((t) => t.id));
  const team = new Map(teams.map((t) => [t.id, t]));
  const W = CHART_WIDTH;
  const H = CHART_HEIGHT;
  const left = 76;
  const right = 860;
  const top = 96;
  const bottom = H - 52;
  const step = 25;
  const all = series.flatMap((s) => s.values);
  const lo = Math.floor((Math.min(...all) - 8) / step) * step;
  const hi = Math.ceil((Math.max(...all) + 8) / step) * step;
  const x = (i: number) => left + (i * (right - left)) / nights.length;
  const y = (v: number) => top + ((hi - v) * (bottom - top)) / (hi - lo);

  const grid: string[] = [];
  for (let v = lo; v <= hi; v += step) {
    const mid = v === ELO_START;
    grid.push(`<line x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}" stroke="${mid ? '#8a9bb0' : '#27374a'}"${mid ? ' stroke-dasharray="6 6"' : ''}/>`);
    grid.push(`<text x="${left - 12}" y="${y(v) + 6}" text-anchor="end" font-size="18" fill="#8a9bb0">${v}</text>`);
  }
  // As many dates as fit without touching, always including the latest.
  const every = Math.max(1, Math.ceil(nights.length / 8));
  const dates = nights
    .map((n, i) => ((nights.length - 1 - i) % every === 0 ? `<text x="${x(i + 1)}" y="${H - 18}" text-anchor="middle" font-size="18" fill="#8a9bb0">${shortDate(n.date)}</text>` : ''))
    .join('');

  const lines = series
    .map((s) => `<path d="M${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('L')}" fill="none" stroke="${team.get(s.id)!.color}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`)
    .join('');

  const ends = spreadLabels(series.map((s) => y(s.now)), 50, top, bottom);
  const labels = series
    .map((s, i) => {
      const t = team.get(s.id)!;
      const at = ends[i]!;
      const badge = t.logo
        ? `<circle cx="914" cy="${at}" r="23" fill="#ffffff" stroke="${t.color}" stroke-width="3"/><image href="${t.logo}" x="897" y="${at - 17}" width="34" height="34"/>`
        : `<circle cx="914" cy="${at}" r="11" fill="${t.color}"/>`;
      return `<path d="M${right},${y(s.now).toFixed(1)}L889,${at}" stroke="${t.color}" stroke-width="2" opacity="0.6"/>${badge}
<text x="948" y="${at + 7}" font-size="21" fill="#eef3f9">${escape(t.name)}</text>
<text x="${W - 20}" y="${at + 7}" text-anchor="end" font-size="23" font-weight="bold" fill="#eef3f9">${Math.round(s.now)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">
<rect width="${W}" height="${H}" fill="#101a27"/>
<text x="28" y="52" font-size="32" font-weight="bold" fill="#eef3f9">${escape(title)}</text>
${grid.join('')}${dates}${lines}${labels}
</svg>`;
}
