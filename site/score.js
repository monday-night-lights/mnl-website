// Sign-in page, tonight's games, and the live scorekeeper. Plain JavaScript, no build step.
// Any signed-in league player can open a game. Plays go to an append-only log on the server,
// so several phones can keep score at once and anyone can join or leave mid-game.
import { ApiError, API, call } from './api-auth.js';
import { gate, toast } from './account.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const POLL_MS = 3000;

async function publicGet(path) {
  const r = await fetch(API + path, { cache: 'no-store' });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(body.error || `The league server answered ${r.status}`, r.status, body.code);
  return body;
}

let timer = null;
let sheetEl = null;
/** Called by the router whenever the page changes. */
export function leave() {
  clearInterval(timer);
  timer = null;
  closeSheet();
}

// ---------------------------------------------------------------------------
// Tonight's games

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const clock = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const shortDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
};

export async function pageScoreList(seasonId) {
  if (!(await gate('#/score', 'keep score'))) return;
  const { seasons } = await publicGet('/seasons');
  if (!seasons.length) {
    app.innerHTML = '<div class="sk"><h1>Keep score</h1><p class="muted">No seasons are set up yet.</p></div>';
    return;
  }
  const season = seasons.find((s) => s.id === seasonId) ?? seasons[0];
  const [{ games }, { teams }] = await Promise.all([publicGet(`/seasons/${season.id}/games`), publicGet(`/seasons/${season.id}/standings`)]);
  const name = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const today = todayISO();
  const live = games.filter((g) => g.status === 'LIVE');
  const tonight = games.filter((g) => g.date === today && g.status !== 'LIVE');
  const upcoming = games.filter((g) => g.date > today && g.status === 'SCHEDULED').slice(0, 4);
  const recent = games.filter((g) => g.date < today && g.status !== 'LIVE').slice(-4).reverse();
  const card = (g) => `<a class="card" href="#/score/${esc(g.id)}">
      <b>${esc(name[g.awayTeamId] ?? g.awayTeamId)} at ${esc(name[g.homeTeamId] ?? g.homeTeamId)}</b>
      ${g.status === 'LIVE' ? '<span class="pill live">LIVE</span>' : g.status === 'FINAL' ? '<span class="pill">Final</span>' : ''}
      <div class="muted">${esc(shortDate(g.date))}${g.time ? ` · ${esc(clock(g.time))}` : ''}${g.rink ? ` · ${esc(g.rink)}` : ''}</div></a>`;
  const block = (title, list) => (list.length ? `<h2>${title}</h2><div class="glist">${list.map(card).join('')}</div>` : '');
  app.innerHTML = `<div class="sk"><h1>Keep score</h1>
    <div class="bar"><select data-score-season aria-label="Season">${seasons.map((s) => `<option value="${esc(s.id)}"${s.id === season.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
    ${block('Live now', live)}${block('Tonight', tonight)}
    ${!live.length && !tonight.length ? '<p class="muted">No game is scheduled for today in this season.</p>' : ''}
    ${block('Coming up', upcoming)}${block('Recently played', recent)}</div>`;
}

// ---------------------------------------------------------------------------
// The scorekeeper

let S = null; // everything about the open game

const lineupOf = (teamId) => (S.data.lineups || []).filter((l) => l.teamId === teamId);
const pname = (id) => (S.data.lineups.find((l) => l.playerId === id) || {}).displayName || id;
const tname = (id) => S.teams[id] || id;
const periodLabel = (p) => (p === 4 ? 'OT' : `P${p}`);

export async function pageScoreGame(gameId) {
  if (!(await gate(`#/score/${gameId}`, 'keep score'))) return;
  const data = await publicGet(`/games/${encodeURIComponent(gameId)}`);
  const g = data.game;
  const [{ teams }, { rosters }, { players }] = await Promise.all([
    publicGet(`/seasons/${g.seasonId}/standings`),
    publicGet(`/seasons/${g.seasonId}/rosters`),
    publicGet('/players'),
  ]);
  const { announcers } = await publicGet('/broadcast/announcers').catch(() => ({ announcers: [] }));
  S = { gameId, data, announcers, draft: {}, tab: 'plays', teams: Object.fromEntries(teams.map((t) => [t.id, t.name])), rosters, directory: players, offline: false, confirm: '' };
  renderGame();
  clearInterval(timer);
  timer = setInterval(poll, POLL_MS);
}

async function poll() {
  if (!S || document.hidden) return;
  try {
    const next = await publicGet(`/games/${encodeURIComponent(S.gameId)}`);
    const was = S.offline;
    S.offline = false;
    if (JSON.stringify(next) !== JSON.stringify(S.data) || was) {
      S.data = next;
      renderGame();
    }
  } catch {
    if (!S.offline) {
      S.offline = true;
      renderGame();
    }
  }
}

async function refresh() {
  S.data = await publicGet(`/games/${encodeURIComponent(S.gameId)}`);
  renderGame();
}

/** Run a change on the server, then show the result right away. */
async function act(fn, done) {
  try {
    await fn();
    await refresh();
    if (done) toast(done);
    return true;
  } catch (e) {
    toast(e.message, true);
    if (e.status === 409 || e.status === 404) refresh().catch(() => {});
    return false;
  }
}

function renderGame() {
  const { game, score, plays, possibleDuplicates } = S.data;
  const home = game.homeTeamId;
  const away = game.awayTeamId;
  const final = game.status === 'FINAL';
  const status = final ? `Final${game.result && game.result !== 'REG' ? ` (${game.result})` : ''}` : game.status === 'LIVE' ? 'Live' : 'Not started';
  const tabs = ['plays', 'lineups', 'stream', 'finish'];
  const tabNames = { plays: 'Plays', lineups: 'Lineups', stream: 'Stream', finish: final ? 'Result' : 'Finish' };
  // The stream previews sit around the tab's content. Only the other parts are redrawn:
  // a preview must stay put or it would reload on every change.
  const typing = document.activeElement?.dataset?.draft;
  const caret = typing ? document.activeElement.selectionStart : 0;
  let head = app.querySelector(':scope > .sk-head');
  if (!head) {
    app.innerHTML = '<div class="sk sk-head"></div><div class="sk sk-body"></div><div class="sk sk-foot"></div>';
    head = app.firstElementChild;
  }
  const body = app.querySelector(':scope > .sk-body');
  head.innerHTML = `
    <p><a href="#/score">‹ All games</a></p>
    ${S.offline ? '<div class="netbad">Connection lost. Retrying…</div>' : ''}
    <div class="board"><div class="row"><div class="tm">${esc(tname(away))}</div><div class="sc">${score.away} – ${score.home}</div><div class="tm">${esc(tname(home))}</div></div>
      <div class="sub">${esc(shortDate(game.date))}${game.time ? ` · ${esc(clock(game.time))}` : ''} · ${status}</div></div>
    <div class="tabs">${tabs.map((t) => `<button class="btn${S.tab === t ? ' on' : ''}" data-tab="${t}">${tabNames[t]}</button>`).join('')}</div>`;
  body.innerHTML = `${S.tab === 'plays' ? viewPlays(plays, possibleDuplicates, final) : S.tab === 'lineups' ? viewLineups(final) : S.tab === 'stream' ? viewStream() : viewFinish(final)}`;
  const streaming = S.tab === 'stream' && !!S.data.stream;
  app.querySelector(':scope > .sk-foot').innerHTML = streaming ? viewStreamFoot() : '';
  showPreviews(streaming);
  if (typing) {
    const el = app.querySelector(`[data-draft="${typing}"]`);
    el?.focus();
    el?.setSelectionRange(caret, caret);
  }
}

/**
 * Live copies of the overlay: the real overlay pages, scaled to fit. The scorebug sits above the
 * stream options and the lower third below them, next to its button.
 */
function showPreviews(on) {
  // [view, label, class, width of the part of the overlay that is shown, its offset, what it sits before]
  const previews = [
    ['scorebug', 'Scorebug', 'bug-frame', 770, 'translate(-30px, -30px)', '.sk-body'],
    ['lower-third', 'Lower third', 'lower-frame', 940, 'translate(0, 0)', '.sk-foot'],
  ];
  for (const [view, label, cls, width, offset, before] of previews) {
    let box = app.querySelector(`:scope > .sk-preview[data-view="${view}"]`);
    if (box && (!on || box.dataset.game !== S.gameId)) {
      box.remove();
      box = null;
    }
    if (!on) continue;
    if (box) {
      if (view === 'lower-third') showLowerPreview(box);
      continue;
    }
    box = document.createElement('div');
    box.className = 'sk sk-preview';
    box.dataset.view = view;
    box.dataset.game = S.gameId;
    box.innerHTML = `<label class="muted">${label}</label>
      <div class="${cls}"><iframe src="${esc(`overlay.html#/${view}?game=${encodeURIComponent(S.gameId)}${view === 'lower-third' ? '&preview=1' : ''}`)}" title="${label}" tabindex="-1"></iframe></div>`;
    app.insertBefore(box, app.querySelector(`:scope > ${before}`));
    const frame = box.querySelector(`.${cls}`);
    frame.dataset.offset = offset;
    if (view === 'lower-third') {
      frame.firstElementChild.addEventListener('load', () => sendPreview(box));
      showLowerPreview(box);
    } else frame.dataset.width = width;
    new ResizeObserver(() => fitPreview(frame)).observe(frame);
  }
}

/** The lower-third preview shows the picked box, whether or not it is on the stream. */
function showLowerPreview(box) {
  const live = S.data.stream.lower === S.panel;
  box.querySelector('label').innerHTML = `Preview: ${LOWER_NAMES[S.panel]} <span class="pill${live ? ' live' : ''}">${live ? 'ON STREAM' : 'Not on stream'}</span>`;
  const frame = box.querySelector('.lower-frame');
  // Announcer cards sit side by side across the full picture (600px each, 30px apart); show just that part.
  const count = S.announcers.filter((a) => a.show && a.name).length;
  if (S.panel === 'matchup' || S.panel === 'summary') {
    frame.dataset.offset = 'translate(0, 0)';
    fitPreview(frame, 1240);
  } else if (S.panel === 'announcers' && count > 1) {
    const shown = Math.min(1920, count * 600 + (count - 1) * 30 + 40);
    frame.dataset.offset = `translate(${-(1920 - shown) / 2}px, 0)`;
    fitPreview(frame, shown, 1920);
  } else {
    frame.dataset.offset = 'translate(0, 0)';
    fitPreview(frame, 940);
  }
  sendPreview(box);
}

function sendPreview(box) {
  if (!S) return;
  const kind = S.panel;
  const fields = { interview: ['name', 'title', 'subtitle'], announcement: ['title', 'text'], spotlight: ['playerId'] }[kind];
  const value = fields && Object.fromEntries(fields.map((f) => [f, draftOf(kind, f).trim()]));
  box.querySelector('iframe').contentWindow?.postMessage({ type: 'mnl-preview', kind, value }, location.origin);
}

/** Scale an overlay frame to the column. A new width (lower third only) also resizes the page inside it. */
function fitPreview(frame, width, page = width) {
  if (width) {
    frame.dataset.width = width;
    frame.firstElementChild.style.width = `${page}px`;
    frame.style.aspectRatio = `${width} / ${LOWER_HEIGHT}`;
  }
  frame.firstElementChild.style.transform = `scale(${frame.clientWidth / Number(frame.dataset.width)}) ${frame.dataset.offset}`;
}

// Plays tab ---------------------------------------------------------------

function playText(p) {
  const when = [p.period ? periodLabel(p.period) : '', p.time || ''].filter(Boolean).join(' ');
  if (p.type === 'GOAL') {
    const assists = [p.assistId, p.assist2Id].filter(Boolean).map(pname);
    return `<div class="who">Goal · ${esc(tname(p.teamId))}${p.emptyNet ? '<span class="pill">Empty net</span>' : ''}</div>
      <div>${esc(pname(p.scorerId))}${assists.length ? ` <span class="muted">from ${esc(assists.join(', '))}</span>` : ' <span class="muted">unassisted</span>'}</div>
      ${when ? `<div class="meta">${esc(when)}</div>` : ''}`;
  }
  return `<div class="who">Penalty · ${esc(tname(p.teamId))}</div><div>${esc(pname(p.penalizedId))} <span class="muted">${p.minutes} min${p.infraction ? ` · ${esc(p.infraction)}` : ''}</span></div>${when ? `<div class="meta">${esc(when)}</div>` : ''}`;
}

function viewPlays(plays, dups, final) {
  const { game } = S.data;
  const dupIds = new Set((dups || []).flat());
  const sorted = [...plays].sort((a, b) => (a.enteredAt < b.enteredAt ? 1 : -1));
  const noLineup = !S.data.lineups.length;
  return `${final ? '<div class="note">This game is final. Reopen it from the Result tab to change plays.</div>' : ''}
    ${noLineup && !final ? '<div class="note">Set the lineups first so you can pick players. <a href="#" data-tab-link="lineups">Open lineups</a></div>' : ''}
    ${!final ? `<div class="two"><button class="btn primary" data-act="goal" data-team="${esc(game.awayTeamId)}">＋ Goal<br>${esc(tname(game.awayTeamId))}</button>
      <button class="btn primary" data-act="goal" data-team="${esc(game.homeTeamId)}">＋ Goal<br>${esc(tname(game.homeTeamId))}</button></div>
      <div class="two"><button class="btn pen" data-act="penalty" data-team="${esc(game.awayTeamId)}">Penalty · ${esc(tname(game.awayTeamId))}</button>
      <button class="btn pen" data-act="penalty" data-team="${esc(game.homeTeamId)}">Penalty · ${esc(tname(game.homeTeamId))}</button></div>` : ''}
    <h2>Plays</h2>
    ${sorted.length ? `<ul class="plays">${sorted.map((p) => `<li>${playText(p)}${dupIds.has(p.id) ? '<div><span class="pill dup">Possible duplicate</span></div>' : ''}
      ${final ? '' : `<div class="acts"><button class="btn small" data-act="edit" data-play="${esc(p.id)}">Edit</button><button class="btn small danger" data-act="delete" data-play="${esc(p.id)}">${S.confirm === p.id ? 'Tap again to delete' : 'Delete'}</button></div>`}</li>`).join('')}</ul>` : '<p class="muted">No plays yet.</p>'}`;
}

// Lineups tab -------------------------------------------------------------

function activeRoster(teamId) {
  const date = S.data.game.date;
  return S.rosters.filter((r) => r.teamId === teamId && r.startDate <= date && (!r.endDate || r.endDate >= date));
}

function viewLineups(final) {
  const { game } = S.data;
  const team = (teamId) => {
    const inLine = new Map(lineupOf(teamId).map((l) => [l.playerId, l]));
    const roster = activeRoster(teamId);
    const rows = roster.map((r) => ({ id: r.playerId, name: r.displayName, rosterPos: r.position, line: inLine.get(r.playerId) }));
    for (const l of inLine.values()) if (!roster.some((r) => r.playerId === l.playerId)) rows.push({ id: l.playerId, name: l.displayName, sub: true, line: l });
    rows.sort((a, b) => (b.rosterPos === 'GOALIE') - (a.rosterPos === 'GOALIE') || a.name.localeCompare(b.name));
    const goalie = [...inLine.values()].find((l) => l.role === 'GOALIE');
    return `<div class="lineup-team"><h3>${esc(tname(teamId))} ${goalie ? '' : '<span class="pill dup">Needs a goalie</span>'}</h3>
      ${rows.map((r) => `<div class="prow${r.line ? '' : ' off'}"><span class="nm">${esc(r.name)}${r.line?.isSub || r.sub ? '<span class="pill">Sub</span>' : ''}${r.rosterPos === 'GOALIE' ? '<span class="pill">G</span>' : ''}</span>
        ${final ? '' : `<button class="btn small${r.line?.role === 'GOALIE' ? ' dark' : ''}" data-act="goalie" data-team="${esc(teamId)}" data-player="${esc(r.id)}">Goalie</button>
        <button class="btn small${r.line ? ' primary' : ''}" data-act="toggle" data-team="${esc(teamId)}" data-player="${esc(r.id)}" data-pos="${esc(r.rosterPos ?? 'SKATER')}">${r.line ? 'Playing' : 'Out'}</button>`}</div>`).join('')}
      ${final ? '' : `<button class="btn small" data-act="addsub" data-team="${esc(teamId)}">＋ Add a sub</button>`}</div>`;
  };
  return `<p class="muted">Tap a player to mark who is playing tonight. Exactly one goalie per team.</p>${team(game.awayTeamId)}${team(game.homeTeamId)}`;
}

async function setPlaying(teamId, playerId, role) {
  const line = lineupOf(teamId).find((l) => l.playerId === playerId);
  if (line) {
    return act(() => call('DELETE', `/games/${encodeURIComponent(S.gameId)}/lineup/${encodeURIComponent(teamId)}/${encodeURIComponent(playerId)}`));
  }
  return act(() => call('POST', `/games/${encodeURIComponent(S.gameId)}/lineup`, { teamId, playerId, role }));
}

async function makeGoalie(teamId, playerId, done = 'Goalie set') {
  const cur = lineupOf(teamId).find((l) => l.role === 'GOALIE');
  if (cur?.playerId === playerId) return; // already the goalie
  const gid = encodeURIComponent(S.gameId);
  await act(async () => {
    // Retire the old goalie so the team never has two at finalize.
    if (cur) {
      try {
        await call('DELETE', `/games/${gid}/lineup/${encodeURIComponent(teamId)}/${encodeURIComponent(cur.playerId)}`);
      } catch (e) {
        if (e.code !== 'IN_USE') throw e;
        await call('POST', `/games/${gid}/lineup`, { teamId, playerId: cur.playerId, role: 'SKATER' });
      }
    }
    await call('POST', `/games/${gid}/lineup`, { teamId, playerId, role: 'GOALIE' });
  }, done);
}

// Stream tab --------------------------------------------------------------

function viewStream() {
  const { game, stream } = S.data;
  if (!stream) return '<p class="muted">The stream controls are not available yet. Reload the page in a minute.</p>';
  const row = (label, field, values) => `<div class="srow"><span>${esc(label)}</span>
    <div class="seg">${values.map((n) => `<button class="${stream[field] === n ? 'on' : ''}" data-stream="${field}" data-value="${n}" aria-label="${esc(label)} ${n}">${field === 'period' && n === 4 ? 'OT' : n}</button>`).join('')}</div></div>`;
  const uneven = stream.homeSkaters !== 5 || stream.awaySkaters !== 5;
  return `${row('Period', 'period', [1, 2, 3, 4])}
    ${row(tname(game.awayTeamId), 'awaySkaters', [3, 4, 5, 6])}${row(tname(game.homeTeamId), 'homeSkaters', [3, 4, 5, 6])}
    ${uneven ? '<button class="btn small wide" data-act="even">Back to even strength</button>' : ''}`;
}

const LOWER_HEIGHT = 300; // how much of the bottom of the frame the preview shows
const LOWER_NAMES = { goal: 'Goal', penalty: 'Penalty', spotlight: 'Spotlight', matchup: 'Matchup', summary: 'Summary', interview: 'Interview', announcement: 'News', announcers: 'Announcers' };
const INFRACTIONS = ['Tripping', 'Hooking', 'Slashing', 'Holding', 'Interference', 'High-sticking', 'Roughing', 'Cross-checking', 'Delay of game', 'Too many men'];

/** What has been typed for the interview or announcement, else what is saved. */
const draftOf = (kind, field) => S.draft[kind]?.[field] ?? S.data.stream[kind]?.[field] ?? '';

/** Under the lower third's preview: pick a box, then show it or hide it. Picking does not change the stream. */
function viewStreamFoot() {
  const { stream, plays } = S.data;
  const panel = (S.panel ||= stream.lower in LOWER_NAMES ? stream.lower : 'goal');
  const live = stream.lower === panel;
  const input = (field, label, max) => `<input type="text" class="field" maxlength="${max}" placeholder="${label}" aria-label="${label}" data-draft="${panel}.${field}" value="${esc(draftOf(panel, field))}" autocomplete="off">`;
  const goal = plays.filter((p) => p.type === 'GOAL').at(-1);
  const shown = S.announcers.filter((a) => a.show && a.name);
  const penalty = plays.filter((p) => p.type === 'PENALTY').at(-1);
  const picked = draftOf('spotlight', 'playerId');
  let content = '';
  if (panel === 'goal') {
    const assists = goal ? [goal.assistId, goal.assist2Id].filter(Boolean).map(pname) : [];
    content = goal
      ? `<p><b>${esc(pname(goal.scorerId))}</b> · ${esc(tname(goal.teamId))}<br><span class="muted">${assists.length ? `from ${esc(assists.join(', '))}` : 'unassisted'}</span></p>`
      : '<p class="muted">No goals yet.</p>';
  } else if (panel === 'penalty') {
    content = penalty
      ? `<p><b>${esc(pname(penalty.penalizedId))}</b> · ${esc(tname(penalty.teamId))}<br><span class="muted">${penalty.minutes} min${penalty.infraction ? ` · ${esc(penalty.infraction)}` : ''}</span></p>`
      : '<p class="muted">No penalties yet.</p>';
  } else if (panel === 'spotlight') {
    const { game } = S.data;
    const options = [game.awayTeamId, game.homeTeamId].map((teamId) => `<optgroup label="${esc(tname(teamId))}">${lineupOf(teamId)
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((l) => `<option value="${esc(l.playerId)}"${picked === l.playerId ? ' selected' : ''}>${esc(l.displayName)}</option>`).join('')}</optgroup>`).join('');
    content = S.data.lineups.length
      ? `<select class="field" aria-label="Player" data-draft="spotlight.playerId"><option value="">Pick a player</option>${options}</select>`
      : '<p class="muted">Set the lineups first.</p>';
  } else if (panel === 'matchup') {
    content = '<p class="muted">Records and top scorers for both teams. Good before puck drop.</p>';
  } else if (panel === 'summary') {
    content = `<p class="muted">Score, scorers and goalies. Reads ${S.data.game.status === 'FINAL' ? 'Final' : 'End of the period set above'}.</p>`;
  } else if (panel === 'interview') {
    content = `${input('name', 'Name', 40)}${input('title', 'Title', 40)}${input('subtitle', 'Subtitle', 60)}`;
  } else if (panel === 'announcement') {
    content = `${input('title', 'Headline', 50)}${input('text', 'Second line', 90)}`;
  } else {
    content = `${shown.length ? `<p>${shown.map((a) => `<b>${esc(a.name)}</b> <span class="muted">${esc(a.title)}</span>`).join('<br>')}</p>` : '<p class="muted">No announcers set.</p>'}
      <p><a href="#/score/announcers">Edit announcers</a></p>`;
  }
  const typed = panel === 'interview' || panel === 'announcement';
  const nothing = (panel === 'goal' && !goal) || (panel === 'penalty' && !penalty) || (panel === 'spotlight' && !picked) || (panel === 'announcers' && !shown.length);
  // Swapping the spotlight while it is on air is an update, like the typed boxes.
  const saves = typed || panel === 'spotlight';
  const main = live
    ? '<button class="btn dark" data-lower="off">Hide from stream</button>'
    : `<button class="btn primary" ${saves ? `data-save="${panel}" data-show` : `data-lower="${panel}"`}${nothing ? ' disabled' : ''}>Show on stream</button>`;
  return `<div class="seg boxes" role="tablist">${Object.entries(LOWER_NAMES).map(([k, name]) => `<button role="tab" aria-selected="${panel === k}" class="${panel === k ? 'on' : ''}" data-panel="${k}">${name}${stream.lower === k ? '<i class="onair" title="On the stream"></i>' : ''}</button>`).join('')}</div>
    <div class="lt-box">${content}
      <div class="lt-acts">${typed || (saves && live) ? `<button class="btn" data-save="${panel}">${live ? 'Update' : 'Save'}</button>` : ''}${main}</div></div>`;
}

function saveLower(kind, show) {
  const fields = { interview: ['name', 'title', 'subtitle'], announcement: ['title', 'text'], spotlight: ['playerId'] }[kind];
  const value = Object.fromEntries(fields.map((f) => [f, draftOf(kind, f).trim()]));
  if (show && !value[fields[0]]) return toast({ interview: 'Type a name first', announcement: 'Type a headline first', spotlight: 'Pick a player first' }[kind], true);
  delete S.draft[kind];
  return setStream({ [kind]: value, ...(show ? { lower: kind } : {}) }, 'Saved');
}

// Announcers page ---------------------------------------------------------

const ROLES = ['Play by Play', 'Color Commentary', 'Field Reporter', ''];

/** #/score/announcers: the names set ahead of time and reused each game. */
export async function pageAnnouncers() {
  if (!(await gate('#/score/announcers', 'set the announcers'))) return;
  S = null;
  const { announcers } = await publicGet('/broadcast/announcers');
  const rows = ROLES.map((title, i) => announcers[i] ?? { name: '', title, subtitle: '', show: !!title });
  app.innerHTML = `<div class="sk"><p><a href="#" data-back>‹ Back</a></p><h1>Announcers</h1>
    <p class="muted">Saved for every game. Switch them onto the stream from a game's Stream tab.</p>
    <form data-announcers>${rows.map((a, i) => `<fieldset class="announcer"><legend>Announcer ${i + 1}</legend>
      <label class="muted">Name<input type="text" class="field" name="name" maxlength="40" value="${esc(a.name)}" autocomplete="off"></label>
      <label class="muted">Title<input type="text" class="field" name="title" maxlength="40" value="${esc(a.title)}" autocomplete="off"></label>
      <label class="muted">Subtitle<input type="text" class="field" name="subtitle" maxlength="60" value="${esc(a.subtitle)}" autocomplete="off"></label>
      <label class="check-row"><input type="checkbox" name="show"${a.show ? ' checked' : ''}> Show on stream</label></fieldset>`).join('')}
    <button class="btn primary wide" type="submit">Save announcers</button></form></div>`;
  app.querySelector('[data-back]').onclick = (e) => {
    e.preventDefault();
    history.back();
  };
  app.querySelector('[data-announcers]').onsubmit = async (e) => {
    e.preventDefault();
    const list = [...e.target.querySelectorAll('fieldset')].map((f) => ({
      ...Object.fromEntries(['name', 'title', 'subtitle'].map((n) => [n, f.querySelector(`[name=${n}]`).value])),
      show: f.querySelector('[name=show]').checked,
    }));
    try {
      await call('PUT', '/broadcast/announcers', { announcers: list });
      toast('Announcers saved');
    } catch (err) {
      toast(err.message, true);
    }
  };
}

/** Show the choice at once, then save it. */
function setStream(change, done) {
  Object.assign(S.data.stream, change);
  renderGame();
  return act(() => call('PUT', `/games/${encodeURIComponent(S.gameId)}/stream`, change), done);
}

// Finish tab --------------------------------------------------------------

function viewFinish(final) {
  const { game, score, lineups } = S.data;
  if (final) {
    return `<p><b>Final.</b> ${esc(tname(game.winnerTeamId))} won${game.result && game.result !== 'REG' ? ` (${esc(game.result)})` : ''}. Stats are saved.</p>
      <p><a href="#/standings">See standings</a></p>
      <p><button class="btn wide" data-act="reopen">${S.confirm === 'reopen' ? 'Tap again to reopen' : 'Reopen to fix a mistake'}</button></p>`;
  }
  const unstart = !S.data.plays.length
    ? `<p style="margin-top:24px"><button class="btn wide" data-act="unstart">Started by mistake? Back to scheduled</button></p>` : '';
  const goalies = (t) => lineups.filter((l) => l.teamId === t && l.role === 'GOALIE').length === 1;
  const ok = goalies(game.homeTeamId) && goalies(game.awayTeamId);
  const tied = score.home === score.away;
  const R = S.result || { kind: tied ? 'SO' : 'REG' };
  const kinds = tied ? [['SO', 'Shootout']] : [['REG', 'Regulation'], ['OT', 'Overtime']];
  const needWinner = R.kind === 'SO' || R.kind === 'FORFEIT';
  return `<ul class="check"><li class="${goalies(game.awayTeamId) ? 'ok' : ''}">${esc(tname(game.awayTeamId))} has one goalie</li>
      <li class="${goalies(game.homeTeamId) ? 'ok' : ''}">${esc(tname(game.homeTeamId))} has one goalie</li></ul>
    <label class="muted">How did it end?</label>
    <div class="chips">${[...kinds, ['FORFEIT', 'Forfeit']].map(([k, label]) => `<button class="chip${R.kind === k ? ' on' : ''}" data-result="${k}">${label}</button>`).join('')}</div>
    ${needWinner ? `<label class="muted">Winner</label><div class="chips">${[game.awayTeamId, game.homeTeamId].map((t) => `<button class="chip${R.winner === t ? ' on' : ''}" data-winner="${esc(t)}">${esc(tname(t))}</button>`).join('')}</div>` : ''}
    <p style="margin-top:18px"><button class="btn primary wide" data-act="finalize" ${ok && (!needWinner || R.winner) ? '' : 'disabled'}>${S.confirm === 'finalize' ? 'Tap again to make it final' : 'Make it final'}</button></p>
    <p class="muted">Final saves everyone's stats. You can reopen it later if something was wrong.</p>${unstart}`;
}

// Bottom sheets ----------------------------------------------------------

function closeSheet() {
  sheetEl?.remove();
  sheetEl = null;
}

function openSheet(state) {
  S.sheet = state;
  if (!sheetEl) {
    sheetEl = document.createElement('div');
    sheetEl.className = 'sheet-bg';
    document.body.append(sheetEl);
  }
  renderSheet();
}

const normTime = (t) => {
  t = t.trim();
  if (/^\d{3,4}$/.test(t)) t = `${t.slice(0, -2)}:${t.slice(-2)}`;
  return t;
};

function chips(list, selected, key, { dimIf } = {}) {
  return `<div class="chips">${list.map((p) => `<button class="chip${selected === p.playerId ? ' on' : ''}${dimIf?.(p) ? ' dim' : ''}" data-pick="${key}" data-id="${esc(p.playerId)}">${esc(p.displayName)}</button>`).join('')}</div>`;
}

function renderSheet() {
  const s = S.sheet;
  if (!s || !sheetEl) return;
  const periods = [1, 2, 3, 4];
  const periodChips = `<label>Period (optional)</label><div class="chips">${periods.map((p) => `<button class="chip${s.period === p ? ' on' : ''}" data-sheet-period="${p}">${p === 4 ? 'OT' : p}</button>`).join('')}</div>
    <label>Time on the clock (optional)</label><input type="text" inputmode="numeric" placeholder="12:34" data-sheet-time value="${esc(s.time ?? '')}">`;
  let body = '';
  if (s.kind === 'goal') {
    const skaters = lineupOf(s.teamId);
    body = `<h2>${s.editId ? 'Edit goal' : 'Goal'} · ${esc(tname(s.teamId))}</h2>
      <label>Scorer</label>${chips(skaters, s.scorerId, 'scorerId')}
      <label>Assist (optional)</label>${chips(skaters, s.assistId, 'assistId', { dimIf: (p) => p.playerId === s.scorerId })}
      ${s.assistId ? `<label>2nd assist (optional)</label>${chips(skaters, s.assist2Id, 'assist2Id', { dimIf: (p) => p.playerId === s.scorerId || p.playerId === s.assistId })}` : ''}
      <label>Empty net</label><div class="chips"><button class="chip${s.emptyNet ? ' on' : ''}" data-sheet-en>Empty-net goal</button></div>
      ${periodChips}`;
  } else if (s.kind === 'penalty') {
    body = `<h2>${s.editId ? 'Edit penalty' : 'Penalty'} · ${esc(tname(s.teamId))}</h2>
      <label>Player</label>${chips(lineupOf(s.teamId), s.penalizedId, 'penalizedId')}
      <label>Minutes</label><div class="chips">${[2, 4, 5, 10].map((m) => `<button class="chip${s.minutes === m ? ' on' : ''}" data-sheet-min="${m}">${m}</button>`).join('')}</div>
      <label>What for (optional)</label><div class="chips">${INFRACTIONS.map((i) => `<button class="chip${s.infraction === i ? ' on' : ''}" data-sheet-inf="${i}">${i}</button>`).join('')}</div>
      ${periodChips}`;
  } else if (s.kind === 'sub') {
    const q = (s.query || '').trim().toLowerCase();
    const inGame = new Set(S.data.lineups.map((l) => l.playerId));
    const matches = q.length >= 2 ? S.directory.filter((p) => !inGame.has(p.id) && [p.displayName, p.fullName, ...(p.aliases || [])].filter(Boolean).some((n) => n.toLowerCase().includes(q))).slice(0, 8) : [];
    body = `<h2>Add a sub · ${esc(tname(s.teamId))}</h2>
      <label>Find the person</label><input type="search" data-sheet-query placeholder="Start typing a name" value="${esc(s.query ?? '')}" autocomplete="off">
      <div class="chips" style="margin-top:10px">${matches.map((p) => `<button class="chip" data-sub-existing="${esc(p.id)}">${esc(p.displayName)}</button>`).join('')}</div>
      ${q.length >= 2 ? `<label>Not on the list?</label><button class="btn wide" data-sub-new>Add “${esc((s.query || '').trim())}” as a new sub</button>` : '<p class="muted">Type at least two letters.</p>'}
      <label>Plays as</label><div class="chips"><button class="chip${s.goalie ? '' : ' on'}" data-sub-role="SKATER">Skater</button><button class="chip${s.goalie ? ' on' : ''}" data-sub-role="GOALIE">Goalie</button></div>`;
  }
  const save = s.kind === 'sub' ? '' : `<button class="btn primary" data-sheet-save>${s.editId ? 'Save changes' : 'Save'}</button>`;
  sheetEl.innerHTML = `<div class="sheet" role="dialog">${body}<div class="foot"><button class="btn" data-sheet-cancel>${s.kind === 'sub' ? 'Close' : 'Cancel'}</button>${save}</div></div>`;
}

function playFromSheet(s) {
  const out = { type: s.kind === 'goal' ? 'GOAL' : 'PENALTY', teamId: s.teamId };
  if (s.period) out.period = s.period;
  const time = normTime(s.time || '');
  if (time) out.time = time;
  if (s.kind === 'goal') {
    Object.assign(out, { scorerId: s.scorerId });
    if (s.assistId) out.assistId = s.assistId;
    if (s.assist2Id && s.assistId) out.assist2Id = s.assist2Id;
    if (s.emptyNet) out.emptyNet = true;
  } else {
    Object.assign(out, { penalizedId: s.penalizedId, minutes: s.minutes });
    if (s.infraction) out.infraction = s.infraction;
  }
  return out;
}

async function saveSheet() {
  const s = S.sheet;
  if (s.kind === 'goal' && !s.scorerId) return toast('Pick who scored', true);
  if (s.kind === 'penalty' && (!s.penalizedId || !s.minutes)) return toast('Pick the player and the minutes', true);
  if (s.time && !/^\d{1,2}:\d{2}$/.test(normTime(s.time))) return toast('Time should look like 12:34', true);
  const gid = encodeURIComponent(S.gameId);
  const body = s.editId ? { kind: 'EDIT', playId: s.editId, play: playFromSheet(s) } : { kind: 'ADD', playId: s.playId, play: playFromSheet(s) };
  closeSheet();
  await act(() => call('POST', `/games/${gid}/events`, body), s.editId ? 'Saved' : s.kind === 'goal' ? 'Goal added' : 'Penalty added');
}

async function addSub(s, playerId) {
  const gid = encodeURIComponent(S.gameId);
  const role = s.goalie ? 'GOALIE' : 'SKATER';
  closeSheet();
  if (role === 'GOALIE') await makeGoalie(s.teamId, playerId);
  else await act(() => call('POST', `/games/${gid}/lineup`, { teamId: s.teamId, playerId, role }), 'Sub added');
}

// Events -----------------------------------------------------------------

const newPlayId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : `${Date.now()}${Math.random().toString(16).slice(2)}`);

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a[data-tab-link]');
  if (!t) return;
  const d = t.dataset;

  if (!S) return;

  if (d.tab) {
    S.tab = d.tab;
    S.confirm = '';
    return renderGame();
  }
  if (d.tabLink) {
    e.preventDefault();
    S.tab = d.tabLink;
    return renderGame();
  }
  if (d.act === 'goal' || d.act === 'penalty') {
    return openSheet({ kind: d.act, teamId: d.team, playId: newPlayId(), period: S.data.stream?.period > 1 ? S.data.stream.period : undefined, time: '' });
  }
  if (d.act === 'edit') {
    const p = S.data.plays.find((x) => x.id === d.play);
    if (!p) return;
    return openSheet({
      kind: p.type === 'GOAL' ? 'goal' : 'penalty',
      editId: p.id,
      teamId: p.teamId,
      scorerId: p.scorerId,
      assistId: p.assistId,
      assist2Id: p.assist2Id,
      emptyNet: p.emptyNet,
      penalizedId: p.penalizedId,
      minutes: p.minutes,
      infraction: p.infraction,
      period: p.period,
      time: p.time || '',
    });
  }
  if (d.act === 'delete') {
    if (S.confirm !== d.play) {
      S.confirm = d.play;
      renderGame();
      setTimeout(() => {
        if (S?.confirm === d.play) {
          S.confirm = '';
          renderGame();
        }
      }, 4000);
      return;
    }
    S.confirm = '';
    return act(() => call('POST', `/games/${encodeURIComponent(S.gameId)}/events`, { kind: 'DELETE', playId: d.play }), 'Deleted');
  }
  if (d.stream) return setStream({ [d.stream]: Number(d.value) });
  if (d.act === 'even') return setStream({ homeSkaters: 5, awaySkaters: 5 });
  if (d.panel) {
    S.panel = d.panel;
    return renderGame();
  }
  if (d.lower) return setStream({ lower: d.lower });
  if (d.save) return saveLower(d.save, d.show !== undefined);
  if (d.act === 'toggle') return setPlaying(d.team, d.player, d.pos === 'GOALIE' ? 'GOALIE' : 'SKATER');
  if (d.act === 'goalie') return makeGoalie(d.team, d.player, 'Goalie set');
  if (d.act === 'addsub') return openSheet({ kind: 'sub', teamId: d.team, query: '', goalie: false });
  if (d.result) {
    S.result = { kind: d.result, winner: undefined };
    return renderGame();
  }
  if (d.winner) {
    S.result = { ...(S.result || {}), winner: d.winner };
    return renderGame();
  }
  if (d.act === 'unstart') return act(() => call('POST', `/games/${encodeURIComponent(S.gameId)}/unstart`, {}), 'Back to scheduled');
  if (d.act === 'finalize' || d.act === 'reopen') {
    if (S.confirm !== d.act) {
      S.confirm = d.act;
      renderGame();
      setTimeout(() => {
        if (S?.confirm === d.act) {
          S.confirm = '';
          renderGame();
        }
      }, 4000);
      return;
    }
    S.confirm = '';
    const gid = encodeURIComponent(S.gameId);
    if (d.act === 'reopen') return act(() => call('POST', `/games/${gid}/reopen`, {}), 'Reopened');
    const { score, game } = S.data;
    const R = S.result || { kind: score.home === score.away ? 'SO' : 'REG' };
    const body = { result: R.kind };
    if (R.winner && (R.kind === 'SO' || R.kind === 'FORFEIT')) body.winnerTeamId = R.winner;
    return act(() => call('POST', `/games/${gid}/finalize`, body), 'Game is final');
  }

  // Sheet controls
  if (!sheetEl || !sheetEl.contains(t)) return;
  const s = S.sheet;
  if (d.sheetCancel !== undefined) return closeSheet();
  if (d.sheetSave !== undefined) return saveSheet();
  if (d.pick) return pickPlayer(t, d.pick);
  if (d.sheetPeriod) {
    const p = Number(d.sheetPeriod);
    s.period = s.period === p ? undefined : p;
    return renderSheet();
  }
  if (d.sheetMin) {
    s.minutes = Number(d.sheetMin);
    return renderSheet();
  }
  if (d.sheetInf) {
    s.infraction = s.infraction === d.sheetInf ? undefined : d.sheetInf;
    return renderSheet();
  }
  if (d.sheetEn !== undefined) {
    s.emptyNet = !s.emptyNet;
    return renderSheet();
  }
  if (d.subRole) {
    s.goalie = d.subRole === 'GOALIE';
    return renderSheet();
  }
  if (d.subExisting) return addSub(s, d.subExisting);
  if (d.subNew !== undefined) {
    const name = (s.query || '').trim();
    try {
      const { player } = await call('POST', '/players', { displayName: name });
      S.directory.push(player);
      return addSub(s, player.id);
    } catch (err) {
      return toast(err.message, true);
    }
  }
});

document.addEventListener('input', (e) => {
  if (S && e.target.dataset?.draft) {
    const [kind, field] = e.target.dataset.draft.split('.');
    (S.draft[kind] ||= {})[field] = e.target.value;
    if (e.target.tagName === 'SELECT') renderGame(); // turns the button on
    const box = app.querySelector(':scope > .sk-preview[data-view="lower-third"]');
    if (box) sendPreview(box);
  }
  if (!sheetEl || !S?.sheet) return;
  if (e.target.matches('[data-sheet-time]')) S.sheet.time = e.target.value;
  if (e.target.matches('[data-sheet-query]')) {
    S.sheet.query = e.target.value;
    renderSheet();
    const el = sheetEl.querySelector('[data-sheet-query]');
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }
});

document.addEventListener('change', (e) => {
  if (e.target.matches('select[data-score-season]')) location.hash = `#/score/season/${e.target.value}`;
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && S && timer) poll();
});

function pickPlayer(el, key) {
  const s = S.sheet;
  // The chip's player id is the value of its data-pick-id attribute.
  const id = el.dataset.id;
  if ((key === 'assistId' || key === 'assist2Id') && (id === s.scorerId || (key === 'assist2Id' && id === s.assistId))) return;
  s[key] = s[key] === id ? undefined : id;
  if (key === 'scorerId') {
    if (s.assistId === id) s.assistId = undefined;
    if (s.assist2Id === id) s.assist2Id = undefined;
  }
  if (key === 'assistId') {
    if (s.assist2Id === id) s.assist2Id = undefined;
    if (!s.assistId) s.assist2Id = undefined;
  }
  renderSheet();
}
