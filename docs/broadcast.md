# Stream overlay

The scorebug shown on the Twitch stream, replacing the one at scorekeeper.mnlhl.com.
The score and goals come from the live scorekeeper, so nothing is typed twice.

| What | Where |
| --- | --- |
| Overlay page (OBS browser source) | `overlay.html#/scorebug` |
| Last goal lower third (second browser source) | `overlay.html#/lower-third` |
| One particular game | add `?game=<gameId>` |
| Period and skaters on the ice | the **Stream** tab of the scorekeeper, with live previews: scorebug above the controls, lower third and its button below them |
| Data it polls every second | `GET /broadcast/now` (public, read-only) |

In OBS, add a Browser source with the overlay address, 1920 x 1080. The background is
transparent and the scorebug sits 40px from the top left, as before.

Without `?game=` it shows the Live game; if there is none, today's finished game, then
today's scheduled one. Dates are Detroit time.

- The goal banner shows for 10 seconds. Goals already entered
  when the overlay loads do not replay. Deleting the goal takes the banner down.
- The lower third is switched on and off from the Stream tab. It always shows the latest goal entered:
  scorer's photo, scorer with their goal total and assisters with their assist totals. Totals are
  this season's playoffs for a playoff game (regular season otherwise), including tonight.
- The series line shows on playoff games only, counted from that season's final playoff games.
- 6 skaters against 5 shows as EN. Strength is set by hand; penalties do not change it.

Not moved over yet: announcer lower thirds (next), then draft, lottery and cast game.
