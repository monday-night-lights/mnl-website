// Commissioner page for Daily fantasy and Pick'Em (#/admin/fantasy): on or off, fees, prize split and payouts.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (dollars) => `$${Number(dollars).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2, maximumFractionDigits: 2 })}`;
const night = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const GAMES = [['daily', 'Daily fantasy'], ['pickem', "Pick'Em"]];

let st = null;

export async function pageFantasyAdmin(seasonId) {
  const who = await gate('#/admin/fantasy', 'manage fantasy');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = '<div class="sk"><h1>Fantasy</h1><div class="note">Only admins can open this page.</div></div>';
    return;
  }
  const seasons = (await call('GET', '/admin/seasons')).seasons.filter((s) => s.type === 'FALL').sort((a, b) => b.year - a.year);
  if (!seasons.length) {
    app.innerHTML = '<div class="sk"><h1>Fantasy</h1><p class="muted">Create a Fall season first.</p></div>';
    return;
  }
  const id = seasons.some((s) => s.id === seasonId) ? seasonId : seasons[0].id;
  st = { seasons, id, data: await call('GET', `/admin/fantasy/${encodeURIComponent(id)}`) };
  draw();
}

function settings(game, g) {
  const daily = game === 'daily';
  const input = (name, label, value, extra = '') => `<label>${label}<input name="${name}" type="number" min="0" step="1" value="${esc(value)}" ${extra}></label>`;
  const p = g.prizes;
  return `<form class="pf card fz-form" data-fz-settings="${game}">
    <label class="fz-on"><input type="checkbox" name="enabled"${g.enabled ? ' checked' : ''}> <span>Running this season</span></label>
    ${input('entryFee', 'Entry fee ($)', g.entryFee)}
    ${daily ? input('weeklyPrize', 'Weekly prize ($, each game night)', g.weeklyPrize) : ''}
    <fieldset class="fz-split"><legend>Season prize split (%)</legend>${input('s0', '1st', g.split[0])}${input('s1', '2nd', g.split[1])}${input('s2', '3rd', g.split[2])}</fieldset>
    ${daily ? `<label>How to pay (shown to players)<input name="paymentNote" maxlength="300" value="${esc(g.paymentNote || '')}" placeholder="Venmo @name"></label>` : ''}
    <p class="muted">${g.entrants} signed up, ${money(p.pool)} pool.${daily ? ` ${money(p.weeklyPrize)} a night for ${p.nights} nights.` : ''} Season: ${p.season.map(money).join(' / ')}.</p>
    <div class="quick-act"><button class="btn small primary" type="submit">Save</button></div></form>`;
}

function payouts(game, g) {
  const rows = g.payouts.map((p) => {
    const what = p.slot === 'season' ? `Season ${['', '1st', '2nd', '3rd'][p.place] || 'prize'}` : `Week of ${night(p.slot)}`;
    const data = `data-game="${game}" data-slot="${esc(p.slot)}" data-player="${esc(p.playerId)}"`;
    const act = p.how
      ? `<span class="tag good">${p.how === 'credit' ? 'Credited' : 'Paid'}</span> <button type="button" class="pend-link" data-fz-pay="undo" ${data}>Undo</button>`
      : `<button type="button" class="btn small" data-fz-pay="manual" ${data}>Mark paid</button> <button type="button" class="btn small primary" data-fz-pay="credit" ${data} data-name="${esc(p.displayName)}" data-amount="${p.amountCents / 100}">Credit balance</button>`;
    return `<div class="fz-pay"><div><b>${esc(p.displayName)}</b> <span class="muted">${what}</span></div><b>${money(p.amountCents / 100)}</b><div class="fz-act">${act}</div></div>`;
  }).join('');
  const waiting = g.over ? '' : '<div class="fz-pay muted">Season prizes can be paid once every game is final.</div>';
  return `<h3>Payouts</h3><div class="card">${rows}${waiting || (rows ? '' : '<div class="fz-pay muted">Nothing to pay out.</div>')}</div>`;
}

function draw() {
  app.innerHTML = `<div class="sk" style="max-width:760px"><h1>Fantasy</h1>
    <div class="bar"><select class="field" data-fz-season aria-label="Season" style="width:auto">${st.seasons.map((s) => `<option value="${esc(s.id)}"${s.id === st.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
    ${GAMES.map(([game, title]) => `<h2>${title}</h2>${settings(game, st.data[game])}${payouts(game, st.data[game])}`).join('')}</div>`;
}

const url = (tail) => `/admin/fantasy/${encodeURIComponent(st.id)}/${tail}`;

document.addEventListener('change', (e) => {
  if (st && e.target.matches('[data-fz-season]')) location.hash = `#/admin/fantasy/${e.target.value}`;
});

document.addEventListener('submit', async (e) => {
  if (!st || !e.target.matches('[data-fz-settings]')) return;
  e.preventDefault();
  const game = e.target.dataset.fzSettings;
  const f = new FormData(e.target);
  const body = { game, enabled: f.has('enabled'), entryFee: Number(f.get('entryFee')), split: [0, 1, 2].map((i) => Number(f.get(`s${i}`))) };
  if (game === 'daily') Object.assign(body, { weeklyPrize: Number(f.get('weeklyPrize')), paymentNote: f.get('paymentNote') });
  try {
    st.data = await call('POST', url('settings'), body);
    toast('Saved');
    draw();
  } catch (err) {
    toast(err.message, true);
  }
});

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-fz-pay]');
  if (!st || !b || !app.contains(b)) return;
  const { fzPay: how, game, slot, player: playerId, name, amount } = b.dataset;
  if (how === 'credit' && !confirm(`Credit ${money(Number(amount))} to ${name}'s balance?`)) return;
  if (how === 'undo' && !confirm('Mark this prize as not paid? A balance credit is taken back.')) return;
  b.disabled = true;
  try {
    st.data = await call('POST', url('payouts'), { game, slot, playerId, how });
    draw();
  } catch (err) {
    b.disabled = false;
    toast(err.message, true);
  }
});
