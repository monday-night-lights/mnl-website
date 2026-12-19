// Commissioner screen: link each player to the email they sign in with, and grant or revoke admin rights.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = null;

export async function pageAdmin() {
  const who = await gate('#/admin', 'manage players');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = '<div class="sk"><h1>People</h1><div class="note">Only admins can open this page.</div></div>';
    return;
  }
  const { players } = await call('GET', '/admin/players');
  state = { who, players, q: '', filter: 'all', editing: null };
  draw();
}

function draw() {
  const { players, q, filter, who, editing } = state;
  const needle = q.trim().toLowerCase();
  let list = players.filter((p) => !needle || [p.displayName, p.fullName].filter(Boolean).some((n) => n.toLowerCase().includes(needle)));
  if (filter === 'noemail') list = list.filter((p) => !p.hasEmail);
  if (filter === 'admins') list = list.filter((p) => p.isAdmin);
  if (filter === 'hidden') list = list.filter((p) => p.hidden);
  if (filter === 'sub') list = list.filter((p) => p.subOnly);
  const shown = list.slice(0, 60);
  const linked = players.filter((p) => p.hasEmail).length;
  const myId = who.player?.id;
  app.innerHTML = `<div class="sk" style="max-width:760px"><h1>People</h1>
    <p class="muted">Each player's email is their login. Linking one creates the login too, and there is no sign-up, so the player just signs in with an emailed code. Admins can also manage this page.
    ${linked} of ${players.length} players have an email linked. Emails are never shown on the site.</p>
    ${who.player ? '' : '<div class="note">You are signed in as an admin through the site setting, and your own email is not linked to a player yet. Find yourself below and link it.</div>'}
    <div class="bar"><input type="search" data-a-q placeholder="Search by name" value="${esc(state.q)}" autocomplete="off">
      <span class="seg">${[['all', 'Everyone'], ['noemail', 'No email yet'], ['admins', 'Admins'], ['hidden', 'Hidden'], ['sub', 'Subs only']].map(([k, l]) => `<button data-a-filter="${k}" class="${filter === k ? 'on' : ''}">${l}</button>`).join('')}</span></div>
    <div class="card"><table><tbody>${shown.map((p) => `<tr>
      <td class="l"><b>${esc(p.displayName)}</b>${p.fullName && p.fullName !== p.displayName ? ` <span class="muted">${esc(p.fullName)}</span>` : ''}
        ${p.isAdmin ? ' <span class="tag good">Admin</span>' : ''}${p.hidden ? ' <span class="tag">Hidden</span>' : ''}${p.subOnly ? ' <span class="tag">Sub</span>' : ''}${p.hasEmail ? ' <span class="tag">Email linked</span>' : ''}</td>
      <td class="table-actions">${editing === p.id
        ? `<input type="text" class="field" style="width:230px;display:inline-block" data-a-email placeholder="name@example.com" autocomplete="off">
           <button class="btn small primary" data-a-save="${esc(p.id)}">Save</button> <button class="btn small" data-a-cancel>Cancel</button>`
        : `<button class="btn small" data-a-sub="${esc(p.id)}" data-on="${p.subOnly ? '' : '1'}">${p.subOnly ? 'Not a sub' : 'Make sub'}</button>
           <button class="btn small" data-a-hide="${esc(p.id)}" data-on="${p.hidden ? '' : '1'}">${p.hidden ? 'Unhide' : 'Hide'}</button>
           <button class="btn small" data-a-link="${esc(p.id)}">${p.hasEmail ? 'Change email' : 'Link email'}</button>
           ${p.hasEmail && p.id !== myId ? `<button class="btn small danger" data-a-unlink="${esc(p.id)}">Unlink</button>` : ''}
           ${p.hasEmail ? (p.id === myId ? '<span class="muted">(you)</span>' : `<button class="btn small" data-a-admin="${esc(p.id)}" data-on="${p.isAdmin ? '' : '1'}">${p.isAdmin ? 'Remove admin' : 'Make admin'}</button>`) : ''}`}</td></tr>`).join('')}
      ${shown.length ? '' : '<tr><td class="muted">No one matches.</td><td></td></tr>'}</tbody></table></div>
    ${list.length > shown.length ? `<p class="muted">Showing ${shown.length} of ${list.length}. Search to narrow it down.</p>` : ''}</div>`;
  if (editing) app.querySelector('[data-a-email]')?.focus();
}

async function patch(id, body, done) {
  try {
    const { player, login } = await call('PATCH', `/players/${encodeURIComponent(id)}`, body);
    const i = state.players.findIndex((p) => p.id === id);
    state.players[i] = { ...state.players[i], ...player };
    state.editing = null;
    draw();
    if (login === 'failed') toast(`${done}, but the login could not be created. Try again in a minute.`, true);
    else toast(login === 'created' ? `${done} and login created` : done);
  } catch (e) {
    toast(e.message, true);
  }
}

document.addEventListener('click', (e) => {
  if (!state || !app.querySelector('[data-a-q]')) return;
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if (d.aFilter) {
    state.filter = d.aFilter;
    draw();
  } else if (d.aLink) {
    state.editing = d.aLink;
    draw();
  } else if (d.aCancel !== undefined) {
    state.editing = null;
    draw();
  } else if (d.aSave) {
    const email = app.querySelector('[data-a-email]').value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return toast('That does not look like an email address', true);
    patch(d.aSave, { email }, 'Email linked');
  } else if (d.aUnlink) {
    patch(d.aUnlink, { email: null, isAdmin: false }, 'Email unlinked');
  } else if (d.aHide) {
    patch(d.aHide, { hidden: d.on === '1' }, d.on === '1' ? 'Hidden from the players list and leaders' : 'Visible again');
  } else if (d.aSub) {
    patch(d.aSub, { subOnly: d.on === '1' }, d.on === '1' ? 'Moved to Subs' : 'Back with the players');
  } else if (d.aAdmin) {
    patch(d.aAdmin, { isAdmin: d.on === '1' }, d.on === '1' ? 'Now an admin' : 'Admin removed');
  }
});

document.addEventListener('input', (e) => {
  if (state && e.target.matches('[data-a-q]')) {
    state.q = e.target.value;
    const pos = e.target.selectionStart;
    draw();
    const el = app.querySelector('[data-a-q]');
    el.focus();
    el.setSelectionRange(pos, pos);
  }
});
document.addEventListener('keydown', (e) => {
  if (state && e.key === 'Enter' && e.target.matches('[data-a-email]')) app.querySelector('[data-a-save]').click();
});
