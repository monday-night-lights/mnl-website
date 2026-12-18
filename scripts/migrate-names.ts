/**
 * One-time move of the league history in the table to First Last names, with the duplicate
 * spellings merged into one player (data/history/names.csv and aliases.csv).
 *
 *   npm run migrate:names             preview: what would be written and deleted
 *   npm run migrate:names -- --apply  do it
 *
 * It rebuilds the old picture from data/history/aliases-before-full-names.csv (what the table was loaded
 * with), compares it with the new one, writes what changed, then deletes only the old history
 * items that no longer exist (the merged-away duplicates). Nothing else is touched.
 *
 * Emails, admin rights, profile details and nicknames already saved on a player are kept; when a merged-away
 * duplicate had them, they move to the player it was merged into (if that one has none).
 * Items the importer does not own (live games, draft notes, trades) are never changed, but any that
 * point at a merged-away player are listed so you can look at them.
 * Options: --table mnl-website-league  --region us-east-2
 */
import { join, resolve } from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, BatchWriteCommand, DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory, PlayerRegistry } from '../src/import/history/index.js';
import { historyItems, type TableItem } from '../src/import/history/items.js';
import type { Player } from '../src/model/types.js';

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string, d: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1]! : d);
const table = opt('table', 'mnl-website-league');
const region = opt('region', 'us-east-2');
const apply = flag('apply');

const dataDir = resolve('data/history');
const currentDir = resolve('test/fixtures/fall-2026');
const newAliasPath = join(dataDir, 'aliases.csv');
// the aliases the table was loaded with, saved before this change
const oldAliasPath = resolve(opt('before', 'data/history/aliases-before-full-names.csv'));

const oldHist = importHistory({ dataDir, aliases: loadAliases(oldAliasPath), currentDir, names: false });
const newAliases = loadAliases(newAliasPath);
const newHist = importHistory({ dataDir, aliases: newAliases, currentDir });
const oldItems = historyItems(oldHist);
const newItems = historyItems(newHist);

const key = (i: { PK: string; SK: string }) => `${i.PK}\u0000${i.SK}`;
const oldByKey = new Map(oldItems.map((i) => [key(i), i]));
const newByKey = new Map(newItems.map((i) => [key(i), i]));
const stale = oldItems.filter((i) => !newByKey.has(key(i)));
const changed = newItems.filter((i) => JSON.stringify(oldByKey.get(key(i))) !== JSON.stringify(i));

// which player each merged-away player became
const reg = new PlayerRegistry(newAliases);
const winnerOf = new Map<string, string>();
for (const p of oldHist.players) {
  const w = reg.id(p.displayName);
  if (w !== p.id) winnerOf.set(p.id, w);
}

console.log(`Old picture: ${oldItems.length} items, ${oldHist.players.length} players. New picture: ${newItems.length} items, ${newHist.players.length} players.`);
console.log(`To write: ${changed.length}. To delete (merged-away duplicates): ${stale.length}. Players merged away: ${winnerOf.size}.`);
for (const [l, w] of [...winnerOf].sort()) console.log(`  ${l} -> ${w}`);

const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getMany(keys: Array<{ PK: string; SK: string }>): Promise<Map<string, Record<string, unknown>>> {
  const found = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < keys.length; i += 100) {
    let batch = keys.slice(i, i + 100);
    for (let attempt = 0; batch.length && attempt < 6; attempt++) {
      const r = await db.send(new BatchGetCommand({ RequestItems: { [table]: { Keys: batch } } }));
      for (const it of r.Responses?.[table] ?? []) found.set(key(it as { PK: string; SK: string }), it);
      batch = (r.UnprocessedKeys?.[table]?.Keys as typeof batch | undefined) ?? [];
      if (batch.length) await sleep(100 * 2 ** attempt);
    }
    if (batch.length) throw new Error('DynamoDB kept throttling the read; run it again');
  }
  return found;
}

// live details on players (email, admin, profile) must survive
const playerKeys = (id: string) => [
  { PK: `PLAYER#${id}`, SK: 'META' },
  { PK: 'LEAGUE', SK: `PLAYER#${id}` },
];
const touched = new Set<string>([...changed.filter((i) => i.SK === 'META' && i.PK.startsWith('PLAYER#')).map((i) => (i as unknown as Player).id), ...winnerOf.keys(), ...winnerOf.values()]);
const live = await getMany([...touched].flatMap(playerKeys));
const LIVE_FIELDS = ['email', 'isAdmin', 'profile', 'nickname', 'akas'] as const;
const carry = new Map<string, Record<string, unknown>>(); // winner id -> live fields to keep
for (const id of touched) {
  const it = live.get(key(playerKeys(id)[0]!));
  if (!it) continue;
  const f: Record<string, unknown> = {};
  for (const k of LIVE_FIELDS) if (it[k] !== undefined) f[k] = it[k];
  if (!Object.keys(f).length) continue;
  const target = winnerOf.get(id) ?? id;
  const cur = carry.get(target) ?? {};
  for (const [k, v] of Object.entries(f)) {
    if (k === 'akas') cur[k] = [...new Set([...((cur[k] as string[] | undefined) ?? []), ...(v as string[])])];
    else if (cur[k] === undefined) cur[k] = v;
    else if (winnerOf.has(id)) console.log(`  NOTE ${id} (merged into ${target}) also had ${k}; kept the one on ${target}`);
  }
  carry.set(target, cur);
  if (winnerOf.has(id)) console.log(`  carrying ${Object.keys(f).join(', ')} from ${id} to ${target}`);
}
const toWrite = changed.map((i) => {
  const id = (i as unknown as Player).id;
  if (!(i.SK.startsWith('PLAYER#') || (i.PK.startsWith('PLAYER#') && i.SK === 'META'))) return i;
  const kept = carry.get(id) ?? {};
  const akas = [...new Set([...(((i as unknown as Player).akas) ?? []), ...((kept.akas as string[] | undefined) ?? [])])];
  // nicknames people added or chose on the site win over the import's
  return { ...i, ...kept, ...(akas.length ? { akas } : {}) };
});

// anything else in the table that points at a merged-away player
const strayKinds = new Map<string, number>();
let ek: Record<string, unknown> | undefined;
do {
  const r = await db.send(new ScanCommand({ TableName: table, ProjectionExpression: 'PK, SK', ExclusiveStartKey: ek }));
  for (const it of r.Items ?? []) {
    if (newByKey.has(key(it as { PK: string; SK: string })) || oldByKey.has(key(it as { PK: string; SK: string }))) continue;
    const text = `${it.PK}|${it.SK}`;
    for (const l of winnerOf.keys()) if (new RegExp(`#${l}(#|\\||$)`).test(text)) strayKinds.set(`${String(it.PK).split('#')[0]}/${String(it.SK).split('#')[0]}`, (strayKinds.get(`${String(it.PK).split('#')[0]}/${String(it.SK).split('#')[0]}`) ?? 0) + 1);
  }
  ek = r.LastEvaluatedKey;
} while (ek);
if (strayKinds.size) {
  console.log('\nItems that are not from the history import but point at a merged-away player (left alone):');
  for (const [k, n] of strayKinds) console.log(`  ${k}  ${n}`);
} else console.log('\nNo other items point at a merged-away player.');

if (!apply) {
  console.log('\nPreview only. Nothing was written. Add --apply to do it (write first, then delete).');
  process.exit(0);
}

async function batch(reqs: Array<Record<string, unknown>>, what: string) {
  for (let i = 0; i < reqs.length; i += 25) {
    let chunk = reqs.slice(i, i + 25);
    for (let attempt = 0; chunk.length && attempt < 8; attempt++) {
      const r = await db.send(new BatchWriteCommand({ RequestItems: { [table]: chunk as never } }));
      chunk = (r.UnprocessedItems?.[table] as typeof chunk | undefined) ?? [];
      if (chunk.length) await sleep(100 * 2 ** attempt);
    }
    if (chunk.length) throw new Error(`DynamoDB kept throttling the ${what}; run it again, it is safe to repeat`);
    if ((i / 25) % 40 === 0) process.stdout.write(`  ${what} ${Math.min(i + 25, reqs.length)} / ${reqs.length}\r`);
  }
  process.stdout.write('\n');
}
await batch(toWrite.map((Item) => ({ PutRequest: { Item } })), 'writing');
await batch(stale.map(({ PK, SK }) => ({ DeleteRequest: { Key: { PK, SK } } })), 'deleting');
console.log('Done. Safe to run again: a second run finds nothing left to do.');
