/**
 * Create a sign-in for every player that has an email on file. Nobody can sign up on their own.
 *
 *   npm run create:logins                 list who would get a login (touches nothing)
 *   npm run create:logins -- --apply      create the missing logins
 *
 * Options: --table mnl-website-league  --pool us-east-2_UeXSE7cT0  --region us-east-2
 * Safe to repeat: existing logins are left alone. No email is sent; people just sign in with a code.
 */
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ensureLogin } from '../src/api/logins.js';
import { keys, prefixes } from '../src/model/keys.js';

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string, d: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1]! : d);
const table = opt('table', 'mnl-website-league');
const pool = opt('pool', 'us-east-2_UeXSE7cT0');
const region = opt('region', 'us-east-2');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
const emails: { name: string; email: string }[] = [];
let key: Record<string, unknown> | undefined;
do {
  const r = await db.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: { ':pk': keys.playerDirectory('x').PK, ':sk': prefixes.players },
      ExclusiveStartKey: key,
    }),
  );
  for (const p of r.Items ?? []) if (p.email) emails.push({ name: String(p.displayName), email: String(p.email).toLowerCase() });
  key = r.LastEvaluatedKey;
} while (key);

console.log(`${emails.length} players have an email on file.`);
if (!flag('apply')) {
  for (const e of emails) console.log(`  ${e.name}  <${e.email}>`);
  console.log('\nDry run. Add --apply to create the logins.');
} else {
  const client = new CognitoIdentityProviderClient({ region });
  const tally: Record<string, number> = {};
  for (const e of emails) {
    const r = await ensureLogin(e.email, { poolId: pool, client });
    tally[r] = (tally[r] ?? 0) + 1;
    console.log(`  ${r.padEnd(8)} ${e.name}`);
  }
  console.log('\nDone:', JSON.stringify(tally));
}
