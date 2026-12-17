import { describe, expect, it } from 'vitest';
import { ensureLogin } from '../src/api/logins.js';

const fake = (fn: (input: Record<string, unknown>) => Promise<unknown>) => ({ send: (c: { input: Record<string, unknown> }) => fn(c.input) }) as never;

describe('ensureLogin', () => {
  it('creates a verified user without sending any email', async () => {
    let seen: Record<string, unknown> = {};
    const r = await ensureLogin('a@example.com', { poolId: 'pool', client: fake(async (i) => void (seen = i)) });
    expect(r).toBe('created');
    expect(seen.MessageAction).toBe('SUPPRESS');
    expect(seen.Username).toBe('a@example.com');
    expect(JSON.stringify(seen.UserAttributes)).toContain('"email_verified"');
  });
  it('is fine when the login already exists', async () => {
    const r = await ensureLogin('a@example.com', { poolId: 'pool', client: fake(async () => Promise.reject(Object.assign(new Error('x'), { name: 'UsernameExistsException' }))) });
    expect(r).toBe('exists');
  });
  it('reports a failure instead of throwing', async () => {
    const r = await ensureLogin('a@example.com', { poolId: 'pool', client: fake(async () => Promise.reject(new Error('denied'))) });
    expect(r).toBe('failed');
  });
  it('does nothing when no pool is configured', async () => {
    expect(await ensureLogin('a@example.com', { poolId: '' })).toBe('skipped');
  });
});
