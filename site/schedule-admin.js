// Commissioner's schedule builder: lay out a season's weeks, balance the time slots, publish the games.
// All the scheduling logic lives in schedule-core.js; this file is the screen.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';
import { TBD, addExtra, addExtraGame, addSkip, createPlan, defaultSlots, findExtra, flipHome, gamesPerNight, moveExtra, placeholders, removeExtra, removeExtraGame, removeSkip, removeWeek, removedWeeks, restoreWeek, sequence, summarize, swapRounds, swapSlots, teamSchedule, toGames } from './schedule-core.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SHELL = (inner) => `<div class="sk sb" style="max-width:1100px">${inner}</div>`;
const HOLD_MS = 350; // touch: press and hold this long before something is picked up, so scrolling past never grabs it

let B = null; // { id, info, plan, names, short, selTeam, pub, saveTimer, status }

export async function pageScheduleBuilder(id) {
  const who = await gate(`#/admin/seasons/${id}/schedule`, 'build the schedule');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = SHELL('<h1>Schedule</h1><div class="note">Only admins can open this page.</div>');
    return;
  }
  const info = await call('GET', `/seasons/${encodeURIComponent(id)}/schedule`);
  clearTimeout(B?.saveTimer);
  B = { id, info, plan: info.draft?.plan ?? null, selTeam: info.teams[0]?.id, pub: 0, status: '' };
  B.names = Object.fromEntries(info.teams.map((t) => [t.id, t.name]));
  B.short = shortNames(info.teams);
  draw();
}

const name = (t) => B.names[t] ?? t;
const back = () => `<p><a href="#/admin/seasons/${esc(B.id)}">&larr; Season setup</a></p>`;

/** Initials when they are unique across the teams, otherwise the first three letters. */
function shortNames(teams) {
  const initials = teams.map((t) => t.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase());
  const unique = new Set(initials).size === teams.length;
  return Object.fromEntries(teams.map((t, i) => [t.id, unique ? initials[i] : t.name.slice(0, 3)]));
}

const clock = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}`;
};
const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const slotLabel = (s) => `${clock(s.time)}${s.rink ? ` · ${esc(s.rink)}` : ''}`;

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

function draw() {
  const { info } = B;
  if (info.teams.length < 2) {
    app.innerHTML = SHELL(`${back()}<h1>Schedule &middot; ${esc(info.season.name)}</h1><div class="note">Add at least two teams to the season first.</div>`);
    return;
  }
  if (!B.plan) return drawStart();
  const { plan } = B;
  const nights = sequence(plan);
  const sum = summarize(plan, B.names);
  const slotCols = plan.slots.length;

  const weeks = nights.map((it) => {
    if (it.extra) return extraCard(it);
    if (it.off) return `<div class="sb-off"><span>${dayLabel(it.date)} &middot; Week off</span><button type="button" data-off="${it.k}" title="Remove this week off" aria-label="Remove this week off">&times;</button></div>`;
    const g = it.games;
    return `<button type="button" class="sb-plus" data-plus="${it.k}" title="Add a week off here" aria-label="Add a week off before week ${it.week}"><span>+</span></button>
      <div class="sb-week" data-wk="${it.k}"><div class="sb-wt"><span class="sb-grip">&#8942;&#8942;</span>Week ${it.week} &middot; ${dayLabel(it.date)}<button type="button" class="sb-x" data-rmweek="${it.k}" title="Take this week out" aria-label="Take week ${it.week} out">&times;</button><small>Rotation ${it.c + 1} &middot; round ${it.p + 1}${it.bye.length ? ` &middot; <span class="sb-bye">Bye: ${esc(it.bye.map(name).join(', '))}</span>` : ''}</small></div>
      <table class="sb-mt"><tr><th class="sb-rowh"></th>${g.map((x, i) => `<th data-h="${i}" data-k="${it.k}" class="sb-s${i % 4}">${slotLabel(plan.slots[i])} &#8942;&#8942;</th>`).join('')}</tr>
      <tr><th class="sb-rowh">Home</th>${g.map((x, i) => `<td class="sb-home" data-c="home" data-i="${i}" data-k="${it.k}">${esc(name(x.home))}</td>`).join('')}</tr>
      <tr><th class="sb-rowh">Away</th>${g.map((x, i) => `<td data-c="away" data-i="${i}" data-k="${it.k}">${esc(name(x.away))}</td>`).join('')}</tr></table></div>`;
  }).join('');

  app.innerHTML = SHELL(`${back()}<h1>Schedule &middot; ${esc(info.season.name)}</h1>
    <p class="muted">${info.teams.length} teams, ${slotCols} game${slotCols === 1 ? '' : 's'} a night, ${plan.rotations} rotations of ${plan.order.length} rounds. Drag to rearrange; the boxes show how it balances. Warnings are only advice and never stop you saving or publishing.</p>
    <div class="card" style="padding:12px;margin-bottom:12px"><div class="sb-slots">
      <label>First game night<input class="field" type="date" data-sb-start value="${esc(plan.startDate)}"></label>
      ${plan.slots.map((s, i) => `<div class="sb-slot"><label>Game ${i + 1} time<input class="field" type="time" data-sb-time="${i}" value="${esc(s.time)}" style="width:7.5em"></label><label>Rink<input class="field" data-sb-rink="${i}" value="${esc(s.rink ?? '')}" style="width:6.5em"></label></div>`).join('')}
      <button class="btn small" data-sb="restart">Start over</button></div>
      <span class="muted" data-sb-status>${esc(B.status)}</span></div>
    <div class="sb-banner ${sum.balanced ? 'ok' : 'warn'}">${sum.balanced ? 'Balanced: every pair meets evenly, time slots are even, home/away is 50/50' : `${sum.issues.length} thing${sum.issues.length === 1 ? '' : 's'} to look at (advice only)`}</div>
    <div class="sb-layout"><div>${weeks}${addBar()}${removedBox()}</div><div class="sb-sum">${summaryBoxes(sum)}</div></div>
    <div class="sb-box sb-publish" data-sb-publish>${publishHtml(sum)}</div>
    <p class="muted" style="font-size:12px"><b>Drag a time header</b> onto another header to swap those two games, in that week only. <b>Drag a team</b> onto the other team in its column to flip home/away. <b>Drag a week title</b> onto another week to swap their round: every rotation moves together so the opponents stay in the same order. <b>Tap the + line</b> between weeks to add a week off. <b>&times;</b> on a week takes it out (the rounds after it keep their order, so you can stop short of a full rotation; it is listed under the weeks to put back). <b>+ Playoff week</b> and <b>+ Special event week</b> add named weeks whose games can be TBD, any team, or (events) no opponent; drag one onto a week to move it before that week. On a phone, press and hold briefly before dragging.</p>`);
  wire();
}

function drawStart() {
  const { info } = B;
  const n = info.teams.length;
  const perRotation = n - 1;
  const rotations = Math.max(1, Math.round((info.season.gamesPerTeam || perRotation) / perRotation));
  const slots = defaultSlots(gamesPerNight(n));
  app.innerHTML = SHELL(`${back()}<h1>Schedule &middot; ${esc(info.season.name)}</h1>
    ${info.published.scheduled || info.published.played ? `<div class="note">${info.published.scheduled} regular-season game${info.published.scheduled === 1 ? ' is' : 's are'} already scheduled${info.published.played ? ` and ${info.published.played} started or played; those are never changed` : '. Publishing replaces them'}.</div>` : ''}
    <p class="muted">${n} teams play each other once per rotation (${perRotation} games each${n % 2 ? ', one bye a week' : ''}). Set the first game night, how many times through, and the time slots; this builds an empty-of-opinions skeleton you then rearrange. You choose the order, nothing is slotted for you.</p>
    <div class="card" style="padding:12px"><div class="sb-slots">
      <label>First game night<input class="field" type="date" data-sb-new-start value="${esc(info.season.startDate ?? '')}"></label>
      <label>Rotations<input class="field" type="number" min="1" max="12" data-sb-new-rot value="${rotations}" style="width:5em"></label>
      ${slots.map((s, i) => `<div class="sb-slot"><label>Game ${i + 1} time<input class="field" type="time" data-sb-new-time="${i}" value="${s.time}" style="width:7.5em"></label><label>Rink<input class="field" data-sb-new-rink="${i}" value="${esc(s.rink)}" style="width:6.5em"></label></div>`).join('')}</div>
      <button class="btn primary" data-sb="create">Create skeleton</button></div>`);
  app.querySelector('[data-sb=create]').onclick = () => {
    const start = app.querySelector('[data-sb-new-start]').value;
    const rot = Number(app.querySelector('[data-sb-new-rot]').value);
    if (!start) return toast('Pick the first game night', true);
    if (!Number.isInteger(rot) || rot < 1 || rot > 12) return toast('Rotations must be 1 to 12', true);
    const sl = slots.map((_, i) => ({ time: app.querySelector(`[data-sb-new-time="${i}"]`).value || '21:00', rink: app.querySelector(`[data-sb-new-rink="${i}"]`).value.trim() }));
    B.plan = createPlan({ teamIds: info.teams.map((t) => t.id), rotations: rot, startDate: start, slots: sl });
    changed();
  };
}

const teamOptions = (sel, event) => `${event ? `<option value="" ${sel === '' ? 'selected' : ''}>No opponent</option>` : ''}<option value="${TBD}" ${sel === TBD ? 'selected' : ''}>TBD</option>${B.plan.teamIds.map((t) => `<option value="${esc(t)}" ${sel === t ? 'selected' : ''}>${esc(name(t))}</option>`).join('')}`;

/** A playoff week or special event week: named, with games whose teams can be TBD, any team, or (events) nobody. */
function extraCard(it) {
  const ev = it.kind === 'EVENT';
  return `<div class="sb-week sb-extra" data-ex="${esc(it.id)}"><div class="sb-wt" data-extitle><span class="sb-grip">&#8942;&#8942;</span>${ev ? 'Event' : 'Playoffs'} &middot; ${dayLabel(it.date)}<button type="button" class="sb-x" data-exdel="${esc(it.id)}" title="Remove this week" aria-label="Remove ${esc(it.name)}">&times;</button></div>
      <label class="muted" style="display:grid;gap:2px;font-size:12px;margin-bottom:6px">Name<input class="field" data-exname="${esc(it.id)}" value="${esc(it.name)}" maxlength="40"></label>
      ${it.games.map((g, i) => `<div class="sb-exg"><div class="sb-exrow"><input class="field" placeholder="Game name (optional)" data-exlabel="${esc(it.id)}:${i}" value="${esc(g.label)}" maxlength="30">${it.games.length > 1 ? `<button type="button" class="sb-x" data-exrm="${esc(it.id)}:${i}" title="Remove this game" aria-label="Remove game ${i + 1}">&times;</button>` : ''}</div>
        <div class="sb-exrow"><select class="field" data-exteam="${esc(it.id)}:${i}:home" aria-label="Home">${teamOptions(g.home, ev)}</select><span class="muted">v</span><select class="field" data-exteam="${esc(it.id)}:${i}:away" aria-label="Away">${teamOptions(g.away, ev)}</select></div>
        <div class="sb-exrow"><input class="field" type="time" data-extime="${esc(it.id)}:${i}" value="${esc(g.time ?? '')}" style="width:7.5em"><input class="field" data-exrink="${esc(it.id)}:${i}" value="${esc(g.rink ?? '')}" placeholder="Rink" style="width:7em"></div></div>`).join('')}
      <div class="bar" style="margin:6px 0 0"><button type="button" class="btn small" data-exadd="${esc(it.id)}">Add a game</button></div></div>`;
}

const addBar = () => `<div class="sb-addbar" data-end><button type="button" class="btn small" data-addextra="PLAYOFF">+ Playoff week</button><button type="button" class="btn small" data-addextra="EVENT">+ Special event week</button></div>`;

function removedBox() {
  const list = removedWeeks(B.plan);
  if (!list.length) return '';
  return `<div class="sb-box" style="margin-top:12px"><h2>Weeks taken out</h2>${list.map((r) => `<div class="bar" style="margin:4px 0;justify-content:space-between"><span>Rotation ${r.rotation}, round ${r.round}: ${esc(r.games.map((g) => `${name(g.home)} v ${name(g.away)}`).join(', '))}</span><button type="button" class="btn small" data-restore="${r.k}">Put back</button></div>`).join('')}</div>`;
}

function summaryBoxes(sum) {
  const { plan } = B;
  const ids = plan.teamIds;
  const cls = (v, ok, warn) => (v <= ok ? 'sb-ok' : v <= warn ? 'sb-warnc' : 'sb-bad');
  const slack = (total, parts) => (total % parts ? 1 : 0);

  const pairs = `<table class="sb-t"><tr><th></th>${ids.map((t) => `<th title="${esc(name(t))}">${esc(B.short[t])}</th>`).join('')}<th>Bye</th></tr>${ids.map((a) => `<tr><td>${esc(name(a))}</td>${ids.map((b) => `<td class="${a === b ? '' : sum.pairsEven ? 'sb-ok' : 'sb-bad'}">${a === b ? '&ndash;' : sum.pairs[a][b]}</td>`).join('')}<td>${sum.byes[a]}</td></tr>`).join('')}</table>
    <div class="sb-leg ${sum.pairsEven ? 'sb-ok' : 'sb-bad'}">${sum.pairsEven ? 'Every pair meets the same number of times.' : 'Pairings are uneven.'}</div>`;

  const slots = `<table class="sb-t"><tr><th>Team</th>${plan.slots.map((s) => `<th>${clock(s.time)}</th>`).join('')}<th>Run</th></tr>${ids.map((t) => {
    const total = sum.slotCounts[t].reduce((x, y) => x + y, 0);
    const c = cls(sum.slotSpread[t], slack(total, plan.slots.length), slack(total, plan.slots.length) + 1);
    return `<tr><td>${esc(name(t))}</td>${sum.slotCounts[t].map((v) => `<td class="${c}">${v}</td>`).join('')}<td class="${cls(sum.runs[t], 2, 3)}">${sum.runs[t]}</td></tr>`;
  }).join('')}</table><div class="sb-leg">Fair share is an equal split of the slots. Run is the longest streak of the same slot.</div>`;

  const strips = ids.map((t) => `<div style="display:flex;gap:8px;align-items:center;margin:4px 0"><span style="width:90px;font-size:12px;flex:none">${esc(name(t))}</span><div class="sb-strip">${sum.strips[t].map((v) => `<span class="sb-dot ${typeof v === 'number' ? `s${v % 4}` : v}"></span>`).join('')}</div></div>`).join('')
    + `<div class="sb-leg">${plan.slots.map((s, i) => `<i class="sb-dot s${i % 4}"></i>${clock(s.time)}`).join('')}<i class="sb-dot bye"></i>bye<i class="sb-dot off"></i>week off</div>`;

  const ha = `<table class="sb-t"><tr><th>Team</th><th>Home</th><th>Away</th><th></th></tr>${ids.map((t) => {
    const h = sum.ha[t];
    const c = cls(sum.haOff[t], slack(h.home + h.away, 2), slack(h.home + h.away, 2) + 2);
    return `<tr><td>${esc(name(t))}</td><td>${h.home}</td><td>${h.away}</td><td class="${c}">${sum.haOff[t] === 0 ? '50/50' : `off by ${sum.haOff[t]}`}</td></tr>`;
  }).join('')}</table>`;

  const sel = B.selTeam;
  const rows = teamSchedule(plan, sel);
  let last = 0;
  const teamRows = rows.map((r) => {
    if (r.off) return `<tr><td colspan="5" class="sb-warnc">${dayLabel(r.date)} &middot; Week off</td></tr>`;
    if (r.extra) return `<tr><td colspan="2">${dayLabel(r.date)}</td><td colspan="3" style="text-align:left">${esc(r.name)}${r.label ? ` &middot; ${esc(r.label)}` : ''} &middot; ${r.home ? 'Home' : 'Away'} &middot; ${esc(r.opponent === TBD ? 'TBD' : r.opponent ? name(r.opponent) : 'no opponent')}</td></tr>`;
    let head = '';
    if (r.rotation !== last) {
      last = r.rotation;
      head = `<tr><th colspan="5" style="text-align:left;color:var(--accent);padding-top:10px">Rotation ${r.rotation}</th></tr>`;
    }
    if (r.bye) return `${head}<tr><td>${r.week}</td><td>${dayLabel(r.date)}</td><td colspan="3" class="sb-warnc">Bye</td></tr>`;
    return `${head}<tr><td>${r.week}</td><td>${dayLabel(r.date)}</td><td>${esc(name(r.opponent))}</td><td>${r.home ? 'Home' : 'Away'}</td><td class="sb-s${r.slot % 4}">${clock(r.time)}</td></tr>`;
  }).join('');
  const team = `<select class="field" data-sb-team style="width:100%;margin-bottom:8px" aria-label="Team">${plan.teamIds.map((t) => `<option value="${esc(t)}" ${t === sel ? 'selected' : ''}>${esc(name(t))}</option>`).join('')}</select>
    <table class="sb-t"><tr><th>Wk</th><th>Date</th><th>Opponent</th><th>H/A</th><th>Slot</th></tr>${teamRows}</table>`;

  return [['Who plays whom', pairs], ['Slot balance', slots], ['Slots through the season', strips], ['Home / away', ha], ['Team schedule', team]]
    .map(([h, body]) => `<div class="sb-box"><h2>${h}</h2>${body}</div>`).join('');
}

function publishHtml(sum) {
  const n = sum.issues.length;
  const { published } = B.info;
  const note = published.played ? `<span class="muted">${published.played} game${published.played === 1 ? ' has' : 's have'} started or been played and will never be changed. ${published.scheduled} not started yet: publishing replaces those.</span>`
    : published.scheduled ? `<span class="muted">${published.scheduled} games are on the schedule now. Publishing replaces them.</span>`
    : '<span class="muted">Nothing is on the public schedule yet.</span>';
  const pend = placeholders(B.plan).length;
  const pendNote = pend ? `<span class="muted">${pend} playoff or event game${pend === 1 ? ' has' : 's have'} no matchup yet. ${pend === 1 ? 'It shows' : 'They show'} on the public schedule with the name, date and time. Fill in the teams and publish again once they are set.</span>` : '';
  if (B.pub === 2) return `<span class="sb-ok">Published. ${B.published} games are on the schedule now.</span>`;
  if (n && B.pub === 1) return `<span class="sb-warnc">${n} warning${n === 1 ? '' : 's'} still showing. Publish anyway?</span><div class="bar" style="margin:0"><button class="btn small" data-sb="publish-go">Publish anyway</button><button class="btn small" data-sb="publish-cancel">Keep editing</button></div>`;
  return `${note}${pendNote}<span class="muted" style="font-size:12px">Warnings never block editing or publishing.</span><button class="btn primary" data-sb="${n ? 'publish-ask' : 'publish-go'}" >Publish schedule</button>`;
}

// ---------------------------------------------------------------------------
// Changes and saving
// ---------------------------------------------------------------------------

/** Redraw and save the draft a moment after the last edit. */
function changed() {
  B.pub = 0;
  // Redraw after the current event: a field that is losing focus must not be replaced from inside its own blur.
  setTimeout(() => {
    draw();
    setStatus(B.status);
  }, 0);
  B.status = 'Saving…';
  clearTimeout(B.saveTimer);
  B.saveTimer = setTimeout(async () => {
    try {
      await call('POST', `/seasons/${encodeURIComponent(B.id)}/schedule/draft`, { plan: B.plan });
      setStatus('Draft saved');
    } catch (e) {
      setStatus('Not saved');
      toast(e.message, true);
    }
  }, 700);
}

function setStatus(s) {
  B.status = s;
  const el = app.querySelector('[data-sb-status]');
  if (el) el.textContent = s;
}

function wire() {
  const $ = (sel) => app.querySelectorAll(sel);
  const by = {};
  for (const w of sequence(B.plan)) if (!w.off && !w.extra) by[w.k] = w;
  $('[data-plus]').forEach((b) => (b.onclick = () => { addSkip(B.plan, Number(b.dataset.plus)); changed(); }));
  $('[data-off]').forEach((b) => (b.onclick = () => { removeSkip(B.plan, Number(b.dataset.off)); changed(); }));
  $('[data-sb-start]').forEach((el) => (el.onchange = () => { if (el.value) { B.plan.startDate = el.value; changed(); } }));
  $('[data-sb-time]').forEach((el) => (el.onchange = () => { if (el.value) { B.plan.slots[Number(el.dataset.sbTime)].time = el.value; changed(); } }));
  $('[data-sb-rink]').forEach((el) => (el.onchange = () => { B.plan.slots[Number(el.dataset.sbRink)].rink = el.value.trim(); changed(); }));
  $('[data-sb-team]').forEach((el) => (el.onchange = () => { B.selTeam = el.value; draw(); }));
  $('[data-rmweek]').forEach((b) => {
    b.onpointerdown = (e) => e.stopPropagation(); // a tap here is not the start of a drag
    b.onclick = () => { removeWeek(B.plan, Number(b.dataset.rmweek)); changed(); };
  });
  $('[data-restore]').forEach((b) => (b.onclick = () => { restoreWeek(B.plan, Number(b.dataset.restore)); changed(); }));
  $('[data-addextra]').forEach((b) => (b.onclick = () => { addExtra(B.plan, { kind: b.dataset.addextra }); changed(); }));
  const ex = (v) => { const [id, i, side] = v.split(':'); return { x: findExtra(B.plan, id), i: Number(i), side }; };
  $('[data-exdel]').forEach((b) => {
    b.onpointerdown = (e) => e.stopPropagation();
    b.onclick = () => { removeExtra(B.plan, b.dataset.exdel); changed(); };
  });
  $('[data-exname]').forEach((el) => (el.onchange = () => { findExtra(B.plan, el.dataset.exname).name = el.value.trim() || 'Playoffs'; changed(); }));
  $('[data-exlabel]').forEach((el) => (el.onchange = () => { const { x, i } = ex(el.dataset.exlabel); x.games[i].label = el.value.trim(); changed(); }));
  $('[data-exteam]').forEach((el) => (el.onchange = () => { const { x, i, side } = ex(el.dataset.exteam); x.games[i][side] = el.value; changed(); }));
  $('[data-extime]').forEach((el) => (el.onchange = () => { const { x, i } = ex(el.dataset.extime); if (el.value) x.games[i].time = el.value; else delete x.games[i].time; changed(); }));
  $('[data-exrink]').forEach((el) => (el.onchange = () => { const { x, i } = ex(el.dataset.exrink); if (el.value.trim()) x.games[i].rink = el.value.trim(); else delete x.games[i].rink; changed(); }));
  $('[data-exadd]').forEach((b) => (b.onclick = () => { addExtraGame(B.plan, b.dataset.exadd); changed(); }));
  $('[data-exrm]').forEach((b) => {
    b.onpointerdown = (e) => e.stopPropagation();
    b.onclick = () => { const { x, i } = ex(b.dataset.exrm); removeExtraGame(B.plan, x.id, i); changed(); };
  });
  $('[data-extitle]').forEach((h) => (h.onpointerdown = (e) => drag(e, by, { kind: 'extra', id: h.parentNode.dataset.ex }, h.textContent.replace(/[⋮×]/g, '').trim(), h.parentNode)));
  $('[data-sb=restart]').forEach((b) => (b.onclick = () => {
    if (!confirm('Start over? This clears the layout you have built. Published games stay until you publish again.')) return;
    B.plan = null;
    draw();
  }));
  $('[data-sb^=publish]').forEach((b) => (b.onclick = () => publish(b.dataset.sb)));

  $('.sb-wt:not([data-extitle])').forEach((h) => (h.onpointerdown = (e) => drag(e, by, { kind: 'week', k: Number(h.parentNode.dataset.wk) }, h.textContent.replace(/[⋮]/g, '').split('Rotation')[0].trim(), h.parentNode)));
  $('th[data-h]').forEach((h) => (h.onpointerdown = (e) => drag(e, by, { kind: 'game', k: Number(h.dataset.k), i: Number(h.dataset.h) }, `Swap ${clock(B.plan.slots[Number(h.dataset.h)].time)} game`, h)));
  $('td[data-c]').forEach((c) => (c.onpointerdown = (e) => drag(e, by, { kind: 'team', k: Number(c.dataset.k), i: Number(c.dataset.i), side: c.dataset.c }, c.textContent, c)));
}

async function publish(action) {
  if (action === 'publish-ask') B.pub = 1;
  else if (action === 'publish-cancel') B.pub = 0;
  else {
    try {
      clearTimeout(B.saveTimer);
      const r = await call('POST', `/seasons/${encodeURIComponent(B.id)}/schedule/publish`, { plan: B.plan, games: toGames(B.plan), slots: placeholders(B.plan) });
      B.pub = 2;
      B.published = r.created;
      B.info.published = { scheduled: r.created, played: 0 };
    } catch (e) {
      toast(e.message, true);
      B.pub = 0;
    }
  }
  const box = app.querySelector('[data-sb-publish]');
  if (box) {
    box.innerHTML = publishHtml(summarize(B.plan, B.names));
    box.querySelectorAll('[data-sb^=publish]').forEach((b) => (b.onclick = () => publish(b.dataset.sb)));
  }
}

// ---------------------------------------------------------------------------
// Drag and drop (pointer events, so it works with a mouse and with touch)
// ---------------------------------------------------------------------------

function targetOf(src, x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  if (src.kind === 'extra') {
    // Drop on a regular week to put the extra before it, or on the buttons at the bottom to put it last.
    const w = el.closest('.sb-week[data-wk]');
    if (w) return { el: w, at: Number(w.dataset.wk) };
    const end = el.closest('[data-end]');
    return end ? { el: end, at: B.plan.rotations * B.plan.order.length } : null;
  }
  if (src.kind === 'week') {
    const w = el.closest('.sb-week[data-wk]');
    return w && Number(w.dataset.wk) !== src.k ? { el: w, k: Number(w.dataset.wk) } : null;
  }
  if (src.kind === 'game') {
    const h = el.closest('th[data-h]');
    return h && Number(h.dataset.k) === src.k && Number(h.dataset.h) !== src.i ? { el: h, i: Number(h.dataset.h) } : null;
  }
  const c = el.closest('td[data-c]');
  return c && Number(c.dataset.k) === src.k && Number(c.dataset.i) === src.i && c.dataset.c !== src.side ? { el: c } : null;
}

function drag(e, by, src, label, srcEl) {
  if (e.pointerType === 'mouse') {
    if (e.button !== 0) return;
    e.preventDefault();
    return startDrag(e, by, src, label, srcEl);
  }
  // Touch or pen: only pick up after a short press without moving.
  let x = e.clientX;
  let y = e.clientY;
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', cancel);
    window.removeEventListener('pointercancel', cancel);
  };
  const cancel = () => stop();
  const move = (ev) => {
    if (Math.abs(ev.clientX - e.clientX) > 8 || Math.abs(ev.clientY - e.clientY) > 8) stop();
    else { x = ev.clientX; y = ev.clientY; }
  };
  const timer = setTimeout(() => {
    stop();
    if (navigator.vibrate) navigator.vibrate(20);
    startDrag({ clientX: x, clientY: y }, by, src, label, srcEl);
  }, HOLD_MS);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', cancel);
  window.addEventListener('pointercancel', cancel);
}

function startDrag(e, by, src, label, srcEl) {
  const lock = (ev) => ev.preventDefault(); // stop the page scrolling while something is held
  document.addEventListener('touchmove', lock, { passive: false });
  const ghost = document.createElement('div');
  ghost.className = 'sb-ghost';
  ghost.textContent = label;
  document.body.appendChild(ghost);
  srcEl.classList.add('sb-dragging');
  let target = null;
  let pos = { clientX: e.clientX, clientY: e.clientY };
  const aim = () => {
    ghost.style.left = `${pos.clientX + 10}px`;
    ghost.style.top = `${pos.clientY + 10}px`;
    target?.el.classList.remove('sb-over');
    target = targetOf(src, pos.clientX, pos.clientY);
    target?.el.classList.add('sb-over');
  };
  const move = (ev) => {
    pos = ev;
    aim();
  };
  // Scroll the page while the pointer is held near the top or bottom edge, so a drag can reach a far-away week.
  let frame = requestAnimationFrame(function scroll() {
    const edge = 90;
    const h = window.innerHeight;
    if (pos.clientY < edge) window.scrollBy(0, -Math.ceil((edge - pos.clientY) / 6));
    else if (pos.clientY > h - edge) window.scrollBy(0, Math.ceil((pos.clientY - (h - edge)) / 6));
    aim();
    frame = requestAnimationFrame(scroll);
  });
  aim();
  const up = (ev) => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    document.removeEventListener('touchmove', lock);
    ghost.remove();
    if (target && ev.type === 'pointerup') {
      const a = by[src.k];
      if (src.kind === 'extra') moveExtra(B.plan, src.id, target.at);
      else if (src.kind === 'week') {
        const b = by[target.k];
        if (a.p !== b.p) swapRounds(B.plan, a.p, b.p);
      } else if (src.kind === 'game') swapSlots(B.plan, a.c, a.r, src.i, target.i);
      else flipHome(B.plan, a.c, a.r, src.i);
      return changed();
    }
    srcEl.classList.remove('sb-dragging');
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}
