# Awards and accolades

One `Award` item per player: a weekly star, an award from the annual ceremony, or a championship
(Stanley Keg for Fall, Mini Keg for Spring). Each is stored twice: under `PLAYER#<id>` (so the player page
gets it from the one query it already makes) and under `LEAGUE` (for the awards page).

| Field | Notes |
| --- | --- |
| `kind` | `WEEKLY`, `ANNUAL` or `CHAMPION` |
| `name` | "Star of the Week", "MVP", "Stanley Keg"... free text |
| `year` | Four digit year the award belongs to |
| `seasonId`, `date`, `teamId`, `note` | Optional. Weekly stars carry the game night date |

Ids are built from kind, name, year, season, date and player, so saving the same award again changes nothing.

## API

- `GET /awards?year=&kind=&seasonId=` (public) lists awards, newest year first, with player names.
- `POST /awards` (admin) `{ kind, name?, year?, seasonId?, date?, teamId?, playerIds?, note? }`.
  - `CHAMPION` needs `seasonId`; name defaults to Stanley Keg (Fall) or Mini Keg (Spring). With `teamId` and no `playerIds` it goes to everyone rostered for that team that season.
  - `WEEKLY` needs `date`; name defaults to "Star of the Week". The Stars of the week page can call this to turn a result into awards.
  - `ANNUAL` needs `name` and `year`.
- `DELETE /awards/:id` (admin).
- `GET /players/:id` now includes `awards`.

## Pages

- `#/awards[/<season>]` public list for one season (Seasons page, Awards column; no longer in the main menu). `#/admin/awards` is where the commissioner enters them (Account menu, "Manage awards").
- Player pages show an Awards shelf, grouped by award with a count and the years or dates.
