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

// The commissioner edits all of this on the site (Manage teams); it is stored in the database and loaded
// by loadTeamStyles() when a page opens. EXTRA_LOGOS and SEASON_COLORS are filled from it. If the database
// cannot be reached the built-in primary logos and all-time colors below still work.
export const EXTRA_LOGOS = {};

/** Orders seasons in time: Spring comes before Fall of the same year. Season ids look like "2026-fall". */
export function seasonOrder(id) {
  const m = /^(\d{4})-(spring|fall)/i.exec(id || '');
  return m ? Number(m[1]) + (m[2].toLowerCase() === 'fall' ? 0.5 : 0) : Infinity;
}

const applies = (logo, seasonId) =>
  (!logo.from || seasonOrder(logo.from) <= seasonOrder(seasonId)) && (!logo.to || seasonOrder(seasonId) <= seasonOrder(logo.to));

/** The team's primary logo file. */
export const primaryFile = (teamId) => PRIMARY_LOGOS[teamId] || `${teamId}.png`;

// An all-time logo uploaded for a team replaces the built-in primary one.
const PRIMARY_LOGOS = {};

/** Image address for a logo file: a bare name lives in img/teams/, anything with a folder is relative to the site. */
export const logoSrc = (file) => (String(file).includes('/') ? file : `img/teams/${file}`);

/** Extra logos that apply to a season, optionally of one kind, newest first. */
export function extraLogos(teamId, seasonId, kind, extras = EXTRA_LOGOS) {
  return (extras[teamId] || [])
    .filter((l) => (!kind || l.kind === kind) && applies(l, seasonId))
    .sort((a, b) => seasonOrder(b.from || '0000-spring') - seasonOrder(a.from || '0000-spring'));
}

// The season the site treats as current (the newest listed one); set by loadTeamStyles().
let CURRENT_SEASON = '';
export const setCurrentSeason = (id) => { CURRENT_SEASON = id || ''; };

/** The team's current main logo: a Main logo whose seasons include the current season (newest start wins), if any. */
export function currentLogo(teamId, extras = EXTRA_LOGOS, seasonId = CURRENT_SEASON) {
  if (!seasonId) return undefined;
  return extraLogos(teamId, seasonId, 'jersey', extras)[0];
}

/**
 * The file to show: the primary logo, or (for kind 'jersey' or 'alternate' with a season) that season's
 * extra logo of that kind, falling back to the primary.
 */
export function logoFile(teamId, seasonId = '', kind = 'primary', extras = EXTRA_LOGOS) {
  // No season given: the team's current main logo, else the all-time logo.
  if (kind === 'primary' && !seasonId) return currentLogo(teamId, extras)?.file || primaryFile(teamId);
  if (kind === 'primary' || !seasonId) return primaryFile(teamId);
  const hit = extraLogos(teamId, seasonId, kind, extras)[0];
  return hit ? hit.file : primaryFile(teamId);
}

export const teamLogo = (teamId, cls = '', seasonId = '', kind = 'primary') =>
  `<img class="tl ${cls}" src="${logoSrc(logoFile(teamId, seasonId, kind))}" alt="" loading="lazy" onerror="if(this.dataset.f){this.remove()}else{this.dataset.f=1;this.src='${logoSrc(primaryFile(teamId))}'}">`;

// ---------------------------------------------------------------------------
// Team colors. Same idea as logos: an all-time default per team, plus seasonal overrides.
//
// TEAM_COLORS      all-time colors: primary (main color) and alternate (second color).
// SEASON_COLORS    per team, a list of { from, to, primary, alternate }; the newest match wins.
//                  `to` missing means "still current". Anything left out falls back to the all-time colors.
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

// Seasonal colors (a jersey change for one season or more) come from the database; see setTeamStyles().
export const SEASON_COLORS = {};

/**
 * Put the database's logo and color entries to use (the list from GET /team-styles).
 * kind 'colors' without seasons is the all-time color; with seasons it is a seasonal override.
 * kind 'primary' without seasons replaces the built-in primary logo.
 */
export function setTeamStyles(styles = []) {
  for (const o of [EXTRA_LOGOS, SEASON_COLORS, PRIMARY_LOGOS]) for (const k of Object.keys(o)) delete o[k];
  for (const st of styles) {
    const seasonal = st.from || st.to;
    if (st.kind === 'colors') {
      if (seasonal) (SEASON_COLORS[st.teamId] ||= []).push({ from: st.from, to: st.to, primary: st.primary, alternate: st.alternate });
      else TEAM_COLORS[st.teamId] = { ...(TEAM_COLORS[st.teamId] || FALLBACK_COLORS), ...(st.primary ? { primary: st.primary } : {}), ...(st.alternate ? { alternate: st.alternate } : {}) };
    } else if (st.logo) {
      if (st.kind === 'primary' && !seasonal) PRIMARY_LOGOS[st.teamId] = st.logo;
      else (EXTRA_LOGOS[st.teamId] ||= []).push({ file: st.logo, kind: st.kind, from: st.from, to: st.to, label: st.label });
    }
  }
}

/** Fetch the team styles once, before the first page draws. Never blocks the site for long or fails it. */
export async function loadTeamStyles(apiUrl) {
  try {
    const opts = { signal: AbortSignal.timeout(3000), cache: 'no-cache' };
    const [r, sr] = await Promise.all([fetch(`${apiUrl}/team-styles`, opts), fetch(`${apiUrl}/seasons`, opts).catch(() => null)]);
    if (sr?.ok) setCurrentSeason((await sr.json()).seasons?.[0]?.id);
    if (r.ok) setTeamStyles((await r.json()).styles);
  } catch {
    /* keep the built-in defaults */
  }
}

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

/** The brighter of a team's two colors, for edges and tints on dark backgrounds (Whalers navy would vanish). */
export function accentColor(teamId, seasonId = '') {
  const lum = (h) => { const n = parseInt(h.replace('#', '').padEnd(6, '0').slice(0, 6), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
  const c = teamColors(teamId, seasonId);
  return lum(c.primary) >= 70 || lum(c.primary) >= lum(c.alternate) ? c.primary : c.alternate;
}
