// The CLI's connection to the loopback API: URL, the 0600 API token file, the typed client.
import { type ApiClient, createApiClient } from '@asf/api';
import type { CliDeps } from './deps.js';
import { CliError } from './errors.js';
import { LocalFileError, localPath, readPrivateFile } from './local-files.js';
import { apiUrl } from './service-config.js';

export interface Connection {
  url: string;
  client: ApiClient;
  /** Passed on only to the launcher, as the session-token HMAC key; never printed. */
  apiToken: string;
}

export async function readApiToken(homeDir: string): Promise<string> {
  const path = localPath(homeDir, 'apiToken');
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

export async function connect(deps: CliDeps): Promise<Connection> {
  const url = await apiUrl(deps.homeDir, deps.env);
  const apiToken = await readApiToken(deps.homeDir);
  try {
    const client = createApiClient({
      baseUrl: url,
      apiToken,
      door: { kind: 'cli' },
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
    return { url, client, apiToken };
  } catch {
    throw new CliError(`the API URL ${url} is not http on loopback; refusing to send the API token there`);
  }
}
