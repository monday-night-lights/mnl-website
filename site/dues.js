// League dues. Players see only their own ledger (#/dues); the commissioner manages everyone (#/admin/dues).
import { call } from './api-auth.js';
import { gate, toast } from './account.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (cents) => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const todayISO = () => new Date().toLocaleDateString('en-CA');

function status(cents) {
  if (cents > 0) return `<span class="tag bad">Owes ${money(cents)}</span>`;
  if (cents < 0) return `<span class="tag good">Credit ${money(-cents)}</span>`;
  return '<span class="tag good">Paid up</span>';
}

function ledgerTable(entries, removable = '') {
  if (!entries.length) return '<p class="muted">Nothing here yet.</p>';
  return `<div class="card"><table><thead><tr><th class="l">Date</th><th class="l">What</th><th>Amount</th></tr></thead><tbody>${entries.map((e) => `<tr>
    <td class="l">${day(e.date)}</td>
    <td class="l">${esc(e.label)}${e.method ? ` <span class="muted">${esc(e.method)}</span>` : ''}${e.note ? `<br><small class="muted">${esc(e.note)}</small>` : ''}${removable ? `<div class="row-act"><button class="btn small" data-d-move="${esc(e.id)}">Move / split</button> <button class="btn small" data-d-del="${esc(e.id)}" data-d-player="${esc(removable)}">Remove</button></div>` : ''}</td>
    <td>${e.kind === 'PAYMENT' ? `<span class="good">-${money(e.amountCents)}</span>` : money(e.amountCents)}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

// --- the player's own page -------------------------------------------------

export async function pageDues() {
  const who = await gate('#/dues', 'see your dues');
  if (!who) return;
  const d = await call('GET', '/me/dues');
  app.innerHTML = `<div class="sk" style="max-width:760px"><h1>My dues</h1>
    <p>${status(d.balanceCents)}</p>
    ${d.balanceCents > 0 ? '<p class="muted">Talk to the commissioner about how to pay. Payments show up here once they are recorded.</p>' : ''}
    <p class="muted">Only you and the commissioner can see this page.</p>
    <h2>History</h2>${ledgerTable(d.entries)}</div>`;
}

/** The alert shown when someone opens the site with a balance. Quietly does nothing for anyone it does not apply to. */
export async function duesAlert() {
  document.getElementById('dues-alert')?.remove();
  if (sessionStorage.getItem('mnl.duesAlertOff')) return;
  let d;
  try {
    d = await call('GET', '/me/dues');
  } catch {
    return;
  }
  if (!(d.balanceCents > 0)) return;
  const el = document.createElement('div');
  el.id = 'dues-alert';
  el.className = 'dues-alert';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>You have <b>${money(d.balanceCents)}</b> in league dues to pay.</span> <a href="#/dues">See details</a> <button type="button" aria-label="Dismiss" data-dues-x>&times;</button>`;
  el.querySelector('[data-dues-x]').addEventListener('click', () => {
    sessionStorage.setItem('mnl.duesAlertOff', '1');
    el.remove();
  });
  app.before(el);
}

// --- commissioner ----------------------------------------------------------

let st = null;

export async function pageDuesAdmin(playerId) {
  const who = await gate('#/admin/dues', 'manage dues');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = '<div class="sk"><h1>Dues</h1><div class="note">Only admins can open this page.</div></div>';
    return;
  }
  const [{ players }, all, inbox] = await Promise.all([call('GET', '/admin/players'), call('GET', '/admin/dues'), call('GET', '/admin/dues/pending')]);
  const history = playerId === 'payments';
  if (history) playerId = undefined;
  const { seasons } = await call('GET', '/seasons');
  seasons.sort((a, b) => b.year - a.year || (a.type === 'FALL' ? -1 : 1));
  st = { seasons, players, rows: all.players, owed: all.owedCents, pending: inbox.pending, notices: inbox.notices, q: '', mode: history ? 'history' : playerId ? 'player' : 'list', playerId, detail: null, preview: null };
  if (history) Object.assign(st, { paid: (await call('GET', '/admin/dues/payments')).payments, only: false, shown: PAGE, editing: null });
  if (playerId) st.detail = await call('GET', `/admin/dues/${encodeURIComponent(playerId)}`);
  draw();
}

const nameOf = (id) => st.players.find((p) => p.id === id)?.displayName || id;
// Who to charge: tick people one by one, or pick a season to tick everyone on its rosters.
const playerPicker = () => `<label>Everyone in a season<select name="seasonId" data-d-season><option value="">No, I'll pick people</option>${st.seasons.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></label>
    <div class="pick"><div class="pick-head"><span class="pend-label">Players (<span data-d-count>0</span> picked)</span><button type="button" class="pend-link" data-d-none>Clear</button></div>
      <input type="search" data-d-find placeholder="Find a player" aria-label="Find a player" autocomplete="off">
      <div class="pick-list">${st.players.filter((p) => !p.hidden).sort((a, b) => a.displayName.localeCompare(b.displayName)).map((p) => `<label class="pick-row"><input type="checkbox" name="players" value="${esc(p.id)}"> <span>${esc(p.displayName)}</span></label>`).join('')}</div></div>`;

const countPicked = (form) => (form.querySelector('[data-d-count]').textContent = form.querySelectorAll('[name=players]:checked').length);

/** Tick a season's rostered players (subs are not on a roster) and bring them to the top of the list. */
async function pickSeason(select) {
  const form = select.closest('form');
  const season = st.seasons.find((s) => s.id === select.value);
  let on = new Set();
  if (season) {
    try {
      on = new Set((await call('GET', `/seasons/${encodeURIComponent(season.id)}/rosters`)).rosters.map((r) => r.playerId));
    } catch (err) {
      return toast(err.message, true);
    }
    if (select.value !== season.id) return; // another season was picked while this one loaded
    const label = form.querySelector('[name=label]');
    if (!label.value || label.dataset.auto === label.value) label.value = label.dataset.auto = `${season.name} dues`;
    if (!on.size) toast('No rosters for that season yet', true);
  }
  const rows = [...form.querySelectorAll('.pick-row')];
  for (const row of rows) row.querySelector('input').checked = on.has(row.querySelector('input').value);
  rows.sort((a, b) => b.querySelector('input').checked - a.querySelector('input').checked || a.textContent.localeCompare(b.textContent));
  form.querySelector('.pick-list').append(...rows);
  countPicked(form);
}

function draw() {
  if (st.mode === 'player') return drawPlayer();
  if (st.mode === 'history') return drawHistory();
  const needle = st.q.trim().toLowerCase();
  const rows = st.rows.filter((r) => !needle || r.displayName.toLowerCase().includes(needle));
  app.innerHTML = `<div class="sk" style="max-width:760px"><h1>Dues</h1>
    <p class="muted">Players can see only their own balance. Total owed across the league: <b>${money(st.owed)}</b>.</p>
    ${quickAdd()}
    ${pendingBlock()}
    <div class="bar"><input type="search" data-d-q placeholder="Search by name" value="${esc(st.q)}" autocomplete="off">
      <button class="btn" data-d-mode="import">Import balances</button> <a class="btn" href="#/admin/dues/payments">Payment history</a></div>
    <div class="card"><table><tbody>${rows.map(playerRow).join('') || '<tr><td class="l muted">No one has dues recorded yet.</td></tr>'}</tbody></table></div>
    ${st.mode === 'import' ? importForm() : ''}</div>`;
}

const options = (sel, blank = 'Who?') => `<option value="">${blank}</option>${st.players.filter((p) => !p.hidden || p.id === sel).sort((a, b) => a.displayName.localeCompare(b.displayName)).map((p) => `<option value="${esc(p.id)}"${p.id === sel ? ' selected' : ''}>${esc(p.displayName)}</option>`).join('')}`;
const dollars = (cents) => (cents / 100).toFixed(cents % 100 ? 2 : 0);

// "Who is this for": one line per player, with amounts that must add up to the total.
function partLine(playerId, cents) {
  return `<div class="part"><select aria-label="Player">${options(playerId)}</select><input inputmode="decimal" aria-label="Amount" value="${cents ? dollars(cents) : ''}" placeholder="$"><button type="button" class="btn small" data-d-unpart aria-label="Remove this person">&times;</button></div>`;
}
const partsBlock = (total, lines) => `<div class="parts" data-total="${total}"><span class="pend-label">Paid for</span>${lines}<button type="button" class="pend-link" data-d-part>+ Split with someone</button></div>`;
const readParts = (box) => [...box.querySelectorAll('.part')].map((r) => ({ playerId: r.querySelector('select').value, amount: r.querySelector('input').value }));
const METHODS = ['Venmo', 'PayPal', 'Cash'];
const methodSelect = (sel) => `<label class="pend-how"><span class="pend-label">Paid by</span><select data-d-method>${[...new Set([...METHODS, ...(sel ? [sel] : [])])].map((m) => `<option${m === sel ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label>`;

function moveForm() {
  const e = st.detail.entries.find((x) => x.id === st.moving);
  if (!e) return '';
  return `<h2>Move or split ${money(e.amountCents)}</h2><p class="muted">${esc(e.label)}, ${day(e.date)}. Change the player to move it, or add people to split it.</p>
    <div class="card"><div class="pend" data-d-moving="${esc(e.id)}">${partsBlock(e.amountCents, partLine(st.playerId, e.amountCents))}
    <div class="pend-act">${e.kind === 'PAYMENT' ? methodSelect(e.method || 'Cash') : ''}<span class="pend-go"><button class="btn small" data-d-movecancel>Cancel</button><button class="btn small primary" data-d-movesave>Save</button></span></div></div></div>`;
}

function pendingBlock() {
  const names = (ids) => ids.map((id) => nameOf(id)).join(' and ');
  return `${(st.notices || []).map((n) => `<div class="note"><b>${esc(n.subject)}</b><br>${esc(n.text).replace(/\n/g, '<br>')}<br><button class="btn small" data-d-notice="${esc(n.id)}">Done</button></div>`).join('')}
    ${st.pending?.length ? `<h2>Payments to review (${st.pending.length})</h2><p class="muted">Found in Venmo and PayPal emails. Nothing counts until you approve it.</p>
    <div class="card">${st.pending.map((x) => `<div class="pend" data-d-item>
      <div><div class="pend-top"><span><span class="pend-amt">${money(x.amountCents)}</span>from <b>${esc(x.payerName)}</b></span><small class="muted">${x.provider === 'VENMO' ? 'Venmo' : 'PayPal'} \u00b7 ${day(x.date)}</small></div>
        ${x.note ? `<p class="pend-note">\u201c${esc(x.note)}\u201d</p>` : ''}</div>
      ${partsBlock(x.amountCents, partLine(x.suggestedPlayerId, x.amountCents))}
      ${x.lastSplit ? `<div><button type="button" class="pend-link" data-d-same="${esc(x.lastSplit.join(','))}">Split like last time: ${esc(names(x.lastSplit))}</button></div>` : ''}
      <div class="pend-act">${methodSelect(x.provider === 'VENMO' ? 'Venmo' : 'PayPal')}<span class="pend-go"><button class="btn small" data-d-dismiss="${esc(x.id)}">Dismiss</button><button class="btn small primary" data-d-approve="${esc(x.id)}">Approve</button></span></div></div>`).join('')}</div>` : ''}`;
}

// Short forms that open from a button: two at the top of the page, and two small ones on each player's row.
// st.add is null, or which form is open: { kind, row } where row is a player id, or '' for the top of the page.
const quickBtn = (kind, row, label, extra = '') => {
  const on = st.add?.kind === kind && st.add.row === row;
  return `<button type="button" class="btn small ${kind === 'CHARGE' ? 'q-due' : 'q-pay'}${on ? ' primary' : ''}" data-d-quick="${kind}" data-d-row="${esc(row)}" aria-expanded="${on}"${extra}>+ ${label}</button>`;
};

function quickAdd(fixed) {
  const open = st.add && !st.add.row ? addForm(st.add.kind, fixed ? st.playerId : '') : '';
  return `<div class="quick">${quickBtn('PAYMENT', '', 'Record a payment')} ${quickBtn('CHARGE', '', 'Add a due')}</div>${open}`;
}

function playerRow(r) {
  const open = st.add?.row === r.playerId ? `<tr class="quick-row"><td colspan="3">${addForm(st.add.kind, r.playerId)}</td></tr>` : '';
  const name = esc(r.displayName);
  return `<tr><td class="l who"><a href="#/admin/dues/${esc(r.playerId)}">${name}</a></td><td>${status(r.balanceCents)}</td>
    <td class="row-add">${quickBtn('CHARGE', r.playerId, 'Due', ` title="Add a due" aria-label="Add a due for ${name}"`)} ${quickBtn('PAYMENT', r.playerId, 'Paid', ` title="Record a payment" aria-label="Record a payment from ${name}"`)}</td></tr>${open}`;
}

/** Open or close a form in place. Redrawing the page here would make it flash instead of sliding. */
async function toggleForm(button) {
  const { dQuick: kind, dRow: row } = button.dataset;
  if (st.sliding) return;
  st.sliding = true;
  const same = st.add?.kind === kind && st.add.row === row;
  const tr = row ? button.closest('tr') : null;
  const old = app.querySelector('[data-d-add]');
  if (old) {
    await slide(old, false);
    (old.closest('tr.quick-row') || old).remove();
  }
  st.add = same ? null : { kind, row };
  for (const x of app.querySelectorAll('[data-d-quick][aria-expanded]')) {
    const on = st.add?.kind === x.dataset.dQuick && st.add.row === x.dataset.dRow;
    x.classList.toggle('primary', on);
    x.setAttribute('aria-expanded', on);
  }
  if (st.add) {
    if (row) tr.insertAdjacentHTML('afterend', `<tr class="quick-row"><td colspan="3">${addForm(kind, row)}</td></tr>`);
    else app.querySelector('.quick').insertAdjacentHTML('afterend', addForm(kind, st.mode === 'player' ? st.playerId : ''));
    const form = app.querySelector('[data-d-add]');
    slide(form, true);
    form.querySelector('[data-d-first], [data-d-season]')?.focus({ preventScroll: true });
  }
  st.sliding = false;
}

/** The form for one kind of entry. With a player it is just for them; without, it asks who. */
function addForm(kind, playerId) {
  const pay = kind === 'PAYMENT';
  const who = playerId ? '' : pay ? `<label>Who paid<select name="players" required data-d-first>${options('')}</select></label>` : playerPicker();
  const row = st.add.row;
  return `<form class="pf card quick-form" data-d-add${playerId ? ` data-d-for="${esc(playerId)}"` : ''}><input type="hidden" name="kind" value="${kind}">
    ${who}
    <label>Amount ($)<input name="amount" inputmode="decimal" required placeholder="150"${playerId ? ' data-d-first' : ''}></label>
    ${pay ? `<label>Paid by<select name="method">${METHODS.map((m) => `<option>${m}</option>`).join('')}<option>Check</option></select></label>` : '<label>What for<input name="label" maxlength="80" required placeholder="Spring 2027 dues"></label>'}
    <label>Date<input type="date" name="date" value="${todayISO()}"></label>
    <label>Note (optional)<input name="note" maxlength="300"></label>
    <div class="quick-act"><button type="button" class="btn small" data-d-quick="${kind}" data-d-row="${esc(row)}">Cancel</button><button class="btn small primary" type="submit">Save</button></div></form>`;
}

/** Slide a form open or shut. Skipped for people who ask their device for less motion. */
async function slide(form, open) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const shut = { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px' };
  const full = { height: `${form.offsetHeight}px`, opacity: 1 };
  form.style.overflow = 'hidden';
  form.style.alignContent = 'start';
  const run = form.animate(open ? [shut, full] : [full, shut], { duration: 280, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: open ? 'none' : 'forwards' });
  await run.finished.catch(() => {});
  if (open) form.style.overflow = '';
}

function importForm() {
  const p = st.preview;
  return `<h2>Import balances</h2><p class="muted">Paste either one player per line as <code>name, amount owed</code>, or the full history copied from the matching sheet's Ledger tab (columns Player id to Note). Names are matched to players by name, nickname or alias. Each becomes a charge, so running it twice does not double up.</p>
    <form class="pf" data-d-import><label>Balances<textarea name="text" rows="8" placeholder="Name, 310">${esc(p?.text || '')}</textarea></label>
    <label>Label<input name="label" value="${esc(p?.label || 'Balance carried over')}" maxlength="80"></label>
    <label>Date<input type="date" name="date" value="${todayISO()}"></label>
    <p><button class="btn" type="submit" data-d-preview>Preview</button>${(p?.ledger ? p.ledger.ok > 0 && !p.ledger.problemCount : p?.rows.some((r) => r.status === 'OK')) ? ' <button class="btn primary" type="submit" data-d-commit>Import the matched lines</button>' : ''}</p></form>
    ${p?.ledger ? ledgerPreview(p.ledger) : ''}${p && !p.ledger ? `<div class="card"><table><tbody>${p.rows.map((r) => `<tr><td class="l">${esc(r.name)}</td><td>${r.status === 'OK' ? `${esc(r.displayName)} ${money(r.amountCents)}` : `<span class="tag bad">${{ NO_MATCH: 'No player found', AMBIGUOUS: 'More than one match', BAD_LINE: 'Skipped' }[r.status]}</span>`}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}

function ledgerPreview(l) {
  return `<div class="card imp"><table><tbody>
    <tr><td class="l">Entries ready</td><td>${l.ok} for ${l.players} players</td></tr>
    <tr><td class="l">Charges</td><td>${money(l.chargeCents)}</td></tr><tr><td class="l">Payments</td><td>${money(l.paymentCents)}</td></tr>
    <tr><td class="l">Owed after import</td><td>${money(l.chargeCents - l.paymentCents)}</td></tr>
    ${l.problems.map((x) => `<tr><td class="l">${esc(x.line)}</td><td><span class="tag bad">${esc(x.reason)}</span></td></tr>`).join('')}
    ${l.problemCount > l.problems.length ? `<tr><td class="l muted" colspan="2">and ${l.problemCount - l.problems.length} more with problems</td></tr>` : ''}</tbody></table></div>`;
}

const PAGE = 40;

function historyRows() {
  const needle = st.q.trim().toLowerCase();
  return st.paid.filter((p) => (!st.only || p.status !== 'RECORDED') && (!needle || [p.payerName, p.method, p.note, ...p.parts.map((x) => x.displayName)].some((v) => v?.toLowerCase().includes(needle))));
}

function paidItem(p) {
  const who = p.parts.map((x) => `<a href="#/admin/dues/${esc(x.playerId)}">${esc(x.displayName)}</a>${p.parts.length > 1 ? ` ${money(x.amountCents)}` : ''}`).join(', ');
  const tag = p.status === 'RECORDED' ? '' : `<span class="tag bad">${p.status === 'DISMISSED' ? 'Dismissed' : 'Removed'}</span>`;
  const part = p.parts.reduce((t, x) => t + x.amountCents, 0);
  const lines = p.parts.length > 1 && part === p.amountCents ? p.parts.map((x) => partLine(x.playerId, x.amountCents)).join('') : partLine(p.parts[0]?.playerId, p.amountCents);
  return `<div class="pend" data-d-item>
    <div><div class="pend-top"><span><span class="pend-amt">${money(p.amountCents)}</span>${p.payerName ? `from <b>${esc(p.payerName)}</b>` : ''}</span><small class="muted">${p.method ? `${esc(p.method)} \u00b7 ` : ''}${day(p.date)}</small></div>
      ${p.note ? `<p class="pend-note">\u201c${esc(p.note)}\u201d</p>` : ''}</div>
    ${st.editing === p.id
      ? `${partsBlock(p.amountCents, lines)}<div class="pend-act">${methodSelect(p.method || 'Cash')}<span class="pend-go"><button class="btn small" data-d-editcancel>Cancel</button><button class="btn small primary" data-d-editsave="${esc(p.id)}">Save</button></span></div>`
      : `<div class="pend-act"><span>${tag || `<span class="pend-label">For</span> ${who}`}</span><span class="pend-go"><button class="btn small" data-d-edit="${esc(p.id)}">${p.status === 'RECORDED' ? 'Change' : 'Restore'}</button></span></div>`}</div>`;
}

function drawHistory() {
  const rows = historyRows();
  app.innerHTML = `<div class="sk" style="max-width:760px"><h1>Payment history</h1>
    <p><a href="#/admin/dues">&larr; All dues</a></p>
    <div class="bar"><input type="search" data-d-q placeholder="Search by name or note" value="${esc(st.q)}" autocomplete="off">
      <button class="btn" data-d-only aria-pressed="${st.only}">${st.only ? 'Show all' : 'Dismissed only'}</button></div>
    <div class="card">${rows.slice(0, st.shown).map(paidItem).join('') || '<div class="pend muted">No payments found.</div>'}</div>
    ${rows.length > st.shown ? `<p><button class="btn" data-d-older>Show older (${rows.length - st.shown} more)</button></p>` : ''}</div>`;
}

function drawPlayer() {
  const d = st.detail;
  app.innerHTML = `<div class="sk" style="max-width:760px"><h1>${esc(d.player.displayName)}</h1>
    <p><a href="#/admin/dues">&larr; All dues</a> ${status(d.balanceCents)}</p>
    ${quickAdd(true)}${ledgerTable(d.entries, d.player.id)}${moveForm()}</div>`;
}

async function refresh() {
  const all = await call('GET', '/admin/dues');
  st.rows = all.players;
  st.owed = all.owedCents;
  if (st.mode === 'history') st.paid = (await call('GET', '/admin/dues/payments')).payments;
  if (st.mode === 'player') st.detail = await call('GET', `/admin/dues/${encodeURIComponent(st.playerId)}`);
}

document.addEventListener('submit', async (e) => {
  if (!st || !(e.target.matches('[data-d-add]') || e.target.matches('[data-d-import]'))) return;
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    if (e.target.matches('[data-d-add]')) {
      const playerIds = e.target.dataset.dFor ? [e.target.dataset.dFor] : f.getAll('players');
      if (!playerIds.length) return toast('Pick at least one player', true);
      const charging = f.get('kind') === 'CHARGE';
      if (playerIds.length > 1 && !confirm(`${charging ? 'Charge' : 'Record a payment of'} $${f.get('amount')} ${charging ? 'to each of' : 'for each of'} ${playerIds.length} players?`)) return;
      const r = await call('POST', '/admin/dues', { kind: f.get('kind'), playerIds, amount: f.get('amount'), label: f.get('label'), method: f.get('method'), date: f.get('date'), note: f.get('note'), seasonId: f.get('seasonId') || undefined });
      toast(`Saved for ${r.added} ${r.added === 1 ? 'player' : 'players'}${r.skipped ? `. ${r.skipped} already had it` : ''}`);
      st.add = null;
    } else {
      const commit = e.submitter?.hasAttribute('data-d-commit');
      const body = { text: f.get('text'), label: f.get('label'), date: f.get('date') };
      const r = await call('POST', '/admin/dues/import', { ...body, commit });
      if (commit) {
        if (!r.committed) throw new Error('Some lines have problems. Fix them in the sheet and paste again.');
        toast(`Imported ${r.written} entries`);
        st.preview = null;
        st.mode = 'list';
      } else st.preview = { ...body, rows: r.rows, ledger: r.ledger };
    }
    await refresh();
    draw();
  } catch (err) {
    toast(err.message, true);
  }
});

document.addEventListener('click', async (e) => {
  if (!st || !app.querySelector('.sk')) return;
  const b = e.target.closest('button');
  const d = b?.dataset;
  if (!d) return;
  if (d.dPart !== undefined) {
    const box = b.closest('.parts');
    const total = Number(box.dataset.total);
    const lines = box.querySelectorAll('.part');
    let left = total - [...lines].reduce((t, r) => t + Math.round(Number(r.querySelector('input').value || 0) * 100), 0);
    // The second person starts with half; after that the new line gets whatever is not yet covered.
    if (lines.length === 1 && left === 0) {
      left = Math.floor(total / 2);
      lines[0].querySelector('input').value = dollars(total - left);
    }
    b.insertAdjacentHTML('beforebegin', partLine('', Math.max(0, left)));
  } else if (d.dUnpart !== undefined) {
    const box = b.closest('.parts');
    if (box.querySelectorAll('.part').length > 1) b.closest('.part').remove();
    const rest = box.querySelectorAll('.part');
    if (rest.length === 1) rest[0].querySelector('input').value = dollars(Number(box.dataset.total));
  } else if (d.dSame) {
    // Start from an even split; the amounts can be edited before approving.
    const ids = d.dSame.split(',');
    const box = b.closest('[data-d-item]').querySelector('.parts');
    const total = Number(box.dataset.total);
    const each = Math.floor(total / ids.length);
    box.querySelectorAll('.part').forEach((r) => r.remove());
    box.querySelector('[data-d-part]').insertAdjacentHTML('beforebegin', ids.map((id, i) => partLine(id, i ? each : total - each * (ids.length - 1))).join(''));
  } else if (d.dEdit) {
    st.editing = d.dEdit;
    draw();
  } else if (d.dEditcancel !== undefined) {
    st.editing = null;
    draw();
  } else if (d.dOlder !== undefined) {
    st.shown += PAGE;
    draw();
  } else if (d.dOnly !== undefined) {
    st.only = !st.only;
    st.shown = PAGE;
    draw();
  } else if (d.dEditsave) {
    const box = b.closest('[data-d-item]');
    const parts = readParts(box);
    if (parts.some((x) => !x.playerId)) return toast('Pick who it is for first', true);
    try {
      await call('POST', `/admin/dues/payments/${encodeURIComponent(d.dEditsave)}`, { parts, method: box.querySelector('[data-d-method]').value });
      st.editing = null;
      toast('Saved');
      await refresh();
      draw();
    } catch (err) {
      toast(err.message, true);
    }
  } else if (d.dMove) {
    st.moving = d.dMove;
    draw();
    app.querySelector('[data-d-moving]')?.scrollIntoView({ block: 'center' });
  } else if (d.dMovecancel !== undefined) {
    st.moving = null;
    draw();
  } else if (d.dMovesave !== undefined) {
    const box = b.closest('[data-d-moving]');
    try {
      await call('POST', `/admin/dues/${encodeURIComponent(st.playerId)}/${encodeURIComponent(box.dataset.dMoving)}/split`, { parts: readParts(box), method: box.querySelector('[data-d-method]')?.value });
      st.moving = null;
      toast('Saved');
      await refresh();
      draw();
    } catch (err) {
      toast(err.message, true);
    }
  } else if (d.dNone !== undefined) {
    const form = b.closest('form');
    for (const box of form.querySelectorAll('[name=players]')) box.checked = false;
    form.querySelector('[data-d-season]').value = '';
    countPicked(form);
  } else if (d.dQuick) {
    await toggleForm(b);
  } else if (d.dMode) {
    st.mode = d.dMode;
    draw();
  } else if (d.dApprove || d.dDismiss || d.dNotice) {
    try {
      if (d.dApprove) {
        const box = b.closest('[data-d-item]');
        const parts = readParts(box);
        if (parts.some((x) => !x.playerId)) return toast('Pick who it is for first', true);
        await call('POST', `/admin/dues/pending/${encodeURIComponent(d.dApprove)}/approve`, { parts, method: box.querySelector('[data-d-method]').value });
        toast('Payment recorded');
      } else if (d.dDismiss) await call('POST', `/admin/dues/pending/${encodeURIComponent(d.dDismiss)}/dismiss`, {});
      else await call('DELETE', `/admin/dues/notices/${encodeURIComponent(d.dNotice)}`);
      const inbox = await call('GET', '/admin/dues/pending');
      st.pending = inbox.pending;
      st.notices = inbox.notices;
      await refresh();
      draw();
    } catch (err) {
      toast(err.message, true);
    }
  } else if (d.dDel) {
    if (!confirm('Remove this entry?')) return;
    try {
      await call('DELETE', `/admin/dues/${encodeURIComponent(d.dPlayer)}/${encodeURIComponent(d.dDel)}`);
      await refresh();
      draw();
    } catch (err) {
      toast(err.message, true);
    }
  }
});

document.addEventListener('change', (e) => {
  if (!st) return;
  if (e.target.matches('[data-d-season]')) pickSeason(e.target);
  else if (e.target.matches('.pick-row input')) countPicked(e.target.closest('form'));
});

document.addEventListener('input', (e) => {
  if (st && e.target.matches('[data-d-find]')) {
    const needle = e.target.value.trim().toLowerCase();
    for (const row of e.target.closest('form').querySelectorAll('.pick-row')) row.hidden = !row.textContent.toLowerCase().includes(needle);
  }
  if (st && e.target.matches('[data-d-q]')) {
    st.q = e.target.value;
    const pos = e.target.selectionStart;
    draw();
    const el = app.querySelector('[data-d-q]');
    el.focus();
    el.setSelectionRange(pos, pos);
  }
});
