/**
 * Bring one season's games and stat lines in the table up to date with the
 * fixtures, without touching anything else (rosters, photos, emails, logos).
 *
 *   npm run refresh:season-games                      dry run: lists what would change
 *   npm run refresh:season-games -- --apply           write the changes
 *
 * Options: --season 2026-fall  --table mnl-website-league  --region us-east-2
 *          --data data/history  --current test/fixtures/fall-2026  --aliases data/history/aliases.csv
 *
 * It only looks at the season's games (schedule copy + game record), their stat
 * lines (game and player copies) and the season totals. An item is written only
 * when it differs from what is stored, and a stat line or total that is no
 * longer in the fixtures (a sub name that was corrected, for example) is deleted.
 * Nothing outside those item kinds is read for deletion or written.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, BatchWriteCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { loadAliases } from '../src/import/history/aliases.js';
import { importHistory } from '../src/import/history/index.js';
import { historyItems, type TableItem } from '../src/import/history/items.js';
import { keys } from '../src/model/keys.js';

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
const seasonId = opts.get('season') ?? '2026-fall';
const dataDir = resolve(opts.get('data') ?? 'data/history');
const aliasPath = resolve(opts.get('aliases') ?? `${dataDir}/aliases.csv`);
const currentDir = resolve(opts.get('current') ?? 'test/fixtures/fall-2026');
const table = opts.get('table') ?? 'mnl-website-league';
const region = opts.get('region') ?? 'us-east-2';
const apply = flags.has('apply');

const history = importHistory({
  dataDir,
  aliases: existsSync(aliasPath) ? loadAliases(aliasPath) : {},
  currentDir,
});
const season = history.seasons.find((s) => s.season.id === seasonId);
if (!season) throw new Error(`No season ${seasonId} in the import`);

const id = (i: { PK: string; SK: string }) => `${i.PK}\u0000${i.SK}`;
const gameIds = new Set(season.games.map((g) => g.id));
const mine = (i: TableItem): boolean => {
  const { PK, SK } = i;
  if (PK === `SEASON#${seasonId}`) return SK.startsWith('GAME#') || SK.startsWith('TOTAL#');
  if (PK.startsWith('GAME#')) return gameIds.has(PK.slice(5)) && (SK === 'META' || SK.startsWith('LINE#'));
  if (PK.startsWith('PLAYER#')) return (SK.startsWith('LINE#') && gameIds.has(String(i.gameId))) || SK.startsWith(`TOTAL#${seasonId}#`);
  return false;
};
const wanted = historyItems({ ...history, seasons: [season] }).filter(mine);
const wantedIds = new Set(wanted.map(id));

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getAll(list: Array<{ PK: string; SK: string }>): Promise<Map<string, TableItem>> {
  const found = new Map<string, TableItem>();
  for (let i = 0; i < list.length; i += 100) {
    let batch = list.slice(i, i + 100).map(({ PK, SK }) => ({ PK, SK }));
    for (let attempt = 0; batch.length && attempt < 6; attempt++) {
      const r = await client.send(new BatchGetCommand({ RequestItems: { [table]: { Keys: batch } } }));
      for (const it of (r.Responses?.[table] ?? []) as TableItem[]) found.set(id(it), it);
      batch = (r.UnprocessedKeys?.[table]?.Keys as typeof batch | undefined) ?? [];
      if (batch.length) await sleep(100 * 2 ** attempt);
    }
    if (batch.length) throw new Error('DynamoDB kept throttling the read; try again');
  }
  return found;
}

async function query(pk: string, prefix: string): Promise<TableItem[]> {
  const out: TableItem[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await client.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'PK = :p AND begins_with(SK, :s)',
        ExpressionAttributeValues: { ':p': pk, ':s': prefix },
        ExclusiveStartKey: start,
      }),
    );
    out.push(...((r.Items ?? []) as TableItem[]));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

// What is stored now, for the items we would write.
const stored = await getAll(wanted);
const same = (a: TableItem, b: TableItem) => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
const toWrite = wanted.filter((w) => {
  const s = stored.get(id(w));
  return !s || !same(s, w);
});

// Stored stat lines and totals the fixtures no longer have, plus their player copies.
const stale: Array<{ PK: string; SK: string }> = [];
const candidates: TableItem[] = [];
for (const g of gameIds) candidates.push(...(await query(`GAME#${g}`, 'LINE#')));
candidates.push(...(await query(`SEASON#${seasonId}`, 'TOTAL#')));
for (const c of candidates) {
  if (wantedIds.has(id(c))) continue;
  stale.push({ PK: c.PK, SK: c.SK });
  if (c.SK.startsWith('LINE#')) {
    stale.push(keys.playerStatLine(String(c.playerId), String(c.date), String(c.gameId), String(c.teamId)));
  } else {
    stale.push(
      keys.playerSeasonTotal(String(c.playerId), String(c.seasonId), String(c.teamId), Boolean(c.isSub), c.gameType as 'REGULAR' | 'PLAYOFF'),
    );
  }
}

const kind = (i: { PK: string; SK: string }) => `${i.PK.split('#')[0]}/${i.SK.split('#')[0]}`;
const tally = (list: Array<{ PK: string; SK: string }>) => {
  const m = new Map<string, number>();
  for (const i of list) m.set(kind(i), (m.get(kind(i)) ?? 0) + 1);
  return [...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
};
console.log(`${seasonId}: ${wanted.length} items in the fixtures, ${stored.size} of them already stored.`);
console.log(`To write (new or different): ${toWrite.length}  (${tally(toWrite)})`);
console.log(`To delete (no longer in the fixtures): ${stale.length}  (${tally(stale)})`);
console.log('\nGames that change:');
for (const w of toWrite) {
  if (w.PK.startsWith('GAME#') && w.SK === 'META') {
    const s = stored.get(id(w));
    console.log(`  ${w.PK.slice(5)}: ${s ? `${s.status} ${s.awayScore}-${s.homeScore}` : 'new'} -> ${w.status} ${w.awayScore}-${w.homeScore}`);
  }
}
console.log('Lines deleted:');
for (const s of stale) if (s.PK.startsWith('GAME#')) console.log(`  ${s.PK.slice(5)} ${s.SK}`);

if (!apply) {
  console.log('\nDry run only. Nothing was written. Add --apply to make these changes.');
} else {
  const ops = [
    ...toWrite.map((Item) => ({ PutRequest: { Item } })),
    ...stale.map((Key) => ({ DeleteRequest: { Key } })),
  ];
  for (let i = 0; i < ops.length; i += 25) {
    let chunk = ops.slice(i, i + 25);
    for (let attempt = 0; chunk.length && attempt < 8; attempt++) {
      const r = await client.send(new BatchWriteCommand({ RequestItems: { [table]: chunk } }));
      chunk = (r.UnprocessedItems?.[table] as typeof chunk | undefined) ?? [];
      if (chunk.length) await sleep(100 * 2 ** attempt);
    }
    if (chunk.length) throw new Error('DynamoDB kept throttling; run it again, it picks up where it stopped');
  }
  console.log(`\nDone. Wrote ${toWrite.length}, deleted ${stale.length}.`);
}
