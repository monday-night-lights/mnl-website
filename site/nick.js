// Nicknames on the player page: the main one shows under the name, others are AKAs.
// Signed-in players add one inline (no page load). The player or an admin can also star one as the main
// nickname or remove one.
import { call } from './api-auth.js';
import { toast } from './account.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function nickHtml(p, { canAdd, canManage, isAdmin }) {
  const main = p.nickname
    ? `<span class="nick-main">\u201C${esc(p.nickname)}\u201D${isAdmin ? `<button type="button" class="nick-x" data-nick-del="${esc(p.nickname)}" title="Remove" aria-label="Remove ${esc(p.nickname)}">\u00D7</button>` : ''}</span>`
    : '';
  const akas = (p.akas || [])
    .map((a) => `<span class="nick-chip">${esc(a)}${canManage ? `${isAdmin ? `<button type="button" class="nick-star" data-nick-main="${esc(a)}" title="Make main nickname" aria-label="Make ${esc(a)} the main nickname">\u2606</button>` : ''}<button type="button" class="nick-x" data-nick-del="${esc(a)}" title="Remove" aria-label="Remove ${esc(a)}">\u00D7</button>` : ''}</span>`)
    .join('');
  const add = canAdd ? '<button type="button" class="nick-add" data-nick-add>+ nickname</button>' : '';
  if (!main && !akas && !add) return '';
  return `${main}${akas ? `<span class="nick-aka"><span class="muted">aka</span>${akas}</span>` : ''}${add}`;
}

/** Draw the nickname row into `box` and wire it up. `onChange` runs after every save so other pages refetch. */
export function wireNicknames(box, id, p, perms, onChange = () => {}) {
  const draw = () => {
    box.innerHTML = nickHtml(p, perms);
  };
  const save = async (body, msg) => {
    try {
      const r = await call('PATCH', `/players/${encodeURIComponent(id)}/nicknames`, body);
      p.nickname = r.nickname || undefined;
      p.akas = r.akas;
      onChange();
      draw();
      if (msg) toast(msg);
    } catch (e) {
      toast(e.message, true);
    }
  };
  draw();
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.nickAdd !== undefined) {
      b.outerHTML = '<form class="nick-form"><input name="n" maxlength="30" placeholder="Nickname" autocomplete="off" aria-label="Nickname"><button class="nick-go" type="submit">Add</button><button class="nick-cancel" type="button" aria-label="Cancel">\u00D7</button></form>';
      box.querySelector('input').focus();
    } else if (b.classList.contains('nick-cancel')) draw();
    else if (b.dataset.nickMain) save({ primary: b.dataset.nickMain }, 'Main nickname changed');
    else if (b.dataset.nickDel) save({ remove: b.dataset.nickDel }, 'Removed');
  });
  box.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = box.querySelector('input[name=n]').value.trim();
    if (!v) return draw();
    save({ add: v }, 'Nickname added');
  });
}
