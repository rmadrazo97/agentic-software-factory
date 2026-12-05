// The CLI's connection to the loopback API: URL, the 0600 API token file, the typed client.
import { AGENT_ENV_MARKERS, type ApiClient, createApiClient } from '@asf/api';
import type { CliDeps } from './deps.js';
import { CliError } from './errors.js';
import { LocalFileError, localPath, readPrivateFile } from './local-files.js';
import { apiUrl } from './service-config.js';
import { personToken } from './user-token.js';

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

export async function connect(deps: CliDeps): Promise<Connection> {
  const url = await apiUrl(deps.homeDir, deps.env, deps.instance);
  const apiToken = await readApiToken(deps.homeDir, deps.instance);
  // v0.8 (3.5): after `factory login` the person's forge token rides every call, so the service acts
  // as that person at their level; otherwise the API token is the owner's (the token goes in accept's
  // body only, as before).
  const userToken = await personToken(deps.homeDir, deps.now(), deps.instance);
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
