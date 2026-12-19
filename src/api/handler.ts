import { gzipSync } from 'node:zlib';
import { HttpError, respond, type HttpEvent, type HttpResult } from './http.js';
import { match } from './routes.js';

/** Lambda entry point for the Function URL. CORS is handled by the Function URL itself. */
export async function handler(event: HttpEvent): Promise<HttpResult> {
  const method = event.requestContext.http.method.toUpperCase();
  try {
    const hit = match(method, event.rawPath);
    if (!hit) throw new HttpError(404, 'Not found');
    if (hit === 'METHOD') throw new HttpError(405, 'Method not allowed');
    return compress(event, await hit.handler(event, hit.params));
  } catch (e) {
    if (e instanceof HttpError) return respond(e.status, { error: e.message, code: e.code });
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') {
      return respond(409, { error: 'That already exists', code: 'EXISTS' });
    }
    console.error(e);
    return respond(500, { error: 'Something went wrong' });
  }
}

/** Function URLs do not compress, and a player's history is a lot of JSON; gzip is ~10x smaller on the wire. */
function compress(event: HttpEvent, res: HttpResult): HttpResult {
  const accepts = event.headers['accept-encoding'] ?? event.headers['Accept-Encoding'] ?? '';
  if (!/\bgzip\b/.test(accepts) || res.body.length < 1024) return res;
  return {
    ...res,
    headers: { ...res.headers, 'content-encoding': 'gzip', vary: 'accept-encoding' },
    body: gzipSync(res.body).toString('base64'),
    isBase64Encoded: true,
  } as HttpResult;
}
