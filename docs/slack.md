# Slack posts

One function (`src/slack/post.ts`, `infra/slack.tf`) runs every day at 8:00 AM Eastern and posts to the channel behind a Slack incoming webhook:

- **Elo ratings** the morning after a regular-season game night: the winners and the season's chart as a picture, with each team's rating at the end of its line. The picture is drawn by the API (`GET /seasons/:id/elo.png`), and the ratings are listed as text if it cannot be.
- **Today's games** on any day that has some, including playoff games whose teams are not set yet.

It reads the site's own data. Unpublished seasons are never posted. A game night only counts for the ratings once its games are Final, so a game finalized after 8:00 the next morning is not announced (it still counts in later ratings). A failed run is not retried, to avoid posting twice; see the function's log.

## Turning it on

1. Apply the one-time AWS setup again from your computer (it adds permission for the schedule):

   ```bash
   cd bootstrap && tofu plan   # use the same variables as the first run
   tofu apply
   ```

2. Add the repository secret `SLACK_WEBHOOK_URL` (Settings, Secrets and variables, Actions). Use a test channel's webhook first.
3. Run the `deploy` workflow from the Actions tab.

To see the messages for any morning without posting them:

```bash
aws lambda invoke --region us-east-2 --function-name mnl-website-slack \
  --cli-binary-format raw-in-base64-out --payload '{"date":"2026-12-15","dryRun":true}' out.json && cat out.json
```

Leave `dryRun` out to post them to the webhook's channel.

## Replacing the old schedule bot

The old function (`mnl-schedule-post-games-to-slack`) reads the Google Sheet and keeps running until you turn it off. Once the new posts look right in the test channel, change the secret to the real channel's webhook, deploy, and disable the old schedule `Monday-Morning-8am-Trigger` in EventBridge Scheduler so games are not announced twice. To turn the new posts off, delete the secret and deploy.
