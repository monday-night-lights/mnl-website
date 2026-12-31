// Stream overlay for OBS (docs/broadcast.md). Public and read-only: it polls GET /broadcast/now
// and draws one of the views below. The page is transparent, so it can sit on top of the video.
//
//   overlay.html#/scorebug               the game being played tonight
//   overlay.html#/lower-third            whichever lower third the scorekeeper has switched on
//   overlay.html#/lottery?season=<id>    the draft lottery: picks filling in, and the balls drawn
//   add ?game=<id> to either             one particular game
import { loadTeamStyles, logoSrc, logoFile, primaryFile, teamColors, playerAvatar } from './teams.js';

const API = (window.MNL && window.MNL.apiUrl) || '';
const POLL_MS = 1000;
const BANNER_MS = 10_000;
const root = document.getElementById('overlay');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PERIODS = { 1: '1st', 2: '2nd', 3: '3rd', 4: 'OT' };

/** The yellow box: which side it sits on and what it says, or null at even strength. */
function strength(home, away) {
  const [h, a] = [home.skaters, away.skaters];
  if (h === a) return h === 5 || h === 6 ? null : { side: 'home', text: `${h} on ${a}` };
  const side = h > a ? 'home' : 'away';
  const [more, fewer] = h > a ? [h, a] : [a, h];
  return { side, text: more === 6 && fewer === 5 ? 'EN' : `${more} on ${fewer}` };
}

function seriesText(home, away) {
  if (home.seriesWins === null) return '';
  if (home.seriesWins === away.seriesWins) return `Series Tied ${home.seriesWins}-${away.seriesWins}`;
  const [lead, trail] = home.seriesWins > away.seriesWins ? [home, away] : [away, home];
  return `${lead.name} Lead ${lead.seriesWins}-${trail.seriesWins}`;
}

// The page is built once and then only changed, so the banner's animation is not restarted every second.
let built = '';
const banners = {}; // side -> { goalId, timer }
let seen = null; // goal ids already on the board when we first saw this game

function build(game, home, away) {
  const row = (side, t) => {
    const color = esc(teamColors(t.id, game.seasonId).primary);
    const logo = `<img alt="" src="${esc(logoSrc(logoFile(t.id, game.seasonId)))}">`;
    return `<div class="team" data-side="${side}" style="background-color:${color};--team:${color}">
      <div class="name-container"><div class="logo-wrapper">${logo}</div><div class="name">${esc(t.name)}</div></div>
      <div class="score-container"><div class="goals"></div></div>
      <div class="goal-banner"><i class="s1"></i><i class="s2"></i><i class="s3"></i><i class="s4"></i>${logo}
        <h1></h1><i class="shine"></i><i class="edge"></i></div>
    </div>`;
  };
  root.innerHTML = `<div class="score-overlay">
    <div class="logo-wrap"><div class="badge"><span>MNL</span></div></div>
    <div class="scores">${row('away', away)}${row('home', home)}</div>
    <div class="period-series">
      <div class="pp away" hidden></div>
      <div class="period"></div>
      <div class="series"></div>
      <div class="pp home" hidden></div>
    </div>
  </div>`;
  for (const t of [away, home]) {
    for (const img of root.querySelectorAll(`[data-side="${t === home ? 'home' : 'away'}"] img`)) {
      img.onerror = () => {
        img.onerror = null;
        img.src = logoSrc(primaryFile(t.id));
      };
    }
  }
}

function hideBanner(side) {
  clearTimeout(banners[side]?.timer);
  delete banners[side];
  root.querySelector(`[data-side="${side}"] .goal-banner`)?.classList.remove('visible');
}

function showBanner(side, goal) {
  hideBanner(side);
  const banner = root.querySelector(`[data-side="${side}"] .goal-banner`);
  const word = goal.hatTrick ? 'Hat Trick' : 'Goal';
  banner.classList.toggle('hat', !!goal.hatTrick);
  banner.querySelector('h1').innerHTML = [...word].map((c, i) => `<span style="--i:${i}">${c === ' ' ? '&nbsp;' : c}</span>`).join('');
  // A short team name makes a narrow row: size the word down until it fits between the white lines.
  const h1 = banner.querySelector('h1');
  h1.style.fontSize = '';
  const room = banner.offsetWidth - 230;
  for (let size = parseFloat(getComputedStyle(h1).fontSize); h1.offsetWidth - parseFloat(getComputedStyle(h1).paddingLeft) > room && size > 24; ) h1.style.fontSize = `${--size}px`;
  banners[side] = { goalId: goal.id, timer: setTimeout(() => hideBanner(side), BANNER_MS) };
  void banner.offsetWidth; // restart the animation when the same team scores again
  banner.classList.add('visible');
}

function draw({ game, period, home, away, goals }) {
  if (!game) {
    root.innerHTML = '';
    built = '';
    seen = null;
    return;
  }
  const key = `${game.id}|${home.id}|${away.id}`;
  if (built !== key) {
    for (const side of Object.keys(banners)) hideBanner(side);
    build(game, home, away);
    built = key;
    seen = new Set(goals.map((g) => g.id));
  }
  const set = (sel, text, hidden = false) => {
    const el = root.querySelector(sel);
    if (el.textContent !== text) el.textContent = text;
    el.hidden = hidden;
  };
  set('[data-side="home"] .goals', String(home.score));
  set('[data-side="away"] .goals', String(away.score));
  set('.period', PERIODS[period] ?? 'OT');
  const pp = strength(home, away);
  set('.pp.away', pp?.side === 'away' ? pp.text : '', pp?.side !== 'away');
  set('.pp.home', pp?.side === 'home' ? pp.text : '', pp?.side !== 'home');
  set('.series', seriesText(home, away), !!pp);

  const sideOf = (teamId) => (teamId === home.id ? 'home' : 'away');
  // A goal that was deleted or moved to the other team takes its banner down.
  for (const [side, b] of Object.entries(banners)) {
    const g = goals.find((x) => x.id === b.goalId);
    if (!g || sideOf(g.teamId) !== side) hideBanner(side);
  }
  for (const g of goals) {
    if (!seen.has(g.id)) showBanner(sideOf(g.teamId), g);
    seen.add(g.id);
  }
}

// Lower third: one of the latest goal, the announcers, an interview or an announcement,
// whichever the scorekeeper has switched on.
let card = null; // the element, kept so it can slide back out
let cardShown = '';
let enteringTimer = 0;
const ENTER_MS = 1000; // covers the last name panel's wipe

/** A name panel: the MNL badge, a big line, and a strip with a yellow tag and a note under it. */
const panel = (big, tag, note) => `<div class="person"><div class="pbadge"><span>MNL</span></div><div class="pmain"><h1>${esc(big)}</h1>
  <div class="pstrip">${tag ? `<h3>${esc(tag)}</h3>` : ''}${note ? `<h4>${esc(note)}</h4>` : ''}</div></div></div>`;
const person = (p) => panel(p.name, p.title, p.subtitle);

/** One player's card: photo, name over the team color, and whatever goes underneath. */
function playerCard(teamId, player, below, { game, home, away }, total) {
  const team = teamId === home.id ? home : away;
  const colors = teamColors(team.id, game.seasonId);
  return `<div class="lower-photo" style="background:${esc(colors.primary)}">${playerAvatar({ playerId: player.id, name: player.name, jersey: player.jersey, teamId: team.id, seasonId: game.seasonId }, esc).replace(' loading="lazy"', '')}</div>
    <div class="lower-text" style="--team:${esc(colors.primary)}">
      <div class="lower-name"><span>${esc(player.name)}${total === undefined ? '' : ` (${total})`}</span>${logo(team, game)}</div>
      ${below}
    </div>`;
}

const logo = (team, game) => `<img alt="" src="${esc(logoSrc(logoFile(team.id, game.seasonId)))}" onerror="this.remove()">`;

/** The white strip under a name: a tag and a line. */
const strip = (tag, text) => `<div class="lower-assists"><b>${esc(tag)}</b><span>${esc(text)}</span></div>`;

function goalHtml(goal, now) {
  const { assists } = goal;
  const text = assists.length ? `Assists: ${assists.map((a) => `${a.name} (${a.total})`).join(', ')}` : 'Unassisted';
  return playerCard(goal.teamId, goal.scorer, strip(goal.hatTrick ? 'Hat Trick' : 'Goal', text), now, goal.scorer.total);
}

function penaltyHtml(penalty, now) {
  const text = [`${penalty.minutes} minutes`, penalty.infraction].filter(Boolean).join(' · ');
  return playerCard(penalty.teamId, penalty.player, strip('Penalty', text), now);
}

function spotlightHtml(spot, now) {
  const rows = spot.rows.map((r) => `<div class="lower-stats"><b>${esc(r.label)}</b>${r.stats.map(([label, v]) => `<span><em>${esc(v)}</em>${esc(label)}</span>`).join('')}</div>`).join('');
  return playerCard(spot.teamId, spot.player, rows, now);
}

/** A team's color bar with its logo and name, used by the two-team cards. */
function teamHead(team, game, extra) {
  return `<div class="thead" style="--team:${esc(teamColors(team.id, game.seasonId).primary)}">${logo(team, game)}<span>${esc(team.name)}</span>${extra}</div>`;
}

/** The goalie's row under the skaters, with their goals-against average once they have one. */
const goalieRow = (goalie) => (goalie ? `<li class="tgoalie"><span>${esc(goalie.name)}</span><b>${goalie.gaa ? `${goalie.gaa} GAA` : 'in goal'}</b></li>` : '');

function matchupHtml(card, { game, home, away }) {
  const side = (team, info) => `<div class="tside">${teamHead(team, game, `<i>${esc(info.record)}</i>`)}
    <ul>${info.leaders.map((l) => `<li><span>${esc(l.name)}</span><b>${l.points} pts</b></li>`).join('') || '<li><span>&nbsp;</span></li>'}${goalieRow(info.goalie)}</ul></div>`;
  return `<div class="tmid">${esc(seriesText(home, away) || 'Tonight')}</div>${side(away, card.away)}${side(home, card.home)}`;
}

function summaryHtml(card, { game, home, away }) {
  const side = (team, info) => `<div class="tside">${teamHead(team, game, `<em>${team.score}</em>`)}
    <ul class="${info.scorers.length > 3 ? 'two' : ''}">${info.scorers.map((p) => `<li><span>${esc(p.name)}</span><b>${p.goals > 1 ? `${p.goals} goals` : 'goal'}</b></li>`).join('') || '<li><span>No goals</span></li>'}
    ${goalieRow(info.goalie)}</ul></div>`;
  return `<div class="tmid">${esc(card.label)}</div>${side(away, card.away)}${side(home, card.home)}`;
}

// The lower thirds that are one solid card (the others are rows of name panels).
const CARDS = { goal: goalHtml, penalty: penaltyHtml, spotlight: spotlightHtml, matchup: matchupHtml, summary: summaryHtml };

function drawLowerThird(now) {
  if (!card) {
    card = document.createElement('div');
    card.className = 'lower';
    root.append(card);
  }
  const { game, lower } = now;
  // Only the scorekeeper's preview says when there is nothing; the stream stays clean.
  document.body.classList.toggle('empty', options().preview && !lower);
  if (!game || !lower) {
    card.classList.remove('visible');
    cardShown = '';
    return;
  }
  const next = JSON.stringify(lower);
  if (next !== cardShown) {
    cardShown = next;
    // Wipe on when switched on or swapped for another kind, not when the words on it change.
    const entering = !card.classList.contains('visible') || !card.classList.contains(lower.type);
    card.className = `lower ${lower.type}${lower.type in CARDS ? ' card' : ''}${card.classList.contains('visible') ? ' visible' : ''}${entering ? ' entering' : ''}`;
    clearTimeout(enteringTimer);
    enteringTimer = setTimeout(() => card.classList.remove('entering'), ENTER_MS);
    card.innerHTML =
      lower.type in CARDS ? CARDS[lower.type](lower, now)
      : lower.type === 'announcers' ? lower.people.map(person).join('')
      : lower.type === 'interview' ? person(lower)
      : panel(lower.title, '', lower.text);
    // Long names get smaller type rather than being cut off.
    for (const el of card.querySelectorAll('.lower-name span, .lower-assists span, .thead span, .tside li span, .person h1')) {
      for (let size = parseFloat(getComputedStyle(el).fontSize); el.scrollWidth > el.clientWidth && size > 18; ) el.style.fontSize = `${--size}px`;
    }
  }
  card.classList.add('visible');
}

// The draft lottery. Only what changed is redrawn, so an earlier pick or ball does not animate again.
let lotteryShown = '';
function drawLottery({ teams, draws, picks }, seasonId) {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const key = JSON.stringify([seasonId, teams.map((t) => t.id)]);
  if (lotteryShown !== key) {
    lotteryShown = key;
    root.innerHTML = `<div class="lottery"><ol class="picks">${teams.map((_, i) => `<li data-pick="${i + 1}"></li>`).join('')}</ol><div class="balls"></div></div>`;
  }
  const paint = (id) => {
    const c = teamColors(id, seasonId);
    // A white or yellow panel needs dark lettering.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.primary.slice(i, i + 2), 16));
    return { light: r * 0.299 + g * 0.587 + b * 0.114 > 170, style: `--team:${esc(c.primary)};--alt:${esc(c.alternate)}`, logo: `<img alt="" src="${esc(logoSrc(logoFile(id, seasonId)))}">` };
  };
  for (const { pick, teamId } of picks) {
    const li = root.querySelector(`[data-pick="${pick}"]`);
    if (li.dataset.team === (teamId ?? '-')) continue;
    li.dataset.team = teamId ?? '-';
    const p = teamId ? paint(teamId) : null;
    li.className = p ? `in${p.light ? ' light' : ''}` : '';
    li.style.cssText = p ? p.style : '';
    li.innerHTML = `<b>${pick}</b>${p ? `${p.logo}<span>${esc(byId.get(teamId)?.name ?? teamId)}</span>` : ''}`;
  }
  const tray = root.querySelector('.balls');
  while (tray.children.length > draws.length) tray.lastChild.remove();
  draws.forEach((id, i) => {
    if (tray.children[i]?.dataset.team === id) return;
    const p = paint(id);
    const ball = document.createElement('div');
    ball.className = 'ball';
    ball.dataset.team = id;
    ball.style.cssText = p.style;
    ball.innerHTML = `<i>${p.logo}</i>`;
    if (tray.children[i]) tray.children[i].replaceWith(ball);
    else tray.append(ball);
  });
}

function options() {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  const q = new URLSearchParams(query);
  return { view: path || 'scorebug', game: q.get('game'), season: q.get('season'), preview: q.has('preview') };
}

// The scorekeeper's preview (?preview=1) says which lower third to draw, on stream or not,
// with the interview or announcement as typed so far. The overlay in OBS never listens to this.
let wanted = null;

async function update() {
  const { view, game, season, preview } = options();
  if (view === 'lottery') {
    if (!season) return;
    try {
      const r = await fetch(`${API}/seasons/${encodeURIComponent(season)}/lottery`, { cache: 'no-store' });
      if (r.ok) drawLottery(await r.json(), season);
    } catch {
      /* try again next time */
    }
    return;
  }
  if (view !== 'scorebug' && view !== 'lower-third') return;
  const asked = preview ? wanted : null;
  const query = new URLSearchParams();
  if (game) query.set('game', game);
  if (asked) query.set('preview', asked.kind);
  if (asked?.kind === 'spotlight' && asked.value?.playerId) query.set('player', asked.value.playerId);
  try {
    const r = await fetch(`${API}/broadcast/now?${query}`, { cache: 'no-store' });
    // On an error keep what is on screen: a blank or wrong board on the stream is worse than a late one.
    if (!r.ok) return;
    const now = await r.json();
    if (preview && asked !== wanted) return; // a newer choice is already on its way
    if (asked?.kind === 'interview' || asked?.kind === 'announcement') now.lower = asked.value.name || asked.value.title ? { type: asked.kind, ...asked.value } : null;
    (view === 'scorebug' ? draw : drawLowerThird)(now);
  } catch {
    /* try again next time */
  }
}

async function poll() {
  await update();
  setTimeout(poll, POLL_MS);
}

addEventListener('message', (e) => {
  if (!options().preview || e.origin !== location.origin || e.data?.type !== 'mnl-preview') return;
  wanted = { kind: e.data.kind, value: e.data.value };
  update();
});

await loadTeamStyles(API);
poll();
