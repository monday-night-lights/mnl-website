// Team logos. Files live in site/img/teams/<team id>.png (ids: whalers, tigers, nordiques, americans,
// north-stars, golden-seals, scouts). A team without a file just shows no logo.

export const teamLogo = (teamId, cls = '') =>
  `<img class="tl ${cls}" src="img/teams/${encodeURIComponent(teamId)}.png" alt="" loading="lazy" onerror="this.remove()">`;
