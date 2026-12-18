/**
 * Team logos and colors that were kept in site/teams.js and site/img/teams/ before they moved to the table.
 * `npm run load:team-styles` writes them; after that the commissioner edits them on the site.
 * Logo files are bare names in site/img/teams/.
 */
import { keys } from '../model/keys.js';
import type { TeamStyle } from '../model/types.js';

type Seed = Omit<TeamStyle, 'id'>;

/** Fall 2026 jerseys. The Whalers kept their all-time colors. */
const COLORS_2026: Record<string, [string, string]> = {
  nordiques: ['#b4975a', '#111111'],
  'golden-seals': ['#f4a259', '#111111'],
  americans: ['#c8102e', '#ffffff'],
  tigers: ['#6bb7e8', '#14305e'],
  'north-stars': ['#ffffff', '#0b6b3a'],
  scouts: ['#111111', '#d6232a'],
};

/** All-time colors, so they can be changed on the site too. */
const COLORS_ALL_TIME: Record<string, [string, string]> = {
  whalers: ['#14284b', '#3dbb7b'],
  tigers: ['#f5c400', '#111111'],
  nordiques: ['#8fc7ee', '#d6232a'],
  americans: ['#c8102e', '#1d4f9f'],
  'north-stars': ['#0b6b3a', '#f5d000'],
  'golden-seals': ['#0f8b8d', '#f5b800'],
  scouts: ['#7a1f2b', '#f5c400'],
};

/**
 * Logo sets by season range. Each design is the jersey logo (or the alternate) for the seasons it was worn.
 * The 2022 "Diques" are the Nordiques and the "Maroons" are the Scouts.
 */
const SETS: Array<{ from: string; to?: string; label: string; logos: Array<[team: string, file: string, kind: 'jersey' | 'alternate']> }> = [
  {
    from: '2022-fall',
    to: '2024-spring',
    label: '2022 design',
    logos: [
      ['americans', 'americans-2022.png', 'jersey'],
      ['nordiques', 'nordiques-2022.png', 'jersey'],
      ['nordiques', 'nordiques-2022-alt.png', 'alternate'],
      ['scouts', 'scouts-2022.png', 'jersey'],
      ['scouts', 'scouts-2022-alt.png', 'alternate'],
      ['golden-seals', 'golden-seals-2022.png', 'jersey'],
      ['golden-seals', 'golden-seals-2022-alt.png', 'alternate'],
      ['north-stars', 'north-stars-2022.png', 'jersey'],
      ['tigers', 'tigers-2022.png', 'jersey'],
      ['whalers', 'whalers-2022.png', 'jersey'],
    ],
  },
  {
    from: '2024-fall',
    to: '2025-spring',
    label: '2024 design',
    logos: [
      ['americans', 'americans-2024.png', 'jersey'],
      ['nordiques', 'nordiques-2024.png', 'jersey'],
      ['nordiques', 'nordiques-2024-alt.png', 'alternate'],
      ['north-stars', 'north-stars-2024.png', 'jersey'],
      ['scouts', 'scouts-2024.png', 'jersey'],
      ['golden-seals', 'golden-seals-2024.png', 'jersey'],
      ['tigers', 'tigers-2024.png', 'jersey'],
      ['tigers', 'tigers-2024-alt.png', 'alternate'],
      ['whalers', 'whalers-2024.png', 'jersey'],
    ],
  },
  {
    from: '2025-fall',
    label: '2025 design',
    logos: [
      ['americans', 'americans-2025.png', 'jersey'],
      ['golden-seals', 'golden-seals-2025.png', 'jersey'],
    ],
  },
];

export function teamStyleSeed(): Array<TeamStyle & { PK: string; SK: string }> {
  const list: Array<Seed & { id: string }> = [];
  for (const [teamId, [primary, alternate]] of Object.entries(COLORS_ALL_TIME)) list.push({ id: `seed-${teamId}-colors`, teamId, kind: 'colors', primary, alternate });
  for (const [teamId, [primary, alternate]] of Object.entries(COLORS_2026)) {
    list.push({ id: `seed-${teamId}-colors-2026-fall`, teamId, kind: 'colors', from: '2026-fall', to: '2026-fall', primary, alternate });
  }
  for (const set of SETS) {
    for (const [teamId, file, kind] of set.logos) {
      list.push({
        id: `seed-${file.replace(/\.png$/, '')}`,
        teamId,
        kind,
        from: set.from,
        ...(set.to ? { to: set.to } : {}),
        label: kind === 'alternate' ? `Alternate, ${set.label}` : `Jersey, ${set.label}`,
        logo: file,
      });
    }
  }
  return list.map((s) => ({ ...s, ...keys.teamStyle(s.teamId, s.id) }));
}
