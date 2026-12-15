# Data model and stats rules

The league data lives in one DynamoDB table. Standings, leaderboards and
player totals are computed from games and stat lines by the engine in
`src/engine`, so there is nothing to keep in sync by hand.

Types: `src/model/types.ts`. Table keys: `src/model/keys.ts`.

## Entities

| Entity | Key fields | Notes |
| --- | --- | --- |
| Season | id, name, type (`FALL` / `SPRING`), year, dates, games per team, playoff teams, points rules | Fall rolls into all-time stats; Spring has its own career line |
| Team | id, name, colors, logo | Reused across seasons |
| SeasonTeam | season, team, GM | Which teams play this season |
| Player | id, display name, full name, email, aliases | Aliases match spellings in old sheets |
| RosterStint | season, team, player, draft round, jersey, position, start date, end date | A trade closes one stint and opens another |
| Game | season, type (regular / playoff), week, date, time, rink, home, away, status, result (`REG` / `OT` / `SO` / `FORFEIT`), winner | Score is computed from plays |
| Lineup | game, team, player, role, jersey, is sub | Sub = no stint on that team that day |
| PlayEvent | game, add / edit / delete, play fields, entered by, entered at | Append-only live log |
| StatLine | game, player, team, opponent, is sub, GP, G, A, 2nd A, PIM; goalie W, L, GA, ENGA, SO | One per player per game; computed at Final or imported |
| SeasonTotal | season, player, team, is sub, totals | Only for 2016-2020 seasons with no game logs |

## Outside subs

A player who is not on any roster can still play as a sub. Add a Player
record for them (no roster stint needed) and put them in a game's lineup:
they are marked as a sub automatically, and every stat they earn is kept
under their own sub line. Their goals and assists count for the team they
played for in the game score and standings. They never get rostered stats
or a place in the draft. This is how Rooks Jim and JFemm show up in Fall 2026.

## Table layout

| PK | SK | Item |
| --- | --- | --- |
| `LEAGUE` | `TEAM#<team>` / `PLAYER#<player>` / `SEASON#<season>` | Directories |
| `SEASON#<id>` | `META`, `TEAM#`, `STINT#`, `GAME#<date>#`, `TOTAL#` | Schedule, rosters, standings input |
| `GAME#<id>` | `META`, `LINEUP#`, `EVENT#<eventId>`, `LINE#` | Live scorekeeping, box score |
| `PLAYER#<id>` | `META`, `LINE#<date>#`, `TOTAL#` | Player page |

Live polling reads `GAME#<id>` events with `SK > EVENT#<last seen id>`.
Event ids are time-sortable, so every phone replays the same events in the
same order (`applyEvents`).

## Stats rules

Player stats (rostered and sub always reported separately):

- **GP**: lines where the player is marked as played.
- **Assists**: assists + second assists.
- **Points**: goals + assists. **P/GP**: points / GP.
- **PIMs**: sum of penalty minutes.
- Goals, assists and PIMs count on every line, even when GP is unchecked.

Goalie stats (goalie of record per team):

- **W / L**: from the game result; forfeits are left out.
- **GS**: W + L.
- **GA**: opponent goals minus empty-net goals; the shootout goal never counts.
- **GAA**: GA / GS. A goalie starts nearly every game he is credited with
  playing, so GS and GP are almost always the same.
- **SO**: credited when GA is 0, so an empty-net goal alone does not spoil a shutout.

Standings (regular season only):

- **Points**: 3 regulation win, 2 OT or shootout win, 1 OT or shootout loss, 0 regulation loss.
- W and L are regulation (and forfeit) results; OTW and OTL cover OT and shootouts.
- **GF / GA**: goals scored by everyone who played for the team that night, subs included.
- **P%**: points / (3 x GP). **Streak**: OT and shootout results count as W or L.
- **Order** (rules.mnlhl.com, rule 12): points, head-to-head points, points per
  game played, regulation wins, goal differential, least penalty minutes,
  lowest draft position. With three or more teams tied, the criteria run in
  order until a team separates from the pack, then start over for the rest.
  "Draft position" is the team's place in the draft order (its round 1 pick),
  passed in with the `draftPosition` option.
- **Games remaining, max points, playoff status**: from points only, no tiebreakers.

## Checked against Fall 2026

`test/fall-2026.test.ts` imports the Fall 2026 Game Log and checks every
column of the sheet's Stats table (all 78 players, rostered and sub) and
every column of the Standings table and tab. All match.

Differences from the sheet, on purpose:

- The sheet divides GAA by GP, not GS. The engine uses GS. It can
  reproduce the sheet with `gaaDenominator: 'GP'`, which the test uses.
  Only Riley, Keila and Coan (as a sub) change.
- Standings order follows the league tiebreakers. The sheet's order differs
  where teams tie on points: the Nordiques sit ahead of the Americans at 21
  points, but head to head is split 3-3, points per game match, and the
  Americans have more regulation wins (7 to 6), so they rank higher.

Data-entry slips the audit (`auditGameLog`) finds in the sheet are listed
in `test/__snapshots__/fall-2026.test.ts.snap`.

## Refreshing the fixtures

Export these ranges of "MNL - Fall 2026" to CSV in `test/fixtures/fall-2026`:
Game Log `A2:Q` (game-log.csv), Game Log `R19:AT97` (stats.csv),
Game Log `U3:AG10` (standings.csv), Standings `A7:Q14` (standings-tab.csv),
Schedule `A1:M75` (schedule.csv), Draft Results `A6:E83` (draft.csv).
