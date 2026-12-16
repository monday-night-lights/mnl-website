// Sign-in with Amazon Cognito's hosted page (emailed code, or Google when it is set up).
// Authorization-code flow with PKCE, so no secret lives in the page. Tokens stay in this browser.

const cfg = (window.MNL && window.MNL.auth) || null;
const KEY = 'mnl.auth';
const PENDING = 'mnl.auth.pending';

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const redirectUri = () => `${location.origin}/auth.html`;

export const authEnabled = () => Boolean(cfg && ((cfg.domain && cfg.clientId) || cfg.dev));

function stored() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}
function claims(idToken) {
  try {
    return JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return {};
  }
}

/** Who is signed in on this browser, or null. */
export function currentUser() {
  const t = stored();
  if (!t) return null;
  const c = claims(t.idToken);
  return { email: c.email, name: c.name };
}

export async function signIn(returnTo = location.hash || '#/') {
  if (!authEnabled()) throw new Error('Sign-in is not set up on this site yet.');
  if (cfg.dev) {
    // Local preview only: pretend to sign in as the commissioner.
    const claimsJson = JSON.stringify({ email: localStorage.getItem('mnl.dev.email') || 'dev@example.com', exp: Math.floor(Date.now() / 1000) + 86400 });
    localStorage.setItem(KEY, JSON.stringify({ idToken: `dev.${btoa(claimsJson)}.x`, expiresAt: Date.now() + 86_400_000 }));
    location.hash = returnTo;
    location.reload();
    return;
  }
  const verifier = rand(48);
  const state = rand(16);
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state, returnTo }));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: redirectUri(),
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  location.href = `${cfg.domain}/oauth2/authorize?${q}`;
}

async function tokenRequest(params) {
  const r = await fetch(`${cfg.domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, ...params }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body.id_token) throw new Error(body.error_description || body.error || 'Sign-in failed');
  return body;
}

function save(body, previous) {
  const c = claims(body.id_token);
  localStorage.setItem(
    KEY,
    JSON.stringify({
      idToken: body.id_token,
      refreshToken: body.refresh_token || previous?.refreshToken,
      expiresAt: (c.exp || 0) * 1000,
    }),
  );
}

/** Called by auth.html when Cognito sends the person back with ?code=... Returns where to go next. */
export async function finishSignIn() {
  const p = new URLSearchParams(location.search);
  const pending = JSON.parse(sessionStorage.getItem(PENDING) || 'null');
  sessionStorage.removeItem(PENDING);
  if (p.get('error')) throw new Error(p.get('error_description') || p.get('error'));
  if (!pending || !p.get('code') || p.get('state') !== pending.state) throw new Error('That sign-in link is no longer valid. Please try again.');
  const body = await tokenRequest({
    grant_type: 'authorization_code',
    code: p.get('code'),
    redirect_uri: redirectUri(),
    code_verifier: pending.verifier,
  });
  save(body);
  return pending.returnTo || '#/';
}

/** A fresh ID token for API calls, refreshed quietly when it is about to expire; null if signed out. */
export async function getToken() {
  const t = stored();
  if (!t) return null;
  if (t.expiresAt - Date.now() > 120_000) return t.idToken;
  if (!t.refreshToken) return signOutLocal();
  try {
    const body = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refreshToken });
    save(body, t);
    return body.id_token;
  } catch {
    return signOutLocal();
  }
}

function signOutLocal() {
  localStorage.removeItem(KEY);
  return null;
}

export function signOut() {
  signOutLocal();
  if (authEnabled() && !cfg.dev) {
    const q = new URLSearchParams({ client_id: cfg.clientId, logout_uri: `${location.origin}/` });
    location.href = `${cfg.domain}/logout?${q}`;
  } else {
    location.reload();
  }
}
