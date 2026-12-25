// The Twitch player at the top of the home page and the game page on Finals nights (the only
// games that are streamed). Before the stream starts, Twitch shows its own offline screen there.
import { seriesInfo, TWITCH_URL } from './matchup.js';

const CHANNEL = TWITCH_URL.split('/').pop();

/** Is this a Finals game being played today? One still Live just after midnight counts too. */
export function isStreamNight(game, games, today) {
  if (!seriesInfo(game, games)?.isFinals) return false;
  if (game.date === today) return true;
  const [y, m, d] = today.split('-').map(Number);
  return game.status === 'LIVE' && game.date === new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * Show or remove the player. It sits outside the page's content and is left alone while it stays on,
 * so a page that redraws itself (a live box score) does not restart the video.
 */
export function showStream(on) {
  const box = document.getElementById('stream');
  if (box.hidden !== on) return;
  box.hidden = !on;
  box.innerHTML = on
    ? `<div class="stream-in"><p><b>Finals night</b><a href="${TWITCH_URL}" target="_blank" rel="noopener">Open on Twitch</a></p>
        <iframe src="https://player.twitch.tv/?channel=${CHANNEL}&parent=${location.hostname}&muted=true" title="Monday Night Lights on Twitch" allow="autoplay; fullscreen" allowfullscreen></iframe></div>`
    : '';
}
