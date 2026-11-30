// `~/.config/asf/service.yaml` (plan §3): the service's own configuration. It names files that
// hold secrets (App key, API token, ssh key) and never a secret itself; every file it names, and
// the config file itself, must be 0600 (or narrower) and a regular file.
import { constants as fsConstants, type Stats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize } from 'node:path';
import { DEFAULT_PORTS, LOCAL_FILES, RepoSchema } from '@asf/api';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { ServiceConfig } from './context.js';

/** Why the service refused its configuration. Messages are fixed text; no file content is echoed. */
export class ServiceConfigError extends Error {
  override readonly name = 'ServiceConfigError';
  constructor(
    readonly code:
      | 'missing'
      | 'mode'
      | 'not-a-file'
      | 'yaml'
      | 'invalid'
      | 'not-owner-repo'
      | 'postgres-url'
      | 'token'
      | 'too-large',
    message: string,
    /** Dotted paths of the invalid fields (schema errors), never their values. */
    readonly fields: string[] = [],
  ) {
    super(message);
  }
}

/** Largest config or secret file the service reads. */
const MAX_FILE_BYTES = 64 * 1024;
/** The API token: random, long, printable (written by setup). */
const API_TOKEN_RE = /^[A-Za-z0-9._~+/=-]{32,256}$/;

const port = z.number().int().min(0).max(65535);
const absPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => isAbsolute(p) && normalize(p) === p && !p.includes('\0'), 'must be a normalised absolute path');

/** Postgres must be local: a unix socket (`?host=/dir`) or a loopback host, with no password in the URL. */
export function checkPostgresUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'not a URL';
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return 'not a postgres URL';
  if (url.password !== '') return 'holds a password (use the unix socket and peer or trust auth)';
  const socketHost = url.searchParams.get('host');
  if (socketHost !== null) return isAbsolute(socketHost) ? null : 'host parameter must be a socket folder';
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? null : 'host must be local';
}

export const ServiceConfigSchema = z
  .object({
    controlRepo: z.union([
      RepoSchema,
      z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/)
        .transform((s) => {
          const [owner = '', name = ''] = s.split('/');
          return { owner, name };
        }),
    ]),
    owner: z
      .object({ login: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/), id: z.number().int().positive() })
      .strict(),
    githubApp: z
      .object({
        appId: z.number().int().positive(),
        clientId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
        privateKeyPath: absPath,
      })
      .strict(),
    postgres: z
      .object({
        url: z
          .string()
          .max(4096)
          .superRefine((u, c) => {
            const why = checkPostgresUrl(u);
            if (why) c.addIssue({ code: 'custom', message: why });
          }),
      })
      .strict(),
    vm: z
      .object({ sshTarget: z.string().regex(/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/), sshKeyPath: absPath })
      .strict(),
    ports: z.object({ api: port, mcp: port }).strict().default({ api: DEFAULT_PORTS.api, mcp: DEFAULT_PORTS.mcp }),
    dailyRunCap: z.number().int().min(0).max(1000).default(10),
    harnessBinaryPath: absPath,
    extraUsageOffConfirmedAt: z.iso.date().nullable().default(null),
    apiTokenPath: absPath,
    workerId: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,64}$/)
      .default('asf-service'),
    environment: z.enum(['production', 'pilot', 'local']).default('local'),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.ports.api !== 0 && c.ports.api === c.ports.mcp) {
      ctx.addIssue({ code: 'custom', path: ['ports'], message: 'api and mcp ports must differ' });
    }
    // Decision 47: the control repo is in the owner's own account.
    if (c.controlRepo.owner.toLowerCase() !== c.owner.login.toLowerCase()) {
      ctx.addIssue({ code: 'custom', path: ['controlRepo'], message: 'must be in the owner account' });
    }
  });

/** Validates a config object (from YAML or a test); throws `ServiceConfigError`. */
export function parseServiceConfig(raw: unknown): ServiceConfig {
  const r = ServiceConfigSchema.safeParse(raw);
  if (!r.success) {
    const fields = [...new Set(r.error.issues.map((i) => i.path.join('.') || '(root)'))];
    const notOwner = r.error.issues.some((i) => i.path[0] === 'controlRepo' && i.code === 'custom');
    const pg = r.error.issues.some((i) => i.path[0] === 'postgres' && i.code === 'custom');
    if (notOwner) throw new ServiceConfigError('not-owner-repo', 'the control repo is not in the owner account', fields);
    if (pg) throw new ServiceConfigError('postgres-url', 'postgres must be local, with no password in the URL', fields);
    throw new ServiceConfigError('invalid', `service config invalid: ${fields.join(', ')}`, fields);
  }
  return r.data;
}

/**
 * Reads a file the service relies on for a secret or its config: a regular file (no symlink),
 * no group or other permission bits, at most 64 KiB. Opened with O_NOFOLLOW.
 */
export async function readPrivateFile(path: string): Promise<Buffer> {
  let st: Stats;
  try {
    st = await lstat(path);
  } catch {
    throw new ServiceConfigError('missing', `file not found: ${path}`);
  }
  if (!st.isFile()) throw new ServiceConfigError('not-a-file', `not a regular file: ${path}`);
  if ((st.mode & 0o077) !== 0) {
    throw new ServiceConfigError('mode', `file mode is wider than 0600: ${path}`);
  }
  if (st.size > MAX_FILE_BYTES) throw new ServiceConfigError('too-large', `file too large: ${path}`);
  const fh = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    return await fh.readFile();
  } finally {
    await fh.close();
  }
}

/** Expands a leading `~/` in path fields so the YAML can say `~/.config/asf/api-token`. */
function expandHome(raw: unknown, home: string): unknown {
  if (typeof raw === 'string' && raw.startsWith('~/')) return join(home, raw.slice(2));
  if (Array.isArray(raw)) return raw.map((v) => expandHome(v, home));
  if (raw !== null && typeof raw === 'object') {
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, expandHome(v, home)]));
  }
  return raw;
}

/** Default `service.yaml` location. */
export function defaultServiceConfigPath(home: string = homedir()): string {
  return join(home, LOCAL_FILES.serviceConfig);
}

/** Loads and validates `service.yaml`. Refuses a file wider than 0600. */
export async function loadServiceConfig(path: string, home: string = homedir()): Promise<ServiceConfig> {
  const bytes = await readPrivateFile(path);
  let raw: unknown;
  try {
    raw = parseYaml(bytes.toString('utf8'), { schema: 'core', uniqueKeys: true, maxAliasCount: 0 });
  } catch {
    throw new ServiceConfigError('yaml', 'service config is not valid YAML');
  }
  if (raw === null || typeof raw !== 'object') throw new ServiceConfigError('invalid', 'service config is empty');
  const withDefaults = { apiTokenPath: join(home, LOCAL_FILES.apiToken), ...(raw as Record<string, unknown>) };
  return parseServiceConfig(expandHome(withDefaults, home));
}

/** Reads the API bearer token (0600 file). Never logged. */
export async function readApiToken(path: string): Promise<string> {
  const token = (await readPrivateFile(path)).toString('utf8').trim();
  if (!API_TOKEN_RE.test(token)) throw new ServiceConfigError('token', 'the API token file holds no valid token');
  return token;
}
