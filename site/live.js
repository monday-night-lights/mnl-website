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
export const streamPlayer = (host) => `<p><b><i></i>Finals night</b><a href="${TWITCH_URL}" target="_blank" rel="noopener">Open on Twitch</a></p>
  <iframe src="https://player.twitch.tv/?channel=${CHANNEL}&parent=${host}&muted=true" title="Monday Night Lights on Twitch" allow="autoplay; fullscreen" allowfullscreen></iframe>`;
