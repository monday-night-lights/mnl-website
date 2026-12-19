// Team logos. Plain JavaScript, no build step.
//
// Every team has ONE primary logo, site/img/teams/<team id>.png (the original crest). It is the timeless
// logo and the fallback everywhere. Team ids: whalers, tigers, nordiques, americans, north-stars,
// golden-seals, scouts.
//
// A team can also have any number of EXTRA logos (jersey crests, alternates, ...) listed in EXTRA_LOGOS.
// Each extra has these properties:
//   file   the image in site/img/teams/
//   kind   'jersey' (the main crest on that season's jersey), 'alternate' (an alternate jersey crest),
//          or 'other' (anything else: throwback, event, ...)
//   from   first season it applies to, like '2024-fall' (optional; none means from the start)
//   to     last season it applies to (optional; none means still current)
//   label  what it is, for team pages, like 'Home jersey' (optional)
// Several extras can apply to the same season; each kind is looked up on its own.
//
// Example:
//   export const EXTRA_LOGOS = {
//     whalers: [
//       { file: 'whalers-jersey-2024.png', kind: 'jersey', from: '2024-fall', label: 'Home jersey' },
//       { file: 'whalers-alt-2024.png', kind: 'alternate', from: '2024-fall', to: '2025-fall', label: 'Alternate jersey' },
//     ],
//   };

export const EXTRA_LOGOS = {};

/** Orders seasons in time: Spring comes before Fall of the same year. Season ids look like "2026-fall". */
export function seasonOrder(id) {
  const m = /^(\d{4})-(spring|fall)/i.exec(id || '');
  return m ? Number(m[1]) + (m[2].toLowerCase() === 'fall' ? 0.5 : 0) : Infinity;
}

const applies = (logo, seasonId) =>
  (!logo.from || seasonOrder(logo.from) <= seasonOrder(seasonId)) && (!logo.to || seasonOrder(seasonId) <= seasonOrder(logo.to));

/** The team's primary logo file. */
export const primaryFile = (teamId) => `${teamId}.png`;

/** Extra logos that apply to a season, optionally of one kind, newest first. */
export function extraLogos(teamId, seasonId, kind, extras = EXTRA_LOGOS) {
  return (extras[teamId] || [])
    .filter((l) => (!kind || l.kind === kind) && applies(l, seasonId))
    .sort((a, b) => seasonOrder(b.from || '0000-spring') - seasonOrder(a.from || '0000-spring'));
}

/**
 * The file to show: the primary logo, or (for kind 'jersey' or 'alternate' with a season) that season's
 * extra logo of that kind, falling back to the primary.
 */
export function logoFile(teamId, seasonId = '', kind = 'primary', extras = EXTRA_LOGOS) {
  if (kind === 'primary' || !seasonId) return primaryFile(teamId);
  const hit = extraLogos(teamId, seasonId, kind, extras)[0];
  return hit ? hit.file : primaryFile(teamId);
}

export const teamLogo = (teamId, cls = '', seasonId = '', kind = 'primary') =>
  `<img class="tl ${cls}" src="img/teams/${encodeURIComponent(logoFile(teamId, seasonId, kind))}" alt="" loading="lazy" onerror="if(this.dataset.f){this.remove()}else{this.dataset.f=1;this.src='img/teams/${encodeURIComponent(primaryFile(teamId))}'}">`;

// ---------------------------------------------------------------------------
// Team colors. Same idea as logos: an all-time default per team, plus seasonal overrides.
//
// TEAM_COLORS      all-time colors: primary (main color) and alternate (second color).
// SEASON_COLORS    per team, a list of { from, to, primary, alternate } like EXTRA_LOGOS; the newest match wins.
//                  Leave out `to` for "still current". Anything left out falls back to the all-time colors.
//
export const TEAM_COLORS = {
  whalers: { primary: '#14284b', alternate: '#3dbb7b' },
  tigers: { primary: '#f5c400', alternate: '#111111' },
  nordiques: { primary: '#8fc7ee', alternate: '#d6232a' },
  americans: { primary: '#c8102e', alternate: '#1d4f9f' },
  'north-stars': { primary: '#0b6b3a', alternate: '#f5d000' },
  'golden-seals': { primary: '#0f8b8d', alternate: '#f5b800' },
  scouts: { primary: '#7a1f2b', alternate: '#f5c400' },
  'mighty-ducks': { primary: '#00685f', alternate: '#111111' },
  maroons: { primary: '#8a3548', alternate: '#ffffff' },
};

// Fall 2026 jerseys. Add a new entry (with from/to) when a team changes colors for a season.
// The Whalers had no change noted, so they use their all-time colors.
export const SEASON_COLORS = {
  nordiques: [{ from: '2026-fall', to: '2026-fall', primary: '#b4975a', alternate: '#111111' }],
  'golden-seals': [{ from: '2026-fall', to: '2026-fall', primary: '#f4a259', alternate: '#111111' }],
  americans: [{ from: '2026-fall', to: '2026-fall', primary: '#c8102e', alternate: '#ffffff' }],
  tigers: [{ from: '2026-fall', to: '2026-fall', primary: '#6bb7e8', alternate: '#14305e' }],
  'north-stars': [{ from: '2026-fall', to: '2026-fall', primary: '#ffffff', alternate: '#0b6b3a' }],
  scouts: [{ from: '2026-fall', to: '2026-fall', primary: '#111111', alternate: '#d6232a' }],
};

const FALLBACK_COLORS = { primary: '#1b2a3a', alternate: '#ffffff' };

/** { primary, alternate } for a team in a season (seasonal override, else all-time, else a neutral navy). */
export function teamColors(teamId, seasonId = '') {
  const hit = seasonId
    ? (SEASON_COLORS[teamId] || [])
        .filter((c) => applies(c, seasonId))
        .sort((a, b) => seasonOrder(b.from || '0000-spring') - seasonOrder(a.from || '0000-spring'))[0]
    : null;
  const base = TEAM_COLORS[teamId] || FALLBACK_COLORS;
  return { primary: hit?.primary || base.primary, alternate: hit?.alternate || base.alternate };
}

/**
 * Round player placeholder: the jersey number (or first initial) in the team's colors (primary background,
 * alternate text). A photo at players/<playerId>.jpg covers it when one exists.
 */
export function playerAvatar({ playerId, name, jersey, teamId, seasonId, size = '' }, esc = (x) => x) {
  const c = teamColors(teamId, seasonId);
  return `<span class="pl-av ${size}" aria-hidden="true" style="background:${c.primary};color:${c.alternate}">${esc(jersey || (name || '?').slice(0, 1).toUpperCase())}<img src="players/${encodeURIComponent(playerId)}.jpg" alt="" loading="lazy" onerror="this.remove()"></span>`;
}
