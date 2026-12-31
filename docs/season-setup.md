# Season setup

Admin page: `#/admin/seasons` (header link "Seasons" for admins).

## Flow

1. **Create the season** (Fall or Spring, year, first game night). It starts
   *Hidden*: the public site, standings and the homepage ignore it until you
   press **Publish to the site**. Fall defaults to 18 games / 6 playoff teams,
   Spring to 12 / 4; change them with `PATCH /seasons/:id`.
2. **Teams and draft order.** Pick the teams (existing ones are reused, or
   create a brand new one) and order them: top of the list picks first in
   round 1. The order is saved as `SeasonTeam.order`, which is also the last
   standings tiebreaker ("lowest draft position").
3. **Players.** *Import players from this season* copies everyone who was
   rostered (not a sub) in an earlier season, keeping skater/goalie. Add
   people by name (or create a new player), remove people, switch skater or
   goalie. Players can be added and removed at any time, before or after the
   draft; a player who is already in a game lineup cannot be removed.
4. **Draft.** Choose each player's team in the table, and optionally round
   (number or `G`), overall pick, jersey and salary. Salary is for auction
   drafts: it is only shown on the public roster feed when it was entered.
   A player does not need a team to be in the pool.
5. **Schedule.** The **Schedule builder** button opens a page for laying out
   the weeks and games; see [schedule-builder.md](schedule-builder.md).

## Draft lottery

`#/admin/seasons/<id>/lottery` (the **Draft lottery** button under the draft
order). Balls are drawn by hand. Tap the team on each one: a team's second
ball gives it the latest pick still open, so with seven teams the first to get
two balls picks 7th. When one team is left it takes the first pick. Balls for a
team that already has its pick can be entered and change nothing.

**Use as the draft order** saves the result over the season's draft order.

For the stream, add `overlay.html#/lottery?season=<id>` as a 1920x1080 browser
source (the admin page shows the link and a preview). It is public, and so
shows the team names even while the season is hidden.

## Data

| Item | Key | Notes |
| --- | --- | --- |
| SeasonEntry | `SEASON#id` / `ENTRY#player` | In the pool: position, salary, note |
| RosterStint | `SEASON#id` / `STINT#...` | Team, round, pick, jersey. Draft assignments start on the season start date (`YYYY-01-01` if unset); a stint starting later is a trade and cannot be moved here |
| Lottery | `SEASON#id` / `LOTTERY` | Balls in the order drawn |
| SeasonTeam | `SEASON#id` / `TEAM#team` | `order` = draft order |

## API (admin only unless noted)

- `GET /admin/seasons`, `POST /seasons`, `PATCH /seasons/:id` (name, dates, games, playoff teams, `unlisted`)
- `POST /teams`, `POST /seasons/:id/teams` (`{ teams: [teamId, ...] }` in draft order)
- `GET /seasons/:id/setup`
- `POST /seasons/:id/entries/import` (`{ fromSeasonId? }`, default previous season), `POST /seasons/:id/entries`
- `PATCH /seasons/:id/entries/:playerId` (position, salary, note, teamId, draftRound, draftPick, jersey), `DELETE` same path
- Public: `GET /seasons` skips hidden seasons; `GET /seasons/:id/rosters` now includes draft round and pick, and salary when set.

Not built yet: running the draft live, snake pick generation, mid-season trades
from the UI, auction bidding.

## Past seasons

- `#/draft/<season>` (also a "Draft" link on the Seasons page) is a public,
  read-only draft board built from each season's roster stints (round, pick,
  team). `GET /seasons/:id/draft`. Fall 2026 has full round and pick data;
  other seasons show whatever the import has.
- Opening an imported season (e.g. Fall 2026) in `#/admin/seasons/<id>` builds
  its signup list from its rosters the first time, so it can be viewed and
  edited like a new one.

## Draft notes and pick trades

On the draft board (`#/draft/<season>`) admins see a Keeper checkbox and a
Note box on every pick, plus **Add a pick trade**.
Everyone sees the result in the Notes column: a Keeper tag, the note, and
"via <team>" for a traded pick, which links to `#/draft/<season>/trade/<id>`.

- Notes are stored per overall pick number (`DPICK#`), so they survive a
  re-draw of the order. A pick trade (`DTRADE#`) lists the picks and who gave
  each up, and marks them "via".
- The one known trade so far, Nordiques/Whalers in Fall 2026 (round 4 picks
  22/27 and round 5 picks 30/35), lives in `data/history/draft-trades.json` and
  is loaded by `npm run load:history -- --apply` (which only adds what is
  missing). Round 7 is a "break the snake" round (randomized on purpose), so
  its pick order is not predictable from the draft order.
- API: `GET /seasons/:id/draft`, `PATCH /seasons/:id/draft/picks/:overall`,
  `POST /seasons/:id/draft/trades`, `DELETE .../trades/:id`,
  (writes are admin only).

## In-season player trades

Admin: the **Trades** section at the bottom of `#/admin/seasons/<id>`. Pick two
teams, tick the players moving, set the effective date, record. Players only,
never picks. Public list: `#/trades/<season>` (link on the Seasons page).

Each trade ends the player's roster stint the day before the date and starts a
new one on the new team, so games before the date count for the old team and
later games for the new one (and the player is a sub, not rostered, for the old
team afterwards). Undo is allowed until a traded player has played for the new
team, or if they were traded again.

API: `GET /seasons/:id/player-trades` (public), `POST` (admin, `{ date, note?, moves: [{ playerId, toTeamId, jersey? }] }`),
`DELETE /seasons/:id/player-trades/:tradeId` (admin, undo).
