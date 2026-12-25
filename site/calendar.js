// "Add to calendar" links for the .ics feeds (docs/calendar.md). Phones and calendar apps keep
// polling a subscribed feed, so players add it once and it follows their team and trades.
const API = (window.MNL && window.MNL.apiUrl) || '';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const feedUrl = (path) => `${API}${path}`;
const webcal = (path) => feedUrl(path).replace(/^https?:/, 'webcal:');

/** Links for one feed: Apple/Outlook (webcal), Google Calendar, and a copyable address. */
export function subscribeLinks(path) {
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal(path))}`;
  return `<span class="cal-links"><a class="btn" href="${esc(webcal(path))}">Apple / Outlook</a> <a class="btn" href="${esc(google)}" target="_blank" rel="noopener">Google Calendar</a> <button type="button" class="btn" data-copy-feed="${esc(feedUrl(path))}">Copy link</button></span>`;
}

// One listener handles every Copy link button, wherever it was drawn.
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy-feed]');
  if (!b) return;
  try {
    await navigator.clipboard.writeText(b.dataset.copyFeed);
    b.textContent = 'Copied';
  } catch {
    window.prompt('Copy this calendar address', b.dataset.copyFeed);
  }
});
