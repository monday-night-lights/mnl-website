// Sign-in is a general account feature, optional for visitors. Public pages never call gate().
// Pages that need to know who you are (keeping score, People, later dues) call gate() first.
import { authEnabled, currentUser, signIn, signOut } from './auth.js';
import { me, call, forgetMe } from './api-auth.js';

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
      <p><a class="btn primary" href="#/score">Keep score</a></p>
      <div id="profile"></div>
      <p><button class="btn" data-act="signout">Sign out</button></p></div>`;
    drawProfile();
    return;
  }
  app.innerHTML = `<div class="sk"><h1>Sign in</h1>
    <p>Sign in so the league knows who you are. We email you a six-digit code; there is no password to remember.</p>
    <p class="muted">Use the email address the commissioner has on file for you. If you are not sure which one that is, ask.</p>
    <p><button class="btn primary wide" data-act="signin" data-return="#/standings">Sign in with your email</button></p>
    ${authEnabled() ? '' : '<div class="note">Sign-in is not set up on this copy of the site.</div>'}</div>`;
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
  box.innerHTML = `<h2>Your details</h2><p class="muted">Shown on your public player page. All optional.</p>
    <form class="pf" id="pf">
      <label>Height<input name="height" maxlength="40" placeholder="5'11&quot;" value="${esc(pr.height || '')}"></label>
      <label>Weight<input name="weight" maxlength="40" placeholder="185 lb" value="${esc(pr.weight || '')}"></label>
      <label>Shoots<select name="shoots"><option value="">–</option><option value="L"${pr.shoots === 'L' ? ' selected' : ''}>Left</option><option value="R"${pr.shoots === 'R' ? ' selected' : ''}>Right</option></select></label>
      <label>Hometown<input name="hometown" maxlength="40" placeholder="Hazel Park" value="${esc(pr.hometown || '')}"></label>
      <p><button class="btn primary" type="submit">Save details</button> <a href="#/player/${esc(who.player.id)}">View my page</a></p>
    </form>`;
  document.getElementById('pf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await call('PATCH', '/me/profile', { height: f.get('height'), weight: f.get('weight'), shoots: f.get('shoots'), hometown: f.get('hometown') });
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
        <p class="muted">Once the commissioner links your email to your player record this page will open for you.</p>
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
