import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { Player } from '../model/types.js';
import { LEAGUE_PK, prefixes } from '../model/keys.js';
import { query } from './db.js';
import { HttpError, type HttpEvent } from './http.js';

export interface Caller {
  sub: string;
  email: string;
  name?: string;
  /** The league player whose email matches the login, if any. */
  player?: Player;
  isAdmin: boolean;
}

let verifier: ReturnType<typeof CognitoJwtVerifier.create> | undefined;

function getVerifier() {
  verifier ??= CognitoJwtVerifier.create({
    userPoolId: process.env.USER_POOL_ID!,
    clientId: process.env.USER_POOL_CLIENT_ID!,
    tokenUse: 'id',
  });
  return verifier;
}

const adminEmails = () =>
  new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

let playerCache: { at: number; players: Player[] } | undefined;

export async function loadPlayers(maxAgeMs = 30_000): Promise<Player[]> {
  if (playerCache && Date.now() - playerCache.at < maxAgeMs) return playerCache.players;
  const items = await query<Player>(LEAGUE_PK, { prefix: prefixes.players });
  playerCache = { at: Date.now(), players: items };
  return items;
}

type Claims = { sub: string; email?: string; email_verified?: boolean; name?: string };
let devVerify: ((token: string) => Promise<Claims>) | undefined;

/** For the local preview only (scripts/dev-site.ts): accept tokens the preview hands out instead of Cognito's. */
export function useDevVerifier(fn: (token: string) => Promise<Claims>) {
  devVerify = fn;
}

export function forgetPlayers() {
  playerCache = undefined;
}

/**
 * Check the Cognito ID token and match the login's email to a league player.
 * Anyone can create a Cognito login, so only logins whose email is on a
 * Player record (or in ADMIN_EMAILS) get to write anything. Commissioner
 * rights come from the player's isAdmin flag, or ADMIN_EMAILS for the first admin.
 */
export async function requireCaller(event: HttpEvent): Promise<Caller> {
  const header = event.headers.authorization ?? event.headers.Authorization;
  const token = header?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sign in first', 'SIGN_IN');
  let claims;
  try {
    claims = devVerify ? await devVerify(token) : await getVerifier().verify(token);
  } catch {
    throw new HttpError(401, 'Your sign-in expired; sign in again', 'SIGN_IN');
  }
  const email = String(claims.email ?? '').toLowerCase();
  if (!email || claims.email_verified === false) throw new HttpError(401, 'Your email is not verified', 'SIGN_IN');
  const players = await loadPlayers();
  const player = players.find((p) => p.email?.toLowerCase() === email);
  // ADMIN_EMAILS only bootstraps the first admin; after that rights live on the player record.
  const isAdmin = adminEmails().has(email) || player?.isAdmin === true;
  if (!player && !isAdmin) {
    throw new HttpError(403, `${email} is not linked to a league player yet. Ask the commissioner to add it.`, 'NOT_LINKED');
  }
  const { sub, name } = claims as { sub: string; name?: string };
  return { sub, email, name, player, isAdmin };
}

/** Whether a player is a commissioner, by their own flag or by the ADMIN_EMAILS setting. */
export const isAdminPlayer = (p: Player) => p.isAdmin === true || (!!p.email && adminEmails().has(p.email.toLowerCase()));

export function requireAdmin(caller: Caller) {
  if (!caller.isAdmin) throw new HttpError(403, 'Only the commissioner can do that', 'ADMIN_ONLY');
}
