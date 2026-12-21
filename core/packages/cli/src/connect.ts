// The CLI's connection to the loopback API: URL, the 0600 API token file, the typed client.
import { AGENT_ENV_MARKERS, type ApiClient, ApiError, createApiClient } from '@asf/api';
import type { CliDeps } from './deps.js';
import { CliError, EXIT } from './errors.js';
import { LocalFileError, localPath, readPrivateFile } from './local-files.js';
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

export async function connect(deps: CliDeps, o: { userToken?: string } = {}): Promise<Connection> {
  const url = await apiUrl(deps.homeDir, deps.env, deps.instance);
  const apiToken = await readApiToken(deps.homeDir, deps.instance);
  // v0.8 (3.5): after `factory login` the person's forge token rides every call, so the service acts
  // as that person at their level; otherwise the API token is the owner's (the token goes in accept's
  // body only, as before). signin 0.2: a decision passes its signed-in person's token (`o.userToken`).
  const userToken = o.userToken ?? (await personToken(deps.homeDir, deps.now(), deps.instance));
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

/**
 * `client` with each `PERSON_DECISIONS` call sent as the signed-in person (the token is fetched
 * only when such a call is made; every other call is unchanged). A sign-in the service refuses is
 * dropped from the cache, so the next decision signs in again.
 */
export function withPersonDecisions(
  deps: CliDeps,
  client: ApiClient,
  connectAs: (userToken: string) => Promise<ApiClient> = async (userToken) =>
    (await connect(deps, { userToken })).client,
): ApiClient {
  let signedIn: Promise<ApiClient> | null = null;
  const person = (): Promise<ApiClient> => {
    signedIn ??= decisionUserToken(deps).then(connectAs);
    return signedIn;
  };
  const out: ApiClient = { ...client };
  for (const name of PERSON_DECISIONS) {
    (out as unknown as Record<PersonDecision, (input: unknown) => Promise<unknown>>)[name] = async (input) => {
      const c = (await person()) as unknown as Record<PersonDecision, (input: unknown) => Promise<unknown>>;
      try {
        return await c[name](input);
      } catch (e) {
        if (signInRefused(e)) {
          await dropUserToken(deps.homeDir, deps.instance);
          throw new CliError(
            `GitHub did not accept your cached sign-in (it was dropped): ${SIGN_IN_FIX}`,
            EXIT.refused,
          );
        }
        throw e;
      }
    };
  }
  return out;
}
