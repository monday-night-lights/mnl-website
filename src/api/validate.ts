import type { Game, Lineup, PlayFields } from '../model/types.js';
import { HttpError } from './http.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Check a play from the scorekeeper page against the game's lineup and keep only known fields. */
export function cleanPlay(raw: unknown, game: Game, lineups: Lineup[]): PlayFields {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'play is required');
  const r = raw as Record<string, unknown>;
  const type = r.type;
  if (type !== 'GOAL' && type !== 'PENALTY') throw new HttpError(400, 'play.type must be GOAL or PENALTY');
  const teamId = str(r.teamId);
  if (teamId !== game.homeTeamId && teamId !== game.awayTeamId) throw new HttpError(400, 'play.teamId is not in this game');
  const onTeam = (id: string | undefined, label: string) => {
    if (id && !lineups.some((l) => l.teamId === teamId && l.playerId === id)) {
      throw new HttpError(400, `${label} is not in that team's lineup tonight; add them first`);
    }
    return id;
  };
  const out: PlayFields = { type, teamId };
  const period = r.period === undefined || r.period === null ? undefined : Number(r.period);
  if (period !== undefined) {
    if (!Number.isInteger(period) || period < 1 || period > 9) throw new HttpError(400, 'period must be 1 to 9');
    out.period = period;
  }
  const time = str(r.time);
  if (time) {
    if (!/^\d{1,2}:\d{2}$/.test(time)) throw new HttpError(400, 'time must look like 12:34');
    out.time = time;
  }
  if (type === 'GOAL') {
    out.scorerId = onTeam(str(r.scorerId), 'scorer');
    if (!out.scorerId) throw new HttpError(400, 'A goal needs a scorer');
    out.assistId = onTeam(str(r.assistId), 'assist');
    out.assist2Id = onTeam(str(r.assist2Id), '2nd assist');
    if (out.assist2Id && !out.assistId) throw new HttpError(400, 'A 2nd assist needs a first assist');
    const ids = [out.scorerId, out.assistId, out.assist2Id].filter(Boolean);
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Scorer and assists must be different players');
    if (r.emptyNet === true) out.emptyNet = true;
  } else {
    out.penalizedId = onTeam(str(r.penalizedId), 'penalized player');
    if (!out.penalizedId) throw new HttpError(400, 'A penalty needs a player');
    const minutes = Number(r.minutes);
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 60) throw new HttpError(400, 'minutes must be 1 to 60');
    out.minutes = minutes;
    const infraction = str(r.infraction)?.trim().slice(0, 30);
    if (infraction) out.infraction = infraction;
  }
  return out;
}
