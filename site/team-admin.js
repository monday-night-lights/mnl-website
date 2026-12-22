// Commissioner screen: each team's logos and colors, for all time or for particular seasons.
import { call } from './api-auth.js';
import { gate, toast } from './account.js';
import { logoSrc } from './teams.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KIND = { primary: 'Main logo', jersey: 'Jersey logo', alternate: 'Alternate jersey', other: 'Other logo', colors: 'Colors' };
const seasonName = (id) => (id ? id.replace(/^(\d{4})-(\w)(\w*)$/, (_, y, a, b) => `${a.toUpperCase()}${b} ${y}`) : '');
const span = (st) => (st.from || st.to ? (st.from === st.to ? seasonName(st.from) : `${st.from ? seasonName(st.from) : 'The start'} to ${st.to ? seasonName(st.to) : 'now'}`) : 'All time');

let S = null; // { teams, styles, seasons, form: { teamId, id?, colors? , image? } | null }

export async function pageTeamStyles() {
  const who = await gate('#/admin/teams', 'manage team logos');
  if (!who) return;
  if (!who.isAdmin) {
    app.innerHTML = '<div class="sk"><h1>Team logos and colors</h1><div class="note">Only admins can open this page.</div></div>';
    return;
  }
  const [{ styles, teams }, { seasons }, { teamSeasons }] = await Promise.all([
    call('GET', '/team-styles', undefined, { signedIn: false }),
    call('GET', '/seasons', undefined, { signedIn: false }),
    call('GET', '/teams/seasons', undefined, { signedIn: false }),
  ]);
  S = { styles, teams, teamSeasons, seasons: [...seasons].sort((a, b) => (a.id < b.id ? 1 : -1)), form: null };
  draw();
}

// Only the seasons this team played in (a value already saved stays listed so it is not lost).
const seasonSelect = (teamId, name, value, blank) =>
  `<select class="field" name="${name}"><option value="">${blank}</option>${S.seasons.filter((s) => s.id === value || (S.teamSeasons?.[teamId] ?? []).includes(s.id)).map((s) => `<option value="${esc(s.id)}"${s.id === value ? ' selected' : ''}>${esc(s.name || seasonName(s.id))}</option>`).join('')}</select>`;

function formHtml(f) {
  const cur = f.id ? S.styles.find((s) => s.id === f.id) : null;
  const kind = f.kind || cur?.kind || (f.colors ? 'colors' : 'jersey');
  const isColors = kind === 'colors';
  return `<form class="card" data-ts-form style="padding:12px;margin:10px 0">
    <b>${f.id ? 'Change' : 'Add'} ${isColors ? 'colors' : 'a logo'}</b>
    ${isColors
      ? `<div class="bar" style="margin-top:8px"><label>Main color <input type="color" name="primary" value="${esc(cur?.primary || '#1b2a3a')}"></label>
         <label>Second color <input type="color" name="alternate" value="${esc(cur?.alternate || '#ffffff')}"></label></div>`
      : `<div class="bar" style="margin-top:8px"><select class="field" name="kind">${['primary', 'jersey', 'alternate', 'other'].map((k) => `<option value="${k}"${k === kind ? ' selected' : ''}>${KIND[k]}</option>`).join('')}</select>
         <input class="field" name="label" placeholder="Label, like Home jersey" maxlength="60" value="${esc(cur?.label || '')}">
         <input type="file" name="file" accept="image/png,image/jpeg,image/webp,image/svg+xml"> ${cur?.logo ? `<img src="${esc(logoSrc(cur.logo))}" alt="" style="height:40px">` : ''}</div>
         <small class="muted">${f.id ? 'Leave the file empty to keep the current image. ' : ''}A transparent PNG looks best. Big images are shrunk automatically.</small>`}
    <div class="bar" style="margin-top:8px"><label>From ${seasonSelect(f.teamId, 'from', cur?.from, kind === 'primary' ? 'All time' : 'The start')}</label>
      <label>Through ${seasonSelect(f.teamId, 'to', cur?.to, 'Still current')}</label></div>
    <div class="bar" style="margin-top:8px"><button class="btn small primary" type="submit">Save</button> <button class="btn small" type="button" data-ts-cancel>Cancel</button></div>
  </form>`;
}

function draw() {
  app.innerHTML = `<div class="sk" style="max-width:900px"><h1>Team logos and colors</h1>
    <p class="muted">Logos and colors can be set for all time or for particular seasons. A jersey logo or colors with seasons only show in those seasons; the main logo is the fallback everywhere else.</p>
    ${groups().map((g) => `<h2 class="muted" style="margin:28px 0 0;font-size:14px;text-transform:uppercase;letter-spacing:.06em">${esc(g.title)}</h2>${g.teams.map(teamBlock).join('')}`).join('')}</div>`;
}

/** Fall teams first (the long-running franchises), then the one-season Spring teams, newest first. */
function groups() {
  const played = (t) => S.teamSeasons?.[t.id] ?? [];
  const spring = (t) => played(t).length > 0 && played(t).every((id) => id.endsWith('-spring'));
  const latest = (t) => [...played(t)].sort().at(-1) ?? '';
  const fall = S.teams.filter((t) => !spring(t)).sort((a, b) => a.name.localeCompare(b.name));
  const sp = S.teams.filter(spring).sort((a, b) => (latest(a) < latest(b) ? 1 : -1));
  return [{ title: 'Fall teams', teams: fall }, ...(sp.length ? [{ title: 'Spring teams', teams: sp }] : [])];
}

const spanText = (t) => {
  const ids = S.teamSeasons?.[t.id] ?? [];
  return ids.length === 1 ? ` <small class="muted">${esc(seasonName(ids[0]))}</small>` : '';
};

function teamBlock(t) {
      const rows = S.styles.filter((s) => s.teamId === t.id).sort((a, b) => (a.kind === 'colors') - (b.kind === 'colors') || (a.from || '').localeCompare(b.from || ''));
      const f = S.form?.teamId === t.id ? S.form : null;
      return `<h2>${esc(t.name)}${spanText(t)}</h2><div class="card"><table><tbody>${rows.map((s) => `<tr>
        <td style="width:70px">${s.kind === 'colors' ? `<span style="display:inline-block;width:26px;height:26px;border-radius:50%;background:${esc(s.primary || '#888')};border:2px solid ${esc(s.alternate || '#888')}"></span>` : `<img src="${esc(logoSrc(s.logo))}" alt="" style="height:44px;max-width:64px;object-fit:contain">`}</td>
        <td class="l"><b>${KIND[s.kind]}</b>${s.label ? ` <span class="muted">${esc(s.label)}</span>` : ''}<br><small class="muted">${esc(span(s))}</small></td>
        <td class="table-actions"><button class="btn small" data-ts-edit="${esc(t.id)}|${esc(s.id)}">Change</button> <button class="btn small danger" data-ts-del="${esc(t.id)}|${esc(s.id)}">Delete</button></td></tr>`).join('') || '<tr><td class="muted">Nothing yet. The built-in main logo is used.</td></tr>'}</tbody></table></div>
      ${f ? formHtml(f) : `<div class="bar" style="margin-top:8px"><button class="btn small" data-ts-add="${esc(t.id)}">Add a logo</button> <button class="btn small" data-ts-addc="${esc(t.id)}">Add colors</button></div>`}`;
}

/** Shrink to at most `max` pixels on the long side and return a PNG data URL (keeps transparency). */
async function toPng(file, max = 512) {
  const bmp = await createImageBitmap(file);
  for (const m of [max, 384, 256, 160]) {
    const k = Math.min(1, m / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    if (url.length < 560_000) return url;
  }
  throw new Error('That image is too big or too detailed. Try a smaller one.');
}

async function refresh() {
  const { styles } = await call('GET', '/team-styles', undefined, { signedIn: false });
  S.styles = styles;
  S.form = null;
  draw();
}

document.addEventListener('click', async (e) => {
  if (!S || !app.querySelector('[data-ts-form], [data-ts-add], [data-ts-edit], [data-ts-addc]')) return;
  const b = e.target.closest('button[data-ts-add], button[data-ts-addc], button[data-ts-edit], button[data-ts-del], button[data-ts-cancel]');
  if (!b) return;
  const d = b.dataset;
  if (d.tsAdd !== undefined) S.form = { teamId: d.tsAdd };
  else if (d.tsAddc !== undefined) S.form = { teamId: d.tsAddc, colors: true };
  else if (d.tsEdit !== undefined) {
    const [teamId, id] = d.tsEdit.split('|');
    S.form = { teamId, id, colors: S.styles.find((s) => s.id === id)?.kind === 'colors' };
  } else if (d.tsCancel !== undefined) S.form = null;
  else if (d.tsDel !== undefined) {
    const [teamId, id] = d.tsDel.split('|');
    if (!confirm('Delete this logo or color entry?')) return;
    try {
      await call('DELETE', `/teams/${encodeURIComponent(teamId)}/styles/${encodeURIComponent(id)}`);
      toast('Deleted');
      return await refresh();
    } catch (err) {
      return toast(err.message, true);
    }
  }
  draw();
});

document.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-ts-form]');
  if (!form || !S?.form) return;
  e.preventDefault();
  const { teamId, id, colors } = S.form;
  const v = (n) => form.elements[n]?.value ?? '';
  const body = { from: v('from') || null, to: v('to') || null };
  try {
    if (colors) Object.assign(body, { kind: 'colors', primary: v('primary'), alternate: v('alternate') });
    else {
      Object.assign(body, { kind: v('kind'), label: v('label') || null });
      const file = form.elements.file.files[0];
      if (file) body.image = await toPng(file);
      else if (!id) throw new Error('Choose a logo image first');
    }
    const url = `/teams/${encodeURIComponent(teamId)}/styles${id ? `/${encodeURIComponent(id)}` : ''}`;
    await call(id ? 'PATCH' : 'POST', url, body);
    toast('Saved');
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
});
