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
}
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
export function toGames(plan: Plan): Array<{ week: string; date: string; time?: string; rink?: string; homeTeamId: string; awayTeamId: string }>;
