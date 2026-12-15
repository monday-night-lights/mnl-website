import type { Game, Play, PlayEvent } from '../model/types.js';

/**
 * Replay the append-only event log into the current list of plays.
 * Events are applied in eventId order (time-sortable ids), so every phone
 * that has the same events shows the same game.
 */
export function applyEvents(events: PlayEvent[]): Play[] {
  const sorted = [...events].sort((a, b) => (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
  const plays = new Map<string, Play>();
  for (const e of sorted) {
    if (e.kind === 'ADD') {
      if (plays.has(e.playId)) continue; // duplicate delivery
      plays.set(e.playId, {
        ...e.play,
        id: e.playId,
        gameId: e.gameId,
        enteredBy: e.enteredBy,
        enteredAt: e.enteredAt,
        updatedBy: e.enteredBy,
        updatedAt: e.enteredAt,
      });
    } else if (e.kind === 'EDIT') {
      const cur = plays.get(e.playId);
      if (!cur) continue; // edit of a deleted or unknown play is ignored
      plays.set(e.playId, {
        ...e.play,
        id: cur.id,
        gameId: cur.gameId,
        enteredBy: cur.enteredBy,
        enteredAt: cur.enteredAt,
        updatedBy: e.enteredBy,
        updatedAt: e.enteredAt,
      });
    } else {
      plays.delete(e.playId);
    }
  }
  return [...plays.values()];
}

/** Goals per team from the plays. The shootout is never a play. */
export function score(game: Pick<Game, 'homeTeamId' | 'awayTeamId'>, plays: Play[]): { home: number; away: number } {
  let home = 0;
  let away = 0;
  for (const p of plays) {
    if (p.type !== 'GOAL') continue;
    if (p.teamId === game.homeTeamId) home++;
    else if (p.teamId === game.awayTeamId) away++;
  }
  return { home, away };
}

/**
 * Goals that look entered twice: same team, scorer and assists, with
 * matching period/time when both have them. Shown to scorekeepers to remove.
 */
export function possibleDuplicateGoals(plays: Play[]): Array<[Play, Play]> {
  const goals = plays.filter((p) => p.type === 'GOAL');
  const out: Array<[Play, Play]> = [];
  for (let i = 0; i < goals.length; i++) {
    for (let j = i + 1; j < goals.length; j++) {
      const a = goals[i]!;
      const b = goals[j]!;
      const same =
        a.teamId === b.teamId &&
        a.scorerId === b.scorerId &&
        a.assistId === b.assistId &&
        a.assist2Id === b.assist2Id;
      const clockDiffers = a.time && b.time && (a.time !== b.time || a.period !== b.period);
      if (same && !clockDiffers) out.push([a, b]);
    }
  }
  return out;
}
