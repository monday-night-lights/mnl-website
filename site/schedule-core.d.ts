export interface Slot { time: string; rink?: string }
export interface PlanGame { home: string; away: string }
export interface Plan {
  version: 1;
  teamIds: string[];
  startDate: string;
  rotations: number;
  slots: Slot[];
  order: number[];
  skips: number[];
  weeks: PlanGame[][][];
  removed?: number[];
  extras?: Extra[];
}
export interface ExtraGame { home: string; away: string; label?: string; time?: string; rink?: string }
export interface Extra { id: string; name: string; kind: 'PLAYOFF' | 'EVENT'; at: number; games: ExtraGame[] }
export interface Night {
  off: boolean;
  k: number;
  date: string;
  c?: number;
  p?: number;
  r?: number;
  week?: number;
  games?: Array<PlanGame & { slot: number; time?: string; rink?: string }>;
  bye?: string[];
  extra?: boolean;
  id?: string;
  name?: string;
  kind?: 'PLAYOFF' | 'EVENT';
}
export function generateRounds(teamIds: string[]): string[][][];
export function gamesPerNight(teamCount: number): number;
export function defaultSlots(count: number): Slot[];
export function createPlan(o: { teamIds: string[]; rotations: number; startDate: string; slots?: Slot[] }): Plan;
export function addDays(iso: string, days: number): string;
export function sequence(plan: Plan): Night[];
export function swapSlots(plan: Plan, c: number, r: number, i: number, j: number): void;
export function flipHome(plan: Plan, c: number, r: number, i: number): void;
export function swapRounds(plan: Plan, p: number, q: number): void;
export function addSkip(plan: Plan, k: number): void;
export function removeSkip(plan: Plan, k: number): void;
export function summarize(plan: Plan, names?: Record<string, string>): {
  pairs: Record<string, Record<string, number>>;
  pairsEven: boolean;
  slotCounts: Record<string, number[]>;
  slotSpread: Record<string, number>;
  ha: Record<string, { home: number; away: number }>;
  haOff: Record<string, number>;
  byes: Record<string, number>;
  strips: Record<string, Array<number | 'bye' | 'off'>>;
  runs: Record<string, number>;
  issues: string[];
  balanced: boolean;
};
export function teamSchedule(plan: Plan, teamId: string): Array<Record<string, unknown>>;
export const TBD: 'TBD';
export function removeWeek(plan: Plan, k: number): void;
export function restoreWeek(plan: Plan, k: number): void;
export function removedWeeks(plan: Plan): Array<{ k: number; rotation: number; round: number; games: PlanGame[] }>;
export function addExtra(plan: Plan, o?: { name?: string; kind?: 'PLAYOFF' | 'EVENT'; at?: number }): string;
export function findExtra(plan: Plan, id: string): Extra | undefined;
export function removeExtra(plan: Plan, id: string): void;
export function moveExtra(plan: Plan, id: string, at: number): void;
export function addExtraGame(plan: Plan, id: string): void;
export function removeExtraGame(plan: Plan, id: string, i: number): void;
export function placeholders(plan: Plan): Array<{ id: string; kind: 'PLAYOFF' | 'EVENT'; name: string; label?: string; date: string; time?: string; rink?: string; homeTeamId?: string; awayTeamId?: string }>;
export function toGames(plan: Plan): Array<{ type: 'REGULAR' | 'PLAYOFF'; week: string; date: string; time?: string; rink?: string; homeTeamId: string; awayTeamId: string }>;
