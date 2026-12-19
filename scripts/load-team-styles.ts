/**
 * Load the team logos and colors that used to live in site/teams.js into the table.
 *
 *   npm run load:team-styles                  dry run: shows what would be written
 *   npm run load:team-styles -- --apply       write the ones that are missing
 *   npm run load:team-styles -- --apply --overwrite   also replace ones that already exist
 *
 * Options: --table mnl-website-league  --region us-east-2
 * Safe to repeat: without --overwrite nothing already in the table is changed, so edits made on the site stay.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { teamStyleSeed } from '../src/import/team-styles-seed.js';

const args = process.argv.slice(2);
const opt = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1]! : d);
const table = opt('table', 'mnl-website-league');
const region = opt('region', 'us-east-2');
const apply = args.includes('--apply');
const overwrite = args.includes('--overwrite');

const items = teamStyleSeed();
console.log(`${items.length} logo and color entries for table ${table} (${region})`);
if (!apply) {
  for (const i of items) console.log(`  ${i.teamId.padEnd(13)} ${i.kind.padEnd(9)} ${(i.from ?? 'all time').padEnd(12)} ${i.logo ?? `${i.primary} ${i.alternate}`}`);
  console.log('\nDry run only. Nothing was written. Add --apply to write the missing entries.');
} else {
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
  let wrote = 0;
  for (const Item of items) {
    try {
      await client.send(new PutCommand({ TableName: table, Item, ...(overwrite ? {} : { ConditionExpression: 'attribute_not_exists(PK)' }) }));
      wrote++;
    } catch (e) {
      if ((e as Error).name !== 'ConditionalCheckFailedException') throw e;
    }
  }
  console.log(`Wrote ${wrote}, left ${items.length - wrote} that were already there.`);
}
