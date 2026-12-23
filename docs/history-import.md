# Importing league history

Every past season sheet (Fall 2016 to Spring 2026, 19 seasons; there was no
Spring 2020) is read into the data model by `src/import/history`.

```bash
npm run import:history          # writes docs/history-import-report.md
npm test
```

## Where the data comes from

`data/history/<season>/` holds the tabs the importer reads, exported from
each "MNL - <Season>" sheet by `scripts/export-history-tabs.py`:

| File | Tab | Used for |
| --- | --- | --- |
| `schedule.csv` | Schedule | Games, scores, overtime and shootout marks, playoff weeks |
| `stats.csv`, `playoff-stats.csv` | Regular Season Stats / Spring Stats / Playoff Stats | Season totals (2016 to Spring 2021), roster and draft round |
| `game-log.csv`, `playoff-game-log.csv` | Game Log / Playoff Game Log | Per-game stat lines (Fall 2021 on) |

The Sub List tab (contact details) and the ledger/dues sheets are never
exported or read.

## Two kinds of season

- **Season totals only** (Fall 2016, Spring 2017 through Spring 2021): player
  stats are season totals (`SeasonTotal`). Subs are listed under "Sub" with no
  team. Skater games played were not recorded, so points per game is not
  available. Scores still come from the Schedule tab, so standings and results
  are complete.
- **Game log** (Fall 2021 on): per-game `StatLine`s, which feed the same
  engine as Fall 2026. Older logs lack the opponent, overtime flag, games
  played and second assists; the importer fills the opponent and overtime
  flag from the Schedule tab and treats everyone listed as having played.

Each season carries its type: Fall rolls into all-time stats, Spring is kept
apart. A player on a team's game log who is not on its roster is a sub, even
if never drafted.

## What the importer fixes or refuses

- Stale copies of another season's playoff log are detected by date and left out.
- A team-game with no goalie win/loss gets the decision from the Schedule score
  when exactly one goalie row can be identified; otherwise its rows are not imported.
- Goals in the log are checked against the Schedule score, and totals against
  each sheet's own stats table. Differences are listed in
  `docs/history-import-report.md`.
- Placeholder players ("?", "Empty ...") and header artifacts are skipped.

## Player names

The old sheets spell people many ways. `data/history/aliases.csv` maps each
old spelling to one name (`Spelling,Player`). It starts with only the merges
that are certain. After the name-matching Sheet is filled in, export its
tabs as CSV and fold the answers in:

```bash
npm run apply:names -- --maybe maybe.csv --merged merged.csv --players players.csv
npm run import:history
```

Full names are not stored in this repo.

## Loading it into the table

`npm run load:history` builds every item the API reads (people, teams, seasons,
rosters, games, stat lines, season totals) and loads them into DynamoDB.
Fall 2026 comes from `test/fixtures/fall-2026`, as played so far.

```bash
npm run load:history                      # dry run: counts only, never touches AWS
npm run load:history -- --check           # also reads the table to see what is already there
npm run load:history -- --apply           # writes only what is missing
```

It is safe to repeat. Without `--overwrite`, an item that already exists is
left alone, so an email linked to a player or a game scored live is never
replaced. Nothing is ever deleted. It uses your AWS login (`AWS_PROFILE` or the
default profile) and needs permission to read and write table
`mnl-website-league`.

## Draft order

Each season sheet has a "Draft Results" tab (round, pick, player, team). `data/history/draft-picks.json`
keeps the team that made each of the first rounds' picks, in pick order. The importer works out each
team's place in the snake order from them. Because teams trade picks before a draft, it gives every
team the slot where it owns the most of that slot's picks across the rounds. Spring 2026 was an auction
(salaries, no order), so it is listed under `auction` and has no draft order; the Seasons admin page
does not warn about it.

Records already in the table are not changed by `load:history`, so a separate step fills the order in
without touching GMs or anything else entered by hand:

```bash
npm run apply:draft-orders              # dry run
npm run apply:draft-orders -- --apply   # write it
```

## Refreshing Fall 2026 after the sheet changes

When new games are entered in "MNL - Fall 2026", re-export the Game Log, Schedule, Stats and
Standings tabs into `test/fixtures/fall-2026`, run the tests, then update the live table:

```
npm run refresh:season-games            # dry run: lists the games and lines that would change
npm run refresh:season-games -- --apply # write them
```

It only touches the season's games, stat lines and totals, writes only what differs, and deletes
stat lines that are no longer in the fixtures (for example a sub name that was corrected).
Rosters, photos, emails and logos are left alone.
