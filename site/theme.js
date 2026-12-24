// Light or dark. Dark is the default; the choice is remembered on this device and switched from the account menu.
// index.html applies the saved choice before the first paint, so the page never flashes the wrong one.
const KEY = 'mnl-theme';
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>';

const isLight = () => document.documentElement.dataset.theme === 'light';

/** The sun/moon switch shown in the account menu. */
export const themeToggle = () =>
  `<button type="button" class="theme-toggle" role="switch" aria-checked="${isLight()}" aria-label="Light mode"><span>Theme</span><span class="tt-track">${SUN}${MOON}<i class="tt-knob"></i></span></button>`;

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.theme-toggle');
  if (!btn) return;
  const light = !isLight();
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  try { localStorage.setItem(KEY, light ? 'light' : 'dark'); } catch { /* private browsing: lasts until the page is closed */ }
  btn.setAttribute('aria-checked', String(light));
});
