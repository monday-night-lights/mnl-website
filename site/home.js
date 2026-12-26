import { isStreamNight, leagueNow, mountStream } from './live.js';
import { matchupNotes, lastMeeting, seriesInfo, roundName, TWITCH_URL } from './matchup.js';
import { teamLogo } from './teams.js';

// Home page: this Monday's slate, latest results, standings, scoring race and news.
// Plain JavaScript, no build step. Called from app.js with a few shared helpers.

// Photos used by the rotating banner. Files live in site/img/.
const PHOTOS = [
  { file: 'keg-2026.jpg', cap: '2026 Keg champions, Whalers', pos: '50% 35%' },
  { file: 'keg-2025.jpg', cap: '2025 Keg champions, North Stars', pos: '50% 30%' },
  { file: 'keg-2024.jpg', cap: '2024 Keg champions, Whalers', pos: '50% 35%' },
  { file: 'keg-2023.jpg', cap: '2023 Keg champions, Tigers', pos: '50% 55%' },
  { file: 'draft-2022.jpg', cap: '2022 Fall draft', pos: '50% 40%' },
  { file: 'lca-2021.jpg', cap: 'Little Caesars Arena skate, 2021', pos: '50% 45%' },
  { file: 'keg-2020.jpg', cap: '2020 Keg champions, North Stars', pos: '50% 50%' },
  { file: 'all-star-2019.jpg', cap: '2019 All-Star Game', pos: '50% 60%' },
  { file: 'broadcast-2019.jpg', cap: '2019 playoffs broadcast', pos: '50% 35%' },
  { file: 'keg-2019.jpg', cap: '2019 Keg champions, Nordiques', pos: '50% 55%' },
  { file: 'seals-2019.jpg', cap: 'Golden Seals, 2019', pos: '50% 50%' },
  { file: 'belfor-skate-2018.jpg', cap: 'MNL Belfor skate, 2018', pos: '50% 70%' },
  { file: 'keg-2018.jpg', cap: '2018 Keg champions, Americans', pos: '50% 55%' },
  { file: 'minikeg-2018.jpg', cap: '2018 Spring champions, Wheelin\' Taylors', pos: '50% 60%' },
  { file: 'diques-whalers-2017.jpg', cap: 'Nordiques vs. Whalers, 2017', pos: '50% 50%' },
  { file: 'joe-louis-2016.jpg', cap: 'Joe Louis Arena skate, 2016', pos: '50% 60%' },
];

const NEWS_URL = 'https://news.mnlhl.com/wp-json/wp/v2/posts?per_page=3&_embed=wp:featuredmedia,author&_fields=id,date,link,title,excerpt,_embedded,_links';
const SHOP_URL = 'https://shop.mnlhl.com';

// ---------------------------------------------------------------------------
// Pure helpers (also used by tests)

/**
 * The two game nights to feature. `upcoming` is the next night on or after `today` (or any night
 * with a game in progress). `last` is the latest night before that one, by date, whether or not
 * scores have been entered yet; with nothing upcoming it is simply the latest night. `today` is an
 * ISO date; by default nothing counts as past.
 */
export function pickGames(games, today = '') {
  const dates = [...new Set(games.map((g) => g.date))].sort();
  const night = (d) => (d ? { date: d, games: games.filter((g) => g.date === d).sort((a, b) => (a.time || '').localeCompare(b.time || '')) } : null);
  const live = games.filter((g) => g.status === 'LIVE').map((g) => g.date).sort()[0];
  const next = dates.find((d) => d >= today && games.some((g) => g.date === d && g.status !== 'FINAL'));
  const upcomingDate = live && (!next || live < next) ? live : next;
  const before = dates.filter((d) => !upcomingDate || d < upcomingDate);
  return { upcoming: night(upcomingDate), last: night(before[before.length - 1]) };
}

/** Whole days from one ISO date to another. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** The league plays in Detroit, so game times are Eastern whatever the viewer's time zone. */
export const LEAGUE_TZ = 'America/Detroit';
/** The "Keep score" button shows from this long before the start until this long after. */
export const SCORE_BEFORE_MIN = 15;
export const SCORE_AFTER_MIN = 15;

/** The moment (ms since 1970) a game's date and "HH:MM" time fall on the league's wall clock. */
export function gameStartMs(date, time, tz = LEAGUE_TZ) {
  if (!date || !time) return NaN;
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Find the zone's offset at that moment, trying the guess twice so a daylight-saving change settles.
  const offsetAt = (ms) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000;
  };
  let guess = wall - offsetAt(wall);
  guess = wall - offsetAt(guess);
  return guess;
}

/** True while the Keep score button belongs on a game: 15 minutes either side of the start. */
export function scoreWindowOpen(game, now = Date.now()) {
  if (game.status === 'FINAL') return false;
  const start = gameStartMs(game.date, game.time);
  return Number.isFinite(start) && now >= start - SCORE_BEFORE_MIN * 60000 && now <= start + SCORE_AFTER_MIN * 60000;
}

const ordinal = (n) => {
  const v = n % 100;
  return `${n}${[, 'st', 'nd', 'rd'][(v - 20) % 10] || [, 'st', 'nd', 'rd'][v] || 'th'}`;
};
const plainText = (html) => new DOMParser().parseFromString(html || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();

function resultLabel(g) {
  return g.result === 'OT' ? ' (OT)' : g.result === 'SO' ? ' (SO)' : g.result === 'FORFEIT' ? ' (forfeit)' : '';
}
function scoreLine(g, names) {
  const hw = g.winnerTeamId === g.homeTeamId;
  const [w, l] = hw ? [[g.homeTeamId, g.homeScore], [g.awayTeamId, g.awayScore]] : [[g.awayTeamId, g.awayScore], [g.homeTeamId, g.homeScore]];
  return `${names[w[0]] || w[0]} ${w[1]}, ${names[l[0]] || l[0]} ${l[1]}${resultLabel(g)}`;
}

// ---------------------------------------------------------------------------

export async function pageHome(ctx) {
  const { app, api, esc, clock, longDate, shortDate, byPlayer, streak, signed, seasonsData } = ctx;

  // Paint the page right away (photos, headline, placeholders) and fill each part as its data arrives.
  const sk = (n) => Array.from({ length: n }, () => '<div class="skel"></div>').join('');
  app.innerHTML = `
    <div class="home">
      <div class="ticker" id="ticker"><div class="tk-track" id="tk-track"></div></div>
      <section class="hero" id="hero" aria-roledescription="carousel" aria-label="League photos">
        <div class="hero-photos" id="hero-photos"></div>
        <div class="hero-shade"></div>
        <div class="hero-in">
          <div class="hero-top" id="hero-top">
            <div class="intro">
              <div class="live-stage" id="live-stage"></div>
              <p class="intro-h"><span class="nw">Monday Night Lights</span> <span class="nw">Hockey League</span></p>
              <p class="intro-d" id="tagline">Any Given Monday · Draft League · Hazel Park, Michigan</p>
            </div>
            <div class="live" id="live" hidden></div>
          </div>
          <div id="slate"><div class="hg">${sk(3)}</div></div>
          <div class="hero-ctl">
            <div class="cap">Photo: <span id="hero-cap"></span></div>
            <div class="ctl"><button type="button" id="hero-prev" aria-label="Previous photo">&#8592;</button><span class="count" id="hero-count"></span><button type="button" id="hero-next" aria-label="Next photo">&#8594;</button></div>
          </div>
        </div>
      </section>
      <section class="band">
        <div class="wrap home-two">
          <div class="c3" id="standings"><div class="sec-head"><h2>Standings</h2></div>${sk(7)}</div>
          <div class="c2" id="leaders"><div class="sec-head"><h2>Stats leaders</h2></div>${sk(5)}</div>
        </div>
      </section>
      <section class="wrap news">
        <div class="sec-head"><h2>From the MNL Hockey Network</h2><a class="uline" href="https://news.mnlhl.com">All news</a></div>
        <div class="ng" id="news"><p class="dim">Loading news…</p></div>
      </section>
      <section class="wrap callouts">
        <a class="co" href="${SHOP_URL}" style="--bg:url(img/shop.jpg)"><span class="co-t">MNL Shop</span><span class="co-d">Monday Night Lights gear at shop.mnlhl.com.</span><span class="btn">Shop now</span></a>
        <a class="co" href="${TWITCH_URL}" style="--bg:url(img/twitch.jpg)"><span class="co-t">Watch the Finals on Twitch</span><span class="co-d">Every Finals game streams live at twitch.tv/mnlhl.</span><span class="btn red">Watch on Twitch</span></a>
      </section>
    </div>`;
  initTicker();
  initHero();
  loadNews(esc, shortDate);

  const seasons = await seasonsData();
  const season = seasons[0];
  if (!season) {
    document.getElementById('slate').innerHTML = '<p class="dim">No seasons have been loaded yet.</p>';
    return;
  }
  // Years the league has run a Fall season (a split Fall counts once).
  const fallYears = new Set(seasons.filter((x) => x.type === 'FALL').map((x) => x.year)).size;
  document.getElementById('tagline').textContent = `Any Given Monday · Draft League · ${fallYears} Years Running · Hazel Park, Michigan`;

  // All three requests go out together; each section draws as soon as its own data is in.
  const gamesP = api(`/seasons/${season.id}/games`);
  const standingsP = api(`/seasons/${season.id}/standings`);
  const playersP = api(`/seasons/${season.id}/players?gameType=REGULAR`);
  const fail = (id, what) => () => { const el = document.getElementById(id); if (el) el.innerHTML = `<p class="dim">Could not load ${what}. <a class="uline" href="">Try again</a></p>`; };

  // --- slate and ticker: need games and the standings (for records)
  Promise.all([gamesP, standingsP]).then(([{ games }, standingsData]) => {
    const names = Object.fromEntries(standingsData.teams.map((t) => [t.id, t.name]));
    const rows = standingsData.standings;
    const rankOf = Object.fromEntries(rows.map((r, i) => [r.teamId, { rank: i + 1, ...r }]));
    const tn = (id) => names[id] || id;
    const todayIso = new Date().toLocaleDateString('en-CA'); // the viewer's local date, as YYYY-MM-DD
    const { upcoming, last } = pickGames(games.filter((g) => g.type === 'REGULAR' || g.type === 'PLAYOFF'), todayIso);

    // ticker: latest results, then next games
    const next = upcoming && upcoming.games.some((g) => g.status === 'SCHEDULED') ? upcoming : null;
    const finals = games.filter((g) => g.status === 'FINAL' && g.homeScore !== undefined);
    const lastFinal = finals.map((g) => g.date).sort().pop();
    const tickerNight = lastFinal ? { date: lastFinal, games: finals.filter((g) => g.date === lastFinal) } : null;
    const track = document.getElementById('tk-track');
    track.innerHTML = [
      ...(tickerNight ? [`<span class="tk-label">Latest · ${esc(shortDate(tickerNight.date))}</span>`, ...tickerNight.games.map((g) => `<span>${esc(scoreLine(g, names))}</span>`)] : []),
      ...(next ? [`<span class="tk-label">Next · ${esc(shortDate(next.date))}</span>`, ...next.games.map((g) => `<span>${esc(tn(g.awayTeamId))} vs ${esc(tn(g.homeTeamId))} ${esc(clock(g.time))}</span>`)] : []),
    ].join('');
    initTicker();

    const recLine = (id) => {
      const r = rankOf[id];
      return r ? `${r.w + r.otw}-${r.l + r.otl} · ${ordinal(r.rank)} · ${r.points} pts` : '';
    };
    const view = (id) => { const r = rankOf[id]; return { id, name: tn(id), rank: r ? r.rank : 99, points: r ? r.points : 0, streak: r ? r.streak || 0 : 0 }; };
    const inSeason = rows.some((r) => r.gamesRemaining > 0);
    const notesFor = (g) => matchupNotes(view(g.awayTeamId), view(g.homeTeamId), { playoffTeams: season.playoffTeams, inSeason, meeting: lastMeeting(games, g.awayTeamId, g.homeTeamId, g.date) });
    const card = (g) => {
      const final = g.status === 'FINAL';
      const live = g.status === 'LIVE';
      const showScore = final || live;
      const line = (id, score, win) => `<div class="hg-team${win ? ' win' : ''}"><span class="hg-who"><span class="hg-name">${teamLogo(id, 'tl-card', season.id)}${esc(tn(id))}</span><span class="hg-rec">${esc(recLine(id))}</span></span><span class="hg-aside">${showScore ? `<b data-score="${esc(g.id)}:${id === g.homeTeamId ? 'home' : 'away'}">${score ?? 0}</b>` : ''}</span></div>`;
      const status = final ? `Final${g.result === 'OT' ? '/OT' : g.result === 'SO' ? '/SO' : ''} · ${esc(shortDate(g.date))}`
        : live ? '<span class="hg-live"><i></i>Live</span>'
        : g.date < todayIso ? `<span>${esc(shortDate(g.date))} · Pending</span>` : `<span class="hg-time">${esc(shortDate(g.date))}</span>`;
      const where = [g.time ? clock(g.time) : '', g.rink ? `${g.rink} rink` : ''].filter(Boolean).join(' · ');
      const series = seriesInfo(g, games, names);
      const notes = g.status === 'SCHEDULED' && g.date >= todayIso && !series ? notesFor(g).slice(0, 2).map((n) => `<div><b>${esc(n.tag)}.</b> ${esc(n.text)}</div>`).join('') : '';
      const watch = series && series.isFinals && g.status !== 'FINAL' ? `<a class="hg-watch" href="${TWITCH_URL}" target="_blank" rel="noopener">Watch on Twitch</a>` : '';
      const cta = watch + (g.status !== 'FINAL' && g.time ? `<a class="hg-score" href="#/score/${esc(g.id)}" data-game="${esc(g.id)}" ${scoreWindowOpen(g) ? '' : 'hidden'}>Keep score</a>` : '');
      return `<div class="hg-cell${live ? ' is-live' : ''}${series ? ' is-playoff' : ''}"><a class="hg-card" href="#/game/${esc(g.id)}">
        <div class="hg-top"><span>${status}</span><span>${esc(where)}</span></div>
        ${series ? `<div class="hg-series"><b>${esc(series.text)}</b><span>${esc(series.status)}</span>${series.isFinals ? '<span class="hg-stream">Streaming live on Twitch</span>' : ''}</div>` : ''}
        ${line(g.awayTeamId, g.awayScore, final && g.winnerTeamId === g.awayTeamId)}
        ${line(g.homeTeamId, g.homeScore, final && g.winnerTeamId === g.homeTeamId)}
        ${notes ? `<div class="hg-note">${notes}</div>` : ''}
        <div class="hg-go">${final ? 'Box score' : live ? 'Live box score' : g.date < todayIso ? 'Game details' : 'Game preview'} &rarr;</div></a>${cta}</div>`;
    };
    const group = (title, night) => {
      const g0 = night.games[0];
      return `<div class="hg-group"><div class="hero-head"><div><div class="kicker">${night.games.some((x) => x.type === 'PLAYOFF') ? '<span class="po-pill">Playoffs</span> ' : ''}${esc(longDate(night.date).replace(/, \d{4}$/, ''))}${g0.week ? ` · ${esc(roundName(g0.week))}` : ''}</div><h1>${esc(title)}</h1></div></div>
        <div class="hg">${night.games.map(card).join('')}</div></div>`;
    };
    const slate = document.getElementById('slate');
    // Game nights are Mondays: the coming night is "Next Week's Games" until the day before, then "This Week's Games".
    const upTitle = upcoming && daysBetween(todayIso, upcoming.date) <= 1 ? "This Week's Games" : upcoming && daysBetween(todayIso, upcoming.date) > 8 ? 'Upcoming Games' : "Next Week's Games";
    // The two titles move together: on game day (and the day before) the games are "This Week's" and the scores "Last Week's".
    const gameWeek = upcoming && daysBetween(todayIso, upcoming.date) <= 1;
    const lastTitle = gameWeek ? "Last Week's Scores" : last && daysBetween(last.date, todayIso) <= 7 ? "This Week's Scores" : 'Latest Scores';
    slate.innerHTML = (upcoming ? group(upTitle, upcoming) : '')
      + (last ? group(lastTitle, last) : '')
      + '<div class="hs" id="home-stars"></div>'
      + (!upcoming && !last ? '<p class="dim">Nothing is on the schedule yet.</p>' : '')
      + `<p class="hg-more"><a class="uline" href="#/schedule/${esc(season.id)}">Full schedule</a></p>`;

    // On a Finals night the stream sits in the hero, and says so loudly once the game is Live.
    const onAir = games.filter((g) => isStreamNight(g, games, leagueNow().date));
    const streamed = onAir.find((g) => g.status === 'LIVE') || onAir[0];
    if (streamed) mountStream(ctx.fresh, streamed, names);

    // Keep score buttons appear and disappear on the clock while the page stays open.
    const gameById = Object.fromEntries(games.map((g) => [g.id, g]));
    clearInterval(scoreTimer);
    scoreTimer = setInterval(() => {
      const btns = document.querySelectorAll('.hg-score');
      if (!btns.length) return clearInterval(scoreTimer);
      btns.forEach((b) => { b.hidden = !scoreWindowOpen(gameById[b.dataset.game]); });
    }, 15000);

    // Stars of the week for the night shown under the latest scores.
    loadHomeStars(ctx, season.id);

    // Live games: pull the running score now and every few seconds while the page is open.
    const liveIds = games.filter((g) => g.status === 'LIVE').map((g) => g.id);
    if (liveIds.length) {
      const refresh = () => {
        if (!document.getElementById('slate')) return clearInterval(liveTimer);
        liveIds.forEach((id) => ctx.fresh(`/games/${encodeURIComponent(id)}`).then((d) => {
          const set = (side, v) => { const el = document.querySelector(`[data-score="${id}:${side}"]`); if (el) el.textContent = v; };
          set('home', d.score.home); set('away', d.score.away);
        }).catch(() => {}));
      };
      clearInterval(liveTimer);
      liveTimer = setInterval(refresh, 8000);
      refresh();
    }
  }).catch(fail('slate', "this week's games"));

  // --- standings
  standingsP.then((standingsData) => {
    const names = Object.fromEntries(standingsData.teams.map((t) => [t.id, t.name]));
    const rows = standingsData.standings;
    const live = rows.some((r) => r.gamesRemaining > 0);
    const strkColor = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
    const standRows = rows.map((r, i) => `<tr><td class="l"><span class="rk">${i + 1}.</span> <a href="#/team/${esc(season.id)}/${esc(r.teamId)}">${teamLogo(r.teamId, 'tl-row', season.id)}${esc(names[r.teamId] || r.teamId)}</a></td><td class="pts">${r.points}</td><td>${r.gp}</td><td>${r.w}-${r.l}-${r.otw}-${r.otl}</td><td>${signed(r.gd)}</td><td class="${strkColor(r.streak)}">${esc(streak(r.streak))}</td>${live ? `<td class="dim">${r.playoffStatus === 'Clinched' ? 'x' : r.magicNumber ?? '–'}</td>` : ''}</tr>`).join('');
    document.getElementById('standings').innerHTML = `
      <div class="sec-head"><h2>Standings</h2><span class="dim">${esc(season.name)}${live ? '' : ' final'}</span></div>
      <div class="scroll"><table class="st"><thead><tr><th class="l">Team</th><th>Pts</th><th>GP</th><th title="Wins, losses, overtime wins, overtime losses">Record</th><th>GD</th><th>Strk</th>${live ? '<th title="Clinch number: team points plus rival points not earned needed for a playoff spot (x = clinched)">Magic</th>' : ''}</tr></thead><tbody>${standRows}</tbody></table></div>
      <p class="dim legend">Teams earn 3 points for a regulation win, 2 for an overtime or shootout win and 1 for an overtime or shootout loss. Record is regulation wins, regulation losses, overtime wins, overtime losses. GD is goal differential${live ? '; Magic is the clinch number: points the team earns plus points its rivals fail to earn that add up to a playoff spot (x means clinched)' : ''}.</p>
      <p><a class="uline" href="#/standings/${esc(season.id)}">Full standings</a></p>`;
  }).catch(fail('standings', 'standings'));

  // --- stats leaders (tabs)
  Promise.all([playersP, standingsP]).then(([players, standingsData]) => {
    const names = Object.fromEntries(standingsData.teams.map((t) => [t.id, t.name]));
    const tn = (id) => names[id] || id;
    const all = byPlayer(players.players, 'rostered');
    const skaters = all.filter((p) => !p.isGoalie);
    const goalies = all.filter((p) => p.isGoalie && p.t.gs > 0);
    const teamOf = (p) => [...p.teams].map(tn).join(' / ');
    const boards = {
      points: skaters.filter((p) => p.t.points > 0).sort((a, b) => b.t.points - a.t.points || b.t.goals - a.t.goals || a.name.localeCompare(b.name)).slice(0, 5)
        .map((p) => ({ p, big: p.t.points, sub: `${esc(teamOf(p))} · ${p.t.goals} G, ${p.t.assists} A` })),
      goals: skaters.filter((p) => p.t.goals > 0).sort((a, b) => b.t.goals - a.t.goals || b.t.points - a.t.points || a.name.localeCompare(b.name)).slice(0, 5)
        .map((p) => ({ p, big: p.t.goals, sub: `${esc(teamOf(p))} · ${p.t.points} P` })),
      assists: skaters.filter((p) => p.t.assists > 0).sort((a, b) => b.t.assists - a.t.assists || b.t.points - a.t.points || a.name.localeCompare(b.name)).slice(0, 5)
        .map((p) => ({ p, big: p.t.assists, sub: `${esc(teamOf(p))} · ${p.t.points} P` })),
      goalies: [...goalies].sort((a, b) => a.t.gaa - b.t.gaa || b.t.w - a.t.w).slice(0, 5)
        .map((p) => ({ p, big: p.t.gaa.toFixed(2), sub: `${esc(teamOf(p))} · ${p.t.w}-${p.t.l}, ${p.t.so} SO` })),
    };
    const boardHtml = (k) => boards[k].map((b, i) => `<a class="hl-row" href="#/player/${esc(b.p.playerId)}"><span class="hl-rank">${i + 1}</span><span class="hl-who"><b>${esc(b.p.name)}</b><small>${b.sub}</small></span><span class="hl-big">${b.big}</span></a>`).join('') || '<p class="dim">No stats recorded yet.</p>';
    const tabs = [['points', 'Points'], ['goals', 'Goals'], ['assists', 'Assists'], ['goalies', 'Goalies']];
    document.getElementById('leaders').innerHTML = `
      <div class="sec-head"><h2>Stats leaders</h2><span class="dim">${esc(season.name)}</span></div>
      <div class="pills" id="race-tabs">${tabs.map(([k, t], i) => `<button type="button" data-k="${k}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div>
      <div class="hl" id="race">${boardHtml('points')}</div>
      <p class="dim legend">Skaters ranked by points (goals plus assists); goalies by goals against average.</p>
      <p><a class="uline" href="#/stats/${esc(season.id)}">All stats</a></p>`;
    document.getElementById('race-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-k]');
      if (!b) return;
      document.querySelectorAll('#race-tabs button').forEach((x) => x.classList.toggle('on', x === b));
      document.getElementById('race').innerHTML = boardHtml(b.dataset.k);
    });
  }).catch(fail('leaders', 'stats leaders'));
}

let liveTimer;
let scoreTimer;

// ---------------------------------------------------------------------------

function initTicker() {
  const box = document.getElementById('ticker');
  const track = document.getElementById('tk-track');
  if (!box || !track) return;
  const fit = () => {
    box.classList.remove('scroll-on');
    box.querySelectorAll('.tk-dup').forEach((n) => n.remove());
    if (track.scrollWidth > box.clientWidth) {
      const dup = track.cloneNode(true);
      dup.removeAttribute('id');
      dup.classList.add('tk-dup');
      dup.setAttribute('aria-hidden', 'true');
      box.appendChild(dup);
      box.classList.add('scroll-on');
    }
  };
  fit();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  let t;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(fit, 150); });
}

let heroTimer;
function initHero() {
  clearInterval(heroTimer);
  const wrap = document.getElementById('hero-photos');
  const cap = document.getElementById('hero-cap');
  const count = document.getElementById('hero-count');
  const hero = document.getElementById('hero');
  const n = PHOTOS.length;
  let i = Math.floor(Math.random() * n);
  const imgs = PHOTOS.map((p) => {
    const im = document.createElement('img');
    im.alt = p.cap;
    im.style.objectPosition = p.pos;
    im.decoding = 'async';
    wrap.appendChild(im);
    return im;
  });
  const load = (k) => { const im = imgs[(k + n) % n]; if (!im.src) im.src = `img/${PHOTOS[(k + n) % n].file}`; };
  const show = (k) => {
    i = (k + n) % n;
    load(i); load(i + 1);
    imgs.forEach((im, j) => im.classList.toggle('on', j === i));
    count.textContent = `${i + 1} / ${n}`;
    cap.textContent = PHOTOS[i].cap;
  };
  show(i);
  const restart = () => {
    clearInterval(heroTimer);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) heroTimer = setInterval(() => { if (!document.getElementById('hero')) clearInterval(heroTimer); else if (!document.hidden) show(i + 1); }, 7000);
  };
  restart();
  document.getElementById('hero-prev').onclick = () => { show(i - 1); restart(); };
  document.getElementById('hero-next').onclick = () => { show(i + 1); restart(); };
  let x0 = null;
  hero.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  hero.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 50) { show(i + (dx < 0 ? 1 : -1)); restart(); }
  });
}

async function loadNews(esc, shortDate) {
  const box = document.getElementById('news');
  const url = (window.MNL && window.MNL.newsUrl) || NEWS_URL;
  const fallback = () => { box.innerHTML = '<p class="dim">News is not available right now. <a class="uline" href="https://news.mnlhl.com">Read it at news.mnlhl.com</a></p>'; };
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    const posts = await r.json();
    if (!Array.isArray(posts) || !posts.length) return fallback();
    box.innerHTML = posts.map((p) => {
      const media = p._embedded && p._embedded['wp:featuredmedia'] && p._embedded['wp:featuredmedia'][0];
      const sizes = media && media.media_details && media.media_details.sizes;
      const img = media && ((sizes && (sizes.medium_large || sizes.large || sizes.medium) || {}).source_url || media.source_url);
      const author = p._embedded && p._embedded.author && p._embedded.author[0] && p._embedded.author[0].name;
      const date = shortDate(String(p.date).slice(0, 10));
      const dek = plainText(p.excerpt && p.excerpt.rendered);
      // WordPress may report its link with another scheme or host (http, an internal name), so keep only the
      // post's path and always point at the public news site; ?p=ID is the fallback and WordPress redirects it.
      let link = p.id ? `https://news.mnlhl.com/?p=${encodeURIComponent(p.id)}` : 'https://news.mnlhl.com';
      try {
        const u = new URL(p.link);
        if (u.pathname.length > 1 || u.search) link = `https://news.mnlhl.com${u.pathname}${u.search}`;
      } catch { /* keep the fallback */ }
      return `<a class="nc" href="${esc(link)}">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}<span class="nc-b"><span class="nc-m">${esc(date)}${author ? ` · ${esc(author)}` : ''}</span><span class="nc-t">${esc(plainText(p.title && p.title.rendered))}</span>${dek ? `<span class="nc-d">${esc(dek)}</span>` : ''}</span></a>`;
    }).join('');
  } catch {
    fallback();
  }
}

const STAR_ICONS = ['\u2B50', '\u2B50\u2B50', '\u2B50\u2B50\u2B50'];

/** Stars of the week (or a nudge to vote) for the latest night with finished games. */
async function loadHomeStars(ctx, seasonId) {
  const { api, esc } = ctx;
  const box = document.getElementById('home-stars');
  if (!box) return;
  try {
    // The latest game night with finished games.
    const { nights } = await ctx.fresh(`/seasons/${seasonId}/stars`);
    const night = nights[0];
    if (!night) return;
    const date = night.date;
    const [detail, standings] = await Promise.all([api(`/seasons/${seasonId}/stars/${date}`), api(`/seasons/${seasonId}/standings`)]);
    const teamOf = Object.fromEntries(detail.players.map((p) => [p.playerId, p.teamId]));
    const names = Object.fromEntries(standings.teams.map((t) => [t.id, t.name]));
    const link = `#/stars/${esc(seasonId)}/${esc(date)}`;
    box.innerHTML = night.stars
      ? `<div class="hs-head"><h2>Stars of the week</h2><a class="uline" href="${link}">Vote and past weeks</a></div>
        <div class="hs-row">${night.stars.map((s, i) => `<a class="hs-star" href="#/player/${esc(s.playerId)}"><span class="hs-icons">${STAR_ICONS[i]}</span>${teamOf[s.playerId] ? teamLogo(teamOf[s.playerId], 'tl-card', seasonId) : ''}<b>${esc(s.displayName)}</b><small>${esc(names[teamOf[s.playerId]] || '')}</small></a>`).join('')}</div>`
      : `<div class="hs-head"><h2>Stars of the week</h2></div><p class="dim">${night.open ? `${night.voteCount} of ${night.minVotes} votes so far. The three stars show once ${night.minVotes} players have voted. <a class="uline" href="${link}"><b>Cast your vote</b></a>` : 'Not enough votes to name stars for this week.'}</p>`;
  } catch { /* the stars are a bonus; leave the scores alone */ }
}
