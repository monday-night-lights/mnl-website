/**
 * Team logos and colors, per team and season, kept in the table so the commissioner can change them
 * on the site. Anyone can read them; only admins change them.
 *
 *   GET    /team-styles                       every logo and color entry
 *   POST   /teams/:teamId/styles              add one (admin)
 *   PATCH  /teams/:teamId/styles/:id          change one (admin)
 *   DELETE /teams/:teamId/styles/:id          remove one (admin)
 *
 * Logo kinds: primary (all-time crest), jersey, alternate, other. Kind "colors" holds primary and
 * alternate colors. `from` / `to` are season ids ("2024-fall"); both missing means all time.
 */
import type { Team, TeamStyle, TeamStyleKind } from '../model/types.js';
import { keys, prefixes } from '../model/keys.js';
import { requireAdmin, requireCaller } from './auth.js';
import { batchWrite, getItem, putItem, query, strip } from './db.js';
import { HttpError, parseBody, respond, type HttpEvent, type HttpResult } from './http.js';
import { newId } from './ids.js';
import { listTeams } from './read.js';
import { decodePng, isUploadedLogo, removeTeamLogo, saveTeamLogo } from './photos.js';

type Params = Record<string, string>;
type Handler = (event: HttpEvent, params: Params) => Promise<HttpResult>;

const KINDS: TeamStyleKind[] = ['primary', 'jersey', 'alternate', 'other', 'colors'];
const SEASON = /^\d{4}-(spring|fall)$/;
const HEX = /^#[0-9a-f]{6}$/;

export async function listTeamStyles(): Promise<TeamStyle[]> {
  return (await query<TeamStyle>('LEAGUE', { prefix: prefixes.teamStyles })).map((i) => strip(i) as TeamStyle);
}

const season = (v: unknown, name: string): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const s = String(v).toLowerCase();
  if (!SEASON.test(s)) throw new HttpError(400, `${name} must be a season like 2024-fall`);
  return s;
};
const color = (v: unknown, name: string): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const s = String(v).toLowerCase();
  if (!HEX.test(s)) throw new HttpError(400, `${name} must be a color like #0b6b3a`);
  return s;
};

const adminTeam = async (event: HttpEvent, teamId: string) => {
  requireAdmin(await requireCaller(event));
  if (!(await getItem<Team>(keys.team(teamId)))) throw new HttpError(404, `No team ${teamId}`);
};

const listRoute: Handler = async () => {
  const [styles, teams] = await Promise.all([listTeamStyles(), listTeams()]);
  return respond(200, { styles, teams: teams.map((t) => ({ id: t.id, name: t.name })) }, 30);
};

/** Fields shared by add and change; `cur` is the existing entry when changing. */
async function build(b: Record<string, unknown>, base: Pick<TeamStyle, 'id' | 'teamId'>, cur?: TeamStyle): Promise<{ style: TeamStyle; drop?: string }> {
  const kind = (b.kind ?? cur?.kind) as TeamStyleKind;
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${KINDS.join(', ')}`);
  if (cur && kind !== cur.kind && (kind === 'colors') !== (cur.kind === 'colors')) throw new HttpError(400, 'A logo cannot become colors, or the other way. Add a new entry instead.');
  const has = (k: string) => k in b;
  const from = has('from') ? season(b.from, 'from') : cur?.from;
  const to = has('to') ? season(b.to, 'to') : cur?.to;
  if (from && to && from.slice(0, 4) + (from.endsWith('fall') ? 'b' : 'a') > to.slice(0, 4) + (to.endsWith('fall') ? 'b' : 'a')) {
    throw new HttpError(400, 'The first season cannot be after the last one');
  }
  const label = has('label') ? (typeof b.label === 'string' && b.label.trim() ? b.label.trim().slice(0, 60) : undefined) : cur?.label;
  const style: TeamStyle = { ...base, kind, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(label ? { label } : {}) };
  let drop: string | undefined;
  if (kind === 'colors') {
    const primary = has('primary') ? color(b.primary, 'primary') : cur?.primary;
    const alternate = has('alternate') ? color(b.alternate, 'alternate') : cur?.alternate;
    if (!primary && !alternate) throw new HttpError(400, 'Give a primary or an alternate color');
    if (primary) style.primary = primary;
    if (alternate) style.alternate = alternate;
  } else {
    if (b.image) {
      const path = `team-logos/${base.id}-${Date.now().toString(36)}.png`;
      await saveTeamLogo(path, decodePng(b.image));
      style.logo = path;
      if (cur?.logo && isUploadedLogo(cur.logo)) drop = cur.logo;
    } else if (cur?.logo) style.logo = cur.logo;
    else throw new HttpError(400, 'Choose a logo image (PNG)');
  }
  return { style, drop };
}

const addRoute: Handler = async (event, { teamId }) => {
  await adminTeam(event, teamId!);
  const { style } = await build(parseBody(event), { id: newId(), teamId: teamId! });
  await putItem({ ...style, ...keys.teamStyle(teamId!, style.id) });
  return respond(201, { style });
};

const changeRoute: Handler = async (event, { teamId, id }) => {
  await adminTeam(event, teamId!);
  const cur = await getItem<TeamStyle>(keys.teamStyle(teamId!, id!));
  if (!cur) throw new HttpError(404, 'No such logo or color entry');
  const { style, drop } = await build(parseBody(event), { id: id!, teamId: teamId! }, strip(cur) as TeamStyle);
  await putItem({ ...style, ...keys.teamStyle(teamId!, id!) });
  if (drop) await removeTeamLogo(drop);
  return respond(200, { style });
};

const removeRoute: Handler = async (event, { teamId, id }) => {
  await adminTeam(event, teamId!);
  const cur = await getItem<TeamStyle>(keys.teamStyle(teamId!, id!));
  if (!cur) throw new HttpError(404, 'No such logo or color entry');
  await batchWrite([], [keys.teamStyle(teamId!, id!)]);
  if (cur.logo) await removeTeamLogo(cur.logo);
  return respond(200, { ok: true });
};

export const teamStyleRoutes: Array<[string, string, Handler]> = [
  ['GET', '/team-styles', listRoute],
  ['POST', '/teams/:teamId/styles', addRoute],
  ['PATCH', '/teams/:teamId/styles/:id', changeRoute],
  ['DELETE', '/teams/:teamId/styles/:id', removeRoute],
];
