// Calls to the league API that need a signed-in person. Reads that anyone can see stay in app.js.
import { getToken } from './auth.js';

export const API = (window.MNL && window.MNL.apiUrl) || '';

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function call(method, path, body, { signedIn = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (signedIn) {
    const token = await getToken();
    if (!token) throw new ApiError('Sign in first', 401, 'SIGN_IN');
    headers.authorization = `Bearer ${token}`;
  }
  let r;
  try {
    r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  } catch {
    throw new ApiError('No connection to the league server. Check your signal and try again.', 0, 'OFFLINE');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.error || `The league server answered ${r.status}`, r.status, data.code);
  // A saved change makes every page read fresh data: the tag below is added to page reads (see api() in app.js), so a browser
  // never answers from a copy it kept before the change.
  if (method !== 'GET') localStorage.setItem('mnl.dv', String(Date.now()));
  return data;
}

let meCache;
/** Who the API thinks this login is (linked player, admin or not). Cached for the page's life. */
export function me(force = false) {
  if (!meCache || force) {
    meCache = call('GET', '/me');
    meCache.catch(() => (meCache = undefined));
  }
  return meCache;
}
export const forgetMe = () => (meCache = undefined);
