/**
 * Load the imported league history into the DynamoDB table.
 *
 *   npm run load:history                    dry run: counts only, never touches AWS
 *   npm run load:history -- --check         dry run that also reads the table to see what is already there
 *   npm run load:history -- --apply         write what is missing
 *   npm run load:history -- --apply --overwrite   also replace items that already exist
 *
 * Options: --table mnl-website-league  --region us-east-2  --data data/history
 *          --current test/fixtures/fall-2026  --aliases data/history/aliases.csv
 *
 * Safe to repeat. Without --overwrite an existing item is never changed, so
 * anything entered by hand since (an email on a player, a live game) stays.
 * Nothing is ever deleted.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, BatchWriteCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory } from '../src/import/history/index.js';
import { draftTradeItems, historyItems, type TableItem } from '../src/import/history/items.js';
import { readFileSync } from 'node:fs';

const flags = new Set<string>();
const opts = new Map<string, string>();
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i]!;
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next !== undefined && !next.startsWith('--')) {
    opts.set(a.slice(2), next);
    i++;
  } else flags.add(a.slice(2));
}

const dataDir = resolve(opts.get('data') ?? 'data/history');
const aliasPath = resolve(opts.get('aliases') ?? `${dataDir}/aliases.csv`);
const currentDir = resolve(opts.get('current') ?? 'test/fixtures/fall-2026');
const table = opts.get('table') ?? 'mnl-website-league';
const region = opts.get('region') ?? 'us-east-2';
const apply = flags.has('apply');
const overwrite = flags.has('overwrite');
const check = flags.has('check') || apply;

const history = importHistory({
  dataDir,
  aliases: existsSync(aliasPath) ? loadAliases(aliasPath) : {},
  currentDir,
});
const items = historyItems(history);
const tradesPath = resolve(dataDir, 'draft-trades.json');
if (existsSync(tradesPath)) items.push(...draftTradeItems(JSON.parse(readFileSync(tradesPath, 'utf8'))));

const kind = (i: TableItem): string => {
  const sk = i.SK.split('#')[0]!;
  return `${i.PK.split('#')[0]}/${sk === 'META' ? 'META' : sk}`;
};
const count = (list: TableItem[]) => {
  const m = new Map<string, number>();
  for (const i of list) m.set(kind(i), (m.get(kind(i)) ?? 0) + 1);
  return [...m].sort(([a], [b]) => (a < b ? -1 : 1));
};

console.log(`${history.seasons.length} seasons, ${history.players.length} people, ${items.length} items for table ${table} (${region})`);
for (const [k, n] of count(items)) console.log(`  ${k.padEnd(16)} ${String(n).padStart(6)}`);

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function existing(list: TableItem[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < list.length; i += 100) {
    let keys: Array<{ PK: string; SK: string }> = list.slice(i, i + 100).map(({ PK, SK }) => ({ PK, SK }));
    for (let attempt = 0; keys.length && attempt < 6; attempt++) {
      const r = await client.send(
        new BatchGetCommand({ RequestItems: { [table]: { Keys: keys, ProjectionExpression: 'PK, SK' } } }),
      );
      for (const it of r.Responses?.[table] ?? []) found.add(`${it.PK}\u0000${it.SK}`);
      keys = (r.UnprocessedKeys?.[table]?.Keys as typeof keys | undefined) ?? [];
      if (keys.length) await sleep(100 * 2 ** attempt);
    }
    if (keys.length) throw new Error('DynamoDB kept throttling the read; try again');
  }
  return found;
}

async function write(list: TableItem[]): Promise<void> {
  for (let i = 0; i < list.length; i += 25) {
    let chunk = list.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
    for (let attempt = 0; chunk.length && attempt < 8; attempt++) {
      const r = await client.send(new BatchWriteCommand({ RequestItems: { [table]: chunk } }));
      chunk = (r.UnprocessedItems?.[table] as typeof chunk | undefined) ?? [];
      if (chunk.length) await sleep(100 * 2 ** attempt);
    }
    if (chunk.length) throw new Error('DynamoDB kept throttling the write; run it again, it picks up where it stopped');
    if ((i / 25) % 40 === 0) process.stdout.write(`  wrote ${Math.min(i + 25, list.length)} / ${list.length}\r`);
  }
  process.stdout.write('\n');
}

if (!check) {
  console.log('\nDry run only. Nothing was read from or written to AWS.');
  console.log('Add --check to compare with the table, or --apply to load.');
} else {
  const have = await existing(items);
  const fresh = items.filter((i) => !have.has(`${i.PK}\u0000${i.SK}`));
  console.log(`\nIn the table already: ${have.size}. Missing: ${fresh.length}.`);
  if (have.size) for (const [k, n] of count(items.filter((i) => have.has(`${i.PK}\u0000${i.SK}`)))) console.log(`  already there  ${k.padEnd(16)} ${n}`);
  if (!apply) console.log('\nDry run only. Nothing was written. Add --apply to write the missing items.');
  else {
    const todo = overwrite ? items : fresh;
    console.log(`\nWriting ${todo.length} items${overwrite ? ' (overwriting existing ones)' : ' (existing ones are left alone)'}...`);
    await write(todo);
    console.log('Done. Nothing was deleted.');
  }
}
