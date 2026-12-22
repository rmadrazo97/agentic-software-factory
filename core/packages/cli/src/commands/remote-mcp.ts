// Remote MCP door, P5 (spec sections 6, 8, 9.1, 9.2): `factory setup remote-mcp` and its
// `factory doctor` rows. Local only: nothing here talks to the factory service or restarts it.
//
// Setup makes the remote door's own GitHub App from a manifest: no permission, no events, no
// webhook, private ("only on this account"), and the two claude.ai callbacks. It is never the
// sign-in App or the factory App. The App's client ID goes into the host file's `mcp.public` block,
// which the service reads at its next start. The client secret comes back once: it is written to a
// 0600 file for the owner to paste into the claude.ai connector, and then deleted by the owner. The
// service never reads it (`context/security.md`: it ends in the owner's chat connector; until the
// owner deletes the file, `factory doctor` warns).
//
// Without an `mcp.public` block nothing here changes anything, and `factory doctor` adds no row.
import { lstat } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import {
  DEFAULT_PORTS,
  HOST_CONFIG_FILE,
  HostConfigSchema,
  LOCAL_FILES,
  LOOPBACK_HOST,
  MCP_PUBLIC_DEFAULT_PORT,
  MCP_PUBLIC_ISSUER,
} from '@asf/api';
import { parseDocument } from 'yaml';
import type { CliDeps } from '../deps.js';
import { CliError, EXIT, type ExitCode } from '../errors.js';
import { writePrivateFile } from '../local-files.js';
import { line } from '../render.js';
import { agentSessionRefusal } from './accept.js';
import { ClientIdSchema, convertManifest, manifestCode } from './app-manifest.js';
import type { DoctorOptions, DoctorRow } from './doctor-row.js';
import { APP_NAME_MAX, AppNameSchema } from './setup-signin.js';
import {
  appSettingsUrl,
  type ConfigFile,
  configDir,
  parseOrigin,
  probeDeviceFlow,
  readSignInFacts,
  type SignInFacts,
} from './signin-app.js';

/**
 * The remote door App's client secret, waiting for the owner to paste it into the claude.ai
 * connector (exact bytes, 0600). The owner deletes it after; `factory doctor` warns while it is here.
 */
export const REMOTE_DOOR_SECRET_FILE = 'remote-door-client-secret';

/** claude.ai's OAuth callbacks (spec 9.1; Anthropic says the first may move to the second). */
export const REMOTE_DOOR_CALLBACKS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
] as const;

/** The tunnel's path rule for the public listener (README §5.9 step 3). */
export const REMOTE_DOOR_TUNNEL_PATH = '^/(mcp|\\.well-known/oauth-protected-resource)(/.*)?$';

const SETUP = 'factory setup remote-mcp';
const LABELS = { app: 'remote MCP door App', rerun: SETUP } as const;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
/** Stands in for the new App's client ID while the block is checked before anything is created. */
const PLACEHOLDER_CLIENT_ID = 'Iv23li.remote-door-check';
const LISTENER_TIMEOUT_MS = 3_000;
const LISTENER_MAX_BYTES = 64 * 1024;

export interface SetupRemoteMcpOptions {
  /** The https origin claude.ai reaches (`--url`); the door serves `<url>/mcp`. */
  url?: string;
  /** The App's name on GitHub (default `factory-mcp-<account>`). */
  name?: string;
  /** Make a new remote door App and switch to it. */
  replace?: boolean;
  /** Finish with an App made earlier (or by hand): write its client ID, nothing on GitHub changes. */
  clientId?: string;
  /** How long to wait for GitHub's redirect (default 10 minutes). */
  timeoutMs?: number;
}

/** The `mcp.public` keys as written in one config file (not yet checked). */
interface RawBlock {
  url: string | null;
  clientId: string | null;
  port: number | null;
}

export interface RemoteMcpFacts {
  files: ConfigFile[];
  /** The file the block lives in: `host.yaml` when it exists (an OFS install reads it), else `service.yaml`. */
  target: ConfigFile | null;
  /** The block in `target`; null when there is none. */
  block: RawBlock | null;
  /** The block in the other file, when both files exist. */
  other: { file: ConfigFile; block: RawBlock | null } | null;
  /** The owner's own account: the App is made on its settings page (spec 9.1). */
  ownerLogin: string | null;
  /** The config's `owner.id`: the new App must be on that account. */
  ownerId: number | null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function readBlock(text: string): RawBlock | null {
  const doc = parseDocument(text);
  const pub = doc.getIn(['mcp', 'public']);
  if (pub === undefined || pub === null) return null;
  const port = doc.getIn(['mcp', 'public', 'port']);
  return {
    url: str(doc.getIn(['mcp', 'public', 'url'])),
    clientId: str(doc.getIn(['mcp', 'public', 'clientId'])),
    port: typeof port === 'number' ? port : null,
  };
}

export function remoteMcpFacts(signIn: SignInFacts): RemoteMcpFacts {
  const host = signIn.files.find((f) => f.name === HOST_CONFIG_FILE) ?? null;
  const service = signIn.files.find((f) => f.name === 'service.yaml') ?? null;
  const target = host ?? service;
  let ownerLogin: string | null = null;
  let ownerId: number | null = null;
  for (const f of signIn.files) {
    const doc = parseDocument(f.text);
    const login = str(doc.getIn(['owner', 'login']));
    if (login !== null && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login)) {
      ownerLogin ??= login;
    }
    const id = doc.getIn(['owner', 'id']);
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) ownerId ??= id;
  }
  return {
    files: signIn.files,
    target,
    block: target ? readBlock(target.text) : null,
    other: host && service ? { file: service, block: readBlock(service.text) } : null,
    ownerLogin: ownerLogin ?? signIn.account,
    ownerId,
  };
}

/** A client ID read from a config file, safe to print (a malformed one is not echoed). */
function shownId(id: string): string {
  return ClientIdSchema.safeParse(id).success ? id : '(malformed)';
}

export function secretFilePath(deps: CliDeps): string {
  return join(configDir(deps), REMOTE_DOOR_SECRET_FILE);
}

/** Expands a leading `~/` in path fields, as the service does when it loads the file. */
function expandHome(raw: unknown, home: string): unknown {
  if (typeof raw === 'string' && raw.startsWith('~/')) return join(home, raw.slice(2));
  if (Array.isArray(raw)) return raw.map((v) => expandHome(v, home));
  if (raw !== null && typeof raw === 'object') {
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, expandHome(v, home)]));
  }
  return raw;
}

/**
 * Why the service would refuse to start on this text, or null. `host.yaml` against the host schema;
 * `service.yaml` through the service's own parser, with the path defaults its loader adds. The
 * answer names fields and rules only, never a value.
 */
export async function startRefusal(deps: CliDeps, file: ConfigFile, text: string): Promise<string | null> {
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length > 0) return 'not valid YAML';
  const home = deps.homeDir;
  let js: unknown;
  try {
    // An alias throws here (the service refuses one too).
    js = doc.toJS({ maxAliasCount: 0 });
  } catch {
    return 'not valid YAML';
  }
  const raw = expandHome(js, home);
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return 'empty';
  if (file.name === HOST_CONFIG_FILE) {
    const r = HostConfigSchema.safeParse(raw);
    if (r.success) return null;
    const issues = r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    return [...new Set(issues)].slice(0, 4).join('; ');
  }
  const api = await deps.loadServiceConfigApi?.().catch(() => undefined);
  if (!api) return 'this build of the CLI cannot read the service config';
  try {
    api.parseServiceConfig({
      apiTokenPath: join(home, LOCAL_FILES.apiToken),
      slackApiTokenPath: join(home, LOCAL_FILES.slackApiToken),
      slackTeamApiTokenPath: join(home, LOCAL_FILES.slackTeamApiToken),
      consoleApiTokenPath: join(home, LOCAL_FILES.consoleApiToken),
      packCacheDir: join(home, '.cache', 'asf', 'packs'),
      ...(raw as Record<string, unknown>),
    });
    return null;
  } catch (e) {
    // The service's refusal names fields and rules, never a value.
    return e instanceof Error ? e.message : 'refused';
  }
}

/** The public listener's port for a new block: this instance's `ports.api + 4` (7465 by default). */
function defaultPort(text: string): number | null {
  const api = parseDocument(text).getIn(['ports', 'api']);
  if (api === 0) return null;
  if (typeof api !== 'number') return MCP_PUBLIC_DEFAULT_PORT;
  return api + (MCP_PUBLIC_DEFAULT_PORT - DEFAULT_PORTS.api);
}

/** The file's text with `mcp.public` set; comments, other keys and a chosen port or origins stay. */
function withBlock(text: string, url: string, clientId: string): string {
  const doc = parseDocument(text);
  doc.setIn(['mcp', 'public', 'url'], url);
  doc.setIn(['mcp', 'public', 'clientId'], clientId);
  if (doc.getIn(['mcp', 'public', 'port']) === undefined) {
    const port = defaultPort(text);
    if (port !== null) doc.setIn(['mcp', 'public', 'port'], port);
  }
  return doc.toString();
}

/** The block's URL as an origin; null when it is not one (the start check names why). */
function originOf(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    return parseOrigin(raw);
  } catch {
    return null;
  }
}

/** The file's text with the block, or why the service could not start on it (its own faults first). */
async function candidate(
  deps: CliDeps,
  file: ConfigFile,
  url: string,
  clientId: string,
): Promise<{ text: string } | { why: string }> {
  const now = await startRefusal(deps, file, file.text);
  if (now !== null) return { why: `${file.path} is not valid as the service reads it (${now}): fix it first` };
  const text = withBlock(file.text, url, clientId);
  const why = await startRefusal(deps, file, text);
  if (why !== null) return { why: `the mcp.public block would stop the service from starting (${why})` };
  return { text };
}

/** `candidate`, refusing with what happened so far (`created`). */
async function checkWrite(
  deps: CliDeps,
  file: ConfigFile,
  url: string,
  clientId: string,
  created: string,
): Promise<string> {
  const c = await candidate(deps, file, url, clientId);
  if ('why' in c) throw new CliError(`${c.why}; ${created}`);
  return c.text;
}

export function remoteDoorManifest(i: {
  name: string;
  homepage: string;
  redirectUrl: string;
}): Record<string, unknown> {
  return {
    name: i.name,
    url: i.homepage,
    description:
      'The remote MCP door of an agentic software factory: lets your own Claude chat read its status. No permission on any repository.',
    public: false,
    redirect_url: i.redirectUrl,
    callback_urls: [...REMOTE_DOOR_CALLBACKS],
    request_oauth_on_install: false,
    setup_on_update: false,
    default_permissions: {},
    default_events: [],
  };
}

export function defaultRemoteAppName(account: string | null): string {
  return (account ? `factory-mcp-${account}` : 'factory-mcp').slice(0, APP_NAME_MAX).replace(/-+$/, '');
}

/** What is left to do by hand, in README §5.9's order. Never prints the secret. */
function sayNext(
  deps: CliDeps,
  i: { url: string; clientId: string; port: number | null; secret: string | null },
): void {
  const port = i.port === null ? 'the port in the startup.mcp_public log line' : String(i.port);
  deps.io.out('Next, by hand (README §5.9):');
  deps.io.out(
    `  1. Restart the service the usual way (scripts/poc.sh restart): it starts the public listener on 127.0.0.1:${port}.`,
  );
  deps.io.out(
    `     Check: curl -s -H 'host: ${new URL(i.url).host}' http://127.0.0.1:${port}/.well-known/oauth-protected-resource`,
  );
  deps.io.out(
    `  2. The tunnel: above the console's rule, path ${REMOTE_DOOR_TUNNEL_PATH} to http://127.0.0.1:${port}, no httpHostHeader.`,
  );
  deps.io.out(
    '  3. Cloudflare Access: a Bypass application for /mcp and one for /.well-known/oauth-protected-resource.',
  );
  deps.io.out(
    "     Once the connector works, narrow both bypasses to Anthropic's outbound ranges (README §5.9 step 4).",
  );
  deps.io.out('     WAF rate limiting: path /mcp, about 30 requests a minute per IP, block (README §5.9 step 4).');
  deps.io.out(
    `  4. claude.ai → Customize → Connectors → Add custom connector: URL ${i.url}/mcp, OAuth, "Your own OAuth client",`,
  );
  if (i.secret !== null) {
    deps.io.out(`     client ID ${i.clientId}, client secret copied from ${i.secret}. Then delete it: rm ${i.secret}`);
  } else {
    deps.io.out(
      `     client ID ${i.clientId}, and a client secret generated on the App's page (paste it there only, never save it).`,
    );
  }
  deps.io.out('factory doctor checks the block, the listener and that the secret file is gone.');
}

async function writeAndSay(
  deps: CliDeps,
  facts: RemoteMcpFacts,
  url: string,
  clientId: string,
  secret: string | null,
  created: string,
): Promise<ExitCode> {
  const target = facts.target as ConfigFile;
  const next = await checkWrite(deps, target, url, clientId, created);
  const writes = [{ file: target, text: next }];
  let skipped: string | null = null;
  const service = facts.other?.file ?? null;
  if (service !== null) {
    // Both files: which one start reads is the applied format's choice (in the database). The block
    // goes into service.yaml too, but only where the service would still start on it.
    const c = await candidate(deps, service, url, clientId);
    if ('why' in c) skipped = c.why;
    else writes.push({ file: service, text: c.text });
  }
  const written: string[] = [];
  for (const w of writes) {
    try {
      await writePrivateFile(w.file.path, w.text);
    } catch {
      const done = written.length > 0 ? `${written.join(' and ')} was written, ` : '';
      throw new CliError(`could not write ${w.file.path}; ${done}${created}`);
    }
    written.push(w.file.name);
  }
  const ports = writes.map((w) => ({ name: w.file.name, port: readBlock(w.text)?.port ?? MCP_PUBLIC_DEFAULT_PORT }));
  const port = ports[0]?.port ?? MCP_PUBLIC_DEFAULT_PORT;
  if (ports.every((p) => p.port === port)) {
    deps.io.out(
      `Saved: mcp.public (url ${url}, clientId ${clientId}, port ${port}) in ${writes.map((w) => w.file.name).join(' and ')}.`,
    );
  } else {
    // Each file keeps its own port (inside its own port block); the steps below use the first.
    deps.io.out(
      `Saved: mcp.public (url ${url}, clientId ${clientId}) in ${ports.map((p) => `${p.name} (port ${p.port})`).join(' and ')}.`,
    );
    deps.io.err(
      `The two files hold different ports: the steps below use ${port} (${ports[0]?.name}); with ${ports[1]?.name}, use ${ports[1]?.port}.`,
    );
  }
  if (skipped !== null) {
    deps.io.err(
      `service.yaml is left as it was (${skipped}). An OFS-format install reads host.yaml; a legacy-format one reads service.yaml, and its door stays off until the block is there.`,
    );
  }
  if (writes.some((w) => w.file.name === 'service.yaml')) {
    deps.io.err(
      'A scripts/poc-setup.sh rerun rewrites service.yaml and drops the block: run this again after one (with --client-id).',
    );
  }
  const old = facts.block?.clientId ?? facts.other?.block?.clientId ?? null;
  if (old !== null && old !== clientId) {
    deps.io.out(
      `The door no longer takes the old App's tokens (client ID ${shownId(old)}) after the restart: delete that App on ${appSettingsUrl(null, null)}, and remove its connector in claude.ai.`,
    );
  }
  sayNext(deps, { url, clientId, port, secret });
  return EXIT.ok;
}

export async function setupRemoteMcpCommand(deps: CliDeps, o: SetupRemoteMcpOptions): Promise<ExitCode> {
  const agent = agentSessionRefusal(deps, 'setup remote-mcp');
  if (agent) throw new CliError(agent);
  const facts = remoteMcpFacts(await readSignInFacts(deps));
  if (facts.target === null) {
    throw new CliError('no host.yaml or service.yaml for this factory: run scripts/poc-setup.sh first');
  }
  const current = facts.block ?? facts.other?.block ?? null;
  const url = o.url !== undefined ? parseOrigin(o.url) : originOf(current?.url ?? null);
  const existing = current?.clientId ?? null;
  const replace = o.replace === true;
  const target = o.clientId;

  if (target !== undefined) {
    // Finish with an App made earlier, or by hand (spec 9.1): nothing on GitHub changes.
    if (!ClientIdSchema.safeParse(target).success) throw new CliError('--client-id is malformed');
    if (existing !== null && existing !== target && !replace) {
      deps.io.err(
        `a remote door App is already set (client ID ${shownId(existing)}): add --replace to switch to ${target}`,
      );
      return EXIT.refused;
    }
    if (url === null)
      throw new CliError('--url is needed: the https origin claude.ai reaches, e.g. https://factory.example.com');
    await checkWrite(deps, facts.target, url, target, 'nothing was written');
    const p = await probeDeviceFlow(deps, target);
    if (p === 'unknown-client') throw new CliError(`GitHub does not know client ID ${target}; nothing was written`);
    if (p === 'on') {
      // A device-flow token passes the door's checks and needs no client secret: anyone who gets the
      // owner to type a user code at github.com/login/device would hold one.
      throw new CliError(
        `device flow is on for client ID ${target}: turn it off on the App's page (${appSettingsUrl(null, null)}), then run this again; nothing was written`,
      );
    }
    if (p === 'unreachable') {
      deps.io.err(
        'could not ask GitHub whether it knows that client ID or whether device flow is off; writing it anyway (factory doctor asks again)',
      );
    }
    return writeAndSay(deps, facts, url, target, null, 'nothing was written');
  }

  if (existing !== null && !replace) {
    deps.io.out(`The remote door App already set (client ID ${shownId(existing)}) is kept; nothing changed.`);
    deps.io.out(
      `For a new client secret, generate one on its page (${appSettingsUrl(null, null)}) and paste it into claude.ai only.`,
    );
    deps.io.out(
      `To change the URL: ${SETUP} --client-id ${shownId(existing)} --url <origin>. To make a new App: ${SETUP} --replace.`,
    );
    if (o.url !== undefined && url !== originOf(current?.url ?? null)) {
      deps.io.err('--url differs from the block’s: nothing was written (see the line above)');
      return EXIT.refused;
    }
    return EXIT.ok;
  }

  if (!deps.io.isInteractive()) {
    throw new CliError(`${SETUP} needs you at a terminal and a browser: run it in your own terminal`);
  }
  if (url === null)
    throw new CliError('--url is needed: the https origin claude.ai reaches, e.g. https://factory.example.com');
  const name = o.name ?? defaultRemoteAppName(facts.ownerLogin);
  if (!AppNameSchema.safeParse(name).success) {
    throw new CliError(`--name must be 1-${APP_NAME_MAX} letters, digits, spaces, dots, dashes or underscores`);
  }
  // Before anything exists on GitHub: the block must let the service start (oauth, ports, the other Apps).
  await checkWrite(deps, facts.target, url, PLACEHOLDER_CLIENT_ID, 'nothing was created');
  // service.yaml is optional (a refusal there only skips it), but any fault shows before the App exists.
  if (facts.other !== null) await candidate(deps, facts.other.file, url, PLACEHOLDER_CLIENT_ID);
  const secret = secretFilePath(deps);
  const code = await manifestCode(
    deps,
    (redirectUrl) => remoteDoorManifest({ name, homepage: url, redirectUrl }),
    null,
    o.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    LABELS,
  );
  const app = await convertManifest(deps, code, null, async (s, _id, made) => {
    // Before the secret is kept: the App must be on the owner's account with no permission. Another
    // account's App (a browser signed in elsewhere, or a code a local process slipped in) is refused.
    const foreign =
      facts.ownerId !== null && made.ownerId !== null && made.ownerId !== facts.ownerId
        ? `is on another GitHub account (${made.ownerLogin ?? 'unknown'}), not the owner's`
        : made.permissions.some((x) => x !== 'metadata:read')
          ? 'has permissions (the remote door App must have none)'
          : null;
    if (foreign !== null) {
      throw new CliError(
        `the App GitHub made ${foreign}: nothing was saved. Delete it on that account's GitHub Apps page and run ${SETUP} again, signed in as the owner`,
      );
    }
    // The secret comes back once: kept before anything else can fail.
    await writePrivateFile(secret, s);
  });
  const settings = appSettingsUrl(app.slug, null);
  deps.io.out(
    `Created the remote door App ${line(app.slug)} (client ID ${app.clientId}): no permission, only on this account.`,
  );
  deps.io.out(`Saved: its client secret to ${secret} (0600), for the claude.ai connector only. It is never printed.`);
  deps.io.out(
    `Look on ${settings}: "Expire user authorization tokens" on, device flow off, the two claude.ai callback URLs.`,
  );
  const recover = `the App exists and its secret is saved: fix that, then run ${SETUP} --client-id ${app.clientId} --url ${url}`;
  // The browser wait can take minutes: write the block into the files as they are now.
  const fresh = remoteMcpFacts(await readSignInFacts(deps));
  if (fresh.target === null) throw new CliError(`the config files are gone; ${recover}`);
  return writeAndSay(deps, fresh, url, app.clientId, secret, recover);
}

// ---- factory doctor ----

type ListenerProbe = { kind: 'ok' } | { kind: 'closed' } | { kind: 'other'; why: string };

/**
 * Spec 9.2's check, on loopback only: the metadata the public listener serves for the public Host.
 * The guard refuses any other Host, so the request names the configured one; nothing reaches the
 * public domain.
 */
export function probeListener(port: number, url: string): Promise<ListenerProbe> {
  const want = `${url}/mcp`;
  return new Promise((resolve) => {
    const req = request(
      {
        host: LOOPBACK_HOST,
        port,
        method: 'GET',
        path: '/.well-known/oauth-protected-resource',
        headers: { host: new URL(url).host, accept: 'application/json' },
        timeout: LISTENER_TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > LISTENER_MAX_BYTES) {
            req.destroy();
            resolve({ kind: 'other', why: 'an answer too large to be the door' });
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            resolve({ kind: 'other', why: `HTTP ${res.statusCode ?? 0}` });
            return;
          }
          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            resolve({ kind: 'other', why: 'an answer that is not JSON' });
            return;
          }
          const b = (body ?? {}) as { resource?: unknown; authorization_servers?: unknown };
          if (b.resource !== want) {
            resolve({ kind: 'other', why: `a resource that is not ${want}` });
            return;
          }
          const servers = Array.isArray(b.authorization_servers) ? b.authorization_servers : [];
          if (servers[0] !== MCP_PUBLIC_ISSUER) {
            resolve({ kind: 'other', why: `an issuer that is not ${MCP_PUBLIC_ISSUER}` });
            return;
          }
          resolve({ kind: 'ok' });
        });
        res.on('error', () => resolve({ kind: 'other', why: 'a broken answer' }));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ kind: 'other', why: `no answer in ${LISTENER_TIMEOUT_MS / 1000} s` });
    });
    req.on('error', (e: NodeJS.ErrnoException) => {
      resolve(e.code === 'ECONNREFUSED' ? { kind: 'closed' } : { kind: 'other', why: 'a broken answer' });
    });
    req.end();
  });
}

async function secretFileRow(deps: CliDeps): Promise<DoctorRow | null> {
  const path = secretFilePath(deps);
  const check = 'remote-mcp.secret-file';
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(path);
  } catch {
    return null;
  }
  if (!st.isFile()) return { check, status: 'problem', detail: `${path} is not a regular file (a link or folder)` };
  const mode = st.mode & 0o777;
  if ((mode & 0o077) !== 0) {
    return {
      check,
      status: 'problem',
      detail: `${path} is ${mode.toString(8)} and holds the remote door App's client secret: paste it into claude.ai, then rm ${path}`,
    };
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    return { check, status: 'problem', detail: `${path} is not owned by you` };
  }
  return {
    check,
    status: 'warn',
    detail: `${path} still holds the remote door App's client secret (not read): once it is in the claude.ai connector, rm ${path}`,
  };
}

/** The rows `factory doctor` adds for the remote MCP door. None when no file has the block. */
export async function remoteMcpDoctorRows(
  deps: CliDeps,
  signIn: SignInFacts,
  o: DoctorOptions = {},
): Promise<DoctorRow[]> {
  const facts = remoteMcpFacts(signIn);
  const rows: DoctorRow[] = [];
  const secretRow = await secretFileRow(deps);
  // Which file start reads depends on the applied format in the database (legacy: service.yaml,
  // OFS: host.yaml), which this host-only check cannot see: the block is checked where it is.
  const source =
    facts.target && facts.block
      ? { file: facts.target, block: facts.block }
      : facts.other?.block
        ? { file: facts.other.file, block: facts.other.block }
        : null;
  if (source === null) {
    if (secretRow) rows.push(secretRow);
    return rows;
  }
  const { file: target, block } = source;
  const why = await startRefusal(deps, target, target.text);
  if (why !== null) {
    rows.push({
      check: 'remote-mcp.block',
      status: 'problem',
      detail: `${target.name}: the service would not start (${why})`,
    });
  } else if (block.url === null || block.clientId === null) {
    rows.push({
      check: 'remote-mcp.block',
      status: 'problem',
      detail: `${target.name}: mcp.public needs url and clientId`,
    });
  } else {
    const port = block.port ?? MCP_PUBLIC_DEFAULT_PORT;
    rows.push({
      check: 'remote-mcp.block',
      status: 'ok',
      detail: `url ${originOf(block.url)}, client ID ${shownId(block.clientId)}, port ${port} (${target.name})`,
    });
  }
  if (facts.other !== null) {
    const h = facts.block;
    const sv = facts.other.block;
    if (h === null || sv === null) {
      rows.push({
        check: 'remote-mcp.config-agree',
        status: 'warn',
        detail: `only ${h === null ? 'service.yaml' : 'host.yaml'} has the mcp.public block: an OFS-format install reads host.yaml, a legacy-format one service.yaml (${SETUP} --client-id ${block.clientId === null ? '<id>' : shownId(block.clientId)} writes both)`,
      });
    } else if (h.clientId !== sv.clientId || h.url !== sv.url || h.port !== sv.port) {
      rows.push({
        check: 'remote-mcp.config-agree',
        status: 'warn',
        detail: 'host.yaml and service.yaml hold a different mcp.public block (host.yaml is checked here)',
      });
    }
  }
  if (why === null && block.url !== null && block.clientId !== null) {
    const url = originOf(block.url) ?? block.url;
    const port = block.port ?? MCP_PUBLIC_DEFAULT_PORT;
    if (port === 0) {
      rows.push({
        check: 'remote-mcp.listener',
        status: 'unknown',
        detail: 'port 0: the service picks one at start (the startup.mcp_public log line)',
      });
    } else {
      const p = await probeListener(port, url);
      rows.push(
        p.kind === 'ok'
          ? {
              check: 'remote-mcp.listener',
              status: 'ok',
              detail: `127.0.0.1:${port} serves the metadata for ${url}/mcp`,
            }
          : p.kind === 'closed'
            ? {
                check: 'remote-mcp.listener',
                status: 'warn',
                detail: `nothing listens on 127.0.0.1:${port}: the service is stopped, started before the block, or reads the other file (see remote-mcp.config-agree); restart it`,
              }
            : {
                check: 'remote-mcp.listener',
                status: 'problem',
                detail: `127.0.0.1:${port} is not the remote door (${p.why}): the tunnel would send claude.ai there`,
              },
      );
    }
    if (o.offline) {
      rows.push({ check: 'remote-mcp.app', status: 'unknown', detail: 'not asked (--offline)' });
    } else {
      const d = await probeDeviceFlow(deps, block.clientId);
      rows.push(
        d === 'off'
          ? {
              check: 'remote-mcp.app',
              status: 'ok',
              detail: 'GitHub knows the client ID; device flow is off, as it should be',
            }
          : d === 'on'
            ? {
                check: 'remote-mcp.app',
                status: 'problem',
                detail:
                  'device flow is on: turn it off on the App’s page now. A device-flow token needs no client secret, and the door takes it',
              }
            : d === 'unknown-client'
              ? {
                  check: 'remote-mcp.app',
                  status: 'problem',
                  detail: `GitHub does not know client ID ${shownId(block.clientId)} (deleted?): ${SETUP} --replace`,
                }
              : { check: 'remote-mcp.app', status: 'unknown', detail: 'could not reach github.com' },
      );
    }
  }
  if (secretRow) rows.push(secretRow);
  rows.push({
    check: 'remote-mcp.github-app',
    status: 'look',
    detail: `on the App’s page (${appSettingsUrl(null, null)}): callbacks ${REMOTE_DOOR_CALLBACKS.join(' and ')} only, no permission, "Expire user authorization tokens" on, only on this account`,
  });
  rows.push({
    check: 'remote-mcp.tunnel',
    status: 'look',
    detail: `the tunnel sends ${REMOTE_DOOR_TUNNEL_PATH} to the listener's port, above the console's rule, with no httpHostHeader; Access bypasses those two paths only, narrowed to Anthropic's ranges once the connector works; a WAF rate rule on /mcp per IP (README §5.9 step 4)`,
  });
  return rows;
}
