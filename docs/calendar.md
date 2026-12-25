# Calendar feeds

Two public, read-only iCalendar feeds, served by the API (`src/api/calendar.ts`, built by `src/engine/calendar.ts`):

- `GET /calendar/league.ics` every game, every team.
- `GET /calendar/players/<playerId>.ics` the games of the team the player is on that day. It follows mid-season trades (roster stints by date) and picks up new seasons by itself, so a player subscribes once.

The player feed takes `?alert=30|60|120` for a reminder before each game; the all-teams feed never has one. Seasons stay in a feed until 14 days after their last game; unlisted seasons are never included. Games are one hour long, in America/Detroit time, with a stable UID per game so calendars update rather than duplicate. Calendar apps re-poll about every 6 hours, and the API caches the feed for 5 minutes.

The site shows a "Subscribe to calendar" button on the Schedule page (all teams) and on every player page (that player's feed, with a reminder choice). Subs are not on a feed because they have no roster stint.
