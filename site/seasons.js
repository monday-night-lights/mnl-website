// Commissioner screen: create a season, choose its teams and draft order, pick who is in, and put players on teams.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SHELL = (inner) => `<div class="sk" style="max-width:900px">${inner}</div>`;

let S = null; // { who, id, setup, directory, seasons, teamDraft, filter, q }

export async function pageSeasons(id) {
  const who = await gate(id ? `#/admin/seasons/${id}` : '#/admin/seasons', 'set up seasons');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = SHELL('<h1>Seasons</h1><div class="note">Only admins can open this page.</div>');
    return;
  }
  S = { who, id, filter: 'all', q: '', msg: '' };
  if (!id) await drawList();
  else await load();
}

// ---------------------------------------------------------------------------
// List and create
// ---------------------------------------------------------------------------

async function drawList() {
  const { seasons } = await call('GET', '/admin/seasons');
  S.seasons = seasons;
  const year = new Date().getFullYear() + (new Date().getMonth() > 8 ? 1 : 0);
  app.innerHTML = SHELL(`<h1>Seasons</h1>
    <p class="muted">Start a season here, choose who is in, and run the draft. A new season stays hidden from the public site until you publish it.</p>
    <div class="card"><h3 style="margin:0 0 8px">New season</h3>
      <div class="bar"><select class="field" data-ss-new-type style="width:auto"><option value="FALL">Fall</option><option value="SPRING">Spring</option></select>
        <input class="field" data-ss-new-year type="number" value="${year}" style="width:90px">
        <label class="muted">First game night <input class="field" data-ss-new-start type="date" style="width:auto"></label>
        <button class="btn primary" data-ss="create">Create season</button></div></div>
    <div class="card"><table><tbody>${seasons.map((s) => `<tr>
      <td class="l"><b>${esc(s.name)}</b> ${s.unlisted ? '<span class="tag">Hidden</span>' : ''}</td>
      <td class="ss-warn-cell">${s.warnings?.length ? `<button type="button" class="ss-warn" data-warn="${esc(s.id)}" title="Setup is incomplete" aria-label="Setup is incomplete for ${esc(s.name)}">&#9888;</button>` : ''}</td>
      <td class="table-actions"><a class="btn small" href="#/admin/seasons/${esc(s.id)}">${s.unlisted ? 'Set up' : 'Open'}</a></td></tr>`).join('')}</tbody></table></div>`);
}

// ---------------------------------------------------------------------------
// One season
// ---------------------------------------------------------------------------

async function load() {
  const [setup, dir, all, tr] = await Promise.all([
    call('GET', `/seasons/${encodeURIComponent(S.id)}/setup`),
    fetch((window.MNL && window.MNL.apiUrl) + '/players', { cache: 'no-cache' }).then((r) => r.json()),
    call('GET', '/admin/seasons'),
    call('GET', `/seasons/${encodeURIComponent(S.id)}/player-trades`, undefined, { signedIn: false }),
  ]);
  S.trades = tr.trades;
  S.tradeSel = new Set();
  S.setup = setup;
  S.directory = dir.players;
  S.seasons = all.seasons;
  S.teamDraft = setup.seasonTeams.map((t) => t.teamId);
  S.dues = await call('GET', `/admin/seasons/${encodeURIComponent(S.id)}/dues`);
  draw();
}

const teamName = (id) => S.setup.teams.find((t) => t.id === id)?.name ?? id;

// Two GM pickers per team (players in this season's pool). Saved as soon as one changes.
function gmPickers(teamId) {
  const st = S.setup.seasonTeams.find((x) => x.teamId === teamId);
  if (!st) return '<div class="muted">Save the order first, then pick GMs.</div>';
  const cur = st.gmPlayerIds || [];
  const opts = (sel) => `<option value="">&mdash;</option>${S.setup.entries.map((e) => `<option value="${esc(e.playerId)}" ${e.playerId === sel ? 'selected' : ''}>${esc(e.displayName)}</option>`).join('')}`;
  return `<div class="bar" style="margin:0">${[0, 1].map((i) => `<label class="muted" style="flex:1 1 140px;min-width:0;display:grid;gap:4px">GM ${i + 1}<select class="field" data-ss-gm="${esc(teamId)}" style="width:100%">${opts(cur[i])}</select></label>`).join(' ')}</div>`;
}

function draw() {
  const { season, seasonTeams, entries, teams } = S.setup;
  const skaters = entries.filter((e) => e.position === 'SKATER');
  const goalies = entries.filter((e) => e.position === 'GOALIE');
  const unassigned = entries.filter((e) => !e.teamId).length;
  const needle = S.q.trim().toLowerCase();
  let rows = entries.filter((e) => !needle || e.displayName.toLowerCase().includes(needle));
  if (S.filter === 'none') rows = rows.filter((e) => !e.teamId);
  if (S.filter === 'G') rows = rows.filter((e) => e.position === 'GOALIE');
  const prev = S.seasons.filter((s) => s.id !== season.id);
  const dirty = JSON.stringify(S.teamDraft) !== JSON.stringify(seasonTeams.map((t) => t.teamId));
  const free = teams.filter((t) => !S.teamDraft.includes(t.id));
  const inSeason = new Set(entries.map((e) => e.playerId));
  const known = S.directory.filter((p) => !inSeason.has(p.id));

  app.innerHTML = SHELL(`<p><a href="#/admin/seasons">&larr; All seasons</a></p>
    <h1>${esc(season.name)} ${season.unlisted ? '<span class="tag">Hidden</span>' : '<span class="tag good">Published</span>'}</h1>
    <div class="bar">
      <label class="muted">First game night <input class="field" type="date" data-ss-start value="${esc(season.startDate ?? '')}" style="width:auto"></label>
      <a class="btn small" href="#/admin/seasons/${esc(season.id)}/schedule">Schedule builder</a>
      <button class="btn small" data-ss="${season.unlisted ? 'publish' : 'hide'}">${season.unlisted ? 'Publish to the site' : 'Hide from the site'}</button></div>
    ${season.unlisted ? '<p class="muted">Only admins can see this season until you publish it. Set the first game night before assigning teams; draft assignments start on that date.</p>' : ''}

    <h2>Teams and draft order</h2>
    <p class="muted">Top of the list picks first in round 1. This order also breaks the last standings tie.</p>
    <div class="card"><table><tbody>${S.teamDraft.map((t, i) => `<tr><td class="l"><b>${i + 1}.</b> ${esc(teamName(t))}</td>
      <td class="table-actions"><button class="btn small" data-ss="up" data-i="${i}" ${i ? '' : 'disabled'}>Up</button>
      <button class="btn small" data-ss="down" data-i="${i}" ${i < S.teamDraft.length - 1 ? '' : 'disabled'}>Down</button>
      <button class="btn small danger" data-ss="dropteam" data-i="${i}">Remove</button></td></tr><tr><td class="l" colspan="2">${gmPickers(t)}</td></tr>`).join('') || '<tr><td class="muted">No teams yet.</td></tr>'}</tbody></table></div>
    <div class="bar">${free.length ? `<select class="field" data-ss-addteam style="width:auto"><option value="">Add an existing team&hellip;</option>${free.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select>` : ''}
      <input class="field" data-ss-newteam placeholder="Or a brand new team name" style="width:220px"><button class="btn small" data-ss="newteam">Create team</button>
      <button class="btn primary small" data-ss="saveteams" ${dirty ? '' : 'disabled'}>Save order</button>
      ${seasonTeams.length > 1 ? `<a class="btn small" href="#/admin/seasons/${esc(season.id)}/lottery">Draft lottery</a>` : ''}</div>

    <h2>Players</h2>
    <p class="muted">${skaters.length} skaters, ${goalies.length} goalies${unassigned ? `, ${unassigned} not on a team yet` : ''}.
      Everyone does not have to be in on day one: add and remove people any time.</p>
    <div class="bar">
      ${prev.length ? `<select class="field" data-ss-from style="width:auto">${prev.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>
        <button class="btn" data-ss="import">Import players from this season</button>` : ''}</div>
    <div class="bar"><input class="field" list="ss-known" data-ss-add placeholder="Add a player by name" autocomplete="off" style="width:240px">
      <datalist id="ss-known">${known.map((p) => `<option value="${esc(p.displayName)}">${esc(p.fullName ?? '')}</option>`).join('')}</datalist>
      <select class="field" data-ss-addpos style="width:auto"><option value="SKATER">Skater</option><option value="GOALIE">Goalie</option></select>
      <button class="btn small" data-ss="addplayer">Add</button></div>
    <div class="bar"><input type="search" class="field" data-ss-q placeholder="Search this season's players" value="${esc(S.q)}" style="width:240px" autocomplete="off">
      <span class="seg">${[['all', 'Everyone'], ['none', 'No team yet'], ['G', 'Goalies']].map(([k, l]) => `<button data-ss="filter" data-f="${k}" class="${S.filter === k ? 'on' : ''}">${l}</button>`).join('')}</span></div>
    <div class="card" style="overflow-x:auto"><table><thead><tr><th class="l">Player</th><th>Pos</th><th>Team</th><th>Rd</th><th>Pick</th><th>#</th><th>Salary</th><th></th></tr></thead>
      <tbody>${rows.map((e) => `<tr data-pid="${esc(e.playerId)}">
        <td class="l"><b>${esc(e.displayName)}</b></td>
        <td><select class="field" data-ss-f="position" style="width:auto"><option value="SKATER" ${e.position === 'SKATER' ? 'selected' : ''}>S</option><option value="GOALIE" ${e.position === 'GOALIE' ? 'selected' : ''}>G</option></select></td>
        <td>${e.traded ? esc(teamName(e.teamId)) + ' <span class="muted">(traded)</span>' : `<select class="field" data-ss-f="teamId" style="width:auto"><option value="">&mdash;</option>${seasonTeams.map((t) => `<option value="${esc(t.teamId)}" ${e.teamId === t.teamId ? 'selected' : ''}>${esc(teamName(t.teamId))}</option>`).join('')}</select>`}</td>
        <td><input class="field" data-ss-f="draftRound" value="${esc(e.draftRound ?? '')}" style="width:48px" ${e.teamId ? '' : 'disabled'} title="Round number, or G"></td>
        <td><input class="field" data-ss-f="draftPick" value="${esc(e.draftPick ?? '')}" style="width:52px" ${e.teamId ? '' : 'disabled'} title="Overall pick"></td>
        <td><input class="field" data-ss-f="jersey" value="${esc(e.jersey ?? '')}" style="width:48px" ${e.teamId ? '' : 'disabled'}></td>
        <td><input class="field" data-ss-f="salary" value="${esc(e.salary ?? '')}" style="width:64px" inputmode="decimal" placeholder="&ndash;"></td>
        <td class="table-actions"><button class="btn small danger" data-ss="remove" data-pid="${esc(e.playerId)}">Remove</button></td></tr>`).join('')
        || '<tr><td class="muted" colspan="8">No players yet. Import last season or add people above.</td></tr>'}</tbody></table></div>
    ${duesSection()}
    ${tradeSection()}`);
}

// What this season costs, and charging everyone who is in it.
const usd = (cents) => (cents == null ? '' : (cents / 100).toFixed(cents % 100 ? 2 : 0));
function duesSection() {
  const d = S.dues;
  const field = (name, label, cents) => `<label class="muted">${label} <input class="field" data-ss-fee="${name}" value="${usd(cents)}" inputmode="decimal" placeholder="$" style="width:90px"></label>`;
  const set = d.skaterCents || d.goalieCents;
  return `<h2>Dues</h2>
    <p class="muted">What each player pays for this season. Leave goalies blank if they do not pay.</p>
    <div class="bar">${field('skater', 'Skaters', d.skaterCents)} ${field('goalie', 'Goalies', d.goalieCents)} <button class="btn small" data-ss="savefees">Save fees</button></div>
    <p class="muted">${d.charged} of ${d.players} players have been charged.${set ? '' : ' Save a fee to charge them.'}</p>
    ${d.toCharge ? `<div class="bar"><button class="btn primary" data-ss="chargedues">Charge ${d.toCharge} ${d.toCharge === 1 ? 'player' : 'players'} ($${usd(d.toChargeCents)} total)</button></div>` : ''}`;
}

// In-season player trades: players only, effective from a date.
function tradeSection() {
  const { seasonTeams, entries } = S.setup;
  if (seasonTeams.length < 2) return '';
  S.ta = S.ta && seasonTeams.some((t) => t.teamId === S.ta) ? S.ta : seasonTeams[0].teamId;
  S.tb = S.tb && S.tb !== S.ta && seasonTeams.some((t) => t.teamId === S.tb) ? S.tb : seasonTeams.find((t) => t.teamId !== S.ta).teamId;
  const opts = (cur) => seasonTeams.map((t) => `<option value="${esc(t.teamId)}" ${t.teamId === cur ? 'selected' : ''}>${esc(teamName(t.teamId))}</option>`).join('');
  const roster = (team) => entries.filter((e) => e.teamId === team).map((e) => `<label style="display:block"><input type="checkbox" data-ss-tp="${esc(e.playerId)}" data-team="${esc(team)}" ${S.tradeSel.has(e.playerId) ? 'checked' : ''}> ${esc(e.displayName)}</label>`).join('') || '<span class="muted">No players on this team.</span>';
  const names = Object.fromEntries(S.setup.entries.map((e) => [e.playerId, e.displayName]));
  return `<h2>Trades</h2>
    <p class="muted">Trade players between teams during the season. Stats before the date stay with the old team. Picks are not part of in-season trades.</p>
    <div class="card" style="padding:12px 14px"><div class="bar" style="gap:24px;align-items:flex-start">
      <div><select class="field" data-ss-ta style="width:auto">${opts(S.ta)}</select><div style="margin-top:6px">${roster(S.ta)}</div></div>
      <div><select class="field" data-ss-tb style="width:auto">${opts(S.tb)}</select><div style="margin-top:6px">${roster(S.tb)}</div></div></div>
      <div class="bar"><label class="muted">Effective <input class="field" type="date" data-ss-tdate value="${new Date().toISOString().slice(0, 10)}" style="width:auto"></label>
        <input class="field" data-ss-tnote placeholder="Note (optional)" style="width:200px"><button class="btn primary small" data-ss="trade">Record trade</button></div></div>
    ${S.trades.length ? `<div class="card"><table><tbody>${S.trades.map((t) => `<tr><td class="l"><b>${esc(t.date)}</b> ${t.moves.map((m) => `${esc(m.displayName)} <span class="muted">${esc(teamName(m.fromTeamId))} &rarr; ${esc(teamName(m.toTeamId))}</span>`).join(', ')}${t.note ? ` <span class="muted">&mdash; ${esc(t.note)}</span>` : ''}</td>
      <td class="table-actions"><button class="btn small danger" data-ss="undotrade" data-id="${esc(t.id)}">Undo</button></td></tr>`).join('')}</tbody></table></div>` : ''}`;
}

async function act(fn, done) {
  try {
    await fn();
    if (done) toast(done);
  } catch (e) {
    toast(e.message, true);
  }
}

const sid = () => encodeURIComponent(S.id);

document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ss]');
  if (!S || !b || !app.contains(b)) return;
  const a = b.dataset.ss;
  const q = (sel) => app.querySelector(sel);
  if (a === 'create') {
    act(async () => {
      const type = q('[data-ss-new-type]').value;
      const year = Number(q('[data-ss-new-year]').value);
      const startDate = q('[data-ss-new-start]').value || undefined;
      const { season } = await call('POST', '/seasons', { type, year, startDate });
      location.hash = `#/admin/seasons/${season.id}`;
    });
  } else if (a === 'publish' || a === 'hide') {
    act(async () => {
      await call('PATCH', `/seasons/${sid()}`, { unlisted: a === 'hide' });
      await load();
    }, a === 'publish' ? 'Published' : 'Hidden');
  } else if (a === 'up' || a === 'down') {
    const i = Number(b.dataset.i);
    const j = a === 'up' ? i - 1 : i + 1;
    [S.teamDraft[i], S.teamDraft[j]] = [S.teamDraft[j], S.teamDraft[i]];
    draw();
  } else if (a === 'dropteam') {
    S.teamDraft.splice(Number(b.dataset.i), 1);
    draw();
  } else if (a === 'newteam') {
    const name = q('[data-ss-newteam]').value.trim();
    if (!name) return;
    act(async () => {
      const { team } = await call('POST', '/teams', { name });
      S.setup.teams.push(team);
      S.teamDraft.push(team.id);
      draw();
    });
  } else if (a === 'saveteams') {
    act(async () => {
      await call('POST', `/seasons/${sid()}/teams`, { teams: S.teamDraft });
      await load();
    }, 'Teams and draft order saved');
  } else if (a === 'import') {
    act(async () => {
      const r = await call('POST', `/seasons/${sid()}/entries/import`, { fromSeasonId: q('[data-ss-from]').value });
      await load();
      toast(`Added ${r.added} players${r.skipped ? ` (${r.skipped} were already in)` : ''}`);
    });
  } else if (a === 'savefees') {
    act(async () => {
      S.dues = await call('POST', `/admin/seasons/${sid()}/dues`, { skater: q('[data-ss-fee="skater"]').value, goalie: q('[data-ss-fee="goalie"]').value });
      draw();
    }, 'Fees saved');
  } else if (a === 'chargedues') {
    if (!confirm(`Charge ${S.dues.toCharge} players $${usd(S.dues.toChargeCents)} in total?`)) return;
    b.disabled = true;
    act(async () => {
      const r = await call('POST', `/admin/seasons/${sid()}/dues/charge`, {});
      await load();
      toast(`Charged ${r.added} players`);
    });
  } else if (a === 'addplayer') {
    const name = q('[data-ss-add]').value.trim();
    if (!name) return;
    act(async () => {
      const position = q('[data-ss-addpos]').value;
      let p = S.directory.find((x) => x.displayName.toLowerCase() === name.toLowerCase());
      if (!p) {
        if (!confirm(`"${name}" is not in the league yet. Create a new player named ${name}?`)) return;
        ({ player: p } = await call('POST', '/players', { displayName: name }));
        S.directory.push(p);
      }
      await call('POST', `/seasons/${sid()}/entries`, { playerId: p.id, position });
      await load();
    }, 'Player added');
  } else if (a === 'remove') {
    const row = S.setup.entries.find((x) => x.playerId === b.dataset.pid);
    if (!confirm(`Take ${row?.displayName} out of this season?`)) return;
    act(async () => {
      await call('DELETE', `/seasons/${sid()}/entries/${encodeURIComponent(b.dataset.pid)}`);
      await load();
    }, 'Removed');
  } else if (a === 'trade') {
    const moves = [...S.tradeSel].map((pid) => {
      const e = S.setup.entries.find((x) => x.playerId === pid);
      return { playerId: pid, toTeamId: e.teamId === S.ta ? S.tb : S.ta };
    });
    if (!moves.length) return toast('Tick the players who are being traded', true);
    const date = q('[data-ss-tdate]').value;
    act(async () => {
      await call('POST', `/seasons/${sid()}/player-trades`, { date, note: q('[data-ss-tnote]').value, moves });
      await load();
    }, 'Trade recorded');
  } else if (a === 'undotrade') {
    if (!confirm('Undo this trade? The players go back to their old teams.')) return;
    act(async () => {
      await call('DELETE', `/seasons/${sid()}/player-trades/${encodeURIComponent(b.dataset.id)}`);
      await load();
    }, 'Trade undone');
  } else if (a === 'filter') {
    S.filter = b.dataset.f;
    draw();
  }
});

// Inline edits in the player table save as soon as a field changes.
document.addEventListener('change', (e) => {
  if (!S || !S.setup) return;
  const el = e.target;
  if (el.matches('[data-ss-start]')) {
    act(async () => {
      await call('PATCH', `/seasons/${sid()}`, { startDate: el.value || null });
      await load();
    }, 'Start date saved');
    return;
  }
  if (el.matches('[data-ss-addteam]') && el.value) {
    S.teamDraft.push(el.value);
    draw();
    return;
  }
  if (el.matches('[data-ss-ta]') || el.matches('[data-ss-tb]')) {
    if (el.matches('[data-ss-ta]')) S.ta = el.value;
    else S.tb = el.value;
    S.tradeSel = new Set();
    draw();
    return;
  }
  if (el.matches('[data-ss-gm]')) {
    const team = el.dataset.ssGm;
    const ids = [...app.querySelectorAll(`[data-ss-gm="${team}"]`)].map((x) => x.value).filter(Boolean);
    act(async () => {
      try {
        const { team: saved } = await call('PATCH', `/seasons/${sid()}/teams/${encodeURIComponent(team)}`, { gmPlayerIds: [...new Set(ids)] });
        const i = S.setup.seasonTeams.findIndex((x) => x.teamId === team);
        S.setup.seasonTeams[i] = { ...S.setup.seasonTeams[i], gmPlayerIds: saved.gmPlayerIds };
        toast('GMs saved');
      } catch (err) { draw(); throw err; }
    });
    return;
  }
  if (el.matches('[data-ss-tp]')) {
    if (el.checked) S.tradeSel.add(el.dataset.ssTp);
    else S.tradeSel.delete(el.dataset.ssTp);
    return;
  }
  const f = el.dataset.ssF;
  const pid = el.closest('tr')?.dataset.pid;
  if (!f || !pid) return;
  const raw = el.value.trim();
  const body = {};
  if (f === 'teamId') body.teamId = raw || null;
  else if (f === 'position') body.position = raw;
  else if (f === 'salary') body.salary = raw === '' ? null : Number(raw);
  else if (f === 'draftPick') body.draftPick = raw === '' ? null : Number(raw);
  else if (f === 'draftRound') body.draftRound = raw === '' ? null : raw.toUpperCase();
  else if (f === 'jersey') body.jersey = raw;
  if (f === 'salary' && body.salary !== null && Number.isNaN(body.salary)) return toast('Salary must be a number', true);
  act(async () => {
    let entry;
    try {
      ({ entry } = await call('PATCH', `/seasons/${sid()}/entries/${encodeURIComponent(pid)}`, body));
    } catch (err) {
      draw(); // put the checkbox or field back the way it was
      throw err;
    }
    const i = S.setup.entries.findIndex((x) => x.playerId === pid);
    S.setup.entries[i] = entry;
    draw();
  });
});

document.addEventListener('input', (e) => {
  if (S && S.setup && e.target.matches('[data-ss-q]')) {
    S.q = e.target.value;
    const pos = e.target.selectionStart;
    draw();
    const el = app.querySelector('[data-ss-q]');
    el.focus();
    el.setSelectionRange(pos, pos);
  }
});

// A warning icon on a season row opens a small popout under it listing what is still missing.
const closeWarn = () => document.querySelector('.ss-pop')?.remove();
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-warn]');
  if (!b) {
    if (!e.target.closest('.ss-pop')) closeWarn();
    return;
  }
  const open = document.querySelector('.ss-pop');
  const same = open?.dataset.for === b.dataset.warn;
  closeWarn();
  if (same || !S?.seasons) return;
  const s = S.seasons.find((x) => x.id === b.dataset.warn);
  if (!s) return;
  const pop = document.createElement('div');
  pop.className = 'ss-pop';
  pop.dataset.for = s.id;
  pop.setAttribute('role', 'dialog');
  pop.innerHTML = `<b>${esc(s.name)} still needs</b><ul>${(s.warnings || []).map((w) => `<li>${esc(w)}</li>`).join('')}</ul><a href="#/admin/seasons/${esc(s.id)}">Open season</a>`;
  document.body.append(pop);
  const r = b.getBoundingClientRect();
  const w = pop.offsetWidth;
  pop.style.top = `${r.bottom + window.scrollY + 8}px`;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + window.scrollX + r.width / 2 - w / 2))}px`;
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeWarn(); });
