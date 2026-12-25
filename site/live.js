// The Twitch player in the home page hero on Finals nights (the only games that are streamed).
// Before the stream starts, Twitch shows its own offline screen there.
import { seriesInfo, TWITCH_URL } from './matchup.js';

const CHANNEL = TWITCH_URL.split('/').pop();
/** The stream opens with a preshow this long before puck drop. */
const PRESHOW_MIN = 30;

/** Today's date and the minutes since midnight where the league plays, wherever the visitor is. */
export function leagueNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const minutesOf = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
const clockET = (minutes) => `${((Math.floor(minutes / 60) + 11) % 12) + 1}:${String(minutes % 60).padStart(2, '0')} ${minutes < 720 ? 'AM' : 'PM'} ET`;

/** True on game day before the preshow. A game with no time set is on all day. */
export function beforePreshow(game, now) {
  return !!game.time && game.date === now.date && now.minutes < minutesOf(game.time) - PRESHOW_MIN;
}

/** What stands in the player's place until the preshow. */
const comingUp = (game) => `<p><b><i></i><span>Finals tonight</span></b></p>
  <div class="live-wait"><span>Preshow</span><strong>${clockET(minutesOf(game.time) - PRESHOW_MIN)}</strong><span>Puck drop ${clockET(minutesOf(game.time))}</span></div>`;

/** Is this a Finals game being played today? One still Live just after midnight counts too. */
export function isStreamNight(game, games, today) {
  if (!seriesInfo(game, games)?.isFinals) return false;
  if (game.date === today) return true;
  const [y, m, d] = today.split('-').map(Number);
  return game.status === 'LIVE' && game.date === new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** The player, muted until the visitor turns the sound on. Twitch needs to be told which site it is on. */
export const streamPlayer = (host) => `<p><b><i></i><span>Finals night</span></b><a href="${TWITCH_URL}" target="_blank" rel="noopener">Open on Twitch</a></p>
  <iframe src="https://player.twitch.tv/?channel=${CHANNEL}&parent=${host}&muted=true" title="Monday Night Lights on Twitch" allow="autoplay; fullscreen" allowfullscreen></iframe>`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * What the hero says for a game status. LIVE is only claimed once the scorekeeper has started the
 * game (and not before the preshow, however early the lineups went in); until then the league
 * headline stays, and afterwards the final score takes its place.
 */
export function stageHtml(status, score, away, home) {
  const state = status === 'LIVE' ? 'live' : status === 'FINAL' ? 'final' : 'soon';
  if (state === 'soon') return { state, headline: '', label: 'Finals night' };
  const row = (name, goals) => `<span class="ls-team"><span>${esc(name)}</span><b>${goals}</b></span>`;
  return {
    state,
    headline: `<p class="ls-flag"><i></i>${state === 'live' ? 'Live now' : 'Final'}</p>
      <p class="ls-title">${state === 'live' ? 'The Finals are live' : 'The Finals'}</p>
      ${row(away, score.away)}${row(home, score.home)}`,
    label: state === 'live' ? 'Live now' : 'Finals night',
  };
}

/**
 * Set up the hero (#hero-top) for a Finals day and keep it current: the preshow time, then the
 * player, then the score beside it. The player is made once, so the video keeps playing.
 */
export function mountStream(fresh, game, names) {
  const top = document.getElementById('hero-top');
  const box = document.getElementById('live');
  box.hidden = false;
  top.classList.add('has-live');
  const stage = document.getElementById('live-stage');
  let status = game.status;
  let score = { home: game.homeScore ?? 0, away: game.awayScore ?? 0 };
  const draw = () => {
    const waiting = status !== 'FINAL' && beforePreshow(game, leagueNow());
    const s = stageHtml(waiting ? 'SCHEDULED' : status, score, names[game.awayTeamId] || game.awayTeamId, names[game.homeTeamId] || game.homeTeamId);
    top.classList.toggle('is-live', s.state === 'live');
    top.classList.toggle('is-over', s.state !== 'soon');
    if (stage.innerHTML !== s.headline) stage.innerHTML = s.headline;
    if (waiting) {
      if (!box.querySelector('.live-wait')) box.innerHTML = comingUp(game);
      return;
    }
    if (!box.querySelector('iframe')) box.innerHTML = streamPlayer(location.hostname);
    const preshow = status !== 'FINAL' && s.state === 'soon' && game.time && game.date === leagueNow().date && leagueNow().minutes < minutesOf(game.time);
    box.querySelector('b span').textContent = preshow ? 'Preshow' : s.label;
  };
  const refresh = () => fresh(`/games/${encodeURIComponent(game.id)}`).then((d) => {
    status = d.game.status;
    // A shootout winner's extra goal is only on the finished game, not in the plays.
    score = status === 'FINAL' ? { home: d.game.homeScore ?? d.score.home, away: d.game.awayScore ?? d.score.away } : d.score;
  }).catch(() => {}).then(draw);
  draw();
  refresh();
  const timer = setInterval(() => (top.isConnected ? refresh() : clearInterval(timer)), 8000);
}
