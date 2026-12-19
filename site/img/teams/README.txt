Team logos.
Built-in main logo, one PNG per team named by team id (the fallback everywhere):
whalers.png  tigers.png  nordiques.png  americans.png  north-stars.png  golden-seals.png  scouts.png  mighty-ducks.png  maroons.png

Every other logo and all team colors live in the database and are edited on the site
(account menu > Manage team logos). Logos uploaded there are stored in the site bucket under team-logos/.
The jersey and alternate designs from 2022, 2024 and 2025 in this folder were loaded once with
`npm run load:team-styles` (see src/import/team-styles-seed.ts).
