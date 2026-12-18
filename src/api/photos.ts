/** Player photos live in the site bucket at players/<playerId>.jpg and are served by CloudFront with the site. */
import { HttpError } from './http.js';

export const MAX_PHOTO_BYTES = 400_000;

/** Accept base64 (or a data URL) of a JPEG and return its bytes. */
export function decodeJpeg(image: unknown): Buffer {
  if (typeof image !== 'string' || !image) throw new HttpError(400, 'Send the photo as base64 in "image"');
  const b64 = image.replace(/^data:image\/jpeg;base64,/, '');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw new HttpError(400, 'The photo must be a JPEG');
  if (buf.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'That photo is too big. Try a smaller one.');
  return buf;
}

/** For the local preview and tests: keep photos in memory instead of S3. */
let mem: Map<string, Buffer> | undefined;
export const useMemoryPhotos = (m: Map<string, Buffer>) => void (mem = m);

async function s3() {
  const bucket = process.env.SITE_BUCKET;
  if (!bucket) throw new HttpError(503, 'Photo upload is not set up on this copy of the site');
  const sdk = await import('@aws-sdk/client-s3');
  return { sdk, bucket, client: new sdk.S3Client({}) };
}

export async function savePhoto(playerId: string, bytes: Buffer): Promise<void> {
  if (mem) return void mem.set(playerId, bytes);
  const { sdk, bucket, client } = await s3();
  await client.send(
    new sdk.PutObjectCommand({ Bucket: bucket, Key: `players/${playerId}.jpg`, Body: bytes, ContentType: 'image/jpeg', CacheControl: 'public, max-age=300' }),
  );
}

export async function removePhoto(playerId: string): Promise<void> {
  if (mem) return void mem.delete(playerId);
  const { sdk, bucket, client } = await s3();
  await client.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: `players/${playerId}.jpg` }));
}

// ---------------------------------------------------------------------------
// Team logos: team-logos/<styleId>-<version>.png in the site bucket. Each upload gets a new name, so the
// CDN never serves a stale one and the old file is simply deleted.
// ---------------------------------------------------------------------------

export const MAX_LOGO_BYTES = 600_000;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

/** Accept base64 (or a data URL) of a PNG and return its bytes. */
export function decodePng(image: unknown): Buffer {
  if (typeof image !== 'string' || !image) throw new HttpError(400, 'Send the logo as base64 in "image"');
  const buf = Buffer.from(image.replace(/^data:image\/png;base64,/, ''), 'base64');
  if (buf.length < 60 || PNG_MAGIC.some((b, i) => buf[i] !== b)) throw new HttpError(400, 'The logo must be a PNG');
  if (buf.length > MAX_LOGO_BYTES) throw new HttpError(413, 'That logo is too big. Try a smaller one.');
  return buf;
}

export const isUploadedLogo = (path: unknown): path is string => typeof path === 'string' && /^team-logos\/[\w.-]+\.png$/.test(path);

export async function saveTeamLogo(path: string, bytes: Buffer): Promise<void> {
  if (mem) return void mem.set(path, bytes);
  const { sdk, bucket, client } = await s3();
  await client.send(new sdk.PutObjectCommand({ Bucket: bucket, Key: path, Body: bytes, ContentType: 'image/png', CacheControl: 'public, max-age=31536000, immutable' }));
}

export async function removeTeamLogo(path: string): Promise<void> {
  if (!isUploadedLogo(path)) return;
  if (mem) return void mem.delete(path);
  const { sdk, bucket, client } = await s3();
  await client.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: path }));
}
