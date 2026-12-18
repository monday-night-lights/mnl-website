// Commissioner screen: give out awards (annual ceremony, championships, weekly stars) and remove mistakes.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SUGGEST = ['MVP', 'Top Scorer', 'Best Goalie', 'Rookie of the Year', 'Most Improved', 'Best Defenseman', 'Sportsmanship', 'Hardest Worker'];

let S = null;

export async function pageAwardsAdmin() {
  const who = await gate('#/admin/awards', 'give out awards');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = '<div class="sk"><h1>Awards</h1><div class="note">Only admins can open this page.</div></div>';
    return;
  }
  const [{ seasons }, { players }, { awards }] = await Promise.all([call('GET', '/seasons', undefined, { signedIn: false }), call('GET', '/players', undefined, { signedIn: false }), call('GET', '/awards', undefined, { signedIn: false })]);
  S = { seasons, players, awards, kind: 'ANNUAL', picked: [], q: '', teams: [], seasonId: seasons[0]?.id ?? '', teamId: '' };
  await loadTeams();
  draw();
}

async function loadTeams() {
  const r = S.seasonId ? await call('GET', `/seasons/${S.seasonId}/standings`, undefined, { signedIn: false }).catch(() => null) : null;
  const inSeason = new Set((r?.standings ?? []).map((x) => x.teamId));
  S.teams = (r?.teams ?? []).filter((t) => inSeason.has(t.id));
  if (!S.teams.some((t) => t.id === S.teamId)) S.teamId = S.teams[0]?.id ?? '';
}

function draw() {
  const { kind, seasons, awards, picked, q, teams } = S;
  const keep = {
    name: app.querySelector('[data-aw-name]')?.value ?? '',
    year: app.querySelector('[data-aw-year]')?.value ?? String(new Date().getFullYear()),
    date: app.querySelector('[data-aw-date]')?.value ?? '',
    note: app.querySelector('[data-aw-note]')?.value ?? '',
  };
  const needle = q.trim().toLowerCase();
  const found = needle ? S.players.filter((p) => p.displayName.toLowerCase().includes(needle) && !picked.includes(p.id)).slice(0, 8) : [];
  const nameOf = (id) => S.players.find((p) => p.id === id)?.displayName ?? id;
  const season = seasons.find((s) => s.id === S.seasonId);
  const champ = season ? (season.type === 'SPRING' ? 'Mini Keg' : 'Stanley Keg') : 'Stanley Keg';
  app.innerHTML = `<div class="sk" style="max-width:820px"><h1>Awards</h1>
    <p class="muted">Record weekly stars, the awards handed out at the annual ceremony, and who won the Stanley Keg (Fall) or Mini Keg (Spring). They show up on each player's page.</p>
    <div class="card" style="padding:14px 16px">
      <div class="bar"><span class="seg">${[['ANNUAL', 'Ceremony award'], ['CHAMPION', 'Championship'], ['WEEKLY', 'Star of the week']].map(([k, l]) => `<button type="button" data-aw-kind="${k}" class="${kind === k ? 'on' : ''}">${l}</button>`).join('')}</span></div>
      <div class="bar">
        ${kind === 'ANNUAL' ? `<input class="field" data-aw-name list="aw-names" placeholder="Award, like MVP" value="${esc(keep.name)}" style="width:220px"><datalist id="aw-names">${SUGGEST.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
          <label class="muted">Year <input class="field" data-aw-year type="number" value="${esc(keep.year)}" style="width:90px"></label>` : ''}
        ${kind !== 'ANNUAL' ? `<select class="field" data-aw-season style="width:auto">${seasons.map((s) => `<option value="${esc(s.id)}"${s.id === S.seasonId ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}
        ${kind === 'CHAMPION' ? `<select class="field" data-aw-team style="width:auto">${teams.map((t) => `<option value="${esc(t.id)}"${t.id === S.teamId ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select><span class="muted">${esc(champ)}</span>` : ''}
        ${kind === 'WEEKLY' ? `<label class="muted">Game night <input class="field" data-aw-date type="date" value="${esc(keep.date)}" style="width:auto"></label>` : ''}
      </div>
      <div class="bar"><input class="field" data-aw-q placeholder="${kind === 'CHAMPION' ? 'Optional: pick players, or leave empty for the whole team' : 'Add a player'}" value="${esc(q)}" autocomplete="off" style="width:340px"></div>
      ${found.length ? `<div class="bar">${found.map((p) => `<button type="button" class="btn small" data-aw-add="${esc(p.id)}">+ ${esc(p.displayName)}</button>`).join('')}</div>` : ''}
      ${picked.length ? `<div class="bar">${picked.map((id) => `<button type="button" class="tag good" data-aw-drop="${esc(id)}" title="Remove">${esc(nameOf(id))} \u00D7</button>`).join(' ')}</div>` : ''}
      <div class="bar"><input class="field" data-aw-note placeholder="Note (optional)" value="${esc(keep.note)}" style="width:340px"><button class="btn primary" data-aw-save>Save</button></div>
    </div>
    <h2>Recorded</h2>${awards.length ? `<div class="card"><table><tbody>${awards.slice(0, 200).map((a) => `<tr><td class="l"><b>${esc(a.name)}</b> <span class="muted">${esc(a.date || a.year)}</span></td><td class="l"><a href="#/player/${esc(a.playerId)}">${esc(a.displayName)}</a></td><td class="table-actions"><button class="btn small danger" data-aw-del="${esc(a.id)}">Remove</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing recorded yet.</p>'}</div>`;
  if (q) {
    const el = app.querySelector('[data-aw-q]');
    el.focus();
    el.setSelectionRange(q.length, q.length);
  }
}

document.addEventListener('click', async (e) => {
  if (!S || !app.querySelector('[data-aw-save]')) return;
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if (d.awKind) { S.kind = d.awKind; draw(); }
  else if (d.awAdd) { S.picked.push(d.awAdd); S.q = ''; draw(); }
  else if (d.awDrop) { S.picked = S.picked.filter((x) => x !== d.awDrop); draw(); }
  else if (d.awDel) {
    try {
      await call('DELETE', `/awards/${encodeURIComponent(d.awDel)}`);
      S.awards = S.awards.filter((a) => a.id !== d.awDel);
      draw();
      toast('Removed');
    } catch (err) { toast(err.message, true); }
  } else if (d.awSave !== undefined) {
    const val = (s) => app.querySelector(s)?.value.trim();
    const body = { kind: S.kind, playerIds: S.picked, note: val('[data-aw-note]') || undefined };
    if (S.kind === 'ANNUAL') Object.assign(body, { name: val('[data-aw-name]'), year: Number(val('[data-aw-year]')) });
    else Object.assign(body, { seasonId: S.seasonId });
    if (S.kind === 'CHAMPION') body.teamId = S.teamId;
    if (S.kind === 'WEEKLY') body.date = val('[data-aw-date]');
    try {
      const r = await call('POST', '/awards', body);
      const fresh = await call('GET', '/awards', undefined, { signedIn: false });
      S.awards = fresh.awards;
      S.picked = [];
      S.q = '';
      draw();
      toast(`Saved for ${r.awards.length} player${r.awards.length === 1 ? '' : 's'}`);
    } catch (err) { toast(err.message, true); }
  }
});
document.addEventListener('input', (e) => {
  if (S && e.target.matches('[data-aw-q]')) { S.q = e.target.value; draw(); }
});
document.addEventListener('change', async (e) => {
  if (!S) return;
  if (e.target.matches('[data-aw-season]')) { S.seasonId = e.target.value; await loadTeams(); draw(); }
  else if (e.target.matches('[data-aw-team]')) S.teamId = e.target.value;
});
