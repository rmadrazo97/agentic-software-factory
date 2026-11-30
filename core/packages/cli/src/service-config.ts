// The non-secret fields the CLI needs from the service config (plan §3): the GitHub App's
// client ID (device flow) and the loopback API and MCP ports. Nothing else is read or kept; the App's key
// path and every other field stay with the service.
import { API_URL_ENV, DEFAULT_PORTS, LOOPBACK_HOST, MCP_PATH } from '@asf/api';
import { parse } from 'yaml';
import { z } from 'zod';
import { CliError } from './errors.js';
import { LocalFileError, localPath, readPrivateFile } from './local-files.js';

/** Overrides the client ID when the service config is not on this host (tests, a moved config). */
export const CLIENT_ID_ENV = 'ASF_GITHUB_CLIENT_ID';

const Picked = z.object({
  githubApp: z.object({ clientId: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/) }).optional(),
  ports: z
    .object({ api: z.number().int().min(1).max(65535).optional(), mcp: z.number().int().min(1).max(65535).optional() })
    .optional(),
});
type Picked = z.infer<typeof Picked>;

async function readPicked(homeDir: string): Promise<Picked> {
  const path = localPath(homeDir, 'serviceConfig');
  let text: string | null;
  try {
    text = await readPrivateFile(path);
  } catch (e) {
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
  if (text === null) return {};
  let doc: unknown;
  try {
    doc = parse(text);
  } catch {
    throw new CliError(`${path} is not valid YAML`);
  }
  const r = Picked.safeParse(doc ?? {});
  if (!r.success) throw new CliError(`${path}: githubApp.clientId or ports.api is malformed`);
  return r.data;
}

/** `ASF_API_URL`, else the port in `service.yaml`, else the default port; always loopback. */
export async function apiUrl(homeDir: string, env: Readonly<Record<string, string | undefined>>): Promise<string> {
  const fromEnv = env[API_URL_ENV];
  if (fromEnv) return fromEnv;
  const picked = await readPicked(homeDir);
  return `http://${LOOPBACK_HOST}:${picked.ports?.api ?? DEFAULT_PORTS.api}`;
}

export async function githubClientId(
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string> {
  const fromEnv = env[CLIENT_ID_ENV];
  if (fromEnv) return fromEnv;
  const picked = await readPicked(homeDir);
  if (!picked.githubApp) {
    throw new CliError(`no GitHub App client ID: run scripts/poc-setup.sh, or set ${CLIENT_ID_ENV}`);
  }
  return picked.githubApp.clientId;
}

/** The MCP door for `factory start`: the port in `service.yaml`, else the default. */
export async function mcpUrl(homeDir: string): Promise<string> {
  const picked = await readPicked(homeDir);
  return `http://${LOOPBACK_HOST}:${picked.ports?.mcp ?? DEFAULT_PORTS.mcp}${MCP_PATH}`;
}
