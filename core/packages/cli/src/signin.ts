// Sign-in [12] (decision "sign in with GitHub" §5.2): the CLI's GitHub sign-in, asked once per
// computer. The device flow copies the code and opens the browser (a headless or SSH session gets
// the code and URL printed only); the access and refresh tokens go to the OS keychain (a 0600 file
// where there is none); an expired access token is refreshed silently, with the client id only
// (a device-flow refresh needs no secret). The token comes from the identity-only client
// (review M1): it proves who signed in and holds no permission on GitHub.
//
// Item 13 (`person.ts`) calls this behind `access.fromGitHub`; with the switch off `factory login`
// and `accept` keep the 8-hour file of `user-token.ts` unchanged.
import { mkdir, open, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { CliDeps, DeviceVerification, SecretStore } from './deps.js';
import { CliError } from './errors.js';
import { localPath } from './local-files.js';
import { identityClient } from './service-config.js';

/** An access token this close to its expiry is refreshed first: a call must not fail half-way. */
export const SIGNIN_MARGIN_MS = 5 * 60 * 1000;
/** GitHub's token endpoint: the device flow's exchange and the refresh. */
export const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
/** Set to anything: never open a browser or touch the clipboard, print the code only. */
export const NO_BROWSER_ENV = 'ASF_NO_BROWSER';

const Iso = z.iso.datetime();
const Token = z.string().min(1).max(512);

const RecordSchema = z
  .object({
    v: z.literal(1),
    clientId: z.string().min(1).max(64),
    token: Token,
    expiresAt: Iso.nullable(),
    refreshToken: Token.nullable(),
    refreshExpiresAt: Iso.nullable(),
    obtainedAt: Iso,
  })
  .strict();
export type SignInRecord = z.infer<typeof RecordSchema>;

/** The keychain entry of this CLI's factory: one per instance (item 22 adds one per factory URL). */
export function signInKey(instance?: string): string {
  return `local.${instance ?? 'default'}`;
}

function needStore(deps: CliDeps): SecretStore {
  if (!deps.secretStore) throw new CliError('GitHub sign-in is not available in this CLI build');
  return deps.secretStore;
}

async function readRecord(store: SecretStore, key: string): Promise<SignInRecord | null> {
  let text: string | null;
  try {
    text = await store.get(key);
  } catch (e) {
    throw new CliError(`could not read the GitHub sign-in (${store.kind}): ${(e as Error).message}`);
  }
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const r = RecordSchema.safeParse(parsed);
  if (r.success) return r.data;
  // A record of a later CLI (another `v`) is left alone: that CLI may still use it. Only a broken
  // record of this version is removed; a new sign-in overwrites the rest.
  const v = (parsed as { v?: unknown } | null | undefined)?.v;
  if (typeof v === 'number' && v !== 1) return null;
  await store.delete(key).catch(() => false);
  return null;
}

async function writeRecord(store: SecretStore, key: string, rec: SignInRecord): Promise<void> {
  try {
    await store.set(key, JSON.stringify(rec));
  } catch (e) {
    throw new CliError(`could not keep the GitHub sign-in (${store.kind}): ${(e as Error).message}`);
  }
}

const iso = (d: Date | null) => (d && Number.isFinite(d.getTime()) ? d.toISOString() : null);
const goodAt = (until: string | null, now: Date) =>
  until === null || Date.parse(until) - SIGNIN_MARGIN_MS > now.getTime();

/** True when a browser can be opened for the person: a terminal, not SSH, a display, not turned off. */
export function canOpenBrowser(
  deps: Pick<CliDeps, 'env' | 'io'>,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const e = deps.env;
  if (!deps.io.isInteractive()) return false;
  if (e[NO_BROWSER_ENV] || e.SSH_CONNECTION || e.SSH_CLIENT || e.SSH_TTY) return false;
  if (platform === 'linux' && !e.DISPLAY && !e.WAYLAND_DISPLAY) return false;
  return true;
}

/** Only GitHub's own https page is ever opened, whatever the device-code answer says. */
export function isGitHubPage(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'github.com' && u.username === '' && u.password === '';
  } catch {
    return false;
  }
}

async function showCode(deps: CliDeps, v: DeviceVerification, platform: NodeJS.Platform): Promise<void> {
  const minutes = Math.round(v.expiresInSeconds / 60);
  const page = v.verificationUri;
  let copied = false;
  let opened = false;
  // Only GitHub's own page is opened; anything else is printed for the person to judge.
  if (canOpenBrowser(deps, platform) && isGitHubPage(page)) {
    copied = (await deps.copyText?.(v.userCode).catch(() => false)) ?? false;
    opened = (await deps.openUrl?.(page).catch(() => false)) ?? false;
  }
  deps.io.err(`GitHub sign-in: your code is ${v.userCode}${copied ? ' (copied to the clipboard)' : ''}.`);
  deps.io.err(opened ? `Paste it on the page that opened: ${page}` : `Open ${page} and enter it.`);
  deps.io.err(`The code is good for ${minutes} minutes. Waiting...`);
}

/**
 * Runs the device flow and keeps the result: the person's one sign-in on this computer. Returns
 * the access token.
 */
export async function deviceSignIn(deps: CliDeps, platform: NodeJS.Platform = process.platform): Promise<string> {
  const store = needStore(deps);
  if (!deps.deviceSignIn) throw new CliError('GitHub sign-in is not available in this CLI build');
  const client = await identityClient(deps.homeDir, deps.env, deps.instance);
  let shown: Promise<void> = Promise.resolve();
  let result: Awaited<ReturnType<NonNullable<CliDeps['deviceSignIn']>>>;
  try {
    result = await deps.deviceSignIn({
      clientId: client.clientId,
      kind: client.kind,
      onVerification: (v) => {
        shown = showCode(deps, v, platform).catch(() => undefined);
      },
    });
  } catch (e) {
    await shown.catch(() => undefined);
    if (e instanceof CliError) throw e;
    // The OAuth library's error text can echo request bodies; print a fixed line only.
    const code = errorCode((e as { response?: { data?: { error?: unknown } } } | null)?.response?.data?.error);
    throw new CliError(`GitHub device sign-in failed${code ? ` (${code})` : ''}`, 1);
  }
  await shown;
  const now = deps.now();
  await writeRecord(store, signInKey(deps.instance), {
    v: 1,
    clientId: client.clientId,
    token: result.token,
    expiresAt: iso(result.expiresAt),
    refreshToken: result.refreshToken,
    refreshExpiresAt: result.refreshToken ? iso(result.refreshExpiresAt) : null,
    obtainedAt: now.toISOString(),
  });
  deps.io.err(
    `Signed in to GitHub; kept in the ${store.kind === 'file' ? '0600 file' : store.kind}` +
      (result.refreshToken ? ', refreshed without asking while you use it.' : ' until the token expires.'),
  );
  return result.token;
}

function errorCode(v: unknown): string | null {
  return typeof v === 'string' && /^[a-z_]{1,40}$/.test(v) ? v : null;
}

const RefreshAnswer = z.object({
  access_token: Token,
  expires_in: z.number().int().positive().optional(),
  refresh_token: Token.optional(),
  refresh_token_expires_in: z.number().int().positive().optional(),
});

type Refreshed = { ok: true; rec: SignInRecord } | { ok: false; code: string | null };

/** One refresh at GitHub: the client id and the refresh token, no secret. Never echoes a body. */
async function refreshAtGitHub(deps: CliDeps, rec: SignInRecord & { refreshToken: string }): Promise<Refreshed> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: rec.clientId,
        grant_type: 'refresh_token',
        refresh_token: rec.refreshToken,
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new CliError('could not reach GitHub to refresh the sign-in; try again');
  }
  if (res.status >= 500 || res.status === 429) {
    throw new CliError(`GitHub did not refresh the sign-in (HTTP ${res.status}); try again`);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new CliError(`GitHub answered the refresh with something unreadable (HTTP ${res.status})`);
  }
  const ok = RefreshAnswer.safeParse(body);
  if (!res.ok || !ok.success) {
    return { ok: false, code: errorCode((body as { error?: unknown } | null)?.error) };
  }
  const now = deps.now().getTime();
  const a = ok.data;
  return {
    ok: true,
    rec: {
      v: 1,
      clientId: rec.clientId,
      token: a.access_token,
      expiresAt: a.expires_in ? new Date(now + a.expires_in * 1000).toISOString() : null,
      // GitHub rotates the refresh token; one answer without it keeps no refresh.
      refreshToken: a.refresh_token ?? null,
      refreshExpiresAt:
        a.refresh_token && a.refresh_token_expires_in
          ? new Date(now + a.refresh_token_expires_in * 1000).toISOString()
          : null,
      obtainedAt: new Date(now).toISOString(),
    },
  };
}

/**
 * The signed-in person's access token, or null when nobody is signed in on this computer (or the
 * sign-in ended: refresh refused, expired, or made for another identity client). Refreshes
 * silently when the access token is about to expire. Never opens a browser or prompts.
 */
export async function signedInToken(deps: CliDeps): Promise<string | null> {
  if (!deps.secretStore) return null;
  const store = deps.secretStore;
  const key = signInKey(deps.instance);
  const rec = await readRecord(store, key);
  if (!rec) return null;
  const client = await identityClient(deps.homeDir, deps.env, deps.instance);
  // Made for another sign-in client: it proves nothing here. Left in place (the client may be set
  // for one run only); a new sign-in overwrites it.
  if (rec.clientId !== client.clientId) return null;
  if (goodAt(rec.expiresAt, deps.now())) return rec.token;
  // Several factory commands may run at once: one refreshes at a time, and the others then use
  // the pair it kept. Without this, a loser could delete the winner's freshly rotated pair.
  const release = await refreshLock(deps);
  try {
    return await refreshUnderLock(deps, store, key, client.clientId);
  } finally {
    await release();
  }
}

/** Read again under the lock: another process may have refreshed while this one waited. */
async function refreshUnderLock(
  deps: CliDeps,
  store: SecretStore,
  key: string,
  clientId: string,
): Promise<string | null> {
  const rec = await readRecord(store, key);
  if (!rec || rec.clientId !== clientId) return null;
  const now = deps.now();
  if (goodAt(rec.expiresAt, now)) return rec.token;
  if (!rec.refreshToken || !goodAt(rec.refreshExpiresAt, now)) {
    await store.delete(key).catch(() => false);
    return null;
  }
  const r = await refreshAtGitHub(deps, { ...rec, refreshToken: rec.refreshToken });
  if (r.ok) {
    // Refresh rotates: the old access token is already dead, so keep the new pair before using it.
    await writeRecord(store, key, r.rec);
    return r.rec.token;
  }
  // A process that did not take the lock (an older CLI) may have rotated it: read once more, and
  // delete only the record that was refused, never a newer one.
  const again = await readRecord(store, key);
  if (again && again.refreshToken !== rec.refreshToken) {
    return goodAt(again.expiresAt, deps.now()) ? again.token : null;
  }
  if (again) await store.delete(key).catch(() => false);
  deps.io.err(`The GitHub sign-in ended${r.code ? ` (${r.code})` : ''}: sign in again.`);
  return null;
}

/** How long a refresh may hold the lock: GitHub's 15 s timeout plus the keychain's write. */
export const REFRESH_LOCK_STALE_MS = 60_000;
const LOCK_WAIT_MS = 30_000;
const LOCK_POLL_MS = 100;

/**
 * An exclusive lock file next to the CLI's other local files (`open` with `wx`). A lock older than
 * REFRESH_LOCK_STALE_MS was left by a process that died and is taken over.
 */
async function refreshLock(deps: CliDeps): Promise<() => Promise<void>> {
  const dir = localPath(deps.homeDir, 'dir', deps.instance);
  const path = join(dir, `signin-${signInKey(deps.instance)}.lock`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const start = Date.now();
  for (;;) {
    try {
      const fh = await open(path, 'wx', 0o600);
      await fh.close();
      return () => rm(path, { force: true }).catch(() => undefined);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    const age = await stat(path).then(
      (s) => Date.now() - s.mtimeMs,
      () => 0,
    );
    if (age > REFRESH_LOCK_STALE_MS) {
      await rm(path, { force: true }).catch(() => undefined);
      continue;
    }
    if (Date.now() - start > LOCK_WAIT_MS) {
      throw new CliError('another factory command is refreshing the GitHub sign-in; try again');
    }
    await new Promise((r) => setTimeout(r, LOCK_POLL_MS));
  }
}

/** What `factory whoami` may show of the sign-in: where it is kept and until when, never a token. */
export interface SignInInfo {
  store: SecretStore['kind'];
  expiresAt: string | null;
  /** When the refresh token ends; null: no refresh, the sign-in ends with the access token. */
  refreshUntil: string | null;
}

/** The kept sign-in's facts, or null when there is none for this sign-in client. Never refreshes. */
export async function signInInfo(deps: CliDeps): Promise<SignInInfo | null> {
  if (!deps.secretStore) return null;
  const rec = await readRecord(deps.secretStore, signInKey(deps.instance));
  if (!rec) return null;
  const client = await identityClient(deps.homeDir, deps.env, deps.instance);
  if (rec.clientId !== client.clientId) return null;
  return {
    store: deps.secretStore.kind,
    expiresAt: rec.expiresAt,
    refreshUntil: rec.refreshToken ? rec.refreshExpiresAt : null,
  };
}

/** Forgets this computer's sign-in. True when there was one. */
export async function forgetSignIn(deps: CliDeps): Promise<boolean> {
  if (!deps.secretStore) return false;
  return deps.secretStore.delete(signInKey(deps.instance)).catch(() => false);
}
