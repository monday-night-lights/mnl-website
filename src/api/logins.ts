/**
 * Logins are created by the commissioner, never by sign-up. Creating one makes a Cognito user
 * with a verified email and sends nothing: the person just signs in with an emailed code.
 */
import type { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';

export type LoginResult = 'created' | 'exists' | 'skipped' | 'failed';

/** Make a login for this email. Safe to repeat. Never throws: the caller reports the result. */
export async function ensureLogin(
  email: string,
  opts: { poolId?: string; region?: string; client?: CognitoIdentityProviderClient } = {},
): Promise<LoginResult> {
  const poolId = opts.poolId ?? process.env.USER_POOL_ID;
  if (!poolId || !email) return 'skipped';
  try {
    const sdk = await import('@aws-sdk/client-cognito-identity-provider');
    const client = opts.client ?? new sdk.CognitoIdentityProviderClient({ region: opts.region });
    try {
      await client.send(
        new sdk.AdminCreateUserCommand({
          UserPoolId: poolId,
          Username: email,
          MessageAction: 'SUPPRESS',
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
          ],
        }),
      );
      return 'created';
    } catch (e) {
      if ((e as { name?: string }).name === 'UsernameExistsException') return 'exists';
      throw e;
    }
  } catch (e) {
    console.error('ensureLogin failed', (e as Error).name, (e as Error).message);
    return 'failed';
  }
}
