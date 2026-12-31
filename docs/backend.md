# Backend: API and sign-in

Three AWS pieces, all in us-east-2, all defined in `infra/` with OpenTofu and
deployed by `.github/workflows/deploy.yml` through the GitHub OIDC role.

| Piece | What it does | Cost |
| --- | --- | --- |
| DynamoDB table `mnl-website-league` | The data model in [data-model.md](data-model.md), on-demand billing, point-in-time recovery on | Storage is far under the 25 GB free tier. Requests are pennies: a game night with 30 phones polling every 3 seconds is about 100k reads, roughly $0.03. Point-in-time recovery adds a few cents a month. |
| Lambda `mnl-website-api` behind a Function URL | The whole API (`src/api`), including the stats engine | Free tier is 1M requests and 400,000 GB-seconds a month, forever. A Function URL itself costs nothing. CloudWatch logs are free under 5 GB. |
| Cognito user pool (Essentials) with a hosted sign-in page | Sign in with Google or an emailed code. No passwords stored by us. | Free for the first 10,000 monthly active users. Emailed codes go through Amazon SES, about $0.10 per 1,000 emails. |
| S3 state bucket | OpenTofu state (already exists) | Cents |

Expected total: under $1 a month, normally $0.

There is no API Gateway, no VPC and no always-on server. The only thing that
could ever cost real money is someone hammering the public URL; at 1M free
requests that would take sustained abuse.

## Sign-in

1. The site sends people to the Cognito hosted page (`sign_in_domain` output)
   using the authorization-code flow with PKCE. They pick Google or an emailed code.
2. The site gets an ID token and sends it as `Authorization: Bearer <token>`
   on every write.
3. The Lambda verifies the token, then checks the login's email against the
   `email` on a Player record. There is no sign-up (the pool is admin-create only),
   so every login was made by the commissioner. A login that matches no player
   (a rare non-player account) gets `403 NOT_LINKED` and can only read.
4. The commissioner links an email to a player with
   `PATCH /players/<id>` `{ "email": "..." }` (the People page). That also
   creates the Cognito login, silently; the player just signs in with an emailed code.
   To link many emails at once from a CSV (`playerId,email`, kept under the git-ignored `private/` folder),
   run `npm run link:emails -- private/emails.csv` (preview) then add `--apply`; it also creates the logins.
   To create logins for everyone who already has an email, run
   `npm run create:logins` (dry run) then `npm run create:logins -- --apply`
   with your AWS credentials. Both are safe to repeat.
5. Commissioner rights are an `isAdmin` flag on the player record. An admin
   grants or revokes it with `PATCH /players/<id>` `{ "isAdmin": true }`. The
   player needs a linked email first, and nobody can change their own flag.
   `ADMIN_EMAILS` only bootstraps the first admin: those emails always count
   as admin, so you cannot lock yourself out. Once you have flagged yourself
   (and anyone else), the variable can be left as is or emptied.

Every signed-in, linked player can keep score. There is no scorekeeper role.

## API

Base URL is the `api_url` output. All bodies are JSON. Reads are public and
cached for 15 seconds; writes need sign-in. Player emails are never returned.

| Method and path | Sign-in | What it does |
| --- | --- | --- |
| `GET /seasons` | no | Seasons, newest first |
| `GET /seasons/{id}/standings` | no | Standings table, teams, and Elo ratings after each game night |
| `GET /seasons/{id}/players?gameType=REGULAR\|PLAYOFF` | no | Player stats by player and team, rostered and sub apart |
| `GET /seasons/{id}/games` | no | Schedule and results |
| `GET /seasons/{id}/rosters` | no | Each team's roster stints with player names, for the scorekeeper's lineup screen |
| `GET /players` | no | Player directory |
| `GET /players/{id}` | no | Player page: career (Fall and Spring apart), each season, every game |
| `GET /games/{id}` | no | Game, lineups, plays, score, `lastEventId`, possible duplicate goals |
| `GET /games/{id}/events?after={eventId}` | no | Live polling: only events since the last one seen |
| `GET /me` | yes | Who the login is |
| `POST /games/{id}/start` | yes | Mark a game Live (adding a lineup or play does this too) |
| `POST /games/{id}/lineup` | yes | `{teamId, playerId, role, jersey?}` add a player to tonight's lineup; sub is worked out from the roster |
| `DELETE /games/{id}/lineup/{teamId}/{playerId}` | yes | Remove from the lineup (not if they are on a play) |
| `POST /games/{id}/events` | yes | `{kind:"ADD", play, playId?}`, `{kind:"EDIT", playId, play}` or `{kind:"DELETE", playId}` |
| `POST /games/{id}/finalize` | yes | `{result: "REG"\|"OT"\|"SO"\|"FORFEIT", winnerTeamId?}` computes the stat lines |
| `POST /games/{id}/reopen` | yes | Undo Final to fix a mistake |
| `POST /players` | yes | Add a player with no roster spot (outside sub): `{displayName, fullName?}` |
| `PATCH /players/{id}` | commissioner | Link an email, fix names and aliases, grant or revoke `isAdmin` |
| `GET /team-styles` | no | Every team logo and color entry (per team, optionally per season) plus the team list |
| `POST /teams/{teamId}/styles` | commissioner | Add a logo (`{kind, image (PNG data URL), label?, from?, to?}`) or colors (`{kind:"colors", primary, alternate, from?, to?}`) |
| `PATCH /teams/{teamId}/styles/{id}` | commissioner | Change one; a new `image` replaces the old file |
| `DELETE /teams/{teamId}/styles/{id}` | commissioner | Remove one and its uploaded file |
| `GET /admin/players` | commissioner | Every player with `hasEmail` and `isAdmin` (emails stay private) |

A play is `{type:"GOAL", teamId, scorerId, assistId?, assist2Id?, emptyNet?, period?, time?}`
or `{type:"PENALTY", teamId, penalizedId, minutes, period?, time?}`. Everyone in a
play must already be in that team's lineup, so an outside sub is added first
(`POST /players`, then `POST /games/{id}/lineup`).

Plays are an append-only log, so two phones keeping score at once, or one
person handing off to another, never overwrite each other. A phone can send
its own `playId` on ADD so a retried tap cannot add the same goal twice.

Errors come back as `{error, code?}` with status 400, 401, 403, 404, 409 or 422.

Team logos and colors: entries are items at `LEAGUE / TSTYLE#<team>#<id>`. Uploaded logos are
PNGs in the site bucket under `team-logos/` (each upload gets a new file name, and the deploy
leaves that folder alone). The site loads them at start (`loadTeamStyles` in `site/teams.js`).
`npm run load:team-styles -- --apply` loads the first set once.

## Schema changes

None. The API uses the keys in `src/model/keys.ts` as they are. Season stats
read each finished game's `GAME#<id>` partition (about 60 small queries,
cached 15 seconds). If that ever feels slow, add a season-level copy of each
stat line and read one partition instead.

When a game is finalized the API writes the `GAME#` and `PLAYER#` stat lines
and updates the `SEASON#` copy of the game (status, result, winner).
`SeasonTeam.order` is read as the draft position for the last standings tiebreaker.

## Setup by hand

1. **Emailed sign-in codes (needed for email sign-in).** Cognito can only send
   one-time-code emails through Amazon SES. In `bootstrap/` run `tofu apply`: it verifies
   `mnlhl.com` in SES (DKIM records go into Route 53) and lets the deploy role use it.
   Then request SES production access (new accounts start in a sandbox that only
   sends to verified addresses):

   ```bash
   aws sesv2 put-account-details --region us-east-2 --production-access-enabled \
     --mail-type TRANSACTIONAL --website-url https://beta.mnlhl.com \
     --use-case-description "One-time sign-in codes for a recreational hockey league website, a few hundred emails a month to players who requested them."
   ```

   Finally set repository variable `SES_FROM_EMAIL` to `no-reply@mnlhl.com` and re-run the deploy.
   While in the sandbox, verify a test address with
   `aws sesv2 create-email-identity --region us-east-2 --email-identity you@example.com`
   and click the link AWS emails you.
2. **Google sign-in (optional, recommended).** In Google Cloud Console, create
   an OAuth client (type Web application). After the first deploy, put the
   `google_redirect_uri` output in its Authorized redirect URIs. Then add
   repository variable `GOOGLE_CLIENT_ID`, repository secret
   `GOOGLE_CLIENT_SECRET`, and re-run the deploy workflow.
3. **Repository variable `ADMIN_EMAILS`**: your email, only to bootstrap the first admin.
4. **Link players to emails** in the People page (or `PATCH /players/{id}`), which
   also creates the login. For emails already stored, run `npm run create:logins -- --apply`.
   A non-player account (a rare case) is made with `aws cognito-idp admin-create-user`.
5. **Callback URLs.** Every address the site is served from (`site_origins`, the
   `SITE_DOMAIN` host and the CloudFront address) automatically gets
   `<address>/auth.html` as a sign-in return URL and `<address>/` as a sign-out
   page. For a new home such as `mnlhl.com`, add its origin to `site_origins`
   in `infra/variables.tf`.

2b. **Sign in with Microsoft (optional, free).** For personal accounts (Outlook, Hotmail, Live).
   In entra.microsoft.com > App registrations > New registration: supported account types
   **Personal Microsoft accounts only**, redirect URI (type Web)
   `https://<sign-in domain>/oauth2/idpresponse`. Under Certificates & secrets create a client secret
   (they expire, at most 24 months: set a reminder). Add repository variable `MICROSOFT_CLIENT_ID`
   (the Application/client id) and repository secret `MICROSOFT_CLIENT_SECRET` (the secret's Value), then re-run the deploy.

The Google client secret is stored in the OpenTofu state, which sits in the
private state bucket.

## Deploying

Merging to `main` runs tests, builds the Lambda, then plans and applies `infra/`.
Pull requests run the tests and `tofu validate` only; they never reach AWS.

To run it from your own computer instead:

```bash
npm ci && npm run build:lambda
cd infra
tofu init -backend-config="bucket=mnl-website-tfstate-043373587759" -backend-config="region=us-east-2"
tofu plan
```

Both the table and the user pool have deletion protection on. To tear them
down on purpose, turn it off in `infra/`, apply, then destroy.

## Stars of the week

One ballot per game night (all of that night's games together). Any signed-in
league player votes for three different players who played that night, ranked.
First choice is 3 points, second 2, third 1. You cannot vote for yourself, and
voting again replaces your ballot. The page (`#/stars`) shows the three stars
only once at least 3 people have voted (`MIN_STAR_VOTES` in
`src/engine/stars.ts`). Ties break on first-place votes, then second-place
votes, then whose vote came first. Who voted for whom is never returned.

- `GET /seasons/:id/stars` (public): every game night with finished games, newest first: `{ date, voteCount, minVotes, stars }`, `stars` is null until enough votes.
- `GET /seasons/:id/stars/:date` (public): who can be voted for that night.
- `GET /seasons/:id/stars/:date/my-vote` (signed in): your current ballot.
- `POST /seasons/:id/stars/:date/vote` (signed in, linked player): `{ picks: [first, second, third] }`.

Ballots are stored as `SEASON#<id>` / `STARS#<date>#<voterPlayerId>`.

## Dues

Each player has a ledger of charges and payments in the `DUES` partition (never returned by any public read). What a player owes is charges minus payments.

| Route | Who | What |
| --- | --- | --- |
| `GET /me/dues` | any linked player | Their own balance and entries. The player comes from the login, never from the URL. |
| `GET /admin/dues` | admin | Everyone's balance and the total owed |
| `GET /admin/dues/:playerId` | admin | One player's ledger |
| `POST /admin/dues` | admin | Add a charge or payment for one or many players. With a `seasonId`, a charge already on a player (same season and label) is skipped |
| `POST /admin/dues/import` | admin | Paste `name, amount owed` lines; preview, then `commit: true` |
| `DELETE /admin/dues/:playerId/:entryId` | admin | Remove an entry |
| `GET`, `POST /admin/seasons/:id/dues` | admin | A season's skater and goalie fees (`{skater, goalie}`), and how many are charged |
| `POST /admin/seasons/:id/dues/charge` | admin | Charge everyone in the season who does not have its dues yet |
| `GET /admin/fantasy/:seasonId` | admin | Daily fantasy and Pick'Em: on or off, fees, splits and the prizes due |
| `POST /admin/fantasy/:seasonId/settings` | admin | `{game, enabled, entryFee, split, weeklyPrize, paymentNote}` |
| `POST /admin/fantasy/:seasonId/payouts` | admin | `{playerId, how}`: pay everything they won, once the season is over: `credit` to their dues, `manual` (paid by hand) or `undo` |
| `GET /admin/dues/payments` | admin | Every payment (emailed, hand-entered, imported) and who it was for, including dismissed ones |
| `POST /admin/dues/payments/:id` | admin | `{parts, method}`: change who a past payment was for, or bring back a dismissed or removed one |

Site: `#/dues` (player), `#/admin/dues` (admin, with payment history at `#/admin/dues/payments`), and a banner on every page for a signed-in player with a balance. Starting balances come from pasting the spreadsheet's Balances tab into the import box, so no real names or amounts live in the repo.

### Payments from Venmo and PayPal emails

Venmo and PayPal "paid you" emails are forwarded to a payments inbox. `ingestEmail` (`src/api/payment-email.ts`) accepts only DKIM-verified mail from venmo.com or paypal.com, reads the payer, amount, date and transaction id, and queues it in the `DUESIN` partition. A payment can be split between players at approval, and any ledger entry can be moved or split later (`POST /admin/dues/:playerId/:entryId/split`). Nothing is recorded until an admin approves it on Manage dues, picking the player (the payer name is remembered next time). Gmail's forwarding confirmation mail is kept as a notice on the same page. The address is `payments@pay.mnlhl.com`. `bootstrap/` (run once by the account owner) creates its MX record, the SES receiving rule and a private bucket that forgets mail after 30 days; `infra/mail.tf` deploys the function that reads it (`src/mail/`). "Verified" means SES reported a DMARC pass for the sender's domain. Apply the bootstrap before merging the infra.

In Gmail: add `payments@pay.mnlhl.com` under Settings, Forwarding (the confirmation code appears on Manage dues), then make a filter `from:(venmo.com OR paypal.com)` that forwards to it.
