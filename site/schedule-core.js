// Schedule builder logic: no DOM, no network, so it can be tested on its own.
//
// A plan is one rotation of round-robin "rounds" repeated `rotations` times.
// Every rotation plays the rounds in the same order, so each team meets every
// other team the same number of times, in the same order. What may differ from
// one rotation to the next is which slot a game is in and who is home.
//
//   plan = {
//     version: 1,
//     teamIds: ['whalers', ...],
//     startDate: '2027-04-05',          // first game night; a week is 7 days
//     rotations: 4,
//     slots: [{ time: '21:00', rink: 'Olympic' }, ...],   // one per game in a night
//     order: [0, 1, 2],                 // which round is played in each position
//     skips: [3],                       // a week off before week index 3 (repeat for more)
//     weeks: weeks[rotation][round] = [{ home, away }, ...] in slot order,
//     removed: [5, 6],                  // regular weeks taken out (their place in the order stays, so the rest keeps its order)
//     extras: [{ id, name, kind, at, games }],  // playoff or special event weeks, placed before regular week index `at`
//   }
//
// An extra's games have home/away of a team id, TBD, or '' (no opponent, e.g. an All-Star game).

/** Round-robin pairings by the circle method. Odd team counts give each team one bye per rotation. */
export function generateRounds(teamIds) {
  const ids = teamIds.length % 2 ? [...teamIds, null] : [...teamIds];
  const m = ids.length;
  const rounds = [];
  for (let r = 0; r < m - 1; r++) {
    const rot = [ids[0], ...ids.slice(1).map((_, i) => ids[1 + ((i + r) % (m - 1))])];
    const pairs = [];
    for (let i = 0; i < m / 2; i++) {
      const a = rot[i];
      const b = rot[m - 1 - i];
      if (a !== null && b !== null) pairs.push([a, b]);
    }
    rounds.push(pairs);
  }
  return rounds;
}

export const gamesPerNight = (teamCount) => Math.floor(teamCount / 2);

/** Sensible starting times: 9:00 and 10:00, or 9:00, 9:15 and 10:00 when three games run. */
export function defaultSlots(count) {
  const times = count === 3 ? ['21:00', '21:15', '22:00'] : ['21:00', '22:00', '22:30', '23:00'];
  return Array.from({ length: count }, (_, i) => ({ time: times[i] ?? '21:00', rink: count === 3 && i === 1 ? 'NHL' : 'Olympic' }));
}

export function createPlan({ teamIds, rotations, startDate, slots }) {
  const rounds = generateRounds(teamIds);
  const n = gamesPerNight(teamIds.length);
  const weeks = [];
  for (let c = 0; c < rotations; c++) {
    weeks[c] = rounds.map((pairs, r) => {
      // Vary slots and home/away a little between rotations so a first draft is already close to even.
      const games = pairs.map(([a, b], i) => ((c + r + i) % 2 ? { home: a, away: b } : { home: b, away: a }));
      const shift = (c + r) % Math.max(n, 1);
      return games.map((_, i) => games[(i + shift) % n]);
    });
  }
  return { version: 1, teamIds: [...teamIds], startDate, rotations, slots: slots ?? defaultSlots(n), order: rounds.map((_, i) => i), skips: [], weeks };
}

export function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const TBD = 'TBD';

/** The slot time and rink an extra game uses unless it sets its own. */
function extraGame(plan, g, i) {
  const slot = plan.slots[Math.min(i, plan.slots.length - 1)] ?? {};
  return { home: g.home ?? '', away: g.away ?? '', label: g.label ?? '', slot: i, time: g.time || slot.time, rink: g.rink ?? slot.rink };
}

/**
 * Every night in date order. Weeks off have `off: true`; playoff and event weeks have `extra: true`.
 * Removed weeks are left out and take no date, so the weeks after them move up.
 */
export function sequence(plan) {
  const per = plan.order.length;
  const total = plan.rotations * per;
  const removed = new Set(plan.removed ?? []);
  const extras = plan.extras ?? [];
  const out = [];
  let week = 0;
  let night = 0;
  const putExtras = (k) => {
    for (const x of extras) {
      if (Math.min(x.at, total) !== k) continue;
      out.push({ off: false, extra: true, id: x.id, name: x.name, kind: x.kind, k, date: addDays(plan.startDate, 7 * night++), games: x.games.map((g, i) => extraGame(plan, g, i)), bye: [] });
    }
  };
  for (let k = 0; k < total; k++) {
    for (const s of plan.skips) if (s === k) out.push({ off: true, k, date: addDays(plan.startDate, 7 * night++) });
    putExtras(k);
    if (removed.has(k)) continue;
    const c = Math.floor(k / per);
    const p = k % per;
    const r = plan.order[p];
    const games = plan.weeks[c][r].map((g, i) => ({ home: g.home, away: g.away, slot: i, time: plan.slots[i]?.time, rink: plan.slots[i]?.rink }));
    const playing = new Set(games.flatMap((g) => [g.home, g.away]));
    out.push({ off: false, k, c, p, r, week: ++week, date: addDays(plan.startDate, 7 * night++), games, bye: plan.teamIds.filter((t) => !playing.has(t)) });
  }
  putExtras(total);
  return out;
}

// ---------------------------------------------------------------------------
// Edits. Each changes the plan in place.
// ---------------------------------------------------------------------------

/** Swap two games' slots in one week only. */
export function swapSlots(plan, c, r, i, j) {
  const g = plan.weeks[c][r];
  [g[i], g[j]] = [g[j], g[i]];
}

export function flipHome(plan, c, r, i) {
  const g = plan.weeks[c][r][i];
  [g.home, g.away] = [g.away, g.home];
}

/** Swap two positions of the rotation. Every rotation moves together, so the order stays the same in all of them. */
export function swapRounds(plan, p, q) {
  [plan.order[p], plan.order[q]] = [plan.order[q], plan.order[p]];
}

export function addSkip(plan, k) {
  plan.skips.push(k);
  plan.skips.sort((a, b) => a - b);
}

export function removeSkip(plan, k) {
  const i = plan.skips.indexOf(k);
  if (i >= 0) plan.skips.splice(i, 1);
}

/** Take a regular week out. The rounds after it keep their order, so the season simply stops short of the full rotation. */
export function removeWeek(plan, k) {
  plan.removed = [...new Set([...(plan.removed ?? []), k])].sort((a, b) => a - b);
}

export function restoreWeek(plan, k) {
  plan.removed = (plan.removed ?? []).filter((x) => x !== k);
}

/** Regular weeks that were taken out, with the rotation and round each one was. */
export function removedWeeks(plan) {
  const per = plan.order.length;
  return (plan.removed ?? []).map((k) => ({ k, rotation: Math.floor(k / per) + 1, round: (k % per) + 1, games: plan.weeks[Math.floor(k / per)][plan.order[k % per]] }));
}

let extraSeq = 0;
/**
 * Add a playoff week or a special event week. Playoff games start as TBD v TBD, one per slot.
 * An event (All-Star game and the like) starts as one game with no opponents.
 * `at` is the regular week it goes before; leave it out to put it at the end.
 */
export function addExtra(plan, { name, kind = 'PLAYOFF', at } = {}) {
  const extras = (plan.extras ??= []);
  const id = `x${Date.now().toString(36)}${(extraSeq++).toString(36)}`;
  const games = kind === 'EVENT' ? [{ home: '', away: '', label: '' }] : plan.slots.map(() => ({ home: TBD, away: TBD, label: '' }));
  extras.push({ id, name: name || (kind === 'EVENT' ? 'Special event' : 'Playoffs'), kind: kind === 'EVENT' ? 'EVENT' : 'PLAYOFF', at: at ?? plan.rotations * plan.order.length, games });
  return id;
}

export const findExtra = (plan, id) => (plan.extras ?? []).find((x) => x.id === id);

export function removeExtra(plan, id) {
  plan.extras = (plan.extras ?? []).filter((x) => x.id !== id);
}

export function moveExtra(plan, id, at) {
  const x = findExtra(plan, id);
  if (x) x.at = at;
}

export function addExtraGame(plan, id) {
  const x = findExtra(plan, id);
  if (x) x.games.push({ home: x.kind === 'EVENT' ? '' : TBD, away: x.kind === 'EVENT' ? '' : TBD, label: '' });
}

export function removeExtraGame(plan, id, i) {
  const x = findExtra(plan, id);
  if (x && x.games.length > 1) x.games.splice(i, 1);
}

// ---------------------------------------------------------------------------
// Balance. Warnings only: nothing here ever blocks saving or publishing.
// ---------------------------------------------------------------------------

/** Spread allowed when a total does not divide evenly. */
const slack = (total, parts) => (total % parts ? 1 : 0);

export function summarize(plan, names = {}) {
  const nm = (t) => names[t] ?? t;
  const ids = plan.teamIds;
  const slots = plan.slots.length;
  const pairs = {};
  const slotCounts = {};
  const ha = {};
  const byes = {};
  const strips = {};
  for (const t of ids) {
    pairs[t] = Object.fromEntries(ids.map((o) => [o, 0]));
    slotCounts[t] = Array(slots).fill(0);
    ha[t] = { home: 0, away: 0 };
    byes[t] = 0;
    strips[t] = [];
  }
  for (const w of sequence(plan)) {
    if (w.extra) continue;
    if (w.off) {
      for (const t of ids) strips[t].push('off');
      continue;
    }
    const code = Object.fromEntries(ids.map((t) => [t, 'bye']));
    for (const g of w.games) {
      pairs[g.home][g.away]++;
      pairs[g.away][g.home]++;
      slotCounts[g.home][g.slot]++;
      slotCounts[g.away][g.slot]++;
      ha[g.home].home++;
      ha[g.away].away++;
      code[g.home] = code[g.away] = g.slot;
    }
    for (const t of ids) {
      strips[t].push(code[t]);
      if (code[t] === 'bye') byes[t]++;
    }
  }
  const runs = {};
  for (const t of ids) {
    let best = 0;
    let cur = 0;
    let prev = null;
    for (const v of strips[t]) {
      if (typeof v !== 'number') {
        cur = 0;
        prev = null;
        continue;
      }
      cur = v === prev ? cur + 1 : 1;
      prev = v;
      best = Math.max(best, cur);
    }
    runs[t] = best;
  }
  const meets = [];
  for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) meets.push(pairs[ids[a]][ids[b]]);
  const pairsEven = !meets.length || Math.max(...meets) === Math.min(...meets);
  const slotSpread = {};
  const haOff = {};
  const issues = [];
  if (!pairsEven) issues.push('Teams do not all meet the same number of times');
  for (const t of ids) {
    const total = slotCounts[t].reduce((x, y) => x + y, 0);
    slotSpread[t] = Math.max(...slotCounts[t]) - Math.min(...slotCounts[t]);
    if (slotSpread[t] > slack(total, slots)) issues.push(`${nm(t)} has uneven time slots`);
    haOff[t] = Math.abs(ha[t].home - ha[t].away);
    if (haOff[t] > slack(ha[t].home + ha[t].away, 2)) issues.push(`${nm(t)} is not 50/50 home and away`);
  }
  return { pairs, pairsEven, slotCounts, slotSpread, ha, haOff, byes, strips, runs, issues, balanced: !issues.length };
}

/** One team's season, night by night, with weeks off, byes and any playoff games they are in. */
export function teamSchedule(plan, teamId) {
  const rows = [];
  for (const w of sequence(plan)) {
    if (w.off) rows.push({ off: true, date: w.date });
    else if (w.extra) {
      for (const g of w.games) {
        if (g.home !== teamId && g.away !== teamId) continue;
        const home = g.home === teamId;
        const other = home ? g.away : g.home;
        rows.push({ extra: true, name: w.name, label: g.label, date: w.date, opponent: other, home, slot: g.slot, time: g.time, rink: g.rink });
      }
    } else {
      const g = w.games.find((x) => x.home === teamId || x.away === teamId);
      if (!g) rows.push({ bye: true, week: w.week, date: w.date, rotation: Math.floor(w.c) + 1 });
      else {
        const home = g.home === teamId;
        rows.push({ week: w.week, date: w.date, rotation: w.c + 1, opponent: home ? g.away : g.home, home, slot: g.slot, time: g.time, rink: g.rink });
      }
    }
  }
  return rows;
}

const isTeam = (plan, t) => plan.teamIds.includes(t);

/**
 * The games to create when publishing: every regular night with its slot times, plus playoff games
 * where both teams are known. Weeks off, event games and anything still TBD or without an opponent
 * are not games yet (see `placeholders`).
 */
export function toGames(plan) {
  return sequence(plan)
    .filter((w) => !w.off)
    .flatMap((w) => {
      if (!w.extra) return w.games.map((g) => ({ type: 'REGULAR', week: `Week ${w.week}`, date: w.date, time: g.time, rink: g.rink, homeTeamId: g.home, awayTeamId: g.away }));
      if (w.kind !== 'PLAYOFF') return [];
      return w.games
        .filter((g) => isTeam(plan, g.home) && isTeam(plan, g.away) && g.home !== g.away)
        .map((g) => ({ type: 'PLAYOFF', week: g.label ? `${w.name}: ${g.label}` : w.name, date: w.date, time: g.time, rink: g.rink, homeTeamId: g.home, awayTeamId: g.away }));
    });
}

/**
 * Extra games that are not real games yet: still TBD, no opponent, or a special event.
 * They are published as slots, so the public schedule shows the game, its name, date, time and rink
 * (and any team that is already known) without a matchup.
 */
export function placeholders(plan) {
  const known = (t) => (isTeam(plan, t) ? t : undefined);
  return sequence(plan)
    .filter((w) => w.extra)
    .flatMap((w) =>
      w.games
        .map((g, i) => ({ g, i }))
        .filter(({ g }) => w.kind !== 'PLAYOFF' || !(isTeam(plan, g.home) && isTeam(plan, g.away) && g.home !== g.away))
        .map(({ g, i }) => ({ id: `${w.id}-${i + 1}`, kind: w.kind, name: w.name, label: g.label || undefined, date: w.date, time: g.time, rink: g.rink || undefined, homeTeamId: known(g.home), awayTeamId: known(g.away) })),
    );
}
