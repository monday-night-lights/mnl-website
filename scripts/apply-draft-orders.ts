/**
 * Fill in each older season's draft order (and mark auction seasons) on records that are already loaded.
 * load:history never changes an existing record, so this patches only the `order` of each season's teams
 * (when it is not set yet) and the `auction` flag of a season. GMs and everything else are left alone.
 *
 *   npm run apply:draft-orders              dry run: lists what would change, never touches AWS
 *   npm run apply:draft-orders -- --apply   write it
 *
 * Options: --table mnl-website-league  --region us-east-2  --data data/history
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory } from '../src/import/history/index.js';
import { keys } from '../src/model/keys.js';

const args = process.argv.slice(2);
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1]! : dflt;
};
const apply = args.includes('--apply');
const table = opt('table', 'mnl-website-league');
const region = opt('region', 'us-east-2');
const dataDir = resolve(opt('data', 'data/history'));
const aliasPath = resolve(dataDir, 'aliases.csv');

const history = importHistory({
  dataDir,
  aliases: existsSync(aliasPath) ? loadAliases(aliasPath) : {},
  currentDir: resolve('test/fixtures/fall-2026'),
});
const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

let changed = 0;
let skipped = 0;
for (const s of history.seasons) {
  for (const [teamId, order] of Object.entries(s.draftPosition ?? {})) {
    const key = keys.seasonTeam(s.season.id, teamId);
    const cur = (await client.send(new GetCommand({ TableName: table, Key: key }))).Item;
    if (!cur) continue;
    if (cur.order != null) {
      skipped++;
      continue;
    }
    console.log(`${s.season.id}  ${teamId}  draft order ${order}`);
    changed++;
    if (apply) {
      await client.send(
        new UpdateCommand({ TableName: table, Key: key, UpdateExpression: 'SET #o = :o', ConditionExpression: 'attribute_not_exists(#o)', ExpressionAttributeNames: { '#o': 'order' }, ExpressionAttributeValues: { ':o': order } }),
      );
    }
  }
  if (s.season.auction) {
    console.log(`${s.season.id}  marked as an auction season`);
    changed++;
    if (apply) {
      for (const key of [keys.season(s.season.id), keys.seasonList(s.season.id)]) {
        await client.send(new UpdateCommand({ TableName: table, Key: key, UpdateExpression: 'SET auction = :a', ExpressionAttributeValues: { ':a': true } }));
      }
    }
  }
}
console.log(`${apply ? 'Updated' : 'Would update'} ${changed} records; ${skipped} already had an order.`);
if (!apply) console.log('Dry run. Add --apply to write.');
