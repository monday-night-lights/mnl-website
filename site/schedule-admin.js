// Commissioner's schedule builder: lay out a season's weeks, balance the time slots, publish the games.
// All the scheduling logic lives in schedule-core.js; this file is the screen.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';
import { addSkip, createPlan, defaultSlots, flipHome, gamesPerNight, removeSkip, sequence, summarize, swapRounds, swapSlots, teamSchedule, toGames } from './schedule-core.js';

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
    if (it.off) return `<div class="sb-off"><span>${dayLabel(it.date)} &middot; Week off</span><button type="button" data-off="${it.k}" title="Remove this week off" aria-label="Remove this week off">&times;</button></div>`;
    const g = it.games;
    return `<button type="button" class="sb-plus" data-plus="${it.k}" title="Add a week off here" aria-label="Add a week off before week ${it.week}"><span>+</span></button>
      <div class="sb-week" data-wk="${it.k}"><div class="sb-wt"><span class="sb-grip">&#8942;&#8942;</span>Week ${it.week} &middot; ${dayLabel(it.date)}<small>Rotation ${it.c + 1} &middot; round ${it.p + 1}${it.bye.length ? ` &middot; <span class="sb-bye">Bye: ${esc(it.bye.map(name).join(', '))}</span>` : ''}</small></div>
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
    <div class="sb-layout"><div>${weeks}</div><div class="sb-sum">${summaryBoxes(sum)}</div></div>
    <div class="sb-box sb-publish" data-sb-publish>${publishHtml(sum)}</div>
    <p class="muted" style="font-size:12px"><b>Drag a time header</b> onto another header to swap those two games, in that week only. <b>Drag a team</b> onto the other team in its column to flip home/away. <b>Drag a week title</b> onto another week to swap their round: every rotation moves together so the opponents stay in the same order. <b>Tap the + line</b> between weeks to add a week off. On a phone, press and hold briefly before dragging. Playoffs are not part of this builder yet.</p>`);
  wire();
}

function drawStart() {
  const { info } = B;
  const n = info.teams.length;
  const perRotation = n - 1;
  const rotations = Math.max(1, Math.round((info.season.gamesPerTeam || perRotation) / perRotation));
  const slots = defaultSlots(gamesPerNight(n));
  app.innerHTML = SHELL(`${back()}<h1>Schedule &middot; ${esc(info.season.name)}</h1>
    ${info.published.scheduled || info.published.played ? `<div class="note">${info.published.scheduled} regular-season game${info.published.scheduled === 1 ? ' is' : 's are'} already scheduled${info.published.played ? ` and ${info.published.played} started or played, so publishing is locked` : '. Publishing replaces them'}.</div>` : ''}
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
    let head = '';
    if (r.rotation !== last) {
      last = r.rotation;
      head = `<tr><th colspan="5" style="text-align:left;color:var(--accent);padding-top:10px">Rotation ${r.rotation}</th></tr>`;
    }
    if (r.bye) return `${head}<tr><td>${r.week}</td><td>${dayLabel(r.date)}</td><td colspan="3" class="sb-warnc">Bye</td></tr>`;
    return `${head}<tr><td>${r.week}</td><td>${dayLabel(r.date)}</td><td>${esc(name(r.opponent))}</td><td>${r.home ? 'Home' : 'Away'}</td><td class="sb-s${r.slot % 4}">${clock(r.time)}${r.rink ? ` ${esc(r.rink)}` : ''}</td></tr>`;
  }).join('');
  const team = `<select class="field" data-sb-team style="width:100%;margin-bottom:8px" aria-label="Team">${plan.teamIds.map((t) => `<option value="${esc(t)}" ${t === sel ? 'selected' : ''}>${esc(name(t))}</option>`).join('')}</select>
    <table class="sb-t"><tr><th>Wk</th><th>Date</th><th>Opponent</th><th>H/A</th><th>Slot</th></tr>${teamRows}</table>`;

  return [['Who plays whom', pairs], ['Slot balance', slots], ['Slots through the season', strips], ['Home / away', ha], ['Team schedule', team]]
    .map(([h, body]) => `<div class="sb-box"><h2>${h}</h2>${body}</div>`).join('');
}

function publishHtml(sum) {
  const n = sum.issues.length;
  const { published } = B.info;
  const note = published.played ? `<span class="muted">${published.played} games have started or been played, so publishing is locked.</span>`
    : published.scheduled ? `<span class="muted">${published.scheduled} games are on the schedule now. Publishing replaces them.</span>`
    : '<span class="muted">Nothing is on the public schedule yet.</span>';
  if (B.pub === 2) return `<span class="sb-ok">Published ${B.published} games. They are now the season's schedule.</span>`;
  if (n && B.pub === 1) return `<span class="sb-warnc">${n} warning${n === 1 ? '' : 's'} still showing. Publish anyway?</span><div class="bar" style="margin:0"><button class="btn small" data-sb="publish-go">Publish anyway</button><button class="btn small" data-sb="publish-cancel">Keep editing</button></div>`;
  return `${note}<span class="muted" style="font-size:12px">Warnings never block editing or publishing.</span><button class="btn primary" data-sb="${n ? 'publish-ask' : 'publish-go'}" ${published.played ? 'disabled' : ''}>Publish schedule</button>`;
}

// ---------------------------------------------------------------------------
// Changes and saving
// ---------------------------------------------------------------------------

/** Redraw and save the draft a moment after the last edit. */
function changed() {
  B.pub = 0;
  draw();
  setStatus('Saving…');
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
  $('[data-plus]').forEach((b) => (b.onclick = () => { addSkip(B.plan, Number(b.dataset.plus)); changed(); }));
  $('[data-off]').forEach((b) => (b.onclick = () => { removeSkip(B.plan, Number(b.dataset.off)); changed(); }));
  $('[data-sb-start]').forEach((el) => (el.onchange = () => { if (el.value) { B.plan.startDate = el.value; changed(); } }));
  $('[data-sb-time]').forEach((el) => (el.onchange = () => { if (el.value) { B.plan.slots[Number(el.dataset.sbTime)].time = el.value; changed(); } }));
  $('[data-sb-rink]').forEach((el) => (el.onchange = () => { B.plan.slots[Number(el.dataset.sbRink)].rink = el.value.trim(); changed(); }));
  $('[data-sb-team]').forEach((el) => (el.onchange = () => { B.selTeam = el.value; draw(); }));
  $('[data-sb=restart]').forEach((b) => (b.onclick = () => {
    if (!confirm('Start over? This clears the layout you have built. Published games stay until you publish again.')) return;
    B.plan = null;
    draw();
  }));
  $('[data-sb^=publish]').forEach((b) => (b.onclick = () => publish(b.dataset.sb)));

  const by = {};
  for (const w of sequence(B.plan)) if (!w.off) by[w.k] = w;
  $('.sb-wt').forEach((h) => (h.onpointerdown = (e) => drag(e, by, { kind: 'week', k: Number(h.parentNode.dataset.wk) }, h.textContent.replace(/[⋮]/g, '').split('Rotation')[0].trim(), h.parentNode)));
  $('th[data-h]').forEach((h) => (h.onpointerdown = (e) => drag(e, by, { kind: 'game', k: Number(h.dataset.k), i: Number(h.dataset.h) }, `Swap ${clock(B.plan.slots[Number(h.dataset.h)].time)} game`, h)));
  $('td[data-c]').forEach((c) => (c.onpointerdown = (e) => drag(e, by, { kind: 'team', k: Number(c.dataset.k), i: Number(c.dataset.i), side: c.dataset.c }, c.textContent, c)));
}

async function publish(action) {
  if (action === 'publish-ask') B.pub = 1;
  else if (action === 'publish-cancel') B.pub = 0;
  else {
    try {
      clearTimeout(B.saveTimer);
      const r = await call('POST', `/seasons/${encodeURIComponent(B.id)}/schedule/publish`, { plan: B.plan, games: toGames(B.plan) });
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
  if (src.kind === 'week') {
    const w = el.closest('.sb-week');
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
  const move = (ev) => {
    ghost.style.left = `${ev.clientX + 10}px`;
    ghost.style.top = `${ev.clientY + 10}px`;
    target?.el.classList.remove('sb-over');
    target = targetOf(src, ev.clientX, ev.clientY);
    target?.el.classList.add('sb-over');
  };
  move(e);
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    document.removeEventListener('touchmove', lock);
    ghost.remove();
    if (target && ev.type === 'pointerup') {
      const a = by[src.k];
      if (src.kind === 'week') {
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
