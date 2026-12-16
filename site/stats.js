// Stats page: leaderboards (per game by default, or totals) and full sortable tables.
// Plain JavaScript, no build step. Called from app.js with the shared helpers.

const RATE_KEYS = [['goals', 'gpg'], ['assists', 'apg'], ['points', 'ppg'], ['pim', 'pimpg']];

export async function pageStats(ctx, id, mode = {}) {
  const { app, api, esc, n2, pickSeason, seasonPicker, seasonNote, teamNames, byPlayer, empty } = ctx;
  const { seasons, season } = await pickSeason(id);
  if (!season) return empty();
  const gameType = mode.playoffs ? 'PLAYOFF' : 'REGULAR';
  const which = mode.subs ? 'sub' : 'rostered';
  const [data, names] = await Promise.all([api(`/seasons/${season.id}/players?gameType=${gameType}`), teamNames(season.id)]);
  const all = byPlayer(data.players, which);
  const skaters = all.filter((p) => !p.isGoalie);
  const goalies = all.filter((p) => p.isGoalie && p.t.gs > 0);
  for (const p of skaters) for (const [k, r] of RATE_KEYS) p.t[r] = p.t.gp ? p.t[k] / p.t.gp : NaN;
  const hasGp = skaters.some((p) => p.t.gp > 0);
  const minGp = Math.max(1, Math.floor(Math.max(0, ...skaters.map((p) => p.t.gp)) / 3));
  const minGs = Math.max(1, Math.floor(Math.max(0, ...goalies.map((p) => p.t.gs)) / 3));
  const teamOf = (p) => [...p.teams].map((t) => names[t] || t).join(' / ') || (which === 'sub' ? 'Sub' : '');
  const link = (p) => `<a href="#/player/${esc(p.playerId)}">${esc(p.name)}</a>`;
  const num = (x) => (Number.isFinite(x) ? x : -Infinity);

  // ---- leaderboards -------------------------------------------------------
  const boardDefs = [
    { title: 'Goals', key: 'goals', rate: 'gpg', label: 'G' },
    { title: 'Assists', key: 'assists', rate: 'apg', label: 'A' },
    { title: 'Points', key: 'points', rate: 'ppg', label: 'PTS' },
    { title: 'Penalty minutes', key: 'pim', rate: 'pimpg', label: 'PIM' },
  ];
  const cmp = (key, tie) => (a, b) => num(b.t[key]) - num(a.t[key]) || b.t[tie] - a.t[tie] || a.name.localeCompare(b.name);
  const board = (title, rows) => (rows.length ? `<div class="card"><h3>${esc(title)}</h3><table><tbody>${rows.join('')}</tbody></table></div>` : '');
  const skaterBoards = (perGame) => boardDefs.map((d) => {
    const pool = skaters.filter((p) => p.t[d.key] > 0 && (!perGame || (hasGp && p.t.gp >= minGp)));
    const sorted = [...pool].sort(perGame ? cmp(d.rate, d.key) : cmp(d.key, 'points')).slice(0, 10);
    const rows = sorted.map((p, i) => `<tr><td class="rank">${i + 1}</td><td class="l">${link(p)} <span class="muted">${esc(teamOf(p))}</span></td><td><b>${perGame ? n2(p.t[d.rate]) : p.t[d.key]}</b></td><td class="muted">${perGame ? `${p.t[d.key]} ${d.label} in ${p.t.gp} GP` : p.t.gp ? `${p.t.gp} GP` : ''}</td></tr>`);
    return board(perGame ? `${d.title} per game (min ${minGp} GP)` : d.title, rows);
  });
  const goalieBoards = () => {
    const top = (list, key, dir, fmt, extra) => list.sort((a, b) => dir * (a.t[key] - b.t[key]) || b.t.w - a.t.w || a.name.localeCompare(b.name)).slice(0, 10)
      .map((p, i) => `<tr><td class="rank">${i + 1}</td><td class="l">${link(p)} <span class="muted">${esc(teamOf(p))}</span></td><td><b>${fmt(p.t[key])}</b></td><td class="muted">${extra(p)}</td></tr>`);
    return [
      board('Goalie wins', top(goalies.filter((p) => p.t.w > 0), 'w', -1, String, (p) => `${p.t.w}-${p.t.l}`)),
      board(`Goals against average (min ${minGs} GS)`, top(goalies.filter((p) => p.t.gs >= minGs), 'gaa', 1, n2, (p) => `${p.t.gs} GS`)),
      board('Shutouts', top(goalies.filter((p) => p.t.so > 0), 'so', -1, String, (p) => `${p.t.gs} GS`)),
    ];
  };

  // ---- full tables --------------------------------------------------------
  // Each column: k (key), t (header), title, v (sortable value), f (display). First entries are fixed.
  const skCols = [
    { k: 'gp', t: 'GP', v: (p) => p.t.gp, f: (p) => p.t.gp || '–', always: true },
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
    { k: 'gs', t: 'GS', title: 'Games started', v: (p) => p.t.gs, f: (p) => p.t.gs, always: true },
    { k: 'w', t: 'W', v: (p) => p.t.w, f: (p) => p.t.w },
    { k: 'l', t: 'L', v: (p) => p.t.l, f: (p) => p.t.l },
    { k: 'ga', t: 'GA', v: (p) => p.t.ga, f: (p) => p.t.ga },
    { k: 'gaa', t: 'GAA', title: 'Goals against average (lower is better)', v: (p) => p.t.gaa, f: (p) => n2(p.t.gaa), strong: true, asc: true },
    { k: 'so', t: 'SO', title: 'Shutouts', v: (p) => p.t.so, f: (p) => p.t.so },
  ];

  const tableHtml = (id, cols, noun) => `<div class="sx" id="${id}">
      <div class="sx-chips" role="group" aria-label="Choose the stat to show">${cols.filter((c) => !c.always).map((c) => `<button type="button" data-k="${c.k}">${esc(c.t)}</button>`).join('')}</div>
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
      thead.innerHTML = `<tr><th class="rank">#</th><th class="l">${firstHead}</th><th class="l">Team</th>${cols.map((c) => `<th data-k="${c.k}" class="sortable${c.strong ? ' strong' : ''}${c.k === sort.k ? ' sorted' : ''}${c.always ? '' : ' opt'}" title="${esc(c.title || '')}" aria-sort="${c.k === sort.k ? (dir === 1 ? 'ascending' : 'descending') : 'none'}" role="columnheader" tabindex="0">${esc(c.t)}<i class="arr">${c.k === sort.k ? (dir === 1 ? '▲' : '▼') : ''}</i></th>`).join('')}</tr>`;
      tbody.innerHTML = rows.map((p, i) => `<tr><td class="rank">${i + 1}</td><td class="l">${link(p)}</td><td class="l muted">${esc(teamOf(p))}</td>${cols.map((c) => `<td data-k="${c.k}" class="${c.k === sort.k ? 'sorted ' : ''}${c.strong ? 'strong' : ''}${c.always ? '' : ' opt'}">${c.f(p)}</td>`).join('')}</tr>`).join('');
      root.querySelectorAll('.sx-chips button').forEach((b) => b.classList.toggle('on', b.dataset.k === sort.k));
      // Phones show one stat column at a time: the one being sorted.
      root.querySelectorAll('[data-k].opt').forEach((el) => el.classList.toggle('mshow', el.dataset.k === sort.k));
    };
    const pick = (k) => {
      const c = byKey[k];
      if (!c) return;
      sort = sort.k === k ? { k, dir: -sort.dir } : { k, dir: c.asc ? 1 : -1 };
      draw();
    };
    root.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-k]');
      const chip = e.target.closest('.sx-chips button');
      if (th) pick(th.dataset.k);
      else if (chip) {
        // Chips pick a stat; tapping the active one flips the order.
        pick(chip.dataset.k);
      }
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
  let perGame = hasGp;
  const drawBoards = () => {
    const html = [...skaterBoards(perGame), ...goalieBoards()].filter(Boolean).join('');
    document.getElementById('boards').innerHTML = html ? `<div class="grid">${html}</div>` : '<p class="muted">No stats recorded for this selection.</p>';
    document.querySelectorAll('#rate-seg button').forEach((b) => b.classList.toggle('on', (b.dataset.rate === 'pg') === perGame));
  };

  app.innerHTML = `<h1>Stats</h1>
    <div class="bar">${seasonPicker(seasons, season, 'stats')}
      <span class="seg"><button data-go="${q('')}" class="${!mode.playoffs ? 'on' : ''}">Regular season</button><button data-go="${q('/playoffs')}" class="${mode.playoffs ? 'on' : ''}">Playoffs</button></span>
      <span class="seg"><button data-go="${q(poPart)}" class="${!mode.subs ? 'on' : ''}">Rostered players</button><button data-go="${q(poPart + '/subs')}" class="${mode.subs ? 'on' : ''}">Subs</button></span>
      ${hasGp ? '<span class="seg" id="rate-seg"><button type="button" data-rate="pg">Per game</button><button type="button" data-rate="tot">Totals</button></span>' : ''}</div>
    ${seasonNote(season)}
    ${!hasGp && skaters.length ? '<p class="note">This season\'s old sheet did not record games played, so per-game numbers are not available.</p>' : ''}
    ${mode.subs ? '<p class="muted">Stats earned as a sub are kept separate from a player\'s regular stats.</p>' : ''}
    <div id="boards"></div>
    ${skaters.length ? `<h2>All skaters</h2>${tableHtml('sk-tbl', skCols)}` : ''}
    ${goalies.length ? `<h2>All goalies</h2>${tableHtml('g-tbl', gCols)}` : ''}`;

  drawBoards();
  const seg = document.getElementById('rate-seg');
  if (seg) seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-rate]');
    if (!b) return;
    perGame = b.dataset.rate === 'pg';
    drawBoards();
  });
  const rateKeys = new Set(RATE_KEYS.map((r) => r[1]));
  mount('sk-tbl', skCols, skaters, 'Player', hasGp ? { k: 'ppg', dir: -1 } : { k: 'points', dir: -1 }, hasGp ? (p, k) => !rateKeys.has(k) || p.t.gp >= minGp : null);
  mount('g-tbl', gCols, goalies, 'Goalie', { k: 'gaa', dir: 1 }, (p, k) => k !== 'gaa' || p.t.gs >= minGs);
  if (hasGp && skaters.some((p) => p.t.gp < minGp)) {
    document.getElementById('sk-tbl').insertAdjacentHTML('afterend', `<p class="muted legend">Sorting by a per-game stat lists players with at least ${minGp} GP first.</p>`);
  }
}
