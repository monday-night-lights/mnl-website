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

## Data

| Item | Key | Notes |
| --- | --- | --- |
| SeasonEntry | `SEASON#id` / `ENTRY#player` | In the pool: position, salary, note |
| RosterStint | `SEASON#id` / `STINT#...` | Team, round, pick, jersey. Draft assignments start on the season start date (`YYYY-01-01` if unset); a stint starting later is a trade and cannot be moved here |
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
