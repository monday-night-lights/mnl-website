// Team logos. Plain JavaScript, no build step.
//
// Each team has a default logo, site/img/teams/<team id>.png, with the original defunct-franchise crest
// (team ids: whalers, tigers, nordiques, americans, north-stars, golden-seals, scouts).
// Jerseys change from season to season, so a team can also have newer logos: list them in LOGO_CHANGES with
// the first season each one applies from. A season uses the newest logo that starts at or before it, and
// otherwise the default. Season ids look like "2026-fall" or "2025-spring".
//
// Example (the file goes in site/img/teams/):
//   const LOGO_CHANGES = { whalers: [{ from: '2024-fall', file: 'whalers-2024.png' }] };

export const LOGO_CHANGES = {};

/** Orders seasons in time: Spring comes before Fall of the same year. */
export function seasonOrder(id) {
  const m = /^(\d{4})-(spring|fall)/i.exec(id || '');
  return m ? Number(m[1]) + (m[2].toLowerCase() === 'fall' ? 0.5 : 0) : Infinity;
}

/** The logo file for a team in a season (or the current default when no season is given). */
export function logoFile(teamId, seasonId, changes = LOGO_CHANGES) {
  const list = (changes[teamId] || []).filter((c) => !seasonId || seasonOrder(c.from) <= seasonOrder(seasonId));
  if (!seasonId) {
    const latest = (changes[teamId] || []).slice().sort((a, b) => seasonOrder(b.from) - seasonOrder(a.from))[0];
    return latest ? latest.file : `${teamId}.png`;
  }
  const best = list.sort((a, b) => seasonOrder(b.from) - seasonOrder(a.from))[0];
  return best ? best.file : `${teamId}.png`;
}

export const teamLogo = (teamId, cls = '', seasonId = '') =>
  `<img class="tl ${cls}" src="img/teams/${encodeURIComponent(logoFile(teamId, seasonId))}" alt="" loading="lazy" onerror="this.remove()">`;
