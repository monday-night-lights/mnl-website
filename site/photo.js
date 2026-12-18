// Change or remove a player's photo. The picture is cropped square and shrunk in the browser first,
// so what is uploaded is a small JPEG (about 30 KB).
import { call } from './api-auth.js';
import { toast } from './account.js';

const SIZE = 400;

async function toJpeg(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  for (const q of [0.88, 0.75, 0.6, 0.45]) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 360_000) return url;
  }
  throw new Error('That photo is too big. Try a smaller one.');
}

/** Wire up the photo buttons inside `root` for this player. */
export function wirePhoto(root, playerId) {
  const input = root.querySelector('input[data-photo-file]');
  const bust = () => root.querySelectorAll('.pl-av img').forEach((i) => (i.src = `players/${encodeURIComponent(playerId)}.jpg?t=${Date.now()}`));
  root.querySelector('[data-photo-pick]')?.addEventListener('click', () => input.click());
  input?.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      toast('Uploading...');
      const image = await toJpeg(file);
      await call('PUT', `/players/${encodeURIComponent(playerId)}/photo`, { image });
      // The placeholder's <img> removes itself when there is no photo, so put a fresh one in.
      const av = root.querySelector('.pl-av');
      if (av && !av.querySelector('img')) av.insertAdjacentHTML('beforeend', '<img alt="" onerror="this.remove()">');
      bust();
      toast('Photo updated');
    } catch (e) {
      toast(e.message || 'Could not upload that photo', true);
    }
  });
  root.querySelector('[data-photo-remove]')?.addEventListener('click', async () => {
    try {
      await call('DELETE', `/players/${encodeURIComponent(playerId)}/photo`);
      root.querySelectorAll('.pl-av img').forEach((i) => i.remove());
      toast('Photo removed');
    } catch (e) {
      toast(e.message, true);
    }
  });
}
