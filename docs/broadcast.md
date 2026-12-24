# Stream overlay

The scorebug shown on the Twitch stream, replacing the one at scorekeeper.mnlhl.com.
The score and goals come from the live scorekeeper, so nothing is typed twice.

| What | Where |
| --- | --- |
| Overlay page (OBS browser source) | `overlay.html#/scorebug` |
| Lower third (second browser source) | `overlay.html#/lower-third` |
| One particular game | add `?game=<gameId>` |
| Period, skaters, lower third | the **Stream** tab of the scorekeeper: scorebug preview above the options, lower third preview and switch below |
| Announcer names | `#/score/announcers` (saved for every game) |
| Data it polls every second | `GET /broadcast/now` (public, read-only) |

In OBS, add a Browser source with the overlay address, 1920 x 1080. The background is
transparent and the scorebug sits 40px from the top left, as before.

Without `?game=` it shows the Live game; if there is none, today's finished game, then
today's scheduled one. Dates are Detroit time.

- The goal banner shows for 10 seconds. Goals already entered
  when the overlay loads do not replay. Deleting the goal takes the banner down.
- One lower third shows at a time. On the Stream tab, pick a box (**Goal**, **Interview**, **News** or
  **Announcers**), then **Show on stream**. Picking a box does not change the stream; a red dot marks
  the one that is on. The preview always shows the picked box, on the stream or not. **News** is for announcements such as who won the Keg.
- **Goal** always shows the latest goal entered: scorer's photo, scorer with their goal total and
  assisters with their assist totals. Totals are this season's playoffs for a playoff game (regular
  season otherwise), including tonight.
- The series line shows on playoff games only, counted from that season's final playoff games.
- 6 skaters against 5 shows as EN. Strength is set by hand; penalties do not change it.

Not moved over yet: draft, lottery and cast game.
