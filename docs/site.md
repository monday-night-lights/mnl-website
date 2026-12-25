# The public stats site

Plain HTML, CSS and JavaScript in `site/` (no build step). It reads the public
API and draws standings, leaders, schedule and results, team pages and player
pages. Fall and Spring are shown apart, sub stats are shown apart from rostered
stats, and only Fall counts toward the "Fall career (all-time)" line.

Try it on your own computer with the league history loaded from the repo,
nothing sent to AWS:

```bash
npm ci
npm run dev:site      # then open http://localhost:5173
```

## Hosting and cost

`infra/site.tf` makes a private S3 bucket and a CloudFront distribution in front
of it. Pushing to `main` publishes `site/` and clears the CloudFront cache.

| Piece | Cost |
| --- | --- |
| S3 bucket | A few MB: effectively $0 |
| CloudFront | Always-free tier is 1 TB and 10M requests a month; a league site stays at $0 |
| Certificate (ACM) | Free |
| Route 53 | Not used; DNS stays where mnlhl.com is today |

## Putting it on beta.mnlhl.com

1. Deploy once without a domain. The site is live on the `site_cloudfront_domain`
   address (`xxxx.cloudfront.net`).
2. In the AWS console, region **us-east-1**, request a public certificate in
   Certificate Manager for `beta.mnlhl.com` with DNS validation. Add the CNAME
   record it shows to mnlhl.com's DNS. When it shows Issued, copy its ARN.
3. Set repository variables `SITE_DOMAIN` = `beta.mnlhl.com` and
   `SITE_CERTIFICATE_ARN` = the ARN, then re-run the deploy.
4. Add a DNS CNAME `beta` pointing to the `site_cloudfront_domain` value.

`mnlhl.com` itself is not touched.

## Caching and versions

- Every deploy copies `site/` and tags each local file reference with the commit (`app.js?v=<commit>`, imports too) using `scripts/stamp-site.ts`, so a new deploy can never be mixed with files a browser kept. `/version.txt` shows which commit is live.
- Site files are uploaded with `Cache-Control: no-cache`, and CloudFront is cleared on each deploy.
- When you save a change on a device, the site adds a tag to its data reads (`mnl.dv` in local storage), so pages show the change right away instead of a copy the browser kept for up to a minute. Reads of the player list and team logos always check for a newer copy.

## Security headers and the API cap

- CloudFront adds HSTS, nosniff, frame, referrer and Content-Security-Policy headers to every page (`aws_cloudfront_response_headers_policy.site` in `infra/site.tf`). `connect-src` only allows this site, the API's Lambda URL and the Cognito sign-in domain. `script-src` still allows `'unsafe-inline'` because a few `onerror=` image handlers are written inline; moving them into script files would let that be tightened.
- `API_MAX_CONCURRENCY` (repository variable, optional) caps how many copies of the API run at once. Unset means 25. Use -1 for no cap. Before setting it, check the account's Lambda limit in Git Bash: `aws lambda get-account-settings --region us-east-2 --query AccountLimit.UnreservedConcurrentExecutions`. The cap must leave at least 10 unreserved, so a new account on the default of 10 cannot use it. A value like 20 is plenty for this league.
- `bootstrap/` can create a monthly AWS budget alert: `tofu apply -var budget_email=you@example.com` (needs the IAM user to be allowed `budgets:*`).

## Finals night stream

On the day of a Finals game (a playoff game in a week named "Finals"), the home page hero shows the
preshow and puck drop times beside the headline. 30 minutes before puck drop the Twitch player takes
their place (`site/live.js`; below the headline on a phone). Times are Eastern. A game with no time
set shows the player all day. The player starts muted, and phones may need a tap to play.

Once the game is Live in the scorekeeper (its first lineup entry or play), and the preshow time has
come, the headline becomes a **Live now** board with the score and the player is lit up in red. An
open page picks all of this up by itself. After the game is finished the board reads **Final**.
