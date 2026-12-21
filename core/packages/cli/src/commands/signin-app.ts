// Sign-in plan item 25: what `factory setup signin` and `factory doctor` share about the sign-in App
// (decision "sign in with GitHub" §5.7, §6). The sign-in App is the identity-only GitHub App the
// service calls `identityApp`: no permission at all, device flow on for the CLI, and a client secret
// on this host for the console's web flow. Local only: nothing here talks to the factory service.
import { join } from 'node:path';
import { HOST_CONFIG_FILE } from '@asf/api';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import type { CliDeps } from '../deps.js';
import { CliError } from '../errors.js';
import { LocalFileError, localPath, readPrivateFile } from '../local-files.js';

/**
 * The client secret's file, beside the console key (the console–factory contract of
 * `operate-from-console-prd.md` §5.2, as `review-client-secret`): one line, 0600, outside any repo.
 * The console server reads it for the web flow's code exchange, refresh and revoke; the service
 * never holds it.
 */
export const SIGNIN_SECRET_FILE = 'signin-client-secret';

/**
 * The client ID the saved secret belongs to (not a secret), so `factory doctor` can check the pair
 * without reading the secret: a secret for one App beside config naming another fails every code
 * exchange of the console's web sign-in.
 */
export const SIGNIN_SECRET_APP_FILE = 'signin-client-secret.client-id';

/** The console's fixed callback path on every URL people use (decision §5.7). */
export const CONSOLE_CALLBACK_PATH = '/_console/signin/callback';

/**
 * The callback URLs every sign-in App carries. Spike item 1: only `127.0.0.1` gets GitHub's
 * any-port loopback rule, so the console may run on any port. The two `/callback` URLs are the MCP
 * door's (an MCP client signs in through the same App; setup's `OAUTH_CALLBACKS`).
 */
export const LOOPBACK_CALLBACKS = [
  `http://127.0.0.1${CONSOLE_CALLBACK_PATH}`,
  'http://127.0.0.1/callback',
  'http://localhost/callback',
] as const;

/** GitHub keeps at most 10 callback URLs on an App. */
export const MAX_CALLBACKS = 10;

/** The callback list: the loopback ones, then the console path on each listed https origin. */
export function callbackUrls(origins: readonly string[]): string[] {
  const out: string[] = [...LOOPBACK_CALLBACKS];
  for (const o of origins) {
    const u = `${o}${CONSOLE_CALLBACK_PATH}`;
    if (!out.includes(u)) out.push(u);
  }
  if (out.length > MAX_CALLBACKS) {
    throw new CliError(`GitHub keeps at most ${MAX_CALLBACKS} callback URLs on an App; ${out.length} asked`);
  }
  return out;
}

/**
 * One `--url`: an https origin people open the console on (scheme, host and port only). Loopback
 * needs no entry: `http://127.0.0.1` on any port is always listed. Plain http elsewhere is refused:
 * the session cookie is `Secure` and the bearer crosses the network (decision §5.7).
 */
export function parseOrigin(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new CliError(`--url ${raw}: not a URL`);
  }
  if (u.protocol !== 'https:') throw new CliError(`--url ${raw}: must be https (loopback is always listed)`);
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) {
    throw new CliError(`--url ${raw}: an https origin only (no path, query, fragment or credentials)`);
  }
  return u.origin;
}

const ClientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const LoginSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);

/** The config files the sign-in App's client ID lives in, in the order the service reads them. */
export type ConfigFileName = 'host.yaml' | 'service.yaml';

export interface ConfigFile {
  name: ConfigFileName;
  path: string;
  text: string;
}

/** The non-secret facts setup and doctor read from `host.yaml` and `service.yaml`. */
export interface SignInFacts {
  files: ConfigFile[];
  /**
   * The sign-in App's client ID and the file it came from; null when none. `service.yaml` wins: it
   * is the file `factory login` reads.
   */
  identity: { clientId: string; kind: string; from: ConfigFileName } | null;
  /** Both files name a sign-in App, and not the same one. */
  identityDisagree: { host: string; service: string } | null;
  /** The factory App's client ID: the sign-in App must never be it. */
  factoryClientId: string | null;
  /** The account the App belongs to: `organisation`, else the control repo's owner, else `owner.login`. */
  organisation: string | null;
  account: string | null;
}

export function configDir(deps: CliDeps): string {
  return localPath(deps.homeDir, 'dir', deps.instance);
}

export function secretPath(deps: CliDeps): string {
  return join(configDir(deps), SIGNIN_SECRET_FILE);
}

export function secretAppPath(deps: CliDeps): string {
  return join(configDir(deps), SIGNIN_SECRET_APP_FILE);
}

/**
 * A new App's secret waits here until its client ID is written (device flow on), so an aborted
 * `--replace` never leaves the live secret beside a client ID it does not belong to.
 */
export function pendingSecretPath(deps: CliDeps, clientId: string): string {
  return join(configDir(deps), `${SIGNIN_SECRET_FILE}.pending-${clientId}`);
}

/** `scripts/poc-setup.sh`'s state folder: it renders `identityApp` and `oauth` from it on every run. */
export function setupStateDir(deps: CliDeps): string {
  return join(configDir(deps), 'setup');
}

/** The client ID the saved secret belongs to; null when not recorded. */
export async function readSecretApp(deps: CliDeps): Promise<string | null> {
  const text = await readConfig(secretAppPath(deps));
  const id = text?.trim() ?? '';
  return ClientIdSchema.safeParse(id).success ? id : null;
}

async function readConfig(path: string): Promise<string | null> {
  try {
    return await readPrivateFile(path);
  } catch (e) {
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

/**
 * Reads both config files (0600 checks) and picks the facts: `service.yaml` wins for the sign-in App
 * (what `factory login` reads), `host.yaml` for the rest.
 */
export async function readSignInFacts(deps: CliDeps): Promise<SignInFacts> {
  const dir = configDir(deps);
  const files: ConfigFile[] = [];
  for (const name of [HOST_CONFIG_FILE, 'service.yaml'] as const) {
    const path = join(dir, name);
    const text = await readConfig(path);
    if (text !== null) files.push({ name, path, text });
  }
  const facts: SignInFacts = {
    files,
    identity: null,
    identityDisagree: null,
    factoryClientId: null,
    organisation: null,
    account: null,
  };
  const ids: Partial<Record<ConfigFileName, { clientId: string; kind: string; from: ConfigFileName }>> = {};
  for (const f of files) {
    const doc = parseDocument(f.text);
    if (doc.errors.length > 0) throw new CliError(`${f.path} is not valid YAML`);
    const id = str(doc.getIn(['identityApp', 'clientId']));
    if (id !== null) {
      if (!ClientIdSchema.safeParse(id).success) throw new CliError(`${f.path}: identityApp.clientId is malformed`);
      ids[f.name] = { clientId: id, kind: str(doc.getIn(['identityApp', 'kind'])) ?? 'github-app', from: f.name };
    }
    facts.factoryClientId ??= str(doc.getIn(['githubApp', 'clientId']));
    facts.organisation ??= str(doc.get('organisation'));
    // `controlRepo` is `owner/name` or `{owner, name}` (the two forms both files take).
    const control = doc.get('controlRepo');
    const controlOwner =
      typeof control === 'string' ? str(control.split('/')[0]) : str(doc.getIn(['controlRepo', 'owner']));
    facts.account ??= controlOwner ?? str(doc.getIn(['owner', 'login']));
  }
  facts.identity = ids['service.yaml'] ?? ids[HOST_CONFIG_FILE] ?? null;
  const h = ids[HOST_CONFIG_FILE];
  const sv = ids['service.yaml'];
  if (h && sv && h.clientId !== sv.clientId) facts.identityDisagree = { host: h.clientId, service: sv.clientId };
  if (facts.organisation !== null && !LoginSchema.safeParse(facts.organisation).success) facts.organisation = null;
  if (facts.account !== null && !LoginSchema.safeParse(facts.account).success) facts.account = null;
  facts.account = facts.organisation ?? facts.account;
  return facts;
}

/** The App's settings page, where device flow is ticked and callback URLs are edited by hand. */
export function appSettingsUrl(slug: string | null, organisation: string | null): string {
  const base = organisation
    ? `https://github.com/organizations/${organisation}/settings/apps`
    : 'https://github.com/settings/apps';
  return slug ? `${base}/${slug}` : base;
}

/** What GitHub says of device flow for a client ID. */
export type DeviceFlowProbe = 'on' | 'off' | 'unknown-client' | 'unreachable';

/**
 * Asks GitHub for a device code with the public client ID, the CLI's own first step (no secret, no
 * scope). A code nobody enters expires by itself. Spike item 6: a new App answers
 * `device_flow_disabled` until "Enable Device Flow" is ticked.
 */
export async function probeDeviceFlow(deps: CliDeps, clientId: string): Promise<DeviceFlowProbe> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await f('https://github.com/login/device/code', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return 'unreachable';
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const b = (body ?? {}) as { device_code?: unknown; error?: unknown };
  if (res.ok && typeof b.device_code === 'string') return 'on';
  if (b.error === 'device_flow_disabled') return 'off';
  if (res.status === 404 || b.error === 'incorrect_client_credentials' || b.error === 'unauthorized_client') {
    return 'unknown-client';
  }
  return 'unreachable';
}
