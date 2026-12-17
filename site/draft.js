// Draft board for any season (read-only for everyone), with a trade page, and notes and pick trades editable by admins.
import { teamLogo, playerAvatar } from './teams.js';
import { currentUser } from './auth.js';
import { call, me } from './api-auth.js';
import { toast } from './account.js';

let C = null; // { ctx, seasonId, data, admin }

async function isAdmin() {
  if (!currentUser()) return false;
  try {
    return (await me()).isAdmin === true;
  } catch {
    return false;
  }
}

export async function pageDraft(ctx, id, tradeId) {
  const { seasons, season } = await ctx.pickSeason(id);
  if (!season) return ctx.empty();
  const [data, admin] = await Promise.all([ctx.fresh(`/seasons/${season.id}/draft`), isAdmin()]);
  C = { ctx, seasons, season, data, admin };
  if (tradeId) drawTrade(tradeId);
  else draw();
}

const teamName = (id) => C.data.teams.find((t) => t.id === id)?.name ?? id;
const team = (id, link = true) => {
  const inner = `${teamLogo(id, 'tl-row', C.season.id)}${C.ctx.esc(teamName(id))}`;
  return link ? `<a href="#/team/${C.ctx.esc(C.season.id)}/${C.ctx.esc(id)}">${inner}</a>` : inner;
};

function draw() {
  const { ctx, season, seasons, data, admin } = C;
  const { esc } = ctx;
  const head = `<h1>Draft</h1><div class="bar">${ctx.seasonPicker(seasons, season, 'draft')}</div>`;
  if (!data.picks.length) {
    ctx.app.innerHTML = `${head}<p class="muted">No draft results are recorded for ${esc(season.name)}.</p>`;
    return;
  }
  const order = data.order.filter((o) => o.order).map((o) => o.teamId);
  const rounds = [...new Set(data.picks.map((p) => p.round))];
  const hasPick = data.picks.some((p) => p.pick);
  const n = order.length || data.teams.length;
  const label = (r) => (r === 'G' ? 'Goalies' : `Round ${r}`);
  // "2.01" = round 2, first pick of that round; the overall pick follows in brackets.
  const pickLabel = (p) => {
    if (!p.pick) return '';
    if (typeof p.round !== 'number' || !n) return `#${p.pick}`;
    return `${p.round}.${String(p.pick - (p.round - 1) * n).padStart(2, '0')} <span class="muted">(#${p.pick})</span>`;
  };
  const notes = (p) => {
    const bits = [];
    if (p.keeper) bits.push('<span class="tag good">Keeper</span>');
    if (p.fromTeamId) {
      const t = `${teamLogo(p.fromTeamId, 'tl-row', season.id)}${esc(teamName(p.fromTeamId))}`;
      bits.push(`<span class="muted">via</span> ${p.tradeId ? `<a href="#/draft/${esc(season.id)}/trade/${esc(p.tradeId)}">${t}</a>` : t}`);
    }
    if (p.note) bits.push(esc(p.note));
    return bits.join(' ');
  };
  const editNotes = (p) => (p.pick
    ? `<label class="muted"><input type="checkbox" data-dr-keeper="${p.pick}" ${p.keeper ? 'checked' : ''}> Keeper</label>
       <input class="field" data-dr-note="${p.pick}" value="${esc(p.note ?? '')}" placeholder="Note" maxlength="200" style="width:100%;margin-top:4px"> ${p.fromTeamId ? notes({ fromTeamId: p.fromTeamId, tradeId: p.tradeId }) : ''}`
    : '');
  const tools = admin ? `<div class="card" style="padding:10px 14px"><b>Admin</b> <button class="btn small" data-dr="detect">Find pick swaps</button>
      <button class="btn small" data-dr="addtrade">Add a pick trade</button><div data-dr-form></div></div>` : '';
  const rows = rounds.map((r) => `<tr class="rd"><td colspan="4"><b>${label(r)}</b></td></tr>${data.picks.filter((p) => p.round === r).map((p) =>
    `<tr><td class="pk">${pickLabel(p)}</td>
      <td class="l ic">${playerAvatar({ playerId: p.playerId, name: p.displayName, jersey: p.jersey, teamId: p.teamId, seasonId: season.id, size: 'sm' }, esc)}<a href="#/player/${esc(p.playerId)}">${esc(p.displayName)}</a></td>
      <td class="l ic"><a href="#/team/${esc(season.id)}/${esc(p.teamId)}">${teamLogo(p.teamId, 'tl-row', season.id)}${esc(teamName(p.teamId))}</a></td>
      <td class="l">${admin ? editNotes(p) : notes(p)}</td></tr>`).join('')}`).join('');
  const noteHint = hasPick ? '' : '<p class="muted">Only the round each player was drafted in was kept for this season, not the pick order.</p>';
  const trades = data.trades.length ? `<p class="muted">${data.trades.length} pick trade${data.trades.length === 1 ? '' : 's'} before the draft: ${data.trades.map((t, i) => `<a href="#/draft/${esc(season.id)}/trade/${esc(t.id)}">${esc(teamName(t.teamIds[0]))} / ${esc(teamName(t.teamIds[1]))}</a>`).join(', ')}.</p>` : '';
  ctx.app.innerHTML = `${head}${order.length ? `<p class="muted">Pick order: ${order.map((t, i) => `${i + 1}. ${esc(teamName(t))}`).join(' &middot; ')}</p>` : ''}${noteHint}${trades}${tools}
    <div class="card" style="overflow-x:auto"><table class="draft-t" style="min-width:640px"><colgroup><col style="width:92px"><col style="width:28%"><col style="width:26%"><col></colgroup>
      <thead><tr><th>Pick</th><th class="l">Player</th><th class="l">Team</th><th class="l">Notes</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function drawTrade(tradeId) {
  const { ctx, season, data, admin } = C;
  const { esc } = ctx;
  const t = data.trades.find((x) => x.id === tradeId);
  const back = `<p><a href="#/draft/${esc(season.id)}">&larr; ${esc(season.name)} draft</a></p>`;
  if (!t) {
    ctx.app.innerHTML = `${back}<h1>Trade not found</h1>`;
    return;
  }
  const n = data.order.filter((o) => o.order).length || data.teams.length;
  const lab = (o) => {
    const pk = data.picks.find((p) => p.pick === o);
    const round = Math.floor((o - 1) / n) + 1;
    return `Round ${round}, pick ${((o - 1) % n) + 1} (#${o})${pk ? ` &mdash; ${esc(pk.displayName)}` : ''}`;
  };
  ctx.app.innerHTML = `${back}<h1>Pick trade</h1>
    <h2 style="display:flex;gap:8px;align-items:center">${team(t.teamIds[0])} <span class="muted">&harr;</span> ${team(t.teamIds[1])}</h2>
    ${t.date ? `<p class="muted">${esc(t.date)}</p>` : ''}${t.note ? `<p>${esc(t.note)}</p>` : ''}
    <div class="card"><table><tbody>${t.picks.map((p) => `<tr><td class="l">${lab(p.overall)}</td><td class="l ic">${team(p.fromTeamId, false)}</td><td class="muted">&rarr;</td><td class="l ic">${team(p.toTeamId, false)}</td></tr>`).join('')}</tbody></table></div>
    ${admin ? `<p><button class="btn danger small" data-dr="deltrade" data-id="${esc(t.id)}">Delete this trade</button></p>` : ''}`;
}

async function refresh() {
  C.data = await C.ctx.fresh(`/seasons/${C.season.id}/draft`);
  const m = location.hash.match(/\/trade\/([^/]+)/);
  if (m) drawTrade(decodeURIComponent(m[1]));
  else draw();
}

async function act(fn, done) {
  try {
    await fn();
    await refresh();
    if (done) toast(done);
  } catch (e) {
    toast(e.message, true);
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-dr]');
  if (!C || !b || !C.ctx.app.contains(b)) return;
  const sid = encodeURIComponent(C.season.id);
  if (b.dataset.dr === 'detect') {
    act(async () => {
      const r = await call('POST', `/seasons/${sid}/draft/detect-trades`, {});
      toast(r.created ? `Found ${r.created} pick trade${r.created === 1 ? '' : 's'}` : 'No new pick swaps found in rounds 1 to 6');
    });
  } else if (b.dataset.dr === 'addtrade') {
    const opts = C.data.order.map((o) => `<option value="${C.ctx.esc(o.teamId)}">${C.ctx.esc(teamName(o.teamId))}</option>`).join('');
    C.ctx.app.querySelector('[data-dr-form]').innerHTML = `<div class="bar" style="margin-top:8px">
      <select class="field" data-dr-a style="width:auto">${opts}</select> gives picks # <input class="field" data-dr-ap style="width:90px" placeholder="22, 30">
      <select class="field" data-dr-b style="width:auto">${opts}</select> gives picks # <input class="field" data-dr-bp style="width:90px" placeholder="27, 35">
      <input class="field" data-dr-tnote placeholder="Note (optional)" style="width:160px"><button class="btn primary small" data-dr="savetrade">Save trade</button></div>`;
    C.ctx.app.querySelector('[data-dr-b]').selectedIndex = 1;
  } else if (b.dataset.dr === 'savetrade') {
    const q = (s) => C.ctx.app.querySelector(s);
    const nums = (v) => v.split(/[ ,]+/).filter(Boolean).map(Number);
    const a = q('[data-dr-a]').value;
    const bb = q('[data-dr-b]').value;
    const picks = [...nums(q('[data-dr-ap]').value).map((overall) => ({ overall, fromTeamId: a, toTeamId: bb })), ...nums(q('[data-dr-bp]').value).map((overall) => ({ overall, fromTeamId: bb, toTeamId: a }))];
    act(() => call('POST', `/seasons/${sid}/draft/trades`, { picks, note: q('[data-dr-tnote]').value }), 'Trade saved');
  } else if (b.dataset.dr === 'deltrade') {
    if (!confirm('Delete this pick trade?')) return;
    act(async () => {
      await call('DELETE', `/seasons/${sid}/draft/trades/${encodeURIComponent(b.dataset.id)}`);
      location.hash = `#/draft/${C.season.id}`;
    }, 'Trade deleted');
  }
});

document.addEventListener('change', (e) => {
  if (!C || !C.admin) return;
  const el = e.target;
  const sid = encodeURIComponent(C.season.id);
  if (el.dataset?.drKeeper) act(() => call('PATCH', `/seasons/${sid}/draft/picks/${el.dataset.drKeeper}`, { keeper: el.checked }), 'Saved');
  else if (el.dataset?.drNote !== undefined && el.matches('[data-dr-note]')) act(() => call('PATCH', `/seasons/${sid}/draft/picks/${el.dataset.drNote}`, { note: el.value }), 'Saved');
});
