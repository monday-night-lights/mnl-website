# Sign-in and the live scorekeeper

Pages in `site/`, plain JavaScript like the rest of the site.

Every public page (home, standings, leaders, schedule, rosters, players, history) stays
open to anonymous visitors. Signing in is optional and only needed for things that
change data or are personal: keeping score, the People screen, and later things like
ice dues. Sign-in itself is a general account feature in `account.js`, not tied to scoring.

| Page | File | What it does |
| --- | --- | --- |
| `#/signin` | `account.js`, `auth.js` | Sign in or out. Any page that needs to know who you are uses the shared `gate()` in `account.js`. |
| `auth.html` | `auth.js` | Where Cognito sends people back after sign-in. |
| `#/score` | `score.js` | Live and tonight's games for a season. |
| `#/score/<gameId>` | `score.js` | The scorekeeper. |
| `#/admin` | `admin.js` | Commissioner screen: link players to emails, grant or revoke admin. |

## How sign-in works

`site/auth.js` sends people to the Cognito hosted page with the authorization
code flow and PKCE, so no secret is in the page. They choose an emailed code
(or Google, once it is set up). Cognito sends them back to `/auth.html`, which
trades the code for tokens and returns them to the page they came from. The ID
token goes to the API as `Authorization: Bearer ...` and is refreshed quietly
(the refresh token lasts 30 days). Tokens live in this browser's local storage;
Sign out clears them. `config.js` carries the Cognito sign-in address and app
client id; OpenTofu writes it along with the API address.

A login whose email is not on a player record can sign in but not write. The page
says so and tells them to ask the commissioner.

## Keeping score

Open `#/score`, pick the game, then:

1. **Lineups** tab: tap each player who is playing, and tap Goalie on one player
   per team. "Add a sub" finds someone already in the league or adds a new
   outside sub; they are marked as a sub automatically.
2. **Plays** tab: Goal (scorer, up to two assists, empty net, period and time
   if you want them) and Penalty (player, minutes). Edit or Delete any play.
3. **Stream** tab (only needed when the game is streamed): period and skaters on the ice for
   the [scorebug](broadcast.md).
4. **Finish** tab: pick Regulation or Overtime (a tied score offers Shootout and
   asks who won; Forfeit asks for the winner), then tap Make it final twice. Stats
   and standings update from the plays. Reopen undoes Final.

Every phone polls the game every 3 seconds and redraws when anything changed, so
several people can have the same game open. Plays are an append-only log, so nobody
overwrites anybody. Joining or leaving mid-game needs no handoff.

If two people enter the same goal, both get a "Possible duplicate" tag so one can
be deleted.

## Making a player an admin

Commissioner rights are the `isAdmin` flag on a player. In `#/admin`:

1. Search the player and **Link email** with the address they sign in with.
2. **Make admin** (shown once an email is linked). Nobody can change their own
   flag, so ask another admin. `ADMIN_EMAILS` keeps working as the bootstrap so the
   first admin is never locked out; once two people are flagged you can empty it.

Emails are write-only: the page only shows whether one is linked.

## Try it on your computer

```bash
npm ci
npm run dev:site      # open http://localhost:5173
```

The preview serves the league history from memory and fakes sign-in (Sign in
logs you in as an admin, no email is sent). A practice game between two Fall 2026
teams is already Live. Nothing is saved when you stop it.

## Google sign-in (optional)

See "Setup by hand" in [backend.md](backend.md). Once the client id and secret are
set and the deploy re-runs, the Cognito page offers Sign in with Google next to the
emailed code; nothing in the site changes.
