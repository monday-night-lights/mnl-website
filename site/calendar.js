// "Subscribe to calendar" button and window for the .ics feeds (docs/calendar.md). Phones and calendar
// apps keep polling a subscribed feed, so players add it once and it follows their team and trades.
const API = (window.MNL && window.MNL.apiUrl) || '';
// On the league's own domain the feeds are served from the site itself (a short address people can read);
// anywhere else (a preview address, a laptop) they come straight from the API.
const FEEDS = /(^|\.)mnlhl\.com$/.test(location.hostname) ? location.origin : API;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ALERTS = [['', 'No reminder'], ['60', '1 hour before'], ['30', '30 minutes before'], ['120', '2 hours before']];

const CAL_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';

/** The button; give it the feed to offer. A player feed passes `alerts: true` to offer a reminder. */
export const subscribeButton = (path, { title, note = '', alerts = false, icon = false } = {}) =>
  `<button type="button" class="${icon ? 'cal-icon' : 'btn'}" data-cal-open="${esc(path)}" data-cal-title="${esc(title || 'Subscribe to calendar')}" data-cal-note="${esc(note)}"${alerts ? ' data-cal-alerts' : ''}${icon ? ' aria-label="Subscribe to calendar" title="Subscribe to calendar"' : ''}>${icon ? CAL_SVG : 'Subscribe to calendar'}</button>`;

function links(path, alertMinutes) {
  const url = `${FEEDS}${path}${alertMinutes ? `?alert=${alertMinutes}` : ''}`;
  const webcal = url.replace(/^https?:/, 'webcal:');
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  return `<a class="btn" href="${esc(webcal)}">Apple / Outlook</a> <a class="btn" href="${esc(google)}" target="_blank" rel="noopener">Google Calendar</a> <button type="button" class="btn" data-copy-feed="${esc(url)}">Copy link</button>`;
}

function open(b) {
  const path = b.dataset.calOpen;
  const modal = document.createElement('div');
  modal.className = 'st-modal';
  const alerts = b.hasAttribute('data-cal-alerts');
  modal.innerHTML = `<div class="st-panel" role="dialog" aria-label="${esc(b.dataset.calTitle)}"><div class="st-panel-h"><span>${esc(b.dataset.calTitle)}</span><button type="button" aria-label="Close">&times;</button></div>
    <div class="cal-body">${b.dataset.calNote ? `<p class="muted">${esc(b.dataset.calNote)}</p>` : ''}
    ${alerts ? `<label class="cal-alert">Reminder <select data-cal-alert>${ALERTS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>` : ''}
    <div class="cal-links" data-cal-links>${links(path, '')}</div>
    <p class="muted cal-hint">If Google Calendar will not add it, tap Copy link, then in Google Calendar on a computer choose Other calendars, From URL, and paste it.</p></div></div>`;
  const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  modal.querySelector('.st-panel-h button').addEventListener('click', close);
  modal.querySelector('[data-cal-alert]')?.addEventListener('change', (e) => {
    modal.querySelector('[data-cal-links]').innerHTML = links(path, e.target.value);
  });
  document.body.append(modal);
}

// One listener for every button, wherever it was drawn.
document.addEventListener('click', async (e) => {
  const o = e.target.closest('[data-cal-open]');
  if (o) return open(o);
  const b = e.target.closest('[data-copy-feed]');
  if (!b) return;
  try {
    await navigator.clipboard.writeText(b.dataset.copyFeed);
    b.textContent = 'Copied';
  } catch {
    window.prompt('Copy this calendar address', b.dataset.copyFeed);
  }
});
