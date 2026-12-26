/**
 * Lambda for the payments inbox. SES stores each message in S3; this reads it, works out whether the
 * sender is who it claims to be, and hands it to ingestEmail. Nothing about the message is logged.
 */
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { readEmail } from './read-email.js';
import { ingestEmail } from '../api/payment-email.js';

const s3 = new S3Client({});

interface S3Event {
  Records: Array<{ s3: { bucket: { name: string }; object: { key: string } } }>;
}

export async function handler(event: S3Event): Promise<void> {
  for (const r of event.Records) {
    const object = await s3.send(new GetObjectCommand({ Bucket: r.s3.bucket.name, Key: decodeURIComponent(r.s3.object.key.replace(/\+/g, ' ')) }));
    const result = await ingestEmail(await readEmail(await object.Body!.transformToByteArray()));
    console.log(`payment email: ${result}`);
  }
}
