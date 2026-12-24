// Sliding pill behind the nav links. On a mouse it follows the pointer from link to link and settles on the
// current page when the pointer leaves. On a phone it slides to the tapped link (the menu closes a moment later).
// Each link has its own color, and the pill fades from one to the next as it moves.
const COLORS = { standings: '#e03a3e', stats: '#2f7de1', schedule: '#1f9d63', stars: '#c98a00', players: '#7c5cd6', history: '#148fa3', awards: '#d9622b' };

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
    if (!link) { pill.style.opacity = '0'; shown = null; return; }
    pill.classList.toggle('still', !animate);
    pill.style.width = `${link.offsetWidth}px`;
    pill.style.height = `${link.offsetHeight}px`;
    pill.style.transform = `translate(${link.offsetLeft}px, ${link.offsetTop}px)`;
    pill.style.background = COLORS[link.dataset.nav] || '#4c9aff';
    pill.style.opacity = '1';
    links().forEach((a) => a.classList.toggle('hot', a === link));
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
