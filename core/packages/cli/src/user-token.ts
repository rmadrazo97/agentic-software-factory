// The GitHub user token cache (plan §10, decision D14). One device flow per 8 hours: the access
// token is kept in a 0600 file on the host with its expiry, the refresh token is never written,
// and the token leaves this host only in the body of `accept` (the service never stores it).
// The token comes from the identity-only client (review M1): it proves who signed in and holds no
// permission, so a copy of the cache cannot approve, merge or push.
import { z } from 'zod';
import type { CliDeps } from './deps.js';
import { CliError } from './errors.js';
import { LocalFileError, localPath, readPrivateFile, removePrivateFile, writePrivateFile } from './local-files.js';
import { identityClient } from './service-config.js';

/** A cached token is used for at most 8 hours, even if GitHub's expiry is later or off. */
export const USER_TOKEN_MAX_AGE_MS = 8 * 60 * 60 * 1000;
/** A token this close to expiry is not used: an accept must not fail half-way. */
export const USER_TOKEN_MARGIN_MS = 5 * 60 * 1000;

const CachedSchema = z
  .object({
    v: z.literal(1),
    token: z.string().min(1).max(512),
    obtainedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
  })
  .strict();

function cachePath(homeDir: string, instance?: string): string {
  return localPath(homeDir, 'userToken', instance);
}

/** The cached token if it is still good at `now`; drops an expired or unreadable cache. */
export async function readCachedUserToken(homeDir: string, now: Date, instance?: string): Promise<string | null> {
  const path = cachePath(homeDir, instance);
  let text: string | null;
  try {
    text = await readPrivateFile(path);
  } catch (e) {
    if (e instanceof LocalFileError && e.rule === 'mode-too-wide') {
      throw new CliError(`${e.message}. The token may have been read by others: run \`factory logout\``);
    }
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
  if (text === null) return null;
  let parsed: z.infer<typeof CachedSchema> | null = null;
  try {
    const r = CachedSchema.safeParse(JSON.parse(text));
    parsed = r.success ? r.data : null;
  } catch {
    parsed = null;
  }
  if (!parsed || Date.parse(parsed.expiresAt) - USER_TOKEN_MARGIN_MS <= now.getTime()) {
    await removePrivateFile(path);
    return null;
  }
  return parsed.token;
}

export async function writeCachedUserToken(
  homeDir: string,
  token: string,
  expiresAt: Date | null,
  now: Date,
  instance?: string,
): Promise<Date> {
  const cap = now.getTime() + USER_TOKEN_MAX_AGE_MS;
  const githubExpiry = expiresAt && Number.isFinite(expiresAt.getTime()) ? expiresAt.getTime() : cap;
  const until = new Date(Math.min(cap, githubExpiry));
  const body = { v: 1, token, obtainedAt: now.toISOString(), expiresAt: until.toISOString() };
  await writePrivateFile(cachePath(homeDir, instance), `${JSON.stringify(body)}\n`);
  return until;
}

export async function dropUserToken(homeDir: string, instance?: string): Promise<boolean> {
  const marker = await removePrivateFile(localPath(homeDir, 'actAsPerson', instance));
  return (await removePrivateFile(cachePath(homeDir, instance))) || marker;
}

/** v0.8 (3.5): `factory login` marks this CLI as the signed-in person's (`LOCAL_FILES.actAsPerson`). */
export function markActAsPerson(homeDir: string, instance?: string): Promise<void> {
  return writePrivateFile(
    localPath(homeDir, 'actAsPerson', instance),
    "v0.8: calls carry the signed-in person's token\n",
  );
}

/**
 * The token every call carries, or null: only after `factory login` (the marker) and while the cached
 * token is good. The owner's CLI (no marker) sends it in `accept`'s body only. Never throws.
 */
export async function personToken(homeDir: string, now: Date, instance?: string): Promise<string | null> {
  try {
    if ((await readPrivateFile(localPath(homeDir, 'actAsPerson', instance))) === null) return null;
    return await readCachedUserToken(homeDir, now, instance);
  } catch {
    return null;
  }
}

/** The cached user token, or a new one from the GitHub device flow (which the person completes in a browser). */
export async function getUserToken(deps: CliDeps): Promise<string> {
  const cached = await readCachedUserToken(deps.homeDir, deps.now(), deps.instance);
  if (cached) return cached;
  const client = await identityClient(deps.homeDir, deps.env, deps.instance);
  let result: Awaited<ReturnType<CliDeps['deviceFlow']>>;
  try {
    result = await deps.deviceFlow({
      clientId: client.clientId,
      kind: client.kind,
      onVerification: (v) => {
        deps.io.err(`GitHub sign-in (at most once per 8 hours): open ${v.verificationUri} and enter ${v.userCode}`);
        deps.io.err(`The code is good for ${Math.round(v.expiresInSeconds / 60)} minutes. Waiting...`);
      },
    });
  } catch (e) {
    // The error text of the OAuth library can echo request bodies; print a fixed line only.
    const code = deviceErrorCode(e);
    throw new CliError(`GitHub device sign-in failed${code ? ` (${code})` : ''}`, 1);
  }
  const until = await writeCachedUserToken(deps.homeDir, result.token, result.expiresAt, deps.now(), deps.instance);
  deps.io.err(`Signed in to GitHub; the token is cached until ${until.toISOString()}.`);
  return result.token;
}

function deviceErrorCode(e: unknown): string | null {
  const data = (e as { response?: { data?: { error?: unknown } } } | null)?.response?.data;
  const code = data?.error;
  return typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? code : null;
}
