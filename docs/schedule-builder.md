# Schedule builder

Admin page: `#/admin/seasons/<season>/schedule` (the **Schedule builder** button on the season setup page).

It makes the season's skeleton of weeks and games. It never picks matchups or slots for you: you arrange them, and the boxes show how it balances.

## How a schedule is built

- One **rotation** is a round robin: every team plays every other team once. With an odd number of teams each team has one bye a week (Fall, 7 teams: 7 rounds of 3 games). With an even number there is no bye (Spring, 4 teams: 3 rounds of 2 games).
- The season is that rotation repeated (`gamesPerTeam / games per rotation`, so Fall is 3 rotations and Spring is 4). Every rotation plays the rounds **in the same order**, so every team meets every other team the same number of times, in the same order.
- What may differ between rotations is which **time slot** a game is in and who is **home**.
- Setting up: first game night, number of rotations and each slot's time and rink (defaults are 9:00 and 10:00, or 9:00, 9:15 and 10:00; rink Olympic, and NHL for the middle of three). Slot times and the start date can be edited later.

## Editing (all drag and drop)

| Do this | It does |
| --- | --- |
| Drag a time header onto another header | Swaps those two games' slots, **that week only** |
| Drag a team onto the other team in its column | Flips home and away for that game |
| Drag a week's title onto another week | Swaps the two rounds in **every** rotation, so the opponent order stays identical |
| Tap the dashed **+** line between weeks | Adds a week off (an empty week); later dates shift a week. **x** removes it |

On a phone, press and hold for about a third of a second before dragging, so scrolling never picks something up.

## The four boxes (and the team view)

- **Who plays whom**: games between each pair (all equal when it is right) and byes per team.
- **Slot balance**: how many games each team has in each slot, and the longest run in the same slot.
- **Slots through the season**: one row per team, one dot per week, coloured by slot (byes and weeks off are marked).
- **Home / away**: should end at 50/50 over the season (not per opponent).
- **Team schedule**: pick a team to see every week in order, grouped by rotation, to check the order of opponents.

Balance is only advice. A warning banner shows what is off, and **nothing stops you from saving or publishing**: the publish button asks "Publish anyway?" once and goes ahead.

## Saving and publishing

- The layout autosaves as a draft (`SEASON#<id>` / `SCHED#DRAFT`) a moment after each change, so it survives a refresh.
- **Publish schedule** creates the regular-season games (status Scheduled, with week label, date, time, rink). Publishing again replaces games that have not started. Once any regular-season game has started or been played the schedule is locked (409 `SCHEDULE_LOCKED`) and games are never touched.
- Playoffs are not part of this builder yet.

## API (admin only)

| Method | Path | |
| --- | --- | --- |
| GET | `/seasons/:id/schedule` | Season, its teams in order, the saved draft, counts of published games |
| POST | `/seasons/:id/schedule/draft` | Save `{ plan }` |
| POST | `/seasons/:id/schedule/publish` | `{ plan, games: [{ week, date, time, rink, homeTeamId, awayTeamId }] }` |

The scheduling rules live in `site/schedule-core.js` (no DOM, covered by `test/schedule-core.test.ts`); the screen is `site/schedule-admin.js`; the server is `src/api/schedule.ts`.
