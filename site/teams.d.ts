import type { TeamStyle } from '../src/model/types.js';

export function setTeamStyles(styles?: TeamStyle[]): void;
export function accentColor(teamId: string, seasonId?: string): string;
export function logoFile(teamId: string, seasonId?: string, kind?: string, extras?: Record<string, unknown>): string;
export function logoSrc(file: string): string;
