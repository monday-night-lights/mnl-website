import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  type PutCommandInput,
} from '@aws-sdk/lib-dynamodb';

export const TABLE = process.env.TABLE_NAME ?? 'mnl-website';

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export interface Key {
  PK: string;
  SK: string;
}

/** Drop the table keys before an item goes out in a response. */
export function strip<T extends object>(item: T): Omit<T, 'PK' | 'SK'> {
  const { PK: _pk, SK: _sk, ...rest } = item as T & Key;
  return rest;
}

export async function getItem<T>(key: Key): Promise<(T & Key) | undefined> {
  const r = await client.send(new GetCommand({ TableName: TABLE, Key: key }));
  return r.Item as (T & Key) | undefined;
}

/**
 * Items in a partition: all of them, those whose sort key starts with a prefix,
 * or those after a given sort key (within the prefix, which must then be given).
 */
export async function query<T>(pk: string, opts: { prefix?: string; after?: string } = {}): Promise<Array<T & Key>> {
  const out: Array<T & Key> = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await client.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: opts.after
          ? 'PK = :pk AND SK BETWEEN :after AND :end'
          : opts.prefix
            ? 'PK = :pk AND begins_with(SK, :p)'
            : 'PK = :pk',
        ExpressionAttributeValues: {
          ':pk': pk,
          ...(opts.after
            ? { ':after': opts.after, ':end': `${opts.prefix ?? ''}~` }
            : opts.prefix
              ? { ':p': opts.prefix }
              : {}),
        },
        ExclusiveStartKey: start,
      }),
    );
    // BETWEEN is inclusive; "after" means strictly after.
    out.push(...((r.Items ?? []) as Array<T & Key>).filter((i) => !opts.after || i.SK !== opts.after));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

export async function putItem(item: Key & object, opts: { onlyIfNew?: boolean } = {}): Promise<void> {
  const input: PutCommandInput = { TableName: TABLE, Item: item };
  if (opts.onlyIfNew) input.ConditionExpression = 'attribute_not_exists(PK)';
  await client.send(new PutCommand(input));
}

/** Put and delete many items; DynamoDB batches are 25 at a time and retried on throttling. */
export async function batchWrite(puts: Array<Key & object>, deletes: Key[] = []): Promise<void> {
  const requests = [
    ...puts.map((Item) => ({ PutRequest: { Item } })),
    ...deletes.map((Key) => ({ DeleteRequest: { Key } })),
  ];
  for (let i = 0; i < requests.length; i += 25) {
    let chunk = requests.slice(i, i + 25);
    for (let attempt = 0; chunk.length > 0 && attempt < 6; attempt++) {
      const r = await client.send(new BatchWriteCommand({ RequestItems: { [TABLE]: chunk } }));
      chunk = (r.UnprocessedItems?.[TABLE] as typeof chunk | undefined) ?? [];
      if (chunk.length > 0) await new Promise((res) => setTimeout(res, 50 * 2 ** attempt));
    }
    if (chunk.length > 0) throw new Error('DynamoDB kept throttling the write; try again');
  }
}
