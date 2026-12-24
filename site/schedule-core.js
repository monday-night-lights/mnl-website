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
//   }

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

/** Every night in date order, including weeks off. Weeks off have `off: true`. */
export function sequence(plan) {
  const per = plan.order.length;
  const out = [];
  let week = 0;
  let night = 0;
  for (let k = 0; k < plan.rotations * per; k++) {
    for (const s of plan.skips) if (s === k) out.push({ off: true, k, date: addDays(plan.startDate, 7 * night++) });
    const c = Math.floor(k / per);
    const p = k % per;
    const r = plan.order[p];
    const games = plan.weeks[c][r].map((g, i) => ({ home: g.home, away: g.away, slot: i, time: plan.slots[i]?.time, rink: plan.slots[i]?.rink }));
    const playing = new Set(games.flatMap((g) => [g.home, g.away]));
    out.push({ off: false, k, c, p, r, week: ++week, date: addDays(plan.startDate, 7 * night++), games, bye: plan.teamIds.filter((t) => !playing.has(t)) });
  }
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

/** One team's season, night by night, with weeks off and byes marked. */
export function teamSchedule(plan, teamId) {
  return sequence(plan).map((w) => {
    if (w.off) return { off: true, date: w.date };
    const g = w.games.find((x) => x.home === teamId || x.away === teamId);
    if (!g) return { bye: true, week: w.week, date: w.date, rotation: w.c + 1 };
    const home = g.home === teamId;
    return { week: w.week, date: w.date, rotation: w.c + 1, opponent: home ? g.away : g.home, home, slot: g.slot, time: g.time, rink: g.rink };
  });
}

/** The games to create when publishing: every night with its slot times, no weeks off. */
export function toGames(plan) {
  return sequence(plan)
    .filter((w) => !w.off)
    .flatMap((w) => w.games.map((g) => ({ week: `Week ${w.week}`, date: w.date, time: g.time, rink: g.rink, homeTeamId: g.home, awayTeamId: g.away })));
}
