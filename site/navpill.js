// Sliding pill behind the nav links. On a mouse it follows the pointer from link to link and settles on the
// current page when the pointer leaves. On a phone it slides to the tapped link (the menu closes a moment later).
// Each link wears one team's colors, and the pill fades from one to the next as it moves.
import { teamColors, accentColor } from './teams.js';

const TEAMS = { standings: 'north-stars', stats: 'nordiques', schedule: 'whalers', stars: 'golden-seals', players: 'americans', history: 'tigers', awards: 'scouts', fantasy: 'north-stars' };

// Dark text on light team colors (Tigers gold, Nordiques blue), white on the rest.
const textOn = (hex) => {
  const v = parseInt(hex.slice(1, 7), 16);
  return 0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255) > 150 ? '#0b1220' : '#fff';
};

export function setupNavPill() {
  const nav = document.getElementById('nav');
  if (!nav) return { sync() {}, tapped() {} };
  const pill = document.createElement('span');
  pill.className = 'nav-pill';
  pill.setAttribute('aria-hidden', 'true');
  nav.prepend(pill);
  const links = () => [...nav.querySelectorAll('a')];
  const current = () => nav.querySelector('a.on');
  let shown = null;

  function place(link, animate = true) {
    if (!link) {
      pill.style.opacity = '0';
      links().forEach((a) => { a.classList.remove('hot'); a.style.color = ''; });
      shown = null;
      return;
    }
    pill.classList.toggle('still', !animate);
    pill.style.width = `${link.offsetWidth}px`;
    pill.style.height = `${link.offsetHeight}px`;
    pill.style.transform = `translate(${link.offsetLeft}px, ${link.offsetTop}px)`;
    const team = TEAMS[link.dataset.nav];
    const c = teamColors(team);
    const main = accentColor(team); // the brighter color when the primary would vanish into the header
    pill.style.background = main;
    pill.style.setProperty('--stripe', main === c.primary ? c.alternate : c.primary); // jersey stripe along the bottom
    pill.style.opacity = '1';
    links().forEach((a) => { a.classList.toggle('hot', a === link); a.style.color = a === link ? textOn(main) : ''; });
    shown = link;
    if (!animate) requestAnimationFrame(() => pill.classList.remove('still'));
  }

  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  nav.addEventListener('pointerover', (e) => {
    const a = e.target.closest('a');
    if (a && fine.matches) place(a);
  });
  nav.addEventListener('focusin', (e) => { const a = e.target.closest('a'); if (a) place(a); });
  nav.addEventListener('pointerleave', () => place(current()));
  nav.addEventListener('focusout', () => place(current()));
  addEventListener('resize', () => place(shown && shown.isConnected ? current() || shown : current(), false));
  document.fonts?.ready.then(() => place(current(), false));

  // While the phone menu unfolds, its padding animates and shifts the rows: keep the pill glued to the current link.
  function follow(ms = 320) {
    const end = performance.now() + ms;
    const step = () => { place(current(), false); if (performance.now() < end) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  return {
    follow,
    /** Call after the page changes (the `on` class has been updated). */
    sync() { place(current(), shown !== null); },
    /** A link was tapped: slide to it now, before the page changes. */
    tapped(a) { place(a); },
  };
}
