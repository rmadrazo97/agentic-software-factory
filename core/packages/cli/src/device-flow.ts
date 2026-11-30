// The real GitHub device flow (App with "Device flow" ticked and token expiry on). Only the
// access token and its expiry leave this function; the refresh token is dropped here.
import { createOAuthDeviceAuth } from '@octokit/auth-oauth-device';
import type { DeviceFlow } from './deps.js';

export const githubDeviceFlow: DeviceFlow = async ({ clientId, onVerification }) => {
  const auth = createOAuthDeviceAuth({
    clientType: 'github-app',
    clientId,
    onVerification: (v) =>
      onVerification({ verificationUri: v.verification_uri, userCode: v.user_code, expiresInSeconds: v.expires_in }),
  });
  const a = await auth({ type: 'oauth' });
  const expiresAt = 'expiresAt' in a && typeof a.expiresAt === 'string' ? new Date(a.expiresAt) : null;
  return { token: a.token, expiresAt };
};
