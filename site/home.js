// Home page: this Monday's slate, latest results, standings, scoring race and news.
// Plain JavaScript, no build step. Called from app.js with a few shared helpers.

// Photos used by the rotating banner. Files live in site/img/.
const PHOTOS = [
  { file: 'keg-2026.jpg', cap: '2026 Keg champions, Whalers', pos: '50% 35%' },
  { file: 'keg-2025.jpg', cap: '2025 Keg champions, North Stars', pos: '50% 30%' },
  { file: 'keg-2024.jpg', cap: '2024 Keg champions', pos: '50% 35%' },
  { file: 'joe-louis-2016.jpg', cap: 'Joe Louis Arena skate, 2016', pos: '50% 60%' },
  { file: 'diques-whalers-2017.jpg', cap: 'Nordiques vs. Whalers, 2017', pos: '50% 50%' },
  { file: 'all-star-2019.jpg', cap: '2019 All-Star Game', pos: '50% 60%' },
];

const NEWS_URL = 'https://news.mnlhl.com/wp-json/wp/v2/posts?per_page=3&_embed=wp:featuredmedia,author&_fields=id,date,link,title,excerpt,_embedded,_links';
const SHOP_URL = 'https://shop.mnlhl.com';
const TWITCH_URL = 'https://www.twitch.tv/mnlhl';

// ---------------------------------------------------------------------------
// Pure helpers (also used by tests)

/** The games to feature: the next date with unplayed games, otherwise the latest date played. */
export function pickSlate(games) {
  const open = games.filter((g) => g.status !== 'FINAL').sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
  const onDate = (d) => games.filter((g) => g.date === d).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  if (open.length) return { mode: 'upcoming', date: open[0].date, games: onDate(open[0].date) };
  const played = games.filter((g) => g.status === 'FINAL').map((g) => g.date).sort();
  if (!played.length) return { mode: 'none', date: '', games: [] };
  const last = played[played.length - 1];
  return { mode: 'results', date: last, games: onDate(last) };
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
  const seasons = await seasonsData();
  const season = seasons[0];
  // Years the league has run a Fall season (a split Fall counts once).
  const fallYears = new Set(seasons.filter((x) => x.type === 'FALL').map((x) => x.year)).size;
  if (!season) {
    app.innerHTML = '<h1>Nothing here yet</h1><p class="muted">No seasons have been loaded.</p>';
    return;
  }
  const [{ games }, standingsData, players] = await Promise.all([
    api(`/seasons/${season.id}/games`),
    api(`/seasons/${season.id}/standings`),
    api(`/seasons/${season.id}/players?gameType=REGULAR`),
  ]);
  const names = Object.fromEntries(standingsData.teams.map((t) => [t.id, t.name]));
  const rows = standingsData.standings;
  const rankOf = Object.fromEntries(rows.map((r, i) => [r.teamId, { rank: i + 1, ...r }]));
  const tn = (id) => names[id] || id;
  const slate = pickSlate(games.filter((g) => g.type === 'REGULAR' || g.type === 'PLAYOFF'));

  // --- ticker: latest results, then next games
  const finals = games.filter((g) => g.status === 'FINAL');
  const lastDate = finals.map((g) => g.date).sort().pop();
  const latest = finals.filter((g) => g.date === lastDate).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const next = slate.mode === 'upcoming' ? slate : null;
  const tickerItems = [
    ...(latest.length ? [`<span class="tk-label">Latest · ${esc(latest[0].week || shortDate(lastDate))}</span>`, ...latest.map((g) => `<span>${esc(scoreLine(g, names))}</span>`)] : []),
    ...(next ? [`<span class="tk-label">Next · ${esc(shortDate(next.date))}</span>`, ...next.games.map((g) => `<span>${esc(tn(g.awayTeamId))} vs ${esc(tn(g.homeTeamId))} ${esc(clock(g.time))}</span>`)] : []),
  ].join('');

  // --- slate cards
  const live = rows.some((r) => r.gamesRemaining > 0);
  // "9-4-2-1 · 3rd" style line: the team's record and place in the standings (current, not as of that night).
  const recLine = (id) => {
    const r = rankOf[id];
    return r ? `${r.w + r.otw}-${r.l + r.otl} · ${ordinal(r.rank)} · ${r.points} pts` : '';
  };
  const card = (g) => {
    const final = g.status === 'FINAL';
    const line = (id, score, win) => `<div class="hg-team${win ? ' win' : ''}"><span class="hg-who"><span class="hg-name">${esc(tn(id))}</span><span class="hg-rec">${esc(recLine(id))}</span></span><span class="hg-aside">${final ? `<b>${score ?? ''}</b>` : ''}</span></div>`;
    const top = final ? `<span>${g.result === 'OT' ? 'Final/OT' : g.result === 'SO' ? 'Final/SO' : g.result === 'FORFEIT' ? 'Forfeit' : 'Final'}</span>` : `<span class="hg-time">${esc(clock(g.time))}</span>`;
    const notes = !final ? [r2(g.awayTeamId), r2(g.homeTeamId)].filter(Boolean).join(' ') : '';
    return `<a class="hg-card" href="#/game/${esc(g.id)}">
      <div class="hg-top">${top}<span>${esc(g.rink || '')}${g.rink ? ' rink' : ''}</span></div>
      ${line(g.awayTeamId, g.awayScore, final && g.winnerTeamId === g.awayTeamId)}
      ${line(g.homeTeamId, g.homeScore, final && g.winnerTeamId === g.homeTeamId)}
      ${notes ? `<div class="hg-note">${notes}</div>` : ''}
      <div class="hg-go">${final ? 'Box score' : 'Game preview'} &rarr;</div></a>`;
  };
  function r2(id) {
    const r = rankOf[id];
    if (!r || !r.streak || Math.abs(r.streak) < 2) return '';
    return `${esc(tn(id))} ${r.streak > 0 ? 'have won' : 'have lost'} ${Math.abs(r.streak)} straight.`;
  }
  const heading = slate.mode === 'upcoming' ? "This Monday's slate" : slate.mode === 'results' ? "Last Monday's results" : 'No games scheduled';
  const left = rows.reduce((m, r) => Math.max(m, r.gamesRemaining || 0), 0);
  const kicker = slate.mode === 'none' ? esc(season.name)
    : `${esc(longDate(slate.date).replace(/, \d{4}$/, ''))}${slate.games[0].week ? ` · ${esc(slate.games[0].week)}` : ''}${slate.mode === 'upcoming' && live ? ` · ${left} regular-season ${left === 1 ? 'week' : 'weeks'} left` : ''}`;
  const subline = slate.mode === 'results' ? `<p class="hg-sub">${live ? '' : `${esc(season.name)} is complete. `}Next games will be posted here once the schedule is set.</p>` : '';

  // --- standings
  const strkColor = (s) => (s > 0 ? 'up' : s < 0 ? 'down' : '');
  const standRows = rows.map((r, i) => `<tr><td class="l"><span class="rk">${i + 1}.</span> <a href="#/team/${esc(season.id)}/${esc(r.teamId)}">${esc(tn(r.teamId))}</a></td><td>${r.gp}</td><td>${r.w}-${r.l}-${r.otw}-${r.otl}</td><td>${signed(r.gd)}</td><td class="${strkColor(r.streak)}">${esc(streak(r.streak))}</td>${live ? `<td class="dim">${r.maxPoints}</td>` : ''}<td class="pts">${r.points}</td></tr>`).join('');

  // --- scoring race (tabs)
  const all = byPlayer(players.players, 'rostered');
  const skaters = all.filter((p) => !p.isGoalie);
  const goalies = all.filter((p) => p.isGoalie && p.t.gs > 0);
  const minGs = Math.max(1, Math.floor(Math.max(0, ...goalies.map((p) => p.t.gs)) / 3));
  const teamOf = (p) => [...p.teams].map(tn).join(' / ');
  const boards = {
    points: skaters.filter((p) => p.t.points > 0).sort((a, b) => b.t.points - a.t.points || b.t.goals - a.t.goals || a.name.localeCompare(b.name)).slice(0, 5)
      .map((p) => ({ p, big: p.t.points, sub: `${esc(teamOf(p))} · ${p.t.goals} G, ${p.t.assists} A` })),
    goals: skaters.filter((p) => p.t.goals > 0).sort((a, b) => b.t.goals - a.t.goals || b.t.points - a.t.points || a.name.localeCompare(b.name)).slice(0, 5)
      .map((p) => ({ p, big: p.t.goals, sub: `${esc(teamOf(p))} · ${p.t.points} P` })),
    assists: skaters.filter((p) => p.t.assists > 0).sort((a, b) => b.t.assists - a.t.assists || b.t.points - a.t.points || a.name.localeCompare(b.name)).slice(0, 5)
      .map((p) => ({ p, big: p.t.assists, sub: `${esc(teamOf(p))} · ${p.t.points} P` })),
    goalies: goalies.filter((p) => p.t.gs >= minGs).sort((a, b) => a.t.gaa - b.t.gaa || b.t.w - a.t.w).slice(0, 5)
      .map((p) => ({ p, big: p.t.gaa.toFixed(2), sub: `${esc(teamOf(p))} · ${p.t.w}-${p.t.l}, ${p.t.so} SO` })),
  };
  const boardHtml = (k) => boards[k].map((b, i) => `<a class="hl-row" href="#/player/${esc(b.p.playerId)}"><span class="hl-rank">${i + 1}</span><span class="hl-who"><b>${esc(b.p.name)}</b><small>${b.sub}</small></span><span class="hl-big">${b.big}</span></a>`).join('') || '<p class="dim">No stats recorded yet.</p>';
  const tabs = [['points', 'Points'], ['goals', 'Goals'], ['assists', 'Assists'], ['goalies', 'Goalies']];

  app.innerHTML = `
    <div class="home">
      <div class="ticker" id="ticker"><div class="tk-track" id="tk-track">${tickerItems}</div></div>
      <section class="hero" id="hero" aria-roledescription="carousel" aria-label="League photos">
        <div class="hero-photos" id="hero-photos"></div>
        <div class="hero-shade"></div>
        <div class="hero-in">
          <div class="intro">
            <p class="intro-t">Monday Night Lights Hockey League</p>
            <p class="intro-h">Any Given Monday</p>
            <p class="intro-d">Draft League · ${fallYears} Years Running · Hazel Park, Michigan</p>
          </div>
          <div class="hero-head">
            <div><div class="kicker">${kicker}</div><h1>${esc(heading)}</h1>${subline}</div>
            <a class="uline" href="#/schedule/${esc(season.id)}">Full schedule</a>
          </div>
          <div class="hg">${slate.games.map(card).join('') || '<p class="dim">Nothing is on the schedule yet.</p>'}</div>
          <div class="hero-ctl">
            <div class="cap">Photo: <span id="hero-cap"></span></div>
            <div class="ctl"><button type="button" id="hero-prev" aria-label="Previous photo">&#8592;</button><span id="hero-dots"></span><button type="button" id="hero-next" aria-label="Next photo">&#8594;</button></div>
          </div>
        </div>
      </section>
      <section class="band">
        <div class="wrap home-two">
          <div class="c3">
            <div class="sec-head"><h2>Standings</h2>${live ? `<span class="dim">${esc(season.name)}</span>` : `<span class="dim">${esc(season.name)} final</span>`}</div>
            <div class="scroll"><table class="st"><thead><tr><th class="l">Team</th><th>GP</th><th title="Wins, losses, overtime wins, overtime losses">W-L-OTW-OTL</th><th>GD</th><th>Strk</th>${live ? '<th>Max</th>' : ''}<th>Pts</th></tr></thead><tbody>${standRows}</tbody></table></div>
            <p class="dim legend">Teams earn 3 points for a regulation win, 2 for an overtime or shootout win and 1 for an overtime or shootout loss. W-L-OTW-OTL is regulation wins, regulation losses, overtime wins, overtime losses. GD is goal differential${live ? '; Max is the most points a team can still reach' : ''}.</p>
            <p><a class="uline" href="#/standings/${esc(season.id)}">Full standings</a></p>
          </div>
          <div class="c2">
            <div class="sec-head"><h2>Stats leaders</h2><span class="dim">${esc(season.name)}</span></div>
            <div class="pills" id="race-tabs">${tabs.map(([k, t], i) => `<button type="button" data-k="${k}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div>
            <div class="hl" id="race">${boardHtml('points')}</div>
            <p class="dim legend">Skaters ranked by points (goals plus assists); goalies by goals against average.</p>
            <p><a class="uline" href="#/leaders/${esc(season.id)}">All leaders</a></p>
          </div>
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
  document.getElementById('race-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    document.querySelectorAll('#race-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.getElementById('race').innerHTML = boardHtml(b.dataset.k);
  });
  loadNews(esc, shortDate);
}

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
  const dots = document.getElementById('hero-dots');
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
  dots.innerHTML = PHOTOS.map((p, k) => `<button type="button" aria-label="Show photo ${k + 1}"><span></span></button>`).join('');
  const show = (k) => {
    i = (k + n) % n;
    load(i); load(i + 1);
    imgs.forEach((im, j) => im.classList.toggle('on', j === i));
    dots.querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === i));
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
  dots.onclick = (e) => {
    const b = e.target.closest('button');
    if (b) { show([...dots.children].indexOf(b)); restart(); }
  };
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
