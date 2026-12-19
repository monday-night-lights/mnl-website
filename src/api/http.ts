export interface HttpEvent {
  rawPath: string;
  rawQueryString?: string;
  queryStringParameters?: Record<string, string>;
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string } };
}

export interface HttpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded?: boolean;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export function respond(status: number, body: unknown, cacheSeconds = 0): HttpResult {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'cache-control': cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : 'no-store',
    },
    body: JSON.stringify(body),
  };
}

export function parseBody<T = Record<string, unknown>>(event: HttpEvent): T {
  if (!event.body) throw new HttpError(400, 'A JSON body is required');
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, 'Body is not valid JSON');
  }
}
