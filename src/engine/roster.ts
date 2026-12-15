import type { ISODate, RosterStint } from '../model/types.js';

/** Stints active on a date (start and end inclusive). */
export function stintsOn(stints: RosterStint[], date: ISODate): RosterStint[] {
  return stints.filter((s) => s.startDate <= date && (s.endDate === null || s.endDate >= date));
}

/** The team a player is rostered on for a date, if any. */
export function rosteredTeam(stints: RosterStint[], playerId: string, date: ISODate): string | undefined {
  return stintsOn(stints, date).find((s) => s.playerId === playerId)?.teamId;
}

/**
 * A player is a sub for a team on a date when they have no stint on that
 * team that day. A traded player is rostered on the new team from the
 * trade date on, and a sub if they come back to play for the old team.
 */
export function isSubFor(stints: RosterStint[], playerId: string, teamId: string, date: ISODate): boolean {
  return !stintsOn(stints, date).some((s) => s.playerId === playerId && s.teamId === teamId);
}

/**
 * Record a trade: close the player's open stint the day before the trade
 * and open a new one on the new team. Returns a new array.
 */
export function applyTrade(
  stints: RosterStint[],
  args: { playerId: string; toTeamId: string; date: ISODate; newStintId: string; jersey?: string },
): RosterStint[] {
  const open = stints.find((s) => s.playerId === args.playerId && s.endDate === null);
  if (!open) throw new Error(`No open stint for player ${args.playerId}`);
  if (args.date <= open.startDate) throw new Error('Trade date must be after the current stint starts');
  const dayBefore = addDays(args.date, -1);
  return [
    ...stints.map((s) => (s === open ? { ...s, endDate: dayBefore } : s)),
    {
      ...open,
      id: args.newStintId,
      teamId: args.toTeamId,
      jersey: args.jersey ?? open.jersey,
      startDate: args.date,
      endDate: null,
    },
  ];
}

export function addDays(date: ISODate, days: number): ISODate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
