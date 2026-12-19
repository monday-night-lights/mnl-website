// Stars of the week: one ballot per game night. Plain JavaScript, no build step.
import { teamLogo, playerAvatar } from './teams.js';

const ICONS = ['\u2B50', '\u2B50\u2B50', '\u2B50\u2B50\u2B50'];
const RANK = ['1st star', '2nd star', '3rd star'];

/**
 * Players who took part in a night, grouped by team (in the order the teams played).
 * Each team lists its drafted players in draft order, subs after them, goalies last.
 */
/** "2G 1A · 2 PIM · SO": goals and assists for skaters (goalies only if they have some), PIM and shutouts only when there are any. */
export function statLine(c) {
  const t = c.stats;
  if (!t) return '';
  const bits = [];
  if (!c.goalie || t.g || t.a) bits.push(`${t.g}G ${t.a}A`);
  if (c.goalie) bits.push(`${t.ga} GA`);
  if (t.pim) bits.push(`${t.pim} PIM`);
  if (t.so) bits.push(t.so > 1 ? `${t.so} SO` : 'SO');
  return bits.join(' \u00B7 ');
}

export function starCandidates(players, rosters = [], teamIds = []) {
  const draft = new Map();
  for (const r of rosters) {
    const key = `${r.teamId}|${r.playerId}`;
    const round = r.draftRound === 'G' ? 99 : Number(r.draftRound) || 0;
    if (round && !draft.has(key)) draft.set(key, [round, r.draftPick || 0]);
  }
  const rank = (c) => draft.get(`${c.teamId}|${c.playerId}`) || [98, 0];
  const goalie = (c) => (c.goalie ? 1 : 0);
  const order = (a, b) => goalie(a) - goalie(b) || rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1] || a.name.localeCompare(b.name);
  const all = players.map((p) => ({ id: p.pickId || p.playerId, playerId: p.playerId, name: p.displayName, teamId: p.teamId, goalie: p.role === 'GOALIE', stats: p.stats }));
  return teamIds.map((teamId) => ({ teamId, players: all.filter((c) => c.teamId === teamId).sort(order) }));
}

export async function pageStars(ctx, seasonId, date) {
  const { app, esc, fresh, api } = ctx;
  const { seasons, season } = await ctx.pickSeason(seasonId);
  if (!season) return ctx.empty();
  const { nights } = await fresh(`/seasons/${season.id}/stars`);
  const head = (extra = '') => `<h1>Stars of the week</h1><div class="bar">${ctx.seasonPicker(seasons, season, 'stars')}${extra}</div>`;
  if (!nights.length) {
    app.innerHTML = `${head()}<p class="muted">No finished games in ${esc(season.name)} yet.</p>`;
    return;
  }
  const night = nights.find((n) => n.date === date) || nights[0];
  const picker = `<select class="pick" data-star-night aria-label="Game night">${nights.map((n) => `<option value="${esc(n.date)}"${n.date === night.date ? ' selected' : ''}>${esc(ctx.longDate(n.date))}</option>`).join('')}</select>`;

  const [detail, rosterData, teamData] = await Promise.all([
    fresh(`/seasons/${season.id}/stars/${night.date}`),
    api(`/seasons/${season.id}/rosters`).catch(() => ({ rosters: [] })),
    api(`/seasons/${season.id}/standings`).catch(() => ({ teams: [] })),
  ]);
  const teamName = (id) => (teamData.teams.find((t) => t.id === id) || {}).name || id;
  const teamOf = Object.fromEntries(detail.players.map((p) => [p.playerId, p.teamId]));
  const starTeam = (s) => s.teamId || teamOf[s.playerId];

  const result = night.stars
    ? `<div class="st-podium">${night.stars.map((s, i) => `<div class="st-star"><div class="st-icons" aria-label="${RANK[i]}">${ICONS[i]}</div><div class="st-rank">${RANK[i]}</div>${starTeam(s) ? teamLogo(starTeam(s), '', season.id) : ''}<a class="st-name" href="#/player/${esc(s.playerId)}">${esc(s.displayName)}</a><div class="muted st-pts">${s.points} pts${starTeam(s) ? ` &middot; ${esc(teamName(starTeam(s)))}` : ''}</div></div>`).join('')}</div>`
    : `<div class="st-wait"><b>${night.voteCount} of ${night.minVotes} votes</b><div class="muted">${night.open ? `The stars are shown once ${night.minVotes} players have voted.` : 'Voting closed before enough players voted, so there are no stars for this week.'}</div></div>`;

  app.innerHTML = `${head(picker)}<div class="st-sub"></div>${result}<div class="st-vote" id="st-vote"></div>`;
  app.querySelector('[data-star-night]').addEventListener('change', (e) => { location.hash = `#/stars/${season.id}/${e.target.value}`; });
  if (!night.open) document.getElementById('st-vote').innerHTML = '<p class="muted st-note">Voting for this week is closed.</p>';
  else wireVote(ctx, season, night.date, detail, rosterData.rosters || [], teamName, () => pageStars(ctx, seasonId, date).catch(() => {}));
}

async function wireVote(ctx, season, date, detail, rosters, teamName, rerender) {
  const box = document.getElementById('st-vote');
  if (!box) return;
  const { esc } = ctx;
  // Loaded here so the pure helpers above can be imported without a browser (tests).
  const [{ currentUser }, { call, me }, { toast }] = await Promise.all([import('./auth.js'), import('./api-auth.js'), import('./account.js')]);
  if (!currentUser()) {
    box.innerHTML = `<button class="btn primary" data-act="signin" data-return="#/stars/${esc(season.id)}/${esc(date)}">Sign in to vote</button><p class="muted st-note">Every league player gets a vote.</p>`;
    return;
  }
  let who, mine;
  try {
    who = await me();
    if (!who.player) {
      box.innerHTML = '<p class="muted">Your email is not linked to a league player yet, so you can\'t vote. Ask the commissioner to link it.</p>';
      return;
    }
    mine = (await call('GET', `/seasons/${encodeURIComponent(season.id)}/stars/${date}/my-vote`)).picks;
  } catch { return; }

  const groups = starCandidates(detail.players, rosters, detail.teamIds)
    .map((t) => ({ ...t, players: t.players.filter((c) => c.playerId !== who.player.id) })).filter((t) => t.players.length);
  const byId = new Map(groups.flatMap((t) => t.players.map((c) => [c.id, c])));
  const picks = [0, 1, 2].map((i) => (mine && byId.has(mine[i]) ? mine[i] : ''));
  // Jersey numbers from the roster: "Andy Femminineo - #25", with the player's badge or photo to the left.
  const jerseyOf = {};
  for (const r of rosters) if (r.jersey) jerseyOf[`${r.teamId}|${r.playerId}`] = r.jersey;
  const label = (c) => {
    const jersey = jerseyOf[`${c.teamId}|${c.playerId}`];
    return `<span class="st-who">${playerAvatar({ playerId: c.playerId, name: c.name, jersey, teamId: c.teamId, seasonId: season.id, size: 'sm' }, esc)}<span class="st-line"><span class="st-nm">${esc(c.name)}${jersey ? ` <span class="jn">#${esc(jersey)}</span>` : ''}${c.goalie ? ' <span class="tag">G</span>' : ''}</span>${statLine(c) ? `<small class="muted st-stat">${esc(statLine(c))}</small>` : ''}</span></span>`;
  };

  const draw = () => {
    box.innerHTML = `<h2>${mine ? 'Change your vote' : 'Cast your vote'}</h2>
      <div class="st-slots">${[0, 1, 2].map((i) => {
        const c = byId.get(picks[i]);
        return `<div class="st-slot"><div class="st-slot-l"><span>${ICONS[i]}</span><small>${RANK[i]}</small></div>
          <button type="button" class="st-pick${c ? '' : ' empty'}" data-i="${i}">${c ? label(c) : '<span>Choose a player</span>'}<span class="caret">&#9662;</span></button></div>`;
      }).join('')}</div>
      <button type="button" class="btn primary" id="st-submit">${mine ? 'Update vote' : 'Submit vote'}</button>
      <p class="muted st-note">You can't vote for yourself. You can change your vote any time.</p>`;
    box.querySelectorAll('.st-pick').forEach((b) => b.addEventListener('click', () => choose(Number(b.dataset.i))));
    box.querySelector('#st-submit').addEventListener('click', async () => {
      if (picks.some((p) => !p)) return toast('Pick all three stars', true);
      try {
        await call('POST', `/seasons/${encodeURIComponent(season.id)}/stars/${date}/vote`, { picks });
        toast('Vote saved');
        rerender();
      } catch (err) { toast(err.message, true); }
    });
  };

  const choose = (i) => {
    const modal = document.createElement('div');
    modal.className = 'st-modal';
    const list = groups.map((t) => `<div class="st-head">${teamLogo(t.teamId, 'tl-row', season.id)}<span>${esc(teamName(t.teamId))}</span></div>${t.players.map((p) => {
      const taken = picks.includes(p.id) && picks[i] !== p.id;
      return `<button type="button" class="st-opt${picks[i] === p.id ? ' on' : ''}" data-id="${esc(p.id)}"${taken ? ' disabled' : ''}>${label(p)}</button>`;
    }).join('')}`).join('');
    modal.innerHTML = `<div class="st-panel" role="dialog" aria-label="Pick your ${RANK[i]}"><div class="st-panel-h"><span>${ICONS[i]} Pick your ${RANK[i]}</span><button type="button" aria-label="Close">&times;</button></div><div class="st-list">${list}</div></div>`;
    const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('.st-panel-h button').addEventListener('click', close);
    modal.querySelectorAll('.st-opt').forEach((o) => o.addEventListener('click', () => { picks[i] = o.dataset.id; close(); draw(); }));
    document.body.append(modal);
  };
  draw();
}
