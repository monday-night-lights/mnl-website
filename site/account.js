// Sign-in is a general account feature, optional for visitors. Public pages never call gate().
// Pages that need to know who you are (keeping score, People, later dues) call gate() first.
import { authEnabled, currentUser, signIn, signOut } from './auth.js';
import { me, call, forgetMe, API } from './api-auth.js';
import { POSITIONS, DAYS } from './profile.js';
import { playerAvatar } from './teams.js';
import { wirePhoto } from './photo.js';
import { subscribeButton } from './calendar.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function toast(msg, bad = false) {
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), bad ? 5000 : 2200);
}

export function pageSignIn() {
  const user = currentUser();
  if (user) {
    app.innerHTML = `<div class="sk"><h1>Your account</h1><p>Signed in as <b>${esc(user.email)}</b></p>
      <div id="profile"></div>
      <p><button class="btn" data-act="signout">Sign out</button></p></div>`;
    drawProfile();
    return;
  }
  app.innerHTML = `<div class="sk"><h1>Sign in</h1>
    <p>Sign in so the league knows who you are. We email you a six-digit code; there is no password to remember.</p>
    <p class="muted">Use the email address the commissioner has on file for you. There is no sign-up: the commissioner creates every login. If your code never arrives, ask which email is on file.</p>
    <p><button class="btn primary wide" data-act="signin" data-return="#/standings">Sign in with your email</button></p>
    ${authEnabled() ? '' : '<div class="note">Sign-in is not set up on this copy of the site.</div>'}</div>`;
}

// The player's current MNL team name, used to pre-fill their Monday skate night.
async function mnlTeamName(playerId) {
  try {
    const get = (path) => fetch(API + path).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    const { seasons } = await get('/seasons');
    const sid = seasons[0]?.id;
    if (!sid) return '';
    const [{ rosters }, { teams }] = await Promise.all([get(`/seasons/${sid}/rosters`), get(`/seasons/${sid}/standings`)]);
    const mine = (rosters || []).filter((r) => r.playerId === playerId).sort((a, b) => ((a.endDate || '9') < (b.endDate || '9') ? 1 : -1))[0];
    return teams.find((t) => t.id === mine?.teamId)?.name || '';
  } catch {
    return '';
  }
}

function nightRow(code, name, n) {
  return `<div class="pf-night" data-day="${code}"><div class="pf-day"><b>${name}</b><button type="button" class="pf-x" data-remove aria-label="Remove ${name}">&times;</button></div>
    <div class="pf-night-f"><input name="loc-${code}" maxlength="40" placeholder="Location" value="${esc(n?.location || '')}"><input name="team-${code}" maxlength="40" placeholder="Team" value="${esc(n?.team || '')}"><input name="skill-${code}" maxlength="40" placeholder="Skill (optional)" value="${esc(n?.skill || '')}"></div></div>`;
}

// "Your details": the player fills these in, they show on their public player page.
async function drawProfile() {
  const box = document.getElementById('profile');
  let who;
  try {
    who = await me();
  } catch {
    return; // not linked yet: the other pages explain it
  }
  if (!who.player) return;
  const pr = who.player.profile || {};
  const saved = pr.skateNights || [];
  const defaultTeam = saved.length ? '' : await mnlTeamName(who.player.id);
  // One row per night. With nothing saved yet, Monday starts ticked with MNL and the player's team.
  const night = (code) => saved.find((n) => n.day === code) || (!saved.length && code === 'MON' ? { day: 'MON', location: 'MNL', team: defaultTeam } : null);
  const picked = new Set(pr.positions || []);
  const cal = `<div class="pf-set"><h2>My game calendar</h2><p class="muted">Add it once and your games stay up to date all season, through trades and into future seasons.</p>${subscribeButton(`/calendar/players/${who.player.id}.ics`, { title: 'Subscribe: my games', note: 'Your team\'s games. Add it once and it follows trades and future seasons.', alerts: true })}</div>`;
  box.innerHTML = `${cal}<h2>Your details</h2><p class="muted">Shown on your public player page. All optional.</p>
    <div class="pf-set pf-photo"><h2>Photo</h2><div class="pp-photo">${playerAvatar({ playerId: who.player.id, name: who.player.displayName, size: 'lg' }, esc)}
      <button type="button" class="pp-photo-btn" data-photo-pick>Change photo</button><button type="button" class="pp-photo-btn alt" data-photo-remove>Remove</button><input type="file" accept="image/*" hidden data-photo-file></div></div>
    <form class="pf" id="pf">
      <div class="pf-set"><h2>Preferred positions</h2><div class="pf-chips">${POSITIONS.map((p) => `<label class="pf-chip"><input type="checkbox" name="pos" value="${p}"${picked.has(p) ? ' checked' : ''}><span>${p}</span></label>`).join('')}</div>
        <small class="muted">LW + RW shows as W, LW + C + RW as F, LD + RD as D, and all five skater spots as Any.</small></div>
      <label>Height<input name="height" maxlength="40" placeholder="5'11&quot;" value="${esc(pr.height || '')}"></label>
      <label>Weight<input name="weight" maxlength="40" placeholder="185 lb" value="${esc(pr.weight || '')}"></label>
      <label>Shoots<select name="shoots"><option value="">–</option><option value="L"${pr.shoots === 'L' ? ' selected' : ''}>Left</option><option value="R"${pr.shoots === 'R' ? ' selected' : ''}>Right</option></select></label>
      <label>Hometown<input name="hometown" maxlength="40" placeholder="Hazel Park" value="${esc(pr.hometown || '')}"></label>
      <div class="pf-set"><h2>Goal song</h2>
        <label>Song<input name="song" maxlength="80" value="${esc(pr.goalSong?.song || '')}"></label>
        <label>Artist (optional)<input name="artist" maxlength="80" value="${esc(pr.goalSong?.artist || '')}"></label></div>
      <div class="pf-set"><h2>Skate nights</h2><small class="muted">Location, team and skill are optional.</small>
        <div id="pf-nights">${DAYS.filter(([code]) => night(code)).map(([code, name]) => nightRow(code, name, night(code))).join('')}</div>
        <div class="pf-add"><select id="pf-add-day" aria-label="Night to add"></select> <button type="button" class="btn" id="pf-add">+ Add a night</button></div></div>
      <p><button class="btn primary" type="submit">Save details</button> <a href="#/player/${esc(who.player.id)}">View my page</a></p>
    </form>`;
  wirePhoto(box, who.player.id);
  const form = document.getElementById('pf');
  const nights = document.getElementById('pf-nights');
  const addDay = document.getElementById('pf-add-day');
  const addBtn = document.getElementById('pf-add');
  const refreshAdd = () => {
    const used = new Set([...nights.querySelectorAll('.pf-night')].map((r) => r.dataset.day));
    addDay.innerHTML = DAYS.filter(([code]) => !used.has(code)).map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
    addDay.hidden = addBtn.hidden = !addDay.options.length;
  };
  addBtn.addEventListener('click', () => {
    const code = addDay.value;
    nights.insertAdjacentHTML('beforeend', nightRow(code, DAYS.find(([c]) => c === code)[1], { day: code }));
    // Keep the rows in week order.
    [...nights.children].sort((x, y) => DAYS.findIndex(([c]) => c === x.dataset.day) - DAYS.findIndex(([c]) => c === y.dataset.day)).forEach((r) => nights.append(r));
    refreshAdd();
  });
  nights.addEventListener('click', (e) => {
    if (!e.target.closest('[data-remove]')) return;
    e.target.closest('.pf-night').remove();
    refreshAdd();
  });
  refreshAdd();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const skateNights = [...nights.querySelectorAll('.pf-night')].map((r) => r.dataset.day).map((code) => ({ day: code, location: f.get(`loc-${code}`), team: f.get(`team-${code}`), skill: f.get(`skill-${code}`) }));
    try {
      await call('PATCH', '/me/profile', {
        positions: f.getAll('pos'),
        height: f.get('height'),
        weight: f.get('weight'),
        shoots: f.get('shoots'),
        hometown: f.get('hometown'),
        goalSong: f.get('song') ? { song: f.get('song'), artist: f.get('artist') } : null,
        skateNights: skateNights.length ? skateNights : null,
      });
      forgetMe();
      toast('Saved. Your player page may take a minute to update.');
    } catch (err) {
      toast(err.message, true);
    }
  });
}

/**
 * Pages that need a signed-in, linked player call this first. Returns who the person is,
 * or draws the right message (sign in, not linked yet, error) and returns null.
 * `purpose` finishes the sentence "Sign in to ...".
 */
export async function gate(returnTo, purpose = 'continue') {
  if (!currentUser()) {
    app.innerHTML = `<div class="sk"><h1>Sign in to ${esc(purpose)}</h1><p>We email you a code, no password.</p>
      <p><button class="btn primary wide" data-act="signin" data-return="${esc(returnTo)}">Sign in</button></p></div>`;
    return null;
  }
  try {
    return await me();
  } catch (e) {
    if (e.code === 'NOT_LINKED') {
      app.innerHTML = `<div class="sk"><h1>Almost there</h1><div class="note">${esc(e.message)}</div>
        <p class="muted">This login is not attached to a player. Ask the commissioner to check the email they have for you.</p>
        <p><button class="btn" data-act="signout">Sign out</button></p></div>`;
    } else if (e.code === 'SIGN_IN') {
      return gate(returnTo, purpose);
    } else {
      app.innerHTML = `<div class="err">${esc(e.message)}</div>`;
    }
    return null;
  }
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button[data-act="signin"], button[data-act="signout"]');
  if (!t) return;
  if (t.dataset.act === 'signout') return signOut();
  try {
    await signIn(t.dataset.return || '#/standings');
  } catch (err) {
    toast(err.message, true);
  }
});
