// Daily fantasy: weekly picks, results and the season table. Plain JavaScript, no build step.
import { duesAlert } from './dues.js';
import { teamLogo } from './teams.js';

const SLOTS = [
  { key: 's0', label: 'Skater 1', goalie: false },
  { key: 's1', label: 'Skater 2', goalie: false },
  { key: 's2', label: 'Skater 3', goalie: false },
  { key: 's3', label: 'Skater 4', goalie: false },
  { key: 's4', label: 'Skater 5', goalie: false },
  { key: 'g', label: 'Goalie', goalie: true },
];
const pts = (n) => (n === null || n === undefined ? '\u2013' : Number.isInteger(n) ? String(n) : n.toFixed(1));
const todayET = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export async function pageFantasy(ctx, seasonId, b, c) {
  const { app, esc, api, pickSeason, seasonPicker, empty } = ctx;
  const pickem = b === 'pickem';
  const date = pickem ? c : b;
  const all = await pickSeason(seasonId);
  // Fantasy is a Fall game and only ever shows the latest Fall season: live while it runs, then its final
  // results until the next Fall season starts. Spring never appears here.
  const falls = all.seasons.filter((s) => s.type === 'FALL').sort((x, y) => (y.startDate ?? '').localeCompare(x.startDate ?? '') || y.year - x.year);
  const season = falls[0];
  if (!season) return empty();
  const seasons = [season];
  const tabs = `<span class="row-break"></span><span class="seg"><button type="button" data-go="#/fantasy/${esc(season.id)}"${pickem ? '' : ' class="on"'}>Daily</button><button type="button" data-go="#/fantasy/${esc(season.id)}/pickem"${pickem ? ' class="on"' : ''}>Pick'Em</button></span>`;
  const head = (extra = '') => `<h1>Fantasy</h1><div class="bar">${seasonPicker(seasons, season, 'fantasy')}${extra}${tabs}</div>`;
  const [{ games }, teamData] = await Promise.all([api(`/seasons/${season.id}/games`), api(`/seasons/${season.id}/standings`).catch(() => ({ teams: [] }))]);
  // Daily fantasy is regular season only; Pick'Em covers every game in the Fall season, playoffs too.
  const nights = [...new Set(games.filter((g) => pickem || g.type === 'REGULAR').map((g) => g.date))].sort();
  if (!nights.length) {
    app.innerHTML = `${head()}<p class="muted">Fantasy opens once the ${esc(season.name)} schedule is published.</p>`;
    return;
  }
  const today = todayET();
  // After the last game night this is the final results page, until the next Fall season is published.
  const over = nights.every((n) => n < today);
  const finalNote = over ? `<div class="note fa-status">Final results from ${esc(season.name)}. Fantasy returns with the next Fall season.</div>` : '';
  const night = nights.includes(date) ? date : nights.find((d) => d >= today) || nights[nights.length - 1];
  // Short label so the dropdown fits on one row with the season on a phone.
  const nightLabel = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const picker = `<select class="pick" data-fa-night aria-label="Game night">${nights.map((n) => `<option value="${esc(n)}"${n === night ? ' selected' : ''}>${esc(nightLabel(n))}</option>`).join('')}</select>`;
  const teamName = (id) => (teamData.teams.find((t) => t.id === id) || {}).name || id;

  const [{ currentUser }, { call, me }, { toast }] = await Promise.all([import('./auth.js'), import('./api-auth.js'), import('./account.js')]);
  const signedIn = !!currentUser();
  let who = null;
  if (signedIn) who = await me().catch(() => null);
  const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
  const toNight = (e) => { location.hash = `#/fantasy/${season.id}${pickem ? '/pickem' : ''}/${e.target.value}`; };
  if (pickem) {
    app.innerHTML = `${head(picker)}${finalNote}<div id="fa-play"></div><h2>Season standings</h2><div id="fa-table"></div>`;
    app.querySelector('[data-fa-night]').addEventListener('change', toNight);
    await pickemView({ app, ctx, season, night, signedIn, who, teamName, call, toast, rerender });
    return;
  }

  const table = await call('GET', `/seasons/${encodeURIComponent(season.id)}/fantasy`, undefined, { signedIn });
  const entry = signedIn ? await call('GET', `/seasons/${encodeURIComponent(season.id)}/fantasy/me`).catch(() => null) : null;
  const fee = table.settings.entryFee;
  const detail = await call('GET', `/seasons/${encodeURIComponent(season.id)}/fantasy/${night}`, undefined, { signedIn }).catch(() => call('GET', `/seasons/${encodeURIComponent(season.id)}/fantasy/${night}`, undefined, { signedIn: false }));
  const pr = table.prizes;

  app.innerHTML = `${head(picker)}${finalNote}
    <ul class="key fa-rules">
      <li>Every Monday pick <b>5 skaters and 1 goalie</b> from the teams playing. Picks close at <b>9pm Eastern</b>.</li>
      <li>You can use each skater <b>${detail.caps.skater} times</b> and each goalie <b>${detail.caps.goalie} times</b> all season.</li>
      <li>Entry is <b>$${esc(fee)}</b> for the season. You agree to pay it when you sign up.</li>
      <li>Skaters: goal 8.5, assist 5, hat trick +3, 3+ assists +3, PIM -0.5. Subs score nothing.</li>
      <li>Goalies: 9 for playing, win +7, OT or shootout loss +4, shutout +12.5, each goal against -2.</li>
    </ul>
    <div class="card fa-prizes"><b>Prizes</b>
      <p class="muted">${pr.entrants} ${pr.entrants === 1 ? 'player' : 'players'} \u00D7 $${esc(fee)} = <b>$${pr.pool}</b> pool</p>
      <div class="fa-prize-row"><span>Each game night's winner (ties share)</span><b>$${pr.weeklyPrize}</b></div>
      <div class="fa-prize-row"><span>Season 1st</span><b>$${pr.season[0]}</b></div>
      <div class="fa-prize-row"><span>Season 2nd</span><b>$${pr.season[1]}</b></div>
      <div class="fa-prize-row"><span>Season 3rd</span><b>$${pr.season[2]}</b></div>
      <p class="muted">${pr.nights} game nights at $${pr.weeklyPrize} comes out first; the rest is split 60/30/10 at the end of the season.</p></div>
    <div id="fa-entry"></div><div id="fa-play"></div>
    <h2>Season standings</h2><div id="fa-table"></div>`;
  app.querySelector('[data-fa-night]').addEventListener('change', toNight);

  const box = app.querySelector('#fa-play');
  if (who?.isAdmin) drawSettings(app.querySelector('#fa-table'), table.settings, season, { esc, call, toast, rerender });
  drawTable(app.querySelector('#fa-table'), table, season, who, { esc, call, toast });
  if (signedIn && entry?.canPlay && entry.joined) drawEntryStatus(app.querySelector('#fa-entry'), entry, { esc });
  if (detail.open && signedIn && entry?.canPlay && !entry.joined) drawJoin(box, entry, season, { esc, call, toast, rerender });
  else if (detail.open) await drawPicks(box, { season, night, detail, signedIn, who, teamName, ctx, call, toast, rerender });
  else await drawResults(box, { season, night, ctx, call });
}

function drawTable(box, table, season, who, { esc, call, toast }) {
  const rows = table.standings;
  const admin = !!who?.isAdmin;
  if (!rows.length) {
    box.insertAdjacentHTML('beforeend', '<p class="muted">Nobody has signed up yet. Be the first.</p>');
    return;
  }
  const winners = table.weeklyWinners.length
    ? `<h3>Game night winners</h3><div class="card"><table><tbody>${table.weeklyWinners.map((w) => `<tr><td class="l">${esc(ctxShort(w.date))}</td><td class="l">${w.winners.map((x) => `<a href="#/player/${esc(x.playerId)}">${esc(x.displayName)}</a>`).join(', ')}</td><td>${pts(w.total)}</td><td><b>$${w.prize}</b></td></tr>`).join('')}</tbody></table></div>`
    : '';
  box.insertAdjacentHTML('beforeend', `<div class="card"><table><thead><tr><th class="l">Rank</th><th class="l">Player</th><th class="strong">Pts</th><th>Best</th><th title="Game nights won">Wins</th>${admin ? '<th>Payout</th>' : rows.some((r) => r.payout) ? '<th>Prize</th>' : ''}</tr></thead><tbody>${rows.map((r) => `<tr class="${r.rank === 1 ? 'first' : ''}">
    <td class="l"><span class="rank">${r.rank}</span></td><td class="l"><a href="#/player/${esc(r.entrantId)}">${esc(r.displayName)}</a></td>
    <td class="strong"><b>${pts(r.total)}</b></td><td>${r.nights ? pts(r.best) : '\u2013'}</td><td>${r.weeklyWins || ''}</td>
    ${admin
      ? `<td><input type="number" min="0" step="1" style="width:64px" data-fa-payout="${esc(r.entrantId)}" value="${r.payout ?? ''}" aria-label="Payout"></td>`
      : rows.some((x) => x.payout) ? `<td>${r.payout ? `<b>$${r.payout}</b>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>${winners}`);
  if (!admin) return;
  const url = (id) => `/seasons/${encodeURIComponent(season.id)}/fantasy/entries/${encodeURIComponent(id)}`;
  box.querySelectorAll('[data-fa-payout]').forEach((el) => el.addEventListener('change', async () => {
    const n = el.value === '' ? 0 : Number(el.value);
    try { await call('PUT', url(el.dataset.faPayout), { payout: n }); toast('Payout saved'); } catch (err) { toast(err.message, true); }
  }));
}
const ctxShort = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); };

async function drawPicks(box, { season, night, detail, signedIn, who, teamName, ctx, call, toast, rerender }) {
  const { esc } = ctx;
  const closes = new Date(detail.deadline).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: 'America/New_York' });
  const intro = `<h2>Your picks for ${esc(ctx.longDate(night))}</h2><p class="muted">Closes ${esc(closes)}. Everyone's picks are shown after that.</p>`;
  if (!signedIn) {
    box.innerHTML = `${intro}<div class="st-vote"><button class="btn primary" data-act="signin" data-return="#/fantasy/${esc(season.id)}/${esc(night)}">Sign in to make picks</button></div>`;
    return;
  }
  if (!detail.canPlay) {
    box.innerHTML = `${intro}<p class="muted">Your email is not linked to a league player yet, so you can't play. Ask the commissioner to link it.</p>`;
    return;
  }
  const players = detail.players;
  const byId = new Map(players.map((p) => [p.playerId, p]));
  const cap = (p) => (p.position === 'GOALIE' ? detail.caps.goalie : detail.caps.skater);
  const mine = detail.myPicks;
  const picks = { s0: '', s1: '', s2: '', s3: '', s4: '', g: '' };
  if (mine) { mine.skaters.forEach((id, i) => { picks[`s${i}`] = id; }); picks.g = mine.goalie; }
  const chosen = () => Object.values(picks).filter(Boolean);
  const label = (id, used = true) => {
    const p = byId.get(id);
    return p ? `<span class="st-who">${teamLogo(p.teamId, 'tl-row', season.id)}<span class="st-line"><span class="st-nm">${esc(p.displayName)}</span>${used ? `<small class="muted st-stat">${esc(teamName(p.teamId))} \u00B7 used ${p.usesSoFar} of ${cap(p)}</small>` : ''}</span></span>` : '';
  };

  const draw = () => {
    box.innerHTML = `${intro}<div class="st-vote fa-picks"><div class="st-slots">${SLOTS.map((s) => `<div class="st-slot"><div class="st-slot-l"><small>${s.label}</small></div>
      <button type="button" class="st-pick${picks[s.key] ? '' : ' empty'}" data-slot="${s.key}">${picks[s.key] ? label(picks[s.key]) : `<span>Choose a ${s.goalie ? 'goalie' : 'skater'}</span>`}<span class="caret">&#9662;</span></button></div>`).join('')}</div>
      <button type="button" class="btn primary" id="fa-save">${mine ? 'Update picks' : 'Save picks'}</button>
      <p class="muted st-note">You can change your picks any time before the deadline.</p></div>`;
    box.querySelectorAll('.st-pick').forEach((b) => b.addEventListener('click', () => choose(b.dataset.slot)));
    box.querySelector('#fa-save').addEventListener('click', async () => {
      if (SLOTS.some((s) => !picks[s.key])) return toast('Pick 5 skaters and 1 goalie', true);
      try {
        await call('PUT', `/seasons/${encodeURIComponent(season.id)}/fantasy/${night}/picks`, { skaters: [picks.s0, picks.s1, picks.s2, picks.s3, picks.s4], goalie: picks.g });
        toast('Picks saved');
        rerender();
      } catch (err) { toast(err.message, true); }
    });
  };

  const choose = (key) => {
    const slot = SLOTS.find((s) => s.key === key);
    const teams = [...new Set(players.map((p) => p.teamId))];
    const modal = document.createElement('div');
    modal.className = 'st-modal';
    const list = teams.map((tid) => {
      const rows = players.filter((p) => p.teamId === tid && (p.position === 'GOALIE') === slot.goalie);
      if (!rows.length) return '';
      return `<div class="st-head">${teamLogo(tid, 'tl-row', season.id)}<span>${esc(teamName(tid))}</span></div>${rows.map((p) => {
        const full = p.usesSoFar >= cap(p);
        const taken = chosen().includes(p.playerId) && picks[key] !== p.playerId;
        return `<button type="button" class="st-opt${picks[key] === p.playerId ? ' on' : ''}" data-id="${esc(p.playerId)}"${full || taken ? ' disabled' : ''}>${label(p.playerId)}${full ? '<span class="tag">Used up</span>' : ''}</button>`;
      }).join('')}`;
    }).join('');
    modal.innerHTML = `<div class="st-panel" role="dialog" aria-label="Pick a ${slot.goalie ? 'goalie' : 'skater'}"><div class="st-panel-h"><span>${esc(slot.label)}</span><button type="button" aria-label="Close">&times;</button></div><div class="st-list">${list}</div></div>`;
    const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('.st-panel-h button').addEventListener('click', close);
    modal.querySelectorAll('.st-opt').forEach((o) => o.addEventListener('click', () => { picks[key] = o.dataset.id; close(); draw(); }));
    document.body.append(modal);
  };
  draw();
}

async function drawResults(box, { season, night, ctx, call }) {
  const { esc } = ctx;
  let r;
  try {
    r = await call('GET', `/seasons/${encodeURIComponent(season.id)}/fantasy/${night}/results`, undefined, { signedIn: false });
  } catch (e) {
    box.innerHTML = `<h2>${esc(ctx.longDate(night))}</h2><p class="muted">${esc(e.message)}</p>`;
    return;
  }
  if (!r.entrants.length) {
    box.innerHTML = `<h2>${esc(ctx.longDate(night))}</h2><p class="muted">Nobody made picks for this night.</p>`;
    return;
  }
  const line = (p, g = false) => `<div>${esc(p.displayName)}${g ? ' <span class="tag">G</span>' : ''} <span class="muted">${pts(p.points)}</span></div>`;
  box.innerHTML = `<h2>${esc(ctx.longDate(night))}</h2>${r.final ? '' : '<p class="muted">Points show once every game that night is final.</p>'}
    <div class="card"><table><thead><tr><th class="l">Player</th><th class="l">Picks</th><th class="strong">Total</th></tr></thead><tbody>${r.entrants.map((e) => `<tr>
      <td class="l"><b>${esc(e.displayName)}</b></td><td class="l fa-picklist">${e.skaters.map((p) => line(p)).join('')}${line(e.goalie, true)}</td><td class="strong"><b>${pts(e.total)}</b></td></tr>`).join('')}</tbody></table></div>`;
}

function drawSettings(box, settings, season, { esc, call, toast, rerender }) {
  box.innerHTML = `<div class="card fa-settings"><b>Commissioner: entry settings</b>
    <div class="bar"><label class="muted">Entry fee $ <input type="number" min="0" step="1" data-fa-fee value="${esc(settings.entryFee)}" style="width:80px"></label>
      <label class="muted">Weekly prize $ <input type="number" min="0" step="1" data-fa-weekly value="${esc(settings.weeklyPrize)}" style="width:70px"></label>
      <input class="field" data-fa-note placeholder="How to pay (shown to players), like Venmo @name" value="${esc(settings.paymentNote || '')}" style="max-width:360px">
      <button type="button" class="btn small primary" data-fa-savesettings>Save</button></div>
    <p class="muted">Players who already joined keep the fee they agreed to. The weekly prize comes out of the pool first; the rest is the season prize.</p></div>`;
  box.querySelector('[data-fa-savesettings]').addEventListener('click', async () => {
    try {
      await call('PUT', `/seasons/${encodeURIComponent(season.id)}/fantasy/settings`, { entryFee: Number(box.querySelector('[data-fa-fee]').value), weeklyPrize: Number(box.querySelector('[data-fa-weekly]').value), paymentNote: box.querySelector('[data-fa-note]').value });
      toast('Settings saved');
      rerender();
    } catch (err) { toast(err.message, true); }
  });
}

function drawEntryStatus(box, entry, { esc }) {
  const fee = entry.agreedFee ?? entry.settings.entryFee;
  box.innerHTML = `<div class="note fa-status">You're in. ${fee > 0 ? `Your <b>$${esc(fee)}</b> entry is on your <a href="#/dues">dues</a>.${entry.settings.paymentNote ? ` ${esc(entry.settings.paymentNote)}` : ''}` : 'Good luck!'}</div>`;
}

function drawJoin(box, entry, season, { esc, call, toast, rerender }) {
  const fee = entry.settings.entryFee;
  box.innerHTML = `<h2>Join ${esc(season.name)} fantasy</h2>
    <div class="card fa-join"><p>Entry is <b>$${esc(fee)}</b> for the whole season.${entry.settings.paymentNote ? ` ${esc(entry.settings.paymentNote)}` : ' You pay the commissioner.'} Prizes are paid out at the end of the season.</p>
      <label class="fa-agree"><input type="checkbox" data-fa-agree> I agree to pay the $${esc(fee)} entry fee. It is added to my league dues.</label>
      <button type="button" class="btn primary" data-fa-join disabled>Join fantasy</button></div>`;
  const agree = box.querySelector('[data-fa-agree]');
  const btn = box.querySelector('[data-fa-join]');
  agree.addEventListener('change', () => { btn.disabled = !agree.checked; });
  btn.addEventListener('click', async () => {
    try {
      await call('POST', `/seasons/${encodeURIComponent(season.id)}/fantasy/join`, { agree: true });
      toast(fee > 0 ? `You're in. $${fee} was added to your dues.` : "You're in. Make your picks!");
      duesAlert();
      rerender();
    } catch (err) { toast(err.message, true); }
  });
}

/** Pick'em: tap the team you think wins each game. Picks close at 9pm Eastern, then everyone's picks show. */
async function pickemView({ app, ctx, season, night, signedIn, who, teamName, call, toast, rerender }) {
  const { esc } = ctx;
  const sid = encodeURIComponent(season.id);
  const [detail, table] = await Promise.all([
    call('GET', `/seasons/${sid}/pickems/${night}`, undefined, { signedIn }).catch(() => call('GET', `/seasons/${sid}/pickems/${night}`, undefined, { signedIn: false })),
    call('GET', `/seasons/${sid}/pickems`, undefined, { signedIn: false }),
  ]);
  const box = app.querySelector('#fa-play');
  const mine = { ...(detail.myPicks || {}) };
  const closes = new Date(detail.deadline).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: 'America/New_York' });
  const fee = detail.entryFee;
  // A paid Pick'Em needs a sign-up before picks; a free one does not.
  const mustJoin = fee > 0 && detail.canPlay && !detail.joined;
  const team = (id, extra = '') => `<span class="pk-team">${teamLogo(id, 'tl-row', season.id)}<span>${esc(teamName(id))}${extra}</span></span>`;

  const draw = () => {
    const rows = detail.games.map((g) => {
      const won = g.status === 'FINAL' ? g.winnerTeamId : null;
      const btn = (id) => {
        const on = mine[g.id] === id;
        const mark = won ? (on ? (won === id ? ' <span class="tag good">\u2713</span>' : ' <span class="tag bad">\u2717</span>') : won === id ? ' <span class="muted">won</span>' : '') : '';
        const n = detail.split ? ` <small class="muted">${detail.split[g.id]?.[id] ?? 0} picked</small>` : '';
        return `<button type="button" class="pk-btn${on ? ' on' : ''}" data-game="${esc(g.id)}" data-team="${esc(id)}"${detail.open && detail.canPlay && !mustJoin ? '' : ' disabled'}>${team(id, mark + n)}</button>`;
      };
      return `<div class="pk-game"><div class="pk-vs">${btn(g.awayTeamId)}<span class="muted">at</span>${btn(g.homeTeamId)}</div></div>`;
    }).join('');
    const foot = detail.open
      ? (!signedIn
        ? `<button class="btn primary" data-act="signin" data-return="#/fantasy/${esc(season.id)}/pickem/${esc(night)}">Sign in to make picks</button>`
        : mustJoin
          ? `<div class="card fa-join"><p>Entry is <b>$${esc(fee)}</b> for the whole season.</p><label class="fa-agree"><input type="checkbox" data-pk-agree> I agree to pay the $${esc(fee)} entry fee. It is added to my league dues.</label><button type="button" class="btn primary" data-pk-join disabled>Join Pick'Em</button></div>`
          : detail.canPlay
          ? `<button type="button" class="btn primary" id="pk-save">${detail.myPicks ? 'Update picks' : 'Save picks'}</button><p class="muted st-note">Pick the winner of each game, overtime and shootout wins count. Change them any time before the deadline.${fee > 0 ? ` Your $${esc(fee)} entry is on your <a href="#/dues">dues</a>.` : ''}</p>`
          : '<p class="muted">Your email is not linked to a league player yet, so you can\'t play. Ask the commissioner to link it.</p>')
      : '<p class="muted st-note">Picks are closed.</p>';
    box.innerHTML = `<h2>${esc(ctx.longDate(night))}</h2>${detail.open ? `<p class="muted">Closes ${esc(closes)}. Everyone's picks show after that.</p>` : ''}<div class="pk-games">${rows}</div><div class="st-vote">${foot}</div>`;
    box.querySelectorAll('.pk-btn').forEach((b) => b.addEventListener('click', () => { mine[b.dataset.game] = b.dataset.team; draw(); }));
    const agree = box.querySelector('[data-pk-agree]');
    const join = box.querySelector('[data-pk-join]');
    agree?.addEventListener('change', () => { join.disabled = !agree.checked; });
    join?.addEventListener('click', async () => {
      try { await call('POST', `/seasons/${sid}/pickems/join`, { agree: true }); toast(`You're in. $${fee} was added to your dues.`); duesAlert(); rerender(); } catch (err) { toast(err.message, true); }
    });
    const save = box.querySelector('#pk-save');
    if (save) save.addEventListener('click', async () => {
      if (!detail.games.every((g) => mine[g.id])) return toast('Pick a winner for every game', true);
      try { await call('PUT', `/seasons/${sid}/pickems/${night}`, { picks: mine }); toast('Picks saved'); rerender(); } catch (err) { toast(err.message, true); }
    });
  };
  draw();

  const rows = table.standings;
  app.querySelector('#fa-table').innerHTML = rows.length
    ? `<div class="card"><table><thead><tr><th class="l">Rank</th><th class="l">Player</th><th class="strong">Correct</th><th>Games</th><th>Pct</th></tr></thead><tbody>${rows.map((r) => `<tr class="${r.rank === 1 ? 'first' : ''}"><td class="l"><span class="rank">${r.rank}</span></td><td class="l"><a href="#/player/${esc(r.entrantId)}">${esc(r.displayName)}</a></td><td class="strong"><b>${r.correct}</b></td><td>${r.decided}</td><td>${r.decided ? Math.round((r.correct / r.decided) * 100) + '%' : '\u2013'}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">Nobody has made picks yet.</p>';
  if (who?.isAdmin) drawPickemSettings(app.querySelector('#fa-table'), table.entryFee, season, { esc, call, toast, rerender });
}

function drawPickemSettings(box, fee, season, { esc, call, toast, rerender }) {
  box.insertAdjacentHTML('beforeend', `<div class="card fa-settings"><b>Commissioner: entry settings</b>
    <div class="bar"><label class="muted">Entry fee $ <input type="number" min="0" step="1" data-pk-fee value="${esc(fee)}" style="width:80px"></label>
      <button type="button" class="btn small primary" data-pk-savesettings>Save</button></div>
    <p class="muted">0 keeps Pick'Em free. With a fee, players sign up before picking and it goes on their dues.</p></div>`);
  box.querySelector('[data-pk-savesettings]').addEventListener('click', async () => {
    try {
      await call('PUT', `/seasons/${encodeURIComponent(season.id)}/pickems/settings`, { entryFee: Number(box.querySelector('[data-pk-fee]').value) });
      toast('Settings saved');
      rerender();
    } catch (err) { toast(err.message, true); }
  });
}
