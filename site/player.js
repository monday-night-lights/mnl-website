// Player page: header with avatar and details, season tiles, last five games, a season-by-season table with
// switches, and a game log you can point at any season. Plain JavaScript, no build step.
import { teamLogo, playerAvatar, seasonOrder } from './teams.js';
import { currentUser } from './auth.js';
import { me } from './api-auth.js';
import { positionLabel, dayName } from './profile.js';
import { wirePhoto } from './photo.js';
import { wireNicknames } from './nick.js';
import { awardsShelf } from './awards.js';

const ZERO = () => ({ gp: 0, goals: 0, assists: 0, points: 0, pim: 0, gs: 0, w: 0, l: 0, ga: 0, so: 0 });
const add = (a, b) => Object.fromEntries(Object.keys(ZERO()).map((k) => [k, (a[k] || 0) + (b?.[k] || 0)]));
const rates = (t) => ({ ...t, ppg: t.gp ? t.points / t.gp : NaN, gaa: t.gs ? t.ga / t.gs : NaN });
const goalieish = (t) => t.gs > 0 && t.gs * 2 >= t.gp;
const any = (t) => t && (t.gp || t.goals || t.assists || t.pim || t.gs || t.w || t.l || t.so);

export async function pagePlayer(ctx, id) {
  const { app, api, esc, n2, shortDate, seasonsData, teamNames, forget = () => {} } = ctx;
  const [data, seasonList] = await Promise.all([api(`/players/${encodeURIComponent(id)}`), seasonsData()]);
  const p = data.player;
  data.seasons.sort((a, b) => seasonOrder(b.seasonId) - seasonOrder(a.seasonId)); // newest first; Fall follows Spring of the same year
  data.games.sort((a, b) => (a.date < b.date ? 1 : -1));
  const teams = {};
  await Promise.all([...new Set(data.seasons.map((s) => s.seasonId))].map((sid) => teamNames(sid).then((n) => Object.assign(teams, n)).catch(() => {})));
  const team = (t) => teams[t] || t || '';
  const latest = data.seasons[0];
  // First rostered game for each team in a season: puts a traded player's team rows in the order he played for them.
  const firstGame = {};
  for (const g of data.games) {
    if (g.isSub || !g.teamId) continue;
    const k = `${g.seasonId}|${g.teamId}`;
    if (!firstGame[k] || g.date < firstGame[k]) firstGame[k] = g.date;
  }
  const byFirstGame = (sid) => (a, b) => (firstGame[`${sid}|${a.teamId}`] || '9') < (firstGame[`${sid}|${b.teamId}`] || '9') ? -1 : 1;

  // Current team, jersey and position from the latest season's roster.
  let stint = null;
  if (latest) {
    const r = await api(`/seasons/${latest.seasonId}/rosters`).catch(() => ({ rosters: [] }));
    const mine = (r.rosters || []).filter((x) => x.playerId === id);
    stint = mine.sort((a, b) => ((a.endDate || '9') < (b.endDate || '9') ? 1 : -1))[0] || null;
  }
  const lastRow = latest ? [...latest.regular, ...latest.playoffs].find((r) => r.teamId) : null;
  const teamId = stint?.teamId || lastRow?.teamId || '';
  const isGoalie = stint ? stint.position === 'GOALIE' : data.games.some((g) => g.role === 'GOALIE');

  // ---- header ------------------------------------------------------------
  const pr = p.profile || {};
  const pos = positionLabel(pr.positions);
  const details = [pos && ['Position', pos], pr.height && ['Height', pr.height], pr.weight && ['Weight', pr.weight], pr.shoots && ['Shoots', pr.shoots === 'L' ? 'Left' : 'Right'], pr.hometown && ['Hometown', pr.hometown], pr.goalSong && ['Goal song', pr.goalSong.artist ? `${pr.goalSong.song} · ${pr.goalSong.artist}` : pr.goalSong.song]].filter(Boolean);
  // Team history, oldest first, one stop per season and team.
  const stops = [];
  for (const s of [...data.seasons].sort((a, b) => seasonOrder(a.seasonId) - seasonOrder(b.seasonId))) {
    const rows = s.regular.filter((r) => r.teamId && any(r.rostered)).sort(byFirstGame(s.seasonId));
    for (const r of rows) {
      stops.push({ teamId: r.teamId, seasonId: s.seasonId, from: s.name, to: s.name });
    }
  }
  // One row per team (in the order he first played for them), with every season he was there.
  const byTeam = new Map();
  for (const x of stops) byTeam.set(x.teamId, [...(byTeam.get(x.teamId) ?? []), x]);
  const teamsHtml = stops.length > 1
    ? `<section class="pp-tm"><h2>Teams</h2><div class="card"><table class="pp-tm-t"><tbody>${[...byTeam].map(([tid, list]) => `<tr><td class="pp-tm-team"><a href="#/team/${esc(list.at(-1).seasonId)}/${esc(tid)}"><span class="pp-tm-lg">${teamLogo(tid, 'tl-row', list.at(-1).seasonId)}</span><span>${esc(team(tid))}</span></a></td><td class="pp-tm-seasons">${list.map((x) => `<a class="pp-tm-s" href="#/team/${esc(x.seasonId)}/${esc(tid)}">${esc(x.from)}</a>`).join('')}</td></tr>`).join('')}</tbody></table></div></section>`
    : '';
  const aka = [];
  let own = false;
  let canPhoto = false;
  let canAdd = false;
  let canManage = false;
  let isAdmin = false;
  if (currentUser()) {
    const w = await me().catch(() => null);
    own = w?.player?.id === id;
    canAdd = Boolean(w?.player || w?.isAdmin);
    canManage = own || w?.isAdmin === true;
    isAdmin = w?.isAdmin === true;
    canPhoto = own || w?.isAdmin === true;
  }
  const header = `<header class="pp-head">
    <div class="pp-photo">${playerAvatar({ playerId: id, name: p.displayName, jersey: stint?.jersey, teamId, seasonId: latest?.seasonId, size: 'lg' }, esc)}
      ${canPhoto ? '<button type="button" class="pp-photo-btn" data-photo-pick>Change photo</button><button type="button" class="pp-photo-btn alt" data-photo-remove>Remove</button><input type="file" accept="image/*" hidden data-photo-file>' : ''}</div>
    <div class="pp-id">
      <h1>${esc(p.displayName)}</h1>
      <div class="pp-nick" data-nick></div>
      <div class="pp-sub">${teamId ? `<a href="#/team/${esc(latest.seasonId)}/${esc(teamId)}">${teamLogo(teamId, 'tl-row', latest.seasonId)}${esc(team(teamId))}</a>` : ''}${stint?.jersey ? `<span>#${esc(stint.jersey)}</span>` : ''}<span>${isGoalie ? 'Goalie' : 'Skater'}</span></div>
      ${details.length ? `<dl class="pp-bio">${details.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${aka.length ? `<p class="muted pp-aka">Also listed as ${esc(aka.join(', '))}</p>` : ''}
      ${own ? `<p class="pp-edit"><a href="#/signin">${details.length ? 'Edit your details' : 'Add your position, shoots, goal song and more'}</a></p>` : ''}
    </div></header>`;
  if (!data.seasons.length) {
    app.innerHTML = `${header}${awardsShelf(data.awards, shortDate)}<p class="muted">No stats recorded yet.</p>`;
    wirePhoto(app, id);
    wireNicknames(app.querySelector('[data-nick]'), id, p, { canAdd, canManage, isAdmin }, () => {
      forget(`/players/${encodeURIComponent(id)}`);
      forget('/players');
    });
    return;
  }

  // ---- tiles: latest season, plus career strip ------------------------------
  const pickLatest = (kind) => latest[kind].map((r) => r.rostered).filter(any).reduce(add, ZERO());
  const tiles = (t) => {
    const goalie = goalieish(t);
    const list = goalie ? [['GS', t.gs], ['W', t.w], ['L', t.l], ['GAA', n2(rates(t).gaa)], ['SO', t.so]] : [['GP', t.gp || '–'], ['G', t.goals], ['A', t.assists], ['PTS', t.points], ['PTS/GP', t.gp ? n2(rates(t).ppg) : '–']];
    return `<div class="stats pp-tiles">${list.map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><span>${k}</span></div>`).join('')}</div>`;
  };
  const lt = pickLatest('regular');
  const careerLine = (type, label) => {
    const c = data.career[type];
    const t = c?.regular?.rostered;
    if (!any(t)) return '';
    const g = goalieish(t);
    return `<span><b>${label}</b> ${g ? `${t.gs} GS · ${t.w}-${t.l} · ${n2(rates(t).gaa)} GAA` : `${t.gp || '–'} GP · ${t.goals} G · ${t.assists} A · ${t.points} PTS`}</span>`;
  };
  const tilesHtml = `<h2>${esc(latest.name)}</h2>${any(lt) ? tiles(lt) : '<p class="muted">No regular-season stats yet.</p>'}
    <div class="pp-career">${careerLine('FALL', 'Fall career')}${careerLine('SPRING', 'Spring career')}</div>`;

  // ---- last five games -------------------------------------------------------
  const last5 = data.games.slice(0, 5);
  const gameCell = (l) => (l.role === 'GOALIE' ? `${l.w ? 'W' : l.l ? 'L' : '–'} · ${l.ga} GA${l.so ? ' · SO' : ''}` : `${l.goals} G · ${l.assists + l.assists2} A`);
  const lastHtml = last5.length ? `<h2>Last ${last5.length} games</h2><div class="pp-last">${last5.map((l) => `<a class="pp-g" href="#/game/${esc(l.gameId)}"><small>${esc(shortDate(l.date))}${l.gameType === 'PLAYOFF' ? ' · Playoffs' : ''}${l.isSub ? ' · Sub' : ''}</small><b>vs ${esc(team(l.opponentId))}</b><span>${esc(gameCell(l))}</span></a>`).join('')}</div>` : '';

  // ---- season by season --------------------------------------------------------
  const types = ['FALL', 'SPRING'].filter((t) => data.seasons.some((s) => s.type === t));
  const hasSubs = data.seasons.some((s) => [...s.regular, ...s.playoffs].some((r) => any(r.sub)));
  const hasPlayoffs = data.seasons.some((s) => s.playoffs.some((r) => any(r.rostered) || any(r.sub)));
  const st = { type: types[0], po: false, sub: false };
  const skHead = (sub) => `<th class="l">Season</th>${sub ? '' : '<th class="l">Team</th>'}<th>GP</th><th>G</th><th>A</th><th class="strong">PTS</th><th>PTS/GP</th><th>PIM</th>`;
  const gkHead = (sub) => `<th class="l">Season</th>${sub ? '' : '<th class="l">Team</th>'}<th>GS</th><th>W</th><th>L</th><th>GA</th><th>GAA</th><th>SO</th>`;
  const skRow = (t) => `<td>${t.gp || '–'}</td><td>${t.goals}</td><td>${t.assists}</td><td><b>${t.points}</b></td><td>${t.gp ? n2(t.ppg) : '–'}</td><td>${t.pim}</td>`;
  const gkRow = (t) => `<td>${t.gs}</td><td>${t.w}</td><td>${t.l}</td><td>${t.ga}</td><td>${n2(t.gaa)}</td><td>${t.so}</td>`;
  const isG = goalieish;
  function seasonTables() {
    const sk = [], gk = [];
    let skTot = ZERO(), gkTot = ZERO();
    for (const s of data.seasons.filter((x) => x.type === st.type)) {
      const rows = st.po ? s.playoffs : s.regular;
      const label = `<a href="#/standings/${esc(s.seasonId)}">${esc(s.name)}</a>`;
      if (st.sub) {
        const t = rows.map((r) => r.sub).filter(any).reduce(add, ZERO());
        if (!any(t)) continue;
        const r = rates(t);
        if (isG(t)) { gk.push(`<tr><td class="l">${label}</td>${gkRow(r)}</tr>`); gkTot = add(gkTot, t); } else { sk.push(`<tr><td class="l">${label}</td>${skRow(r)}</tr>`); skTot = add(skTot, t); }
      } else {
        for (const row of [...rows].sort(byFirstGame(s.seasonId))) {
          const t = row.rostered;
          if (!any(t)) continue;
          const r = rates(t);
          const tm = row.teamId ? `<a href="#/team/${esc(s.seasonId)}/${esc(row.teamId)}">${teamLogo(row.teamId, 'tl-row', s.seasonId)}${esc(team(row.teamId))}</a>` : '<span class="muted">–</span>';
          if (isG(t)) { gk.push(`<tr><td class="l">${label}</td><td class="l">${tm}</td>${gkRow(r)}</tr>`); gkTot = add(gkTot, t); } else { sk.push(`<tr><td class="l">${label}</td><td class="l">${tm}</td>${skRow(r)}</tr>`); skTot = add(skTot, t); }
        }
      }
    }
    const span = st.sub ? 1 : 2;
    const total = (tot, fn) => `<tr class="pp-total"><td class="l" colspan="${span}">Career</td>${fn(rates(tot))}</tr>`;
    const tbl = (head, rows, tot, fn) => `<div class="card"><table class="pp-tbl"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}${rows.length > 1 ? total(tot, fn) : ''}</tbody></table></div>`;
    const out = [];
    if (sk.length) out.push(tbl(skHead(st.sub), sk, skTot, skRow));
    if (gk.length) out.push((sk.length ? '<h3>In goal</h3>' : '') + tbl(gkHead(st.sub), gk, gkTot, gkRow));
    return out.join('') || `<p class="muted">Nothing recorded for this selection.</p>`;
  }
  const seg = (name, opts) => `<span class="seg" data-seg="${name}">${opts.map(([v, t, on]) => `<button type="button" data-v="${v}" class="${on ? 'on' : ''}">${t}</button>`).join('')}</span>`;
  const controls = () => [
    types.length > 1 ? seg('type', types.map((t) => [t, t === 'FALL' ? 'Fall' : 'Spring', st.type === t])) : '',
    hasPlayoffs ? seg('po', [['0', 'Regular season', !st.po], ['1', 'Playoffs', st.po]]) : '',
    hasSubs ? seg('sub', [['0', 'Rostered', !st.sub], ['1', 'Subbing', st.sub]]) : '',
  ].join('');
  const seasonHtml = `<h2>Season by season</h2><div class="bar" id="pp-ctl">${controls()}</div><div id="pp-seasons">${seasonTables()}</div>${st.type === 'SPRING' || types.includes('SPRING') ? '<p class="muted legend">Fall seasons count toward all-time stats. Spring seasons are kept apart.</p>' : ''}`;

  // ---- game log, any season -----------------------------------------------------
  const logSeasons = data.seasons.filter((s) => data.games.some((g) => g.seasonId === s.seasonId));
  let logId = logSeasons[0]?.seasonId;
  function logTable() {
    const lines = data.games.filter((g) => g.seasonId === logId && (st.po || g.gameType === 'REGULAR'));
    // Mark the first game for a new team: the next older rostered game was with someone else.
    const rostered = lines.filter((x) => !x.isSub);
    const tradedFrom = {};
    rostered.forEach((x, i) => { const older = rostered[i + 1]; if (older && older.teamId && x.teamId && older.teamId !== x.teamId) tradedFrom[x.gameId] = older.teamId; });
    const rows = lines.map((l) => {
      const opp = `<a href="#/team/${esc(l.seasonId)}/${esc(l.opponentId)}">${esc(team(l.opponentId))}</a>`;
      const tag = `${tradedFrom[l.gameId] ? ` <span class="tag good" title="Traded from ${esc(team(tradedFrom[l.gameId]))}">Traded to ${esc(team(l.teamId))}</span>` : ''}${l.isSub ? ' <span class="tag">Sub</span>' : ''}${l.gameType === 'PLAYOFF' ? ' <span class="tag">Playoffs</span>' : ''}`;
      return l.role === 'GOALIE'
        ? `<tr><td class="l"><a href="#/game/${esc(l.gameId)}">${esc(shortDate(l.date))}</a></td><td class="l">vs ${opp}${tag}</td><td>${l.w ? 'W' : l.l ? 'L' : '–'}</td><td>${l.ga}</td><td>${l.so ? 'SO' : ''}</td></tr>`
        : `<tr><td class="l"><a href="#/game/${esc(l.gameId)}">${esc(shortDate(l.date))}</a></td><td class="l">vs ${opp}${tag}</td><td>${l.goals}</td><td>${l.assists + l.assists2}</td><td><b>${l.goals + l.assists + l.assists2}</b></td><td>${l.pim}</td></tr>`;
    });
    const goalie = lines.some((l) => l.role === 'GOALIE');
    if (!rows.length) return '<p class="muted">No games recorded for this selection.</p>';
    return `<div class="card"><table class="pp-tbl"><thead><tr><th class="l">Date</th><th class="l">Opponent</th>${goalie ? '<th>Dec</th><th>GA</th><th></th>' : '<th>G</th><th>A</th><th class="strong">PTS</th><th>PIM</th>'}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  }
  const logHtml = logSeasons.length ? `<h2>Game log</h2><div class="bar"><select id="pp-log" aria-label="Season">${logSeasons.map((s) => `<option value="${esc(s.seasonId)}">${esc(s.name)}</option>`).join('')}</select></div><div id="pp-logt">${logTable()}</div>` : '';

  const nights = pr.skateNights || [];
  const nightsHtml = nights.length ? `<h2>Skate nights</h2><div class="card"><table class="pp-tbl"><thead><tr><th class="l">Night</th><th class="l">Where</th><th class="l">Team</th><th class="l">Skill</th></tr></thead><tbody>${nights.map((n) => `<tr><td class="l">${esc(dayName(n.day))}</td><td class="l">${esc(n.location || '–')}</td><td class="l">${esc(n.team || '–')}</td><td class="l">${esc(n.skill || '–')}</td></tr>`).join('')}</tbody></table></div>` : '';

  app.innerHTML = `${header}${awardsShelf(data.awards, shortDate)}${teamsHtml}${tilesHtml}${lastHtml}${seasonHtml}${logHtml}${nightsHtml}`;
  wireNicknames(app.querySelector('[data-nick]'), id, p, { canAdd, canManage, isAdmin }, () => {
    forget(`/players/${encodeURIComponent(id)}`);
    forget('/players');
  });
  wirePhoto(app, id);

  document.getElementById('pp-ctl').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    const name = b.parentElement.dataset.seg;
    if (name === 'type') st.type = b.dataset.v;
    else st[name] = b.dataset.v === '1';
    document.getElementById('pp-ctl').innerHTML = controls();
    document.getElementById('pp-seasons').innerHTML = seasonTables();
    const sel = document.getElementById('pp-log');
    if (sel) document.getElementById('pp-logt').innerHTML = logTable();
  });
  const sel = document.getElementById('pp-log');
  if (sel) sel.addEventListener('change', () => { logId = sel.value; document.getElementById('pp-logt').innerHTML = logTable(); });
}
