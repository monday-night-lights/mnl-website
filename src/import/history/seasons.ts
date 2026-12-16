import { DEFAULT_POINTS, type Season, type SeasonType } from '../../model/types.js';

/**
 * How a season's stats were kept.
 *  - totals: the sheet only has season totals ("Regular Season Stats").
 *  - log: the sheet has a per-game "Game Log" tab.
 */
export type SourceKind = 'totals' | 'log';

/** Column layout of the Game Log tab. */
export type LogStyle = 'legacy' | 'legacy-gp' | 'modern' | 'auction';

export interface SeasonSource {
  id: string; // "2016-fall"
  dir: string; // folder under data/history
  name: string;
  type: SeasonType;
  year: number;
  kind: SourceKind;
  /** Only for kind "log". */
  logStyle?: LogStyle;
  note?: string;
}

const s = (
  type: SeasonType,
  year: number,
  dir: string,
  kind: SourceKind,
  logStyle?: LogStyle,
  note?: string,
): SeasonSource => ({
  id: `${year}-${type.toLowerCase()}`,
  dir,
  name: `${type === 'FALL' ? 'Fall' : 'Spring'} ${year}`,
  type,
  year,
  kind,
  ...(logStyle ? { logStyle } : {}),
  ...(note ? { note } : {}),
});

/**
 * Every past season with a sheet, oldest first. Fall 2026 is imported by the
 * game-log importer and its own tests, so it is not listed here. There was no
 * Spring 2020 season.
 */
export const HISTORY_SEASONS: SeasonSource[] = [
  s('FALL', 2016, 'fall-2016', 'totals'),
  s('SPRING', 2017, 'spring-2017', 'totals'),
  s('FALL', 2017, 'fall-2017', 'totals'),
  s('SPRING', 2018, 'spring-2018', 'totals'),
  s('FALL', 2018, 'fall-2018', 'totals'),
  s('SPRING', 2019, 'spring-2019', 'totals'),
  s('FALL', 2019, 'fall-2019', 'totals'),
  s('FALL', 2020, 'fall-2020', 'totals'),
  s('SPRING', 2021, 'spring-2021', 'totals'),
  s('FALL', 2021, 'fall-2021', 'log', 'legacy'),
  s('SPRING', 2022, 'spring-2022', 'log', 'legacy'),
  s('FALL', 2022, 'fall-2022', 'log', 'legacy'),
  s('SPRING', 2023, 'spring-2023', 'log', 'legacy-gp'),
  s('FALL', 2023, 'fall-2023', 'log', 'modern'),
  s('SPRING', 2024, 'spring-2024', 'log', 'modern'),
  s('FALL', 2024, 'fall-2024', 'log', 'modern'),
  s('SPRING', 2025, 'spring-2025', 'log', 'modern'),
  s('FALL', 2025, 'fall-2025', 'log', 'modern'),
  s('SPRING', 2026, 'spring-2026', 'log', 'auction'),
];

export function seasonFor(src: SeasonSource, schedule: { games: number; playoffTeams: number; start?: string; end?: string }): Season {
  const season: Season = {
    id: src.id,
    name: src.name,
    type: src.type,
    year: src.year,
    gamesPerTeam: schedule.games,
    playoffTeams: schedule.playoffTeams,
    points: DEFAULT_POINTS,
  };
  if (schedule.start) season.startDate = schedule.start;
  if (schedule.end) season.endDate = schedule.end;
  return season;
}
