// The real GitHub device flow, run against the identity-only client (review M1): a GitHub App with
// no permissions ("Device flow" ticked, token expiry on), or an OAuth App asked for no scope. Its
// token proves who signed in and can do nothing else; the factory App's own client is never used
// here. Only the access token and its expiry leave this function; the refresh token is dropped.
import { createOAuthDeviceAuth } from '@octokit/auth-oauth-device';
import type { DeviceFlow, DeviceSignIn } from './deps.js';

export const githubDeviceFlow: DeviceFlow = async ({ clientId, kind, onVerification }) => {
  const shown = (v: { verification_uri: string; user_code: string; expires_in: number }) =>
    onVerification({ verificationUri: v.verification_uri, userCode: v.user_code, expiresInSeconds: v.expires_in });
  const auth =
    kind === 'oauth-app'
      ? createOAuthDeviceAuth({ clientType: 'oauth-app', clientId, scopes: [], onVerification: shown })
      : createOAuthDeviceAuth({ clientType: 'github-app', clientId, onVerification: shown });
  const a = await auth({ type: 'oauth' });
  const expiresAt = 'expiresAt' in a && typeof a.expiresAt === 'string' ? new Date(a.expiresAt) : null;
  return { token: a.token, expiresAt };
};

/**
 * Sign-in [12] (decision §5.2): the same device flow, keeping the refresh token, so the CLI asks the
 * person once per computer and refreshes silently after that. An OAuth App has no refresh token.
 */
export const githubDeviceSignIn: DeviceSignIn = async ({ clientId, kind, onVerification }) => {
  const shown = (v: { verification_uri: string; user_code: string; expires_in: number }) =>
    onVerification({ verificationUri: v.verification_uri, userCode: v.user_code, expiresInSeconds: v.expires_in });
  const auth =
    kind === 'oauth-app'
      ? createOAuthDeviceAuth({ clientType: 'oauth-app', clientId, scopes: [], onVerification: shown })
      : createOAuthDeviceAuth({ clientType: 'github-app', clientId, onVerification: shown });
  const a: Record<string, unknown> = { ...(await auth({ type: 'oauth' })) };
  const date = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v) : null);
  return {
    token: String(a.token),
    expiresAt: date(a.expiresAt),
    refreshToken: typeof a.refreshToken === 'string' && a.refreshToken !== '' ? a.refreshToken : null,
    refreshExpiresAt: date(a.refreshTokenExpiresAt),
  };
};
