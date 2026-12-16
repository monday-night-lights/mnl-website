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
