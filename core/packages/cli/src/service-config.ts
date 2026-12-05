// The non-secret fields the CLI needs from the service config (plan §3): the identity-only
// client's ID and kind (device flow, review M1; never the factory App's) and the loopback API port. Nothing else is read or kept; the App's key
// path and every other field stay with the service (the MCP URL comes from the `config` action).
// v0.7: `deploy.modelKey.file`, the model key's path (never its value), for `factory credential check`.
import { API_URL_ENV, DEFAULT_PORTS, DeployModelKeySchema, LOOPBACK_HOST } from '@asf/api';
import { parse } from 'yaml';
import { z } from 'zod';
import type { IdentityClientKind } from './deps.js';
import { CliError } from './errors.js';
import { LocalFileError, localPath, readPrivateFile } from './local-files.js';

/** Overrides the identity client ID when the service config is not on this host (tests, a moved config). */
export const CLIENT_ID_ENV = 'ASF_IDENTITY_CLIENT_ID';
/** With `CLIENT_ID_ENV`: `github-app` (default) or `oauth-app`. */
export const CLIENT_KIND_ENV = 'ASF_IDENTITY_CLIENT_KIND';

const ClientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const KindSchema = z.enum(['github-app', 'oauth-app']);

const Picked = z.object({
  githubApp: z.object({ clientId: ClientIdSchema }).optional(),
  identityApp: z.object({ clientId: ClientIdSchema, kind: KindSchema.default('github-app') }).optional(),
  ports: z.object({ api: z.number().int().min(1).max(65535).optional() }).optional(),
});
type Picked = z.infer<typeof Picked>;

/** The service config, parsed; null when there is none. */
async function readServiceYaml(homeDir: string, instance?: string): Promise<{ path: string; doc: unknown } | null> {
  const path = localPath(homeDir, 'serviceConfig', instance);
  let text: string | null;
  try {
    text = await readPrivateFile(path);
  } catch (e) {
    if (e instanceof LocalFileError) throw new CliError(e.message);
    throw e;
  }
  if (text === null) return null;
  try {
    return { path, doc: parse(text) };
  } catch {
    throw new CliError(`${path} is not valid YAML`);
  }
}

async function readPicked(homeDir: string, instance?: string): Promise<Picked> {
  const read = await readServiceYaml(homeDir, instance);
  if (read === null) return {};
  const r = Picked.safeParse(read.doc ?? {});
  if (!r.success) throw new CliError(`${read.path}: identityApp or ports.api is malformed`);
  return r.data;
}

const PickedModelKey = z.object({ deploy: z.object({ modelKey: DeployModelKeySchema }) });

/** v0.7 (plan-v0.7 3.1): `deploy.modelKey.file` from `service.yaml`; null when not set. */
export async function modelKeyFile(homeDir: string, instance?: string): Promise<string | null> {
  const read = await readServiceYaml(homeDir, instance);
  if (read === null) return null;
  const doc = read.doc as { deploy?: { modelKey?: unknown } } | null;
  if (doc?.deploy?.modelKey === undefined) return null;
  const r = PickedModelKey.safeParse(doc);
  if (!r.success) throw new CliError(`${read.path}: deploy.modelKey is malformed`);
  return r.data.deploy.modelKey.file;
}

/** `ASF_API_URL`, else the port in `service.yaml`, else the default port; always loopback. */
export async function apiUrl(
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
  instance?: string,
): Promise<string> {
  const fromEnv = env[API_URL_ENV];
  if (fromEnv) return fromEnv;
  const picked = await readPicked(homeDir, instance);
  return `http://${LOOPBACK_HOST}:${picked.ports?.api ?? DEFAULT_PORTS.api}`;
}

export interface IdentityClient {
  clientId: string;
  kind: IdentityClientKind;
}

/**
 * The identity-only client the device flow runs against (review M1). Refuses the factory App's
 * client ID: that App's user token could approve and merge as the owner.
 */
export async function identityClient(
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
  instance?: string,
): Promise<IdentityClient> {
  const fromEnv = env[CLIENT_ID_ENV];
  const picked = await readPicked(homeDir, instance);
  let client: IdentityClient;
  if (fromEnv) {
    const id = ClientIdSchema.safeParse(fromEnv);
    const kind = KindSchema.safeParse(env[CLIENT_KIND_ENV] ?? 'github-app');
    if (!id.success || !kind.success) throw new CliError(`${CLIENT_ID_ENV} or ${CLIENT_KIND_ENV} is malformed`);
    client = { clientId: id.data, kind: kind.data };
  } else if (picked.identityApp) {
    client = { clientId: picked.identityApp.clientId, kind: picked.identityApp.kind };
  } else {
    throw new CliError(`no identity client in service.yaml (identityApp): run scripts/poc-setup.sh`);
  }
  if (picked.githubApp && picked.githubApp.clientId === client.clientId) {
    throw new CliError('the identity client must not be the factory App: its token could approve and merge');
  }
  return client;
}
