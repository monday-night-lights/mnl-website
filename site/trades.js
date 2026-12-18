// Player trades during a season (players only), newest first.
import { teamLogo } from './teams.js';

export async function pageTrades(ctx, id) {
  const { seasons, season } = await ctx.pickSeason(id);
  if (!season) return ctx.empty();
  const [{ trades }, { teams }] = await Promise.all([ctx.fresh(`/seasons/${season.id}/player-trades`), ctx.api(`/seasons/${season.id}/standings`)]);
  const { esc } = ctx;
  const names = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const team = (t) => `<a href="#/team/${esc(season.id)}/${esc(t)}">${teamLogo(t, 'tl-row', season.id)}${esc(names[t] || t)}</a>`;
  const head = `<h1>Trades</h1><div class="bar">${ctx.seasonPicker(seasons, season, 'trades')}</div>`;
  if (!trades.length) {
    ctx.app.innerHTML = `${head}<p class="muted">No player trades in ${esc(season.name)}.</p>`;
    return;
  }
  ctx.app.innerHTML = `${head}${trades.map((t) => `<div class="card" style="padding:12px 16px"><b>${esc(ctx.longDate ? ctx.longDate(t.date) : t.date)}</b>${t.note ? ` <span class="muted">&mdash; ${esc(t.note)}</span>` : ''}
    <table><tbody>${t.moves.map((m) => `<tr><td class="l"><a href="#/player/${esc(m.playerId)}">${esc(m.displayName)}</a></td><td class="l">${team(m.fromTeamId)}</td><td class="muted">&rarr;</td><td class="l">${team(m.toTeamId)}</td></tr>`).join('')}</tbody></table></div>`).join('')}`;
}
