// Stats page: leaderboards (per game by default, or totals) and full sortable tables.
// Plain JavaScript, no build step. Called from app.js with the shared helpers.

const RATE_KEYS = [['goals', 'gpg'], ['assists', 'apg'], ['points', 'ppg'], ['pim', 'pimpg']];

import { playerAvatar, teamLogo } from './teams.js';

export async function pageStats(ctx, id, mode = {}) {
  const { app, api, esc, n2, pickSeason, seasonPicker, seasonNote, teamNames, byPlayer, empty } = ctx;
  const { seasons, season } = await pickSeason(id);
  if (!season) return empty();
  const gameType = mode.playoffs ? 'PLAYOFF' : 'REGULAR';
  const which = mode.subs ? 'sub' : 'rostered';
  const [data, names, rosterData] = await Promise.all([api(`/seasons/${season.id}/players?gameType=${gameType}`), teamNames(season.id), api(`/seasons/${season.id}/rosters`).catch(() => ({ rosters: [] }))]);
  // Jersey numbers for the placeholder avatar. A photo at img/players/<playerId>.jpg replaces it when one exists.
  const jerseyOf = {};
  for (const r of rosterData.rosters || []) if (r.jersey) jerseyOf[r.playerId] = r.jersey;
  // A player's own team this season (latest roster stint), not the teams they subbed for.
  const homeTeam = {};
  for (const r of [...(rosterData.rosters || [])].sort((a, b) => ((a.endDate || '9') < (b.endDate || '9') ? -1 : 1))) homeTeam[r.playerId] = r.teamId;
  const avatar = (p, size = '') => playerAvatar({ playerId: p.playerId, name: p.name, jersey: jerseyOf[p.playerId], teamId: homeTeam[p.playerId] || (which === 'sub' ? undefined : [...p.teams][0]), seasonId: season.id, size }, esc);
  const all = byPlayer(data.players, which);
  const skaters = all.filter((p) => !p.isGoalie);
  const goalies = all.filter((p) => p.isGoalie && p.t.gs > 0);
  for (const p of skaters) for (const [k, r] of RATE_KEYS) p.t[r] = p.t.gp ? p.t[k] / p.t.gp : NaN;
  const hasGp = skaters.some((p) => p.t.gp > 0);
  const minGp = Math.max(1, Math.floor(Math.max(0, ...skaters.map((p) => p.t.gp)) / 3));
  const minGs = Math.max(1, Math.floor(Math.max(0, ...goalies.map((p) => p.t.gs)) / 3));
  const teamOf = (p) => (which === 'sub' ? (homeTeam[p.playerId] ? names[homeTeam[p.playerId]] || homeTeam[p.playerId] : 'Sub') : [...p.teams].map((t) => names[t] || t).join(' / '));
  const link = (p) => `<a href="#/player/${esc(p.playerId)}">${esc(p.name)}</a>`;
  const num = (x) => (Number.isFinite(x) ? x : -Infinity);

  // ---- leaders: one card, switch the stat with the chips (like a sports app) ----
  const sk = (title, chip, key, rate, label) => ({ title, chip, kind: 'skater', key, rate, label });
  const leaderDefs = [
    sk('Points', 'PTS', 'points', 'ppg', 'PTS'),
    sk('Goals', 'G', 'goals', 'gpg', 'G'),
    sk('Assists', 'A', 'assists', 'apg', 'A'),
    sk('Penalty minutes', 'PIM', 'pim', 'pimpg', 'PIM'),
    { title: 'Goalie wins', chip: 'W', kind: 'goalie', key: 'w', dir: -1 },
    { title: `Goals against average (min ${minGs} GS)`, chip: 'GAA', kind: 'goalie', key: 'gaa', dir: 1, min: true },
    { title: 'Shutouts', chip: 'SO', kind: 'goalie', key: 'so', dir: -1 },
  ];
  let leadKey = 'points';
  let perGame = hasGp;
  const leaderRows = (d) => {
    if (d.kind === 'skater') {
      const rate = perGame && hasGp;
      const pool = skaters.filter((p) => p.t[d.key] > 0 && (!rate || p.t.gp >= minGp));
      const sorted = pool.sort((a, b) => (rate ? num(b.t[d.rate]) - num(a.t[d.rate]) : b.t[d.key] - a.t[d.key]) || b.t.points - a.t.points || a.name.localeCompare(b.name)).slice(0, 10);
      return sorted.map((p) => ({ p, big: rate ? n2(p.t[d.rate]) : p.t[d.key], sub: rate ? `${p.t[d.key]} ${d.label} in ${p.t.gp} GP` : p.t.gp ? `${p.t.gp} GP` : '' }));
    }
    const pool = goalies.filter((p) => (d.min ? p.t.gs >= minGs : p.t[d.key] > 0));
    return pool.sort((a, b) => d.dir * (a.t[d.key] - b.t[d.key]) || b.t.w - a.t.w || a.name.localeCompare(b.name)).slice(0, 10)
      .map((p) => ({ p, big: d.key === 'gaa' ? n2(p.t.gaa) : p.t[d.key], sub: d.key === 'w' ? `${p.t.w}-${p.t.l}` : `${p.t.gs} GS` }));
  };
  const drawLeaders = () => {
    const d = leaderDefs.find((x) => x.key === leadKey) || leaderDefs[0];
    const rows = leaderRows(d);
    const title = d.kind === 'skater' && perGame && hasGp ? `${d.title} per game (min ${minGp} GP)` : d.title;
    document.getElementById('lead').innerHTML = `<div class="sx-chips lead-chips" role="group" aria-label="Choose the stat">${leaderDefs.map((x) => `<button type="button" data-lead="${x.key}" class="${x.key === leadKey ? 'on' : ''}">${esc(x.chip)}</button>`).join('')}</div>
      <div class="card"><h3>${esc(title)}</h3>${rows.length ? `<table><tbody>${rows.map((r, i) => `<tr><td class="rank">${i + 1}</td><td class="l who"><div class="who-in">${avatar(r.p)}<span class="who-t">${link(r.p)}<small class="muted">${esc(teamOf(r.p))}</small></span></div></td><td><b>${r.big}</b></td><td class="muted">${esc(r.sub)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted pad">Nobody yet.</p>'}</div>`;
    const seg = document.getElementById('rate-seg');
    if (seg) {
      seg.style.visibility = d.kind === 'skater' ? 'visible' : 'hidden';
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b.dataset.rate === 'pg') === perGame));
    }
  };

  // ---- full tables --------------------------------------------------------
  // Each column: k (key), t (header), title, v (sortable value), f (display). First entries are fixed.
  const skCols = [
    { k: 'gp', t: 'GP', v: (p) => p.t.gp, f: (p) => (p.t.gp ? `<button type="button" class="gp-link" data-gp="${esc(p.playerId)}" title="Show the games">${p.t.gp}</button>` : '–'), always: true },
    { k: 'goals', t: 'G', v: (p) => p.t.goals, f: (p) => p.t.goals },
    { k: 'gpg', t: 'G/GP', title: 'Goals per game played', v: (p) => p.t.gpg, f: (p) => (p.t.gp ? n2(p.t.gpg) : '–') },
    { k: 'assists', t: 'A', v: (p) => p.t.assists, f: (p) => p.t.assists },
    { k: 'apg', t: 'A/GP', title: 'Assists per game played', v: (p) => p.t.apg, f: (p) => (p.t.gp ? n2(p.t.apg) : '–') },
    { k: 'points', t: 'PTS', title: 'Points', v: (p) => p.t.points, f: (p) => p.t.points, strong: true },
    { k: 'ppg', t: 'PTS/GP', title: 'Points per game played', v: (p) => p.t.ppg, f: (p) => (p.t.gp ? n2(p.t.ppg) : '–'), strong: true },
    { k: 'pim', t: 'PIM', title: 'Penalty minutes', v: (p) => p.t.pim, f: (p) => p.t.pim },
    { k: 'pimpg', t: 'PIM/GP', title: 'Penalty minutes per game played', v: (p) => p.t.pimpg, f: (p) => (p.t.gp ? n2(p.t.pimpg) : '–') },
  ];
  const gCols = [
    { k: 'gs', t: 'GS', title: 'Games started', v: (p) => p.t.gs, f: (p) => (p.t.gs ? `<button type="button" class="gp-link" data-gp="${esc(p.playerId)}" title="Show the games">${p.t.gs}</button>` : p.t.gs), always: true },
    { k: 'w', t: 'W', v: (p) => p.t.w, f: (p) => p.t.w },
    { k: 'l', t: 'L', v: (p) => p.t.l, f: (p) => p.t.l },
    { k: 'ga', t: 'GA', v: (p) => p.t.ga, f: (p) => p.t.ga },
    { k: 'gaa', t: 'GAA', title: 'Goals against average (lower is better)', v: (p) => p.t.gaa, f: (p) => n2(p.t.gaa), strong: true, asc: true },
    { k: 'so', t: 'SO', title: 'Shutouts', v: (p) => p.t.so, f: (p) => p.t.so },
  ];

  const tableHtml = (id, cols, noun) => `<div class="sx" id="${id}">
      <div class="card"><table class="sx-tbl"><thead></thead><tbody></tbody></table></div></div>`;

  function mount(id, cols, list, firstHead, defaultSort, qualifies) {
    const root = document.getElementById(id);
    if (!root) return;
    const thead = root.querySelector('thead');
    const tbody = root.querySelector('tbody');
    let sort = { ...defaultSort };
    const byKey = Object.fromEntries(cols.map((c) => [c.k, c]));
    const draw = () => {
      const col = byKey[sort.k];
      const dir = sort.dir; // 1 ascending, -1 descending
      const rows = [...list].sort((a, b) => {
        // When ranking by a per-game rate, players under the games minimum go after those who qualify.
        const qa = qualifies ? qualifies(a, sort.k) : true, qb = qualifies ? qualifies(b, sort.k) : true;
        if (qa !== qb) return qa ? -1 : 1;
        const x = col.v(a), y = col.v(b);
        const d = (Number.isFinite(x) ? x : dir === 1 ? Infinity : -Infinity) - (Number.isFinite(y) ? y : dir === 1 ? Infinity : -Infinity);
        return (d ? d * dir : 0) || b.t.points - a.t.points || a.name.localeCompare(b.name);
      });
      thead.innerHTML = `<tr><th class="rank">#</th><th class="l">${firstHead}</th><th class="l">Team</th>${cols.map((c) => `<th data-k="${c.k}" class="sortable${c.strong ? ' strong' : ''}${c.k === sort.k ? ' sorted' : ''}" title="${esc(c.title || '')}" aria-sort="${c.k === sort.k ? (dir === 1 ? 'ascending' : 'descending') : 'none'}" role="columnheader" tabindex="0">${esc(c.t)}<i class="arr">${c.k === sort.k ? (dir === 1 ? '▲' : '▼') : ''}</i></th>`).join('')}</tr>`;
      tbody.innerHTML = rows.map((p, i) => `<tr><td class="rank">${i + 1}</td><td class="l"><div class="who-in">${avatar(p, 'sm')}${link(p)}</div></td><td class="l muted">${esc(teamOf(p))}</td>${cols.map((c) => `<td data-k="${c.k}" class="${c.k === sort.k ? 'sorted ' : ''}${c.strong ? 'strong' : ''}">${c.f(p)}</td>`).join('')}</tr>`).join('');
    };
    const pick = (k) => {
      const c = byKey[k];
      if (!c) return;
      sort = sort.k === k ? { k, dir: -sort.dir } : { k, dir: c.asc ? 1 : -1 };
      draw();
    };
    root.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-k]');
      if (th) pick(th.dataset.k);
    });
    root.addEventListener('keydown', (e) => {
      const th = e.target.closest('th[data-k]');
      if (th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(th.dataset.k); }
    });
    draw();
  }

  // ---- page ---------------------------------------------------------------
  const q = (extra) => `#/stats/${esc(season.id)}${extra}`;
  const poPart = mode.playoffs ? '/playoffs' : '';
  app.innerHTML = `<h1>Stats</h1>
    <div class="bar">${seasonPicker(seasons, season, 'stats')}
      <span class="seg"><button data-go="${q('')}" class="${!mode.playoffs ? 'on' : ''}">Regular season</button><button data-go="${q('/playoffs')}" class="${mode.playoffs ? 'on' : ''}">Playoffs</button></span>
      <span class="seg"><button data-go="${q(poPart)}" class="${!mode.subs ? 'on' : ''}">Rostered players</button><button data-go="${q(poPart + '/subs')}" class="${mode.subs ? 'on' : ''}">Subs</button></span></div>
    ${seasonNote(season)}
    ${!hasGp && skaters.length ? '<p class="note">This season\'s old sheet did not record games played, so per-game numbers are not available.</p>' : ''}
    ${mode.subs ? '<p class="muted">Stats earned as a sub are kept separate from a player\'s regular stats.</p>' : ''}
    ${skaters.length || goalies.length ? `<div class="bar"><h2 style="margin:0">Leaders</h2>${hasGp ? '<span class="seg" id="rate-seg"><button type="button" data-rate="pg">Per game</button><button type="button" data-rate="tot">Totals</button></span>' : ''}</div><div id="lead"></div>` : '<p class="muted">No stats recorded for this selection.</p>'}
    ${skaters.length ? `<h2>All skaters</h2>${tableHtml('sk-tbl', skCols)}` : ''}
    ${goalies.length ? `<h2>All goalies</h2>${tableHtml('g-tbl', gCols)}` : ''}`;

  if (document.getElementById('lead')) {
    drawLeaders();
    document.getElementById('lead').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-lead]');
      if (!b) return;
      leadKey = b.dataset.lead;
      drawLeaders();
    });
    const seg = document.getElementById('rate-seg');
    if (seg) seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-rate]');
      if (!b) return;
      perGame = b.dataset.rate === 'pg';
      drawLeaders();
    });
  }
  const rateKeys = new Set(RATE_KEYS.map((r) => r[1]));
  mount('sk-tbl', skCols, skaters, 'Player', hasGp ? { k: 'ppg', dir: -1 } : { k: 'points', dir: -1 }, hasGp ? (p, k) => !rateKeys.has(k) || p.t.gp >= minGp : null);
  mount('g-tbl', gCols, goalies, 'Goalie', { k: 'gaa', dir: 1 }, (p, k) => k !== 'gaa' || p.t.gs >= minGs);
  if (hasGp && skaters.some((p) => p.t.gp < minGp)) {
    document.getElementById('sk-tbl').insertAdjacentHTML('afterend', `<p class="muted legend">Sorting by a per-game stat lists players with at least ${minGp} GP first.</p>`);
  }

  // ---- click GP: little pop-out with every game and the team the player played for ----
  const closePop = () => document.querySelector('.gp-pop')?.remove();
  const dateOf = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const onClick = async (e) => {
    const b = e.target.closest('button[data-gp]');
    if (!b) {
      if (e.target.closest('.gp-x') || !e.target.closest('.gp-pop')) closePop();
      return;
    }
    closePop();
    const id = b.dataset.gp;
    const row = all.find((x) => x.playerId === id);
    const pop = document.createElement('div');
    pop.className = 'gp-pop';
    pop.innerHTML = '<p class="muted">Loading&hellip;</p>';
    const r = b.getBoundingClientRect();
    pop.style.top = `${window.scrollY + r.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(window.scrollX + r.left - 20, window.scrollX + document.documentElement.clientWidth - 400))}px`;
    document.body.append(pop);
    try {
      const d = await api(`/players/${encodeURIComponent(id)}`);
      const games = d.games.filter((g) => g.seasonId === season.id && g.gameType === gameType && g.isSub === (which === 'sub')).sort((a, c) => (a.date < c.date ? -1 : 1));
      pop.innerHTML = `<div class="gp-pop-h"><b>${esc(row?.name || d.player.displayName)}</b> <span class="muted">${which === 'sub' ? 'sub games' : 'games'}, ${esc(season.name)}</span><button type="button" class="gp-x" aria-label="Close">&times;</button></div>
        ${games.length ? `<table><tbody>${games.map((g) => `<tr><td class="l"><a href="#/game/${esc(g.gameId)}">${esc(dateOf(g.date))}</a></td><td class="l">vs ${esc(names[g.opponentId] || g.opponentId)}</td><td class="l">${which === 'sub' ? 'for ' : ''}${teamLogo(g.teamId, 'tl-row', season.id)}${esc(names[g.teamId] || g.teamId)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No games recorded.</p>'}`;
    } catch {
      pop.innerHTML = '<p class="muted">Could not load the games.</p>';
    }
  };
  document.addEventListener('click', onClick);
  const onKey = (e) => { if (e.key === 'Escape') closePop(); };
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', () => { closePop(); document.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey); }, { once: true });
}
