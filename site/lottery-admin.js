// Commissioner screen for the draft lottery: tap the team on each ball as it is drawn.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';
import { logoSrc, logoFile, teamColors } from './teams.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SHELL = (inner) => `<div class="sk" style="max-width:900px">${inner}</div>`;

let L = null; // { id, data, busy }

export async function pageLotteryAdmin(id) {
  const who = await gate(`#/admin/seasons/${id}/lottery`, 'run the draft lottery');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = SHELL('<h1>Draft lottery</h1><div class="note">Only admins can open this page.</div>');
    return;
  }
  L = { id, busy: false, data: await call('GET', `/seasons/${encodeURIComponent(id)}/lottery`, undefined, { signedIn: false }) };
  draw();
}

function draw() {
  const { season, teams, draws, picks, done } = L.data;
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const count = (id) => draws.filter((d) => d === id).length;
  const pickOf = (id) => picks.find((p) => p.teamId === id)?.pick;
  const isOrder = done && picks.every((p) => teams.find((t) => t.id === p.teamId)?.order === p.pick);
  const url = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}overlay.html#/lottery?season=${encodeURIComponent(season.id)}`;
  // Keep the preview frame across redraws so the balls in it animate like the stream's.
  if (app.querySelector('[data-lot-root]')?.dataset.lotRoot !== season.id) {
    app.innerHTML = `<div class="sk" style="max-width:900px" data-lot-root="${esc(season.id)}"><p><a href="#/admin/seasons/${esc(season.id)}">&larr; ${esc(season.name)}</a></p>
      <h1>Draft lottery</h1><p class="muted">Tap the team on each ball as it comes out. A team's second ball gives it the latest pick still open.</p>
      <div data-lot-body></div>
      <h2>Stream</h2><p class="muted">OBS browser source, 1920 x 1080: <a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></p>
      <div class="lot-preview"><iframe title="Lottery preview" src="${esc(url)}" tabindex="-1"></iframe></div></div>`;
    const box = app.querySelector('.lot-preview');
    new ResizeObserver(() => box.style.setProperty('--fit', box.clientWidth / 1920)).observe(box);
  }
  app.querySelector('[data-lot-body]').innerHTML = !teams.length ? '<div class="note">Add this season\'s teams first.</div>' : `
    <div class="lot-teams">${teams.map((t) => {
      const c = teamColors(t.id, season.id);
      const n = pickOf(t.id);
      return `<button type="button" data-lot="draw" data-team="${esc(t.id)}" class="${n ? 'in' : ''}" style="--team:${esc(c.primary)}" ${done ? 'disabled' : ''}>
        <img alt="" src="${esc(logoSrc(logoFile(t.id, season.id)))}"><b>${esc(t.name)}</b><span>${n ? `Pick ${n}` : `${count(t.id)} of 2 balls`}</span></button>`;
    }).join('')}</div>
    <div class="bar"><button class="btn" data-lot="undo" ${draws.length ? '' : 'disabled'}>Undo last ball</button>
      <button class="btn danger" data-lot="clear" ${draws.length ? '' : 'disabled'}>Start over</button>
      ${done ? `<button class="btn primary" data-lot="order" ${isOrder ? 'disabled' : ''}>${isOrder ? 'Saved as the draft order' : 'Use as the draft order'}</button>` : ''}
      <span class="muted">${draws.length ? `${draws.length} balls drawn, last: ${esc(names.get(draws[draws.length - 1]))}` : 'No balls drawn yet'}</span></div>
    <div class="card"><table><tbody>${picks.map((p) => `<tr><td class="l"><b>${p.pick}.</b> ${p.teamId ? esc(names.get(p.teamId)) : '<span class="muted">&ndash;</span>'}</td></tr>`).join('')}</tbody></table></div>`;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-lot]');
  if (!L || !b || !app.contains(b) || L.busy) return;
  const what = b.dataset.lot;
  if (what === 'clear' && !confirm('Put all the balls back and start the lottery over?')) return;
  if (what === 'order' && !confirm('Replace this season\'s draft order with the lottery result?')) return;
  const path = `/seasons/${encodeURIComponent(L.id)}/lottery`;
  L.busy = true; // a double tap must not count a ball twice
  try {
    L.data = what === 'draw' ? await call('POST', path, { teamId: b.dataset.team })
      : what === 'undo' ? await call('DELETE', `${path}/last`)
      : what === 'clear' ? await call('DELETE', path)
      : await call('POST', `${path}/order`, {});
    draw();
    if (what === 'order') toast('Draft order saved');
  } catch (err) {
    toast(err.message, true);
  } finally {
    L.busy = false;
  }
});
