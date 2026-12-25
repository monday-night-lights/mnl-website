// The Twitch player in the home page hero on Finals nights (the only games that are streamed).
// Before the stream starts, Twitch shows its own offline screen there.
import { seriesInfo, TWITCH_URL } from './matchup.js';

const CHANNEL = TWITCH_URL.split('/').pop();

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
 * game; before that the league headline stays, and after it the final score takes its place.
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
 * Put the player into the hero (#hero-top) and keep the headline beside it current. The player is
 * made once, so the video keeps playing as the score and status change.
 */
export function mountStream(fresh, game, names) {
  const top = document.getElementById('hero-top');
  const box = document.getElementById('live');
  box.innerHTML = streamPlayer(location.hostname);
  box.hidden = false;
  top.classList.add('has-live');
  const stage = document.getElementById('live-stage');
  const draw = (status, score) => {
    const s = stageHtml(status, score, names[game.awayTeamId] || game.awayTeamId, names[game.homeTeamId] || game.homeTeamId);
    top.classList.toggle('is-live', s.state === 'live');
    top.classList.toggle('is-over', s.state !== 'soon');
    if (stage.innerHTML !== s.headline) stage.innerHTML = s.headline;
    box.querySelector('b span').textContent = s.label;
  };
  const refresh = () => fresh(`/games/${encodeURIComponent(game.id)}`).then((d) => {
    const final = d.game.status === 'FINAL';
    // A shootout winner's extra goal is only on the finished game, not in the plays.
    draw(d.game.status, final ? { home: d.game.homeScore ?? d.score.home, away: d.game.awayScore ?? d.score.away } : d.score);
  }).catch(() => {});
  draw(game.status, { home: game.homeScore ?? 0, away: game.awayScore ?? 0 });
  refresh();
  const timer = setInterval(() => (top.isConnected ? refresh() : clearInterval(timer)), 8000);
}
