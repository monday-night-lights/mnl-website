/**
 * Fall winners as the commissioner keeps them on the Records tab of the season sheet.
 * They take priority over a result worked out from the old schedules, which are messy for a few seasons.
 * Names are team names as they appear on the site. Add the new season here (or record a champion award) when it ends.
 */
export const FALL_WINNERS: Record<string, { keg: string; presidents: string }> = {
  '2016-fall': { keg: 'Golden Seals', presidents: 'Golden Seals' },
  '2017-fall': { keg: 'Americans', presidents: 'North Stars' },
  '2018-fall': { keg: 'Nordiques', presidents: 'Nordiques' },
  '2019-fall': { keg: 'North Stars', presidents: 'Golden Seals' },
  '2020-fall': { keg: 'Golden Seals', presidents: 'Whalers' },
  '2021-fall': { keg: 'Whalers', presidents: 'North Stars' },
  '2022-fall': { keg: 'Tigers', presidents: 'Nordiques' },
  '2023-fall': { keg: 'Whalers', presidents: 'Whalers' },
  '2024-fall': { keg: 'North Stars', presidents: 'North Stars' },
  '2025-fall': { keg: 'Whalers', presidents: 'North Stars' },
};
