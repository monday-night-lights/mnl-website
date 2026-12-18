/**
 * Link login emails to players from a CSV, and create their logins.
 *
 *   npm run link:emails -- private/emails.csv            preview: shows what would change, touches nothing
 *   npm run link:emails -- private/emails.csv --apply    write the emails and create the logins
 *
 * CSV columns: playerId,email   (a header row is fine, blank lines and lines starting with # are skipped)
 * Keep the file out of git: anything under private/ is ignored. Emails are never shown on the public site.
 * Options: --table mnl-website-league  --pool us-east-2_UeXSE7cT0  --region us-east-2
 * Safe to repeat. A player who already has a different email is reported and left alone unless you add --replace.
 */
import { readFileSync } from 'node:fs';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ensureLogin } from '../src/api/logins.js';
import { keys } from '../src/model/keys.js';

const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--') && a.endsWith('.csv'));
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string, d: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1]! : d);
if (!file) {
  console.error('Usage: npm run link:emails -- private/emails.csv [--apply]');
  process.exit(1);
}
const table = opt('table', 'mnl-website-league');
const pool = opt('pool', 'us-east-2_UeXSE7cT0');
const region = opt('region', 'us-east-2');

const rows = readFileSync(file, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split(',').map((c) => c.trim()))
  .filter(([id, email]) => id && email && id.toLowerCase() !== 'playerid')
  .map(([id, email]) => ({ id: id!, email: email!.toLowerCase() }));

const dup = rows.filter((r, i) => rows.findIndex((x) => x.email === r.email && x.id !== r.id) >= 0 && i >= 0);
if (dup.length) {
  console.error('The same email is listed for two different players:', dup.map((d) => `${d.id} ${d.email}`).join(', '));
  process.exit(1);
}

const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
const cognito = new CognitoIdentityProviderClient({ region });
const tally: Record<string, number> = {};
const bump = (k: string) => void (tally[k] = (tally[k] ?? 0) + 1);

for (const { id, email } of rows) {
  const cur = (await db.send(new GetCommand({ TableName: table, Key: keys.player(id) }))).Item;
  if (!cur) {
    console.log(`  NO PLAYER  ${id}`);
    bump('no player');
    continue;
  }
  const had = typeof cur.email === 'string' ? cur.email.toLowerCase() : '';
  if (had && had !== email && !flag('replace')) {
    console.log(`  KEPT       ${cur.displayName}: already has a different email (use --replace to change it)`);
    bump('kept');
    continue;
  }
  const change = had === email ? 'same' : had ? 'replace' : 'link';
  if (!flag('apply')) {
    console.log(`  ${change === 'same' ? 'already ' : 'would link'} ${String(cur.displayName).padEnd(18)} ${id}`);
    bump(change);
    continue;
  }
  if (change !== 'same') {
    for (const Key of [keys.player(id), keys.playerDirectory(id)]) {
      await db.send(new UpdateCommand({ TableName: table, Key, UpdateExpression: 'SET email = :e', ExpressionAttributeValues: { ':e': email } }));
    }
  }
  const login = await ensureLogin(email, { poolId: pool, client: cognito });
  console.log(`  ${change.padEnd(8)} login ${login.padEnd(7)} ${cur.displayName}`);
  bump(change);
  bump(`login ${login}`);
}
console.log(`\n${rows.length} rows.`, JSON.stringify(tally));
if (!flag('apply')) console.log('Preview only. Add --apply to write.');
