// The CLI's connection to the loopback API: URL, the 0600 API token file, the typed client.
import { AGENT_ENV_MARKERS, type ApiClient, ApiError, createApiClient } from '@asf/api';
import type { CliDeps } from './deps.js';
import { CliError, EXIT } from './errors.js';
import { LocalFileError, localPath, readPrivateFile } from './local-files.js';
import {
  carriedToken,
  dropRefusedSignIn,
  fromGitHubOn,
  GITHUB_SIGN_IN_FIX,
  personTokenOnDemand,
  signedInHere,
} from './person.js';
import { apiUrl } from './service-config.js';
import { dropUserToken, getUserToken, personToken, readCachedUserToken } from './user-token.js';

export interface Connection {
  url: string;
  client: ApiClient;
}

export async function readApiToken(homeDir: string, instance?: string): Promise<string> {
  const path = localPath(homeDir, 'apiToken', instance);
  let text: string | null;
  try {
    text = await readPrivateFile(path);
  } catch (e) {
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
  const token = text?.trim();
  if (!token) throw new CliError(`no API token at ${path}: run scripts/poc-setup.sh first`);
  return token;
}

/** AU-1: true when the CLI runs inside an agent session (`CLAUDECODE` or `CLAUDE_CODE_ENTRYPOINT` set). */
export function agentSession(deps: Pick<CliDeps, 'env'>): boolean {
  return AGENT_ENV_MARKERS.some((m) => (deps.env[m] ?? '') !== '');
}

/** Sign-in [13]: the kept GitHub sign-in token `connect` made this command's calls carry. */
const carried = new WeakMap<CliDeps, string>();

/**
 * `o.anonymous`: carry no person's token (the switch read: a dead sign-in must not hide it).
 */
export async function connect(deps: CliDeps, o: { userToken?: string; anonymous?: boolean } = {}): Promise<Connection> {
  const url = await apiUrl(deps.homeDir, deps.env, deps.instance);
  const apiToken = await readApiToken(deps.homeDir, deps.instance);
  // v0.8 (3.5): after `factory login` the person's forge token rides every call, so the service acts
  // as that person at their level; otherwise the API token is the owner's (the token goes in accept's
  // body only, as before). signin 0.2: a decision passes its signed-in person's token (`o.userToken`).
  // Sign-in [13]: after a GitHub sign-in made with `access.fromGitHub` on (its marker), every call
  // carries that person's token, refreshed silently; without the marker the keychain is not read.
  // The marker counts only while the switch is on: turned off, calls go back to the 8-hour file,
  // the same person decisions use, and the keychain is neither read nor refreshed.
  let userToken = o.userToken;
  if (userToken === undefined && !o.anonymous) {
    const kept = (await signedInHere(deps)) && (await accessSwitch(deps)) ? await carriedToken(deps) : null;
    if (kept) carried.set(deps, kept);
    userToken = kept ?? (await personToken(deps.homeDir, deps.now(), deps.instance)) ?? undefined;
  }
  try {
    const client = createApiClient({
      baseUrl: url,
      apiToken,
      door: { kind: 'cli' },
      ...(userToken ? { userToken } : {}),
      // AU-1 (plan-autonomy §4.2): an agent session says so on every call; the service records a
      // request it sends as `owner-agent`. An honesty signal, not a gate.
      ...(agentSession(deps) ? { agentShell: true } : {}),
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
    return { url, client };
  } catch {
    throw new CliError(`the API URL ${url} is not http on loopback; refusing to send the API token there`);
  }
}

// ---- signin 0.2: a decision names its signed-in person ----

/**
 * The decisions the service refuses from the CLI's API token alone (`CLI_PERSON_DECISIONS` in the
 * service's `http.ts`): each is sent with the signed-in person's GitHub user token as well.
 */
export const PERSON_DECISIONS = ['adjust', 'cancel', 'answer', 'takeover'] as const;
export type PersonDecision = (typeof PERSON_DECISIONS)[number];

/** The one fix for a decision with no usable sign-in. */
export const SIGN_IN_FIX = 'run `factory login` in your terminal, then try again';

/**
 * The person's GitHub user token for a decision: the cached sign-in (`factory login`, or the last
 * accept's), else, at a terminal outside an agent session, the device flow (as `accept` does).
 * In an agent session or without a terminal it never starts a device flow: it refuses, naming
 * `factory login`.
 */
export async function decisionUserToken(deps: CliDeps): Promise<string> {
  const cached = await readCachedUserToken(deps.homeDir, deps.now(), deps.instance);
  if (cached) return cached;
  if (agentSession(deps) || !deps.io.isInteractive()) {
    throw new CliError(
      `this decision needs your GitHub sign-in, and none is cached here: ${SIGN_IN_FIX}`,
      EXIT.refused,
    );
  }
  return getUserToken(deps);
}

/** A refusal that is about the person's sign-in itself (revoked, expired, unknown). */
function signInRefused(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'unauthorized' && e.rule === 'user-token';
}

/** Sign-in [13]: the service refused a call because it names no person. */
function needsPerson(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'refused' && e.rule === 'sign-in-again';
}

/**
 * `client` with each `PERSON_DECISIONS` call sent as the signed-in person (the token is fetched
 * only when such a call is made; every other call is unchanged). A sign-in the service refuses is
 * dropped from the cache, so the next decision signs in again.
 *
 * Sign-in [13]: with `access.fromGitHub` on, the person is the GitHub sign-in of this computer
 * (keychain, silent refresh), started on demand at a terminal; and any other call the service
 * refuses for naming no person (`sign-in-again`) is sent once more as the signed-in person. With
 * the switch off a decision uses the 8-hour file as before, and other calls are not retried.
 */
export function withPersonDecisions(
  deps: CliDeps,
  client: ApiClient,
  connectAs: (userToken: string) => Promise<ApiClient> = async (userToken) =>
    (await connect(deps, { userToken })).client,
): ApiClient {
  const on = (): Promise<boolean> => accessSwitch(deps);
  type Person = { token: string; client: ApiClient };
  let signedIn: Promise<Person> | null = null;
  const as = async (token: string): Promise<Person> => ({ token, client: await connectAs(token) });
  const person = (): Promise<Person> => {
    signedIn ??= on()
      .then((yes) => (yes ? personTokenOnDemand(deps, agentSession(deps)) : decisionUserToken(deps)))
      .then(as);
    return signedIn;
  };
  type Fn = (...input: unknown[]) => Promise<unknown>;
  const fnOf = (c: ApiClient, name: string): Fn => (c as unknown as Record<string, Fn>)[name] as Fn;
  /**
   * The service refused `token` itself. A GitHub sign-in (switch on) is read again first: another
   * command may have rotated it, and then the call is sent once more with the new token. Otherwise
   * the refused sign-in is deleted and the fix printed.
   */
  const afterRefusal = async (token: string, name: string, input: unknown[], signIn: boolean): Promise<unknown> => {
    if (signIn) {
      const fresh = await dropRefusedSignIn(deps, token);
      if (fresh) {
        const p = as(fresh);
        signedIn = p;
        return fnOf((await p).client, name)(...input);
      }
      throw new CliError(
        `GitHub did not accept your sign-in (it was deleted from this computer): ${GITHUB_SIGN_IN_FIX}`,
        EXIT.refused,
      );
    }
    await dropUserToken(deps.homeDir, deps.instance);
    throw new CliError(`GitHub did not accept your cached sign-in (it was dropped): ${SIGN_IN_FIX}`, EXIT.refused);
  };
  const out: ApiClient = { ...client };
  const decisions = PERSON_DECISIONS as readonly string[];
  for (const name of decisions) {
    (out as unknown as Record<string, Fn>)[name] = async (...input) => {
      const p = await person();
      try {
        return await fnOf(p.client, name)(...input);
      } catch (e) {
        if (!signInRefused(e)) throw e;
        return afterRefusal(p.token, name, input, await on());
      }
    };
  }
  for (const [name, fn] of Object.entries(client)) {
    if (decisions.includes(name) || typeof fn !== 'function') continue;
    (out as unknown as Record<string, Fn>)[name] = async (...input) => {
      try {
        return await (fn as Fn).apply(client, input);
      } catch (e) {
        // The kept GitHub sign-in these calls carry was refused: read again, retry or delete it.
        const kept = carried.get(deps);
        if (signInRefused(e) && kept && (await signedInHere(deps))) return afterRefusal(kept, name, input, true);
        if (!needsPerson(e) || !(await on())) throw e;
        return fnOf((await person()).client, name)(...input);
      }
    };
  }
  return out;
}

/**
 * Sign-in [13]: `access.fromGitHub`, read once per command through a connection that carries no
 * person (false when the service cannot be reached or says nothing).
 */
export function accessSwitch(deps: CliDeps): Promise<boolean> {
  return fromGitHubOn(deps, async () => (await connect(deps, { anonymous: true })).client);
}

/**
 * `accept` and accept-mode `adjust` send the person's token in their body. With
 * `access.fromGitHub` on it is the GitHub sign-in of this computer (on demand at a terminal);
 * off, the 8-hour file and its device flow, as before.
 */
export async function bodyUserToken(deps: CliDeps): Promise<string> {
  if (await accessSwitch(deps)) return personTokenOnDemand(deps, agentSession(deps));
  return getUserToken(deps);
}

/**
 * After the service refused a body token: the line to print, or null when nothing was dropped.
 * Switch off: any `isUserTokenRefusal` drops the 8-hour file, as before. Switch on: only a refusal
 * of the token itself (`bad-token`, `user-token`) touches the once-per-computer sign-in, and only
 * when it is still the refused one.
 */
export async function dropBodyUserToken(
  deps: CliDeps,
  e: ApiError,
  token: string,
  verb: string,
): Promise<string | null> {
  if (await accessSwitch(deps)) {
    if (e.rule !== 'bad-token' && e.rule !== 'user-token') return null;
    if (await dropRefusedSignIn(deps, token)) return `Your GitHub sign-in changed meanwhile; run ${verb} again.`;
    return `Your GitHub sign-in was deleted from this computer; the next ${verb} signs in again.`;
  }
  await dropUserToken(deps.homeDir, deps.instance);
  return `The cached GitHub token was dropped; the next ${verb} signs in again.`;
}
