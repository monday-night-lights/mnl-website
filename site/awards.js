// Awards and accolades: the public awards page (#/awards) and the trophy shelf on player pages.
import { teamLogo } from './teams.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const keg = (name) => (/keg/i.test(name) ? '\u{1F37A}' : '\u{1F3C6}');

/** Trophy shelf for a player page: championships first, then ceremony awards, then weekly stars. */
export function awardsShelf(awards, shortDate) {
  if (!awards?.length) return '';
  const groups = new Map();
  for (const a of awards) {
    const k = `${a.kind}|${a.name}`;
    if (!groups.has(k)) groups.set(k, { kind: a.kind, name: a.name, list: [] });
    groups.get(k).list.push(a);
  }
  const rank = { CHAMPION: 0, ANNUAL: 1, WEEKLY: 2 };
  const items = [...groups.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name));
  const chip = (g) => {
    const detail = g.kind === 'WEEKLY'
      ? g.list.map((a) => (a.date ? shortDate(a.date) : a.year)).join(', ')
      : g.list.map((a) => a.year).join(', ');
    return `<li class="aw-chip ${g.kind.toLowerCase()}"><span class="aw-ic" aria-hidden="true">${g.kind === 'WEEKLY' ? '\u2B50' : keg(g.name)}</span><span><b>${esc(g.name)}${g.list.length > 1 ? ` <i>\u00D7${g.list.length}</i>` : ''}</b><small>${esc(detail)}</small></span></li>`;
  };
  return `<section class="aw-shelf"><h2>Awards</h2><ul class="aw-list">${items.map(chip).join('')}</ul></section>`;
}

export async function pageAwards(ctx, year) {
  const { app, api, esc: e, shortDate } = ctx;
  const { awards } = await api('/awards');
  const years = [...new Set(awards.map((a) => a.year))].sort((a, b) => b - a);
  const head = (sel) => `<h1>Awards</h1><div class="bar"><select data-awards-year aria-label="Year"><option value="">All years</option>${years.map((y) => `<option value="${y}"${String(y) === String(sel) ? ' selected' : ''}>${y}</option>`).join('')}</select></div>`;
  if (!awards.length) {
    app.innerHTML = `<h1>Awards</h1><p class="muted">No awards have been recorded yet.</p>`;
    return;
  }
  const shown = year ? awards.filter((a) => String(a.year) === String(year)) : awards;
  const names = (list) => list.map((a) => `<a href="#/player/${e(a.playerId)}">${e(a.displayName)}</a>`).join(', ');
  const byYear = [...new Set(shown.map((a) => a.year))].sort((a, b) => b - a).map((y) => {
    const ofYear = shown.filter((a) => a.year === y);
    const section = (kind) => {
      const m = new Map();
      for (const a of ofYear.filter((x) => x.kind === kind)) m.set(a.name, [...(m.get(a.name) ?? []), a]);
      return [...m];
    };
    const champs = section('CHAMPION').map(([name, list]) => `<tr><td class="l"><b>${keg(name)} ${e(name)}</b>${list[0].seasonId ? ` <span class="muted">${e(list[0].seasonId.replace(/^\d+-/, '').replace(/^./, (c) => c.toUpperCase()))}</span>` : ''}${list[0].teamId ? ` ${teamLogo(list[0].teamId, 'tl-row', list[0].seasonId)}` : ''}</td><td class="l" style="white-space:normal">${names(list)}</td></tr>`);
    const annual = section('ANNUAL').map(([name, list]) => `<tr><td class="l"><b>${e(name)}</b></td><td class="l" style="white-space:normal">${names(list)}</td></tr>`);
    const weekly = ofYear.filter((a) => a.kind === 'WEEKLY');
    const weeks = [...new Set(weekly.map((a) => a.date))].sort().reverse().map((d) => `<tr><td class="l">${e(d ? shortDate(d) : '')}</td><td class="l" style="white-space:normal">${names(weekly.filter((a) => a.date === d))}</td></tr>`);
    const block = (title, rows) => (rows.length ? `<h3>${title}</h3><div class="card"><table><tbody>${rows.join('')}</tbody></table></div>` : '');
    return `<h2>${y}</h2>${block('Championships', champs)}${block('Annual awards', annual)}${block('Stars of the week', weeks)}`;
  });
  app.innerHTML = `${head(year)}${byYear.join('')}`;
  app.querySelector('[data-awards-year]').addEventListener('change', (ev) => {
    location.hash = ev.target.value ? `#/awards/${ev.target.value}` : '#/awards';
  });
}
