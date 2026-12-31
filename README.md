# mnl-website
The most recent iteration of the MNL Website

## Layout

- `src/model` - league data model and DynamoDB keys ([docs/data-model.md](docs/data-model.md))
- `src/engine` - stats and standings engine
- `src/import` - season sheet import
- `test` - engine tests, including a full check against the Fall 2026 sheet
- `src/api` - Lambda API ([docs/backend.md](docs/backend.md))
- `src/slack` - morning Slack posts ([docs/slack.md](docs/slack.md))
- `infra` - OpenTofu for the table, API and sign-in
- `bootstrap` - one-time AWS setup for GitHub Actions deploys

## Development

```bash
npm install
npm test
npm run typecheck
```
