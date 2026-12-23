// `~/.config/asf/service.yaml` (plan §3): the service's own configuration. It names files that
// hold secrets (App key, API token, ssh key) and never a secret itself; every file it names, and
// the config file itself, must be 0600 (or narrower) and a regular file.
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import {
  checkE2bUrl,
  checkOAuthIssuer,
  checkPostgresUrl,
  DEFAULT_ACCEPT_LISTEN,
  DEFAULT_PORTS,
  DEPLOY_ASK_HELP,
  DeploySchema,
  type FactoryFormat,
  GITHUB_APP_KEY_SECRET,
  HOST_CONFIG_FILE,
  HOST_MIGRATE_COMMAND,
  type HostConfig,
  HostConfigSchema,
  hostMovedKeys,
  IdentityAppSchema,
  isGitHubIssuer,
  LOCAL_FILES,
  MCP_AUTH_MODES,
  MCP_PUBLIC_ISSUER,
  McpPublicHostSchema,
  PORT_BLOCK_STEP,
  PrivateFileError,
  RepoSchema,
  ReviewAppSchema,
  readPrivateFileChecked,
  reviewAppClashes,
} from '@asf/api';
import { type LoadedFactory, settingsTrustProblems } from '@asf/factory';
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
      | 'too-large'
      // plan-ofs WP6a (§7.2): a behaviour key in `host.yaml`; the message names its destination.
      | 'moved-to-code',
    message: string,
    /** Dotted paths of the invalid fields (schema errors), never their values. */
    readonly fields: string[] = [],
  ) {
    super(message);
  }
}

// ---- AU-11: the daily run cap, one source of truth ----
/** The cloud default (and every install's before AU-11). */
export const DEFAULT_DAILY_RUN_CAP = 10;
/**
 * Local mode's default (decision 80: the owner's own seat, extra usage off): a safety net against a
 * runaway loop, not a budget. `dailyRunCap` in `service.yaml` overrides it.
 */
export const LOCAL_DAILY_RUN_CAP = 1000;
export const MAX_DAILY_RUN_CAP = 1000;
/** The cap when `service.yaml` sets none: `LOCAL_DAILY_RUN_CAP` in local mode, else 10. */
export function defaultDailyRunCap(mode: string | undefined): number {
  return mode === 'local' ? LOCAL_DAILY_RUN_CAP : DEFAULT_DAILY_RUN_CAP;
}
// ---- end AU-11 ----

// ---- decision 93: steps live at once, one Lima VM per slot ----
/** Steps at once with no `run` block: one (plan §8's one sandbox slot). */
export const BUILT_LIVE_STEPS = 1;
/** The largest `run.maxLiveSteps` the file may name: at most four slot VMs (decision 93). */
export const MAX_LIVE_STEPS = 4;
/**
 * Decision 93: why a `run.maxLiveSteps` is refused, or null. Two live steps in one VM would share
 * its one run user, whose `kill_all` and home reset end the other step, so each step at once needs
 * its own slot VM: slot 1 is `vm`, slots 2..N are `vm.slots`. Only local mode has slot VMs. Refused,
 * never clamped, so a value the owner sets is never silently ignored.
 */
export function liveStepsProblem(n: number, o: { local: boolean; slotVms: number }): string | null {
  if (n <= BUILT_LIVE_STEPS) return null;
  if (!o.local) {
    return `run.maxLiveSteps above ${BUILT_LIVE_STEPS} runs in local mode only, one Lima VM per slot (decision 93). Set it to ${BUILT_LIVE_STEPS} or delete the line`;
  }
  if (n > o.slotVms) {
    return `run.maxLiveSteps is more than the slot VMs in vm and vm.slots: each step at once needs its own slot VM (decision 93). Create them with scripts/poc-setup.sh --slots <n>, or lower it`;
  }
  return null;
}
// ---- end decision 93 ----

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

// plan-ofs WP6a: `checkPostgresUrl`, `checkOAuthIssuer` and `isGitHubIssuer` moved to `@asf/api`
// (`host.ts`, shared with `HostConfigSchema`), and the zod `DeploySchema` with `checkE2bUrl` is
// `@asf/api`'s (`deploy.ts`); this file's own copies are gone. Both are re-exported unchanged.
export { checkE2bUrl, checkOAuthIssuer, checkPostgresUrl };

/** Decision 80: `mode: local` with no `sandbox` or `proxy` key reads them as null (nothing else changes). */
function localDeployDefaults(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const d = raw as Record<string, unknown>;
  if (d.mode !== 'local') return raw;
  return {
    ...d,
    sandbox: Object.hasOwn(d, 'sandbox') ? d.sandbox : null,
    proxy: Object.hasOwn(d, 'proxy') ? d.proxy : null,
  };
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
    // The identity-only client the CLI's device flow runs against (review M1): it must hold no
    // permission, so its token proves who the owner is and can do nothing else. Optional in the
    // schema so tests can build a config without it; `loadServiceConfig` requires it, and
    // without it every accept is refused.
    // SA/RV H-1: `slug` only names the App's page for the Security & access screen's link.
    identityApp: IdentityAppSchema.optional(),
    // SA/RV H-1: the review App, a third client whose one-use user token sends a person's own
    // review from the console. Public facts only; absent, console reviews are off.
    reviewApp: ReviewAppSchema.optional(),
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
      .object({
        sshTarget: z.string().regex(/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/),
        sshKeyPath: absPath,
        // An ssh config file for the VM (Lima picks its port at start); the owner's ~/.ssh/config
        // is then never edited (WP-16 request 2).
        sshConfigPath: absPath.optional(),
        // Decision 93: slots 2..N, one Lima VM each, built like slot 1's (written by setup
        // `--slots N`). Each VM has its own forced-command key; the ssh config file is shared.
        slots: z
          .array(
            z
              .object({ sshTarget: z.string().regex(/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/), sshKeyPath: absPath })
              .strict(),
          )
          .max(MAX_LIVE_STEPS - 1)
          .optional(),
      })
      .strict(),
    ports: z.object({ api: port, mcp: port }).strict().default({ api: DEFAULT_PORTS.api, mcp: DEFAULT_PORTS.mcp }),
    // AU-11: absent, the cap follows the mode (`defaultDailyRunCap`): a local install on the owner's
    // own seat gets a generous safety net, a cloud install keeps 10. A number here always wins.
    dailyRunCap: z.number().int().min(0).max(MAX_DAILY_RUN_CAP).optional(),
    // Decision 93: how many steps may be live at once. Absent is 1 (today's behaviour); more needs
    // local mode and that many slot VMs (`vm` plus `vm.slots`), or `parseServiceConfig` refuses it.
    run: z
      .object({ maxLiveSteps: z.number().int().min(1).max(MAX_LIVE_STEPS).default(BUILT_LIVE_STEPS) })
      .strict()
      .default({ maxLiveSteps: BUILT_LIVE_STEPS }),
    harnessBinaryPath: absPath,
    extraUsageOffConfirmedAt: z.iso.date().nullable().default(null),
    apiTokenPath: absPath,
    // The Slack door's own API token (review m2): the door a call comes through is the door whose
    // token it carries. Absent or unreadable: the Slack door cannot call the API.
    slackApiTokenPath: absPath.optional(),
    // v1.x fix-cht-shd: the team chat door's own token, read only while `DeployConfig.chat` is set.
    slackTeamApiTokenPath: absPath.optional(),
    // GH-115 part 2: the web console server's own token. Absent or unreadable: nothing passes as `console`.
    consoleApiTokenPath: absPath.optional(),
    workerId: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,64}$/)
      .default('asf-service'),
    environment: z.enum(['production', 'pilot', 'local']).default('local'),
    // Review M3: how often the session lane reads the forge. At least 30 s, so a misconfiguration
    // cannot bring back a poll on every 2-second loop iteration (the App gets 5,000 requests an hour).
    sessionPollSeconds: z.number().int().min(30).max(3600).default(60),
    // v0.3 §3.6 (written by setup's "MCP door sign-in" step, absent with `--no-oauth`): the door's
    // authorization server and the identity client a person's agent signs in with.
    oauth: z
      .object({
        issuer: z
          .string()
          .max(2048)
          .superRefine((u, c) => {
            const why = checkOAuthIssuer(u);
            if (why) c.addIssue({ code: 'custom', message: why });
          }),
        clientId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
        mode: z.enum(MCP_AUTH_MODES).optional(),
      })
      .strict()
      .optional(),
    // Remote MCP door (spec 3.1): the public listener's binding, the host file's `mcp.public` block
    // (same schema). Absent: no second listener and nothing changes. Its rules: `mcpPublicIssues`.
    mcp: z.object({ public: McpPublicHostSchema.optional() }).strict().optional(),
    // v0.3 §3.5: the pack cache (files keyed by content hash; rebuilt from the forge).
    packCacheDir: absPath.optional(),
    // AU-11 (named instances, #18): the forge's bare mirrors. Absent: ~/.local/share/asf/mirrors
    // (instance `default`, as before); setup writes a per-instance folder for any other instance.
    mirrorRoot: absPath.optional(),
    // v0.4 §3.1 step 9: whether trace export is on and the environment it names. Set by `main`
    // from the standard `OTEL_*` variables (`wiring.ts`), never from `service.yaml`
    // (`loadServiceConfig` refuses the key): no endpoint, header or key is ever held here.
    telemetry: z
      .object({ enabled: z.boolean(), environment: z.enum(['production', 'pilot', 'local']).optional() })
      .strict()
      .optional(),
    // Spike S3 (plan-v0.3 §12): each answer overridable; absent keeps the safer default.
    spikeS3: z
      .object({ settingsMayLoadMidRun: z.boolean().optional(), mcpAuthMode: z.enum(MCP_AUTH_MODES).optional() })
      .strict()
      .optional(),
    // v0.6 §5: the sandbox adapter, the run proxy and the seat box (V6-11).
    // Decision 80: a local block may leave out `sandbox` and `proxy` (local mode wires neither);
    // a cloud block still names both (null when absent), as before.
    deploy: z.preprocess(localDeployDefaults, DeploySchema).optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.ports.api !== 0 && c.ports.api === c.ports.mcp) {
      ctx.addIssue({ code: 'custom', path: ['ports'], message: 'api and mcp ports must differ' });
    }
    // Decision 47: the control repo is in the owner's own account; v0.8 (§1, §10.2; correctness
    // review 1): on a client organisation (`deploy.organisation`), in that organisation.
    const account = c.deploy?.organisation ?? c.owner.login;
    if (c.controlRepo.owner.toLowerCase() !== account.toLowerCase()) {
      ctx.addIssue({
        code: 'custom',
        path: ['controlRepo'],
        message: c.deploy?.organisation ? 'must be in deploy.organisation' : 'must be in the owner account',
      });
    }
    // Review M1: the factory App's user tokens carry its write permissions.
    if (c.identityApp && c.identityApp.clientId === c.githubApp.clientId) {
      ctx.addIssue({ code: 'custom', path: ['identityApp'], message: 'must not be the factory App' });
    }
    // v0.3 (request V3-16): an agent holds the door's bearer; a factory-App user token could
    // approve and merge, so the door's client is never the factory App.
    if (c.oauth && c.oauth.clientId === c.githubApp.clientId) {
      ctx.addIssue({ code: 'custom', path: ['oauth', 'clientId'], message: 'must not be the factory App' });
    }
    // Review v0.3-security m5: with GitHub as the issuer, the door's bearers are checked by
    // `verifyUserSession`, which takes only the identity client's tokens. Another client would sign
    // in at GitHub and then be refused at the door as `expired`, with no visible cause.
    if (c.oauth && isGitHubIssuer(c.oauth.issuer) && c.oauth.clientId !== c.identityApp?.clientId) {
      ctx.addIssue({ code: 'custom', path: ['oauth', 'clientId'], message: 'must be identityApp.clientId' });
    }
    // SA/RV H-1: a review token never passes as another client's (same rule and messages as host.yaml).
    if (c.reviewApp) {
      for (const message of reviewAppClashes(c.reviewApp, c)) {
        ctx.addIssue({ code: 'custom', path: ['reviewApp', 'clientId'], message });
      }
    }
    if (c.mcp?.public) mcpPublicIssues(c, ctx);
    // v0.6: the seat box's key is its own forced-command login, never the v0.1 runner's (request V6-6 §3).
    if (c.deploy?.seatBox && c.deploy.seatBox.sshKeyPath === c.vm.sshKeyPath) {
      ctx.addIssue({
        code: 'custom',
        path: ['deploy', 'seatBox', 'sshKeyPath'],
        message: 'must differ from vm.sshKeyPath',
      });
    }
    if (c.deploy?.proxy && c.deploy.proxy.seatPort === c.ports.mcp) {
      ctx.addIssue({ code: 'custom', path: ['deploy', 'proxy', 'seatPort'], message: 'must differ from ports.mcp' });
    }
    // Decision 93: each slot VM is its own VM with its own forced-command key.
    const slotVms = [{ sshTarget: c.vm.sshTarget, sshKeyPath: c.vm.sshKeyPath }, ...(c.vm.slots ?? [])];
    if (new Set(slotVms.map((v) => v.sshTarget)).size !== slotVms.length) {
      ctx.addIssue({ code: 'custom', path: ['vm', 'slots'], message: 'each slot VM needs its own sshTarget' });
    }
    if (new Set(slotVms.map((v) => v.sshKeyPath)).size !== slotVms.length) {
      ctx.addIssue({ code: 'custom', path: ['vm', 'slots'], message: 'each slot VM needs its own sshKeyPath' });
    }
    if (c.slackApiTokenPath !== undefined && c.slackApiTokenPath === c.apiTokenPath) {
      ctx.addIssue({ code: 'custom', path: ['slackApiTokenPath'], message: 'must differ from apiTokenPath' });
    }
    if (
      c.slackTeamApiTokenPath !== undefined &&
      (c.slackTeamApiTokenPath === c.apiTokenPath || c.slackTeamApiTokenPath === c.slackApiTokenPath)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['slackTeamApiTokenPath'],
        message: 'must differ from apiTokenPath and slackApiTokenPath',
      });
    }
    // GH-115 part 2: the console server never holds the CLI's (or another door's) token file.
    if (
      c.consoleApiTokenPath !== undefined &&
      (c.consoleApiTokenPath === c.apiTokenPath ||
        c.consoleApiTokenPath === c.slackApiTokenPath ||
        c.consoleApiTokenPath === c.slackTeamApiTokenPath)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['consoleApiTokenPath'],
        message: 'must differ from apiTokenPath, slackApiTokenPath and slackTeamApiTokenPath',
      });
    }
  });

type ParsedServiceConfig = z.output<typeof ServiceConfigSchema>;

/**
 * Remote MCP door (spec 3.1): `mcp.public`'s rules that need other keys, each naming its field. The
 * host file's refinement holds the same rules with the same messages (`HostConfigSchema`); these add
 * the ports only the service config knows (the accept page's, the hooks route's, the instance block).
 */
function mcpPublicIssues(c: ParsedServiceConfig, ctx: z.RefinementCtx): void {
  const pub = c.mcp?.public;
  if (!pub) return;
  const issue = (path: (string | number)[], message: string): void => {
    ctx.addIssue({ code: 'custom', path, message });
  };
  // The public listener rides on GitHub's own sign-in, direct, with its own App. `proxy` (§3.6's
  // fallback) is unbuilt: with the block it is refused here, by the key that sets it.
  if (!c.oauth) {
    issue(['oauth'], 'required with mcp.public (a GitHub issuer, mode: direct)');
  } else {
    if (c.oauth.issuer !== MCP_PUBLIC_ISSUER) {
      issue(['oauth', 'issuer'], `must be ${MCP_PUBLIC_ISSUER} with mcp.public`);
    }
    if (c.oauth.mode === 'proxy') issue(['oauth', 'mode'], 'must be direct with mcp.public');
    else if (c.oauth.mode === undefined && c.spikeS3?.mcpAuthMode === 'proxy') {
      issue(['spikeS3', 'mcpAuthMode'], 'must be direct with mcp.public');
    }
  }
  // The factory App's user tokens can write; the sign-in App's secret must not go to a chat app.
  const clientId = ['mcp', 'public', 'clientId'];
  if (pub.clientId === c.githubApp.clientId) issue(clientId, 'must not be the factory App');
  if (pub.clientId === c.identityApp?.clientId) issue(clientId, 'must not be identityApp.clientId');
  if (pub.clientId === c.oauth?.clientId) issue(clientId, 'must not be oauth.clientId');
  if (pub.port === 0) return;
  // The public port is the tunnel's target: any other listener there would be served to the internet.
  const port = ['mcp', 'public', 'port'];
  if (pub.port === c.ports.api || pub.port === c.ports.mcp) issue(port, 'must differ from ports.api and ports.mcp');
  if (pub.port === DEFAULT_PORTS.accept) issue(port, `must not be ${DEFAULT_PORTS.accept}, the accept page's port`);
  const accept = c.deploy?.accept ? (c.deploy.accept.listen?.port ?? DEFAULT_ACCEPT_LISTEN.port) : null;
  if (accept !== null && pub.port === accept) issue(port, 'must differ from deploy.accept.listen.port');
  if (c.deploy?.hooks && pub.port === c.deploy.hooks.listen?.port) {
    issue(port, 'must differ from deploy.hooks.listen.port');
  }
  if (c.deploy?.proxy && pub.port === c.deploy.proxy.seatPort) issue(port, 'must differ from deploy.proxy.seatPort');
  // AU-11: each instance owns a block of ports from `ports.api`; a second instance on the default
  // 7465 would take the first one's public port, and the tunnel would reach the wrong factory.
  if (c.ports.api !== 0 && (pub.port < c.ports.api || pub.port >= c.ports.api + PORT_BLOCK_STEP)) {
    issue(port, `must be in this instance's port block (ports.api to ports.api + ${PORT_BLOCK_STEP - 1})`);
  }
}

/** Validates a config object (from YAML or a test); throws `ServiceConfigError`. */
export function parseServiceConfig(raw: unknown): ServiceConfig {
  const r = ServiceConfigSchema.safeParse(raw);
  if (!r.success) {
    const fields = [...new Set(r.error.issues.map((i) => i.path.join('.') || '(root)'))];
    const notOwner = r.error.issues.some((i) => i.path[0] === 'controlRepo' && i.code === 'custom');
    const pg = r.error.issues.some((i) => i.path[0] === 'postgres' && i.code === 'custom');
    if (notOwner)
      throw new ServiceConfigError('not-owner-repo', 'the control repo is not in the owner account', fields);
    const ask = r.error.issues.some((i) => i.path[0] === 'deploy' && i.path[1] === 'ask');
    if (ask) throw new ServiceConfigError('invalid', `service config invalid: ${DEPLOY_ASK_HELP}`, fields);
    if (pg) throw new ServiceConfigError('postgres-url', 'postgres must be local, with no password in the URL', fields);
    // Remote MCP door: the block's own rules say why (fixed text, never a value).
    const door = r.error.issues
      .filter((i) => i.code === 'custom' && (i.path[0] === 'mcp' || i.message.includes('mcp.public')))
      .map((i) => `${i.path.join('.')} ${i.message}`);
    if (door.length > 0) {
      const why = [...new Set(door)].join('; ');
      throw new ServiceConfigError('invalid', `service config invalid: ${fields.join(', ')} (${why})`, fields);
    }
    throw new ServiceConfigError('invalid', `service config invalid: ${fields.join(', ')}`, fields);
  }
  // Draft decision 93: the value is the owner's, so it is refused with its reason, never clamped.
  const live = liveStepsProblem(r.data.run.maxLiveSteps, {
    local: r.data.deploy?.mode === 'local',
    slotVms: 1 + (r.data.vm.slots?.length ?? 0),
  });
  if (live) throw new ServiceConfigError('invalid', `service config invalid: ${live}`, ['run.maxLiveSteps']);
  // AU-11: the mode's default when the file sets no cap.
  return { ...r.data, dailyRunCap: r.data.dailyRunCap ?? defaultDailyRunCap(r.data.deploy?.mode) };
}

/**
 * Reads a file the service relies on for a secret or its config through the shared checked reader
 * (review m3): opened with O_NOFOLLOW|O_NONBLOCK, then checked on the descriptor (a regular file,
 * no group or other bits, owned by this user, at most 64 KiB), in a folder no one else can write.
 */
export async function readPrivateFile(path: string): Promise<Buffer> {
  try {
    return await readPrivateFileChecked(path, { maxBytes: MAX_FILE_BYTES });
  } catch (e) {
    if (!(e instanceof PrivateFileError)) throw new ServiceConfigError('not-a-file', `cannot read: ${path}`);
    switch (e.problem) {
      case 'missing':
        throw new ServiceConfigError('missing', `file not found: ${path}`);
      case 'mode':
        throw new ServiceConfigError('mode', `file mode is wider than 0600: ${path}`);
      case 'too-large':
        throw new ServiceConfigError('too-large', `file too large: ${path}`);
      case 'owner':
      case 'folder':
        throw new ServiceConfigError('mode', e.message);
      default:
        throw new ServiceConfigError('not-a-file', `not a regular file: ${path}`);
    }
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
  // v0.4 §3.1 step 9: export is configured by the standard `OTEL_*` variables only (no config block).
  if (Object.hasOwn(raw, 'telemetry')) {
    throw new ServiceConfigError(
      'invalid',
      'service config invalid: telemetry (export is set by the OTEL_* variables, not service.yaml)',
      ['telemetry'],
    );
  }
  const withDefaults = {
    apiTokenPath: join(home, LOCAL_FILES.apiToken),
    slackApiTokenPath: join(home, LOCAL_FILES.slackApiToken),
    slackTeamApiTokenPath: join(home, LOCAL_FILES.slackTeamApiToken),
    consoleApiTokenPath: join(home, LOCAL_FILES.consoleApiToken),
    // v0.3 §3.5: the pack cache (files keyed by content hash; holds no secret).
    packCacheDir: join(home, '.cache', 'asf', 'packs'),
    ...(raw as Record<string, unknown>),
  };
  const config = parseServiceConfig(expandHome(withDefaults, home));
  if (!config.identityApp) {
    throw new ServiceConfigError(
      'invalid',
      'service config invalid: identityApp (the identity-only GitHub client; run scripts/poc-setup.sh)',
      ['identityApp'],
    );
  }
  return config;
}

// ---- plan-ofs WP6a (§7.2): the applied tree's format picks the host file ----

/** `host.yaml` sits beside `service.yaml` (`~/.config/asf`, `instances/<n>`, `/etc/asf`). */
export function hostConfigPathBeside(serviceConfigPath: string): string {
  return join(dirname(serviceConfigPath), HOST_CONFIG_FILE);
}

/**
 * Loads and validates `host.yaml` (§7.2): strict `HostConfigSchema`, the same 0600 and YAML rules as
 * `service.yaml`. A missing file refuses with the command to run; a behaviour key refuses with
 * `moved-to-code`, naming each key and its destination (never a value).
 */
export async function loadHostConfig(path: string, home: string = homedir()): Promise<HostConfig> {
  let bytes: Buffer;
  try {
    bytes = await readPrivateFile(path);
  } catch (e) {
    if (e instanceof ServiceConfigError && e.code === 'missing') {
      throw new ServiceConfigError(
        'missing',
        `host config not found: ${path}. The applied factory is an OFS tree, so start reads ${HOST_CONFIG_FILE}: run \`${HOST_MIGRATE_COMMAND}\` in the control repo checkout to write it`,
      );
    }
    throw e;
  }
  let raw: unknown;
  try {
    raw = parseYaml(bytes.toString('utf8'), { schema: 'core', uniqueKeys: true, maxAliasCount: 0 });
  } catch {
    throw new ServiceConfigError('yaml', 'host config is not valid YAML');
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ServiceConfigError('invalid', 'host config is empty');
  }
  const moved = hostMovedKeys(raw);
  if (moved.length > 0) {
    const fields = moved.map((m) => m.path);
    const lines = moved.map((m) => `${m.path} -> ${m.to}`).join('; ');
    throw new ServiceConfigError(
      moved.some((m) => m.kind === 'code') ? 'moved-to-code' : 'invalid',
      `host config holds keys that live elsewhere now: ${lines}`,
      fields,
    );
  }
  const r = HostConfigSchema.safeParse(expandHome(raw, home));
  if (!r.success) {
    const fields = [...new Set(r.error.issues.map((i) => i.path.join('.') || '(root)'))];
    if (r.error.issues.some((i) => i.path[0] === 'controlRepo' && i.code === 'custom')) {
      throw new ServiceConfigError('not-owner-repo', 'the control repo is not in the owner account', fields);
    }
    if (r.error.issues.some((i) => i.path[0] === 'postgres' && i.code === 'custom')) {
      throw new ServiceConfigError('postgres-url', 'postgres must be local, with no password in the URL', fields);
    }
    throw new ServiceConfigError('invalid', `host config invalid: ${fields.join(', ')}`, fields);
  }
  // Ported from `loadServiceConfig`: optional in the schema (tests build configs without it), required
  // to start, because without the identity-only client every accept is refused.
  if (!r.data.identityApp) {
    throw new ServiceConfigError(
      'invalid',
      'host config invalid: identityApp (the identity-only GitHub client; run scripts/poc-setup.sh)',
      ['identityApp'],
    );
  }
  return r.data;
}

/** Why start refused to pick a host file (beyond the file's own `ServiceConfigError`). */
export class HostFormatError extends Error {
  override readonly name = 'HostFormatError';
  readonly code = 'config';
}

// ---- plan-ofs WP6b (§7.1a): start merges the host file with the applied code half ----

/**
 * What an OFS apply stores in `factory_state.applied_settings`: the code half of the service config
 * (`@asf/factory` `CodeSettings`) plus the two code values the merge needs that are not deploy keys.
 * JSON only; start reads it back before anything is wired (nothing is read from the forge).
 */
export interface AppliedSettings {
  schedules?: Readonly<Record<string, string>>;
  ask?: unknown;
  hookSources?: readonly unknown[];
  chat?: unknown;
  /** `x-asf.deployment`, verbatim. */
  deployment?: Readonly<Record<string, unknown>>;
  /** `x-asf.operations`, verbatim (§7.4). */
  operations?: Readonly<Record<string, unknown>>;
  /** The runner's `x-asf.sandbox` (§7.1 row 11). */
  sandbox?: Readonly<Record<string, unknown>>;
  /** `workerDefaults.harness.x-asf.digests` (§7.1 row 17). */
  harnessDigests?: Readonly<Record<string, string>>;
  /** `x-asf.models.seat.extraUsageOffConfirmedAt` (§7.1 row 37). */
  extraUsageOffConfirmedAt?: string;
  /** `workerDefaults.harness.auth.secretName`: set on a key route. */
  harnessAuthSecretName?: string;
  /**
   * `access.fromGitHub` of that version, stored only while it is on (`apply.ts` `storedSettings`). Not
   * a start setting: the merge and `restart-needed` pass over it.
   */
  accessFromGitHub?: true;
}

/** Why the host file and the applied code half do not make a service config (start refuses). */
export class HostMergeError extends Error {
  override readonly name = 'HostMergeError';
  readonly code = 'config';
  constructor(
    message: string,
    /** The code or host keys involved (never a value). */
    readonly fields: string[] = [],
  ) {
    super(message);
  }
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Review of #204: the merge is an allowlist. Only these `x-asf.deployment` keys are code's and are
 * copied as they are (each is a name, a flag, a figure or a destination `load` checked against the
 * host's trust lists); `environment`, `spikeS3`, `proxy` and `redactor` are placed key by key below.
 * Any other key (a host-only key such as `sandbox`, `seatBox`, `listen`, `organisation`, or
 * `credentials`, which profile 1 cannot express yet) refuses the merge: host keys never come from code.
 */
const DEPLOYMENT_CODE_KEYS = new Set([
  'channel',
  'clientWork',
  'depWatch',
  'dump',
  'image',
  'meter',
  'mode',
  'modelAccount',
  'openrouter',
  'pages',
  'tracker',
]);
// `modelKey` and `openrouterKey` name key files (host bindings): not code's, so they refuse.
const DEPLOYMENT_PLACED = new Set(['environment', 'spikeS3', 'proxy', 'redactor', 'accept']);
/** Code's keys of `accept` (the page URL and the OAuth client's registry name); `listen` is the host's. */
const ACCEPT_CODE_KEYS = ['url', 'oauthClient'] as const;
/** The applied-settings keys this release reads; any other refuses (a store it did not write). */
const APPLIED_KEYS = new Set([
  'schedules',
  'ask',
  'hookSources',
  'chat',
  'deployment',
  'operations',
  'sandbox',
  'harnessDigests',
  'extraUsageOffConfirmedAt',
  'harnessAuthSecretName',
  'accessFromGitHub',
]);
/** The runner's `x-asf.sandbox` keys (§7.1 row 11); `e2bUrl`, `envdUrl` and the key are the host's. */
const SANDBOX_CODE_KEYS = ['adapter', 'templateId', 'templateDigest', 'maxConcurrent', 'mirrors'] as const;
/** Code's keys of the two split blocks; the rest of each is the host's. */
const PROXY_CODE_KEYS = ['envoyDigest'] as const;
const REDACTOR_HOST_KEYS = new Set(['url', 'anonymizerUrl']);
const SPIKE_HOST_KEYS = new Set(['mcpAuthMode']);

const pick = (r: Rec, keys: readonly string[]): Rec =>
  Object.fromEntries(keys.filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
/**
 * Code keys whose secrets the host binds by name (`use: hook`, the door tokens, a key route), where
 * the legacy shape needs a credential registry entry (owner, rotatesOn) or a `modelKey` file the
 * host binding does not carry. Unspecified (§16): refused, never guessed.
 */
const NOT_MERGEABLE: Readonly<Record<string, string>> = {
  hookSources: 'webhooks/*.yaml (a hook secret needs a credential registry entry: owner, rotatesOn)',
  chat: 'integrations[type=slack].x-asf.door (its tokens need credential registry entries)',
  harnessAuthSecretName: 'workerDefaults.harness.auth.secretName (a key route: modelKey needs file and secretRef)',
};

/** The file a binding of `use` names; `undefined` when there is none. Refuses a non-file binding. */
function bindingFile(host: HostConfig, name: string | null, use: string, what: string): string | undefined {
  const entries = Object.entries(host.secrets).filter(([n, b]) => (name === null ? b.use === use : n === name));
  const [found] = entries;
  if (!found) return undefined;
  const [n, b] = found;
  if (b.use !== use)
    throw new HostMergeError(`host.yaml secrets.${n} must have use: ${use} (${what})`, [`secrets.${n}`]);
  if (b.file === undefined) {
    throw new HostMergeError(`host.yaml secrets.${n} must name a file (${what} is read from a file)`, [`secrets.${n}`]);
  }
  return b.file;
}

/**
 * §7.1a: the service config of an OFS install, from `host.yaml` (bindings, trust anchors, secret
 * bindings) and the applied code half. The result is the object `loadServiceConfig` returns for the
 * same install (P1), and it goes through `parseServiceConfig`, so every refinement holds with
 * today's messages. A code key whose secret the host bindings cannot carry into the legacy shape
 * refuses with `HostMergeError` (fail closed; see the WP6b owner questions).
 */
export function mergeHostConfig(host: HostConfig, applied: AppliedSettings, home: string = homedir()): ServiceConfig {
  const blocked = Object.keys(NOT_MERGEABLE).filter((k) => (applied as Rec)[k] !== undefined);
  if (blocked.length > 0) {
    throw new HostMergeError(
      `the applied settings use ${blocked.map((k) => NOT_MERGEABLE[k]).join('; ')}, which this release cannot start with yet`,
      blocked,
    );
  }
  const unknownApplied = Object.keys(applied).filter((k) => !APPLIED_KEYS.has(k));
  if (unknownApplied.length > 0) {
    throw new HostMergeError('the applied settings hold keys this release does not read', unknownApplied);
  }
  const deployment: Rec = isRec(applied.deployment) ? { ...applied.deployment } : {};
  const notCode = Object.keys(deployment).filter((k) => !DEPLOYMENT_CODE_KEYS.has(k) && !DEPLOYMENT_PLACED.has(k));
  const codeProxy = isRec(deployment.proxy) ? deployment.proxy : {};
  const codeRedactor = isRec(deployment.redactor) ? deployment.redactor : {};
  const codeSpike = isRec(deployment.spikeS3) ? deployment.spikeS3 : {};
  const codeAccept = isRec(deployment.accept) ? deployment.accept : {};
  notCode.push(
    ...Object.keys(codeProxy)
      .filter((k) => !(PROXY_CODE_KEYS as readonly string[]).includes(k))
      .map((k) => `proxy.${k}`),
    ...Object.keys(codeRedactor)
      .filter((k) => REDACTOR_HOST_KEYS.has(k))
      .map((k) => `redactor.${k}`),
    ...Object.keys(codeSpike)
      .filter((k) => SPIKE_HOST_KEYS.has(k))
      .map((k) => `spikeS3.${k}`),
    ...Object.keys(codeAccept)
      .filter((k) => !(ACCEPT_CODE_KEYS as readonly string[]).includes(k))
      .map((k) => `accept.${k}`),
  );
  const codeSandbox = isRec(applied.sandbox) ? applied.sandbox : undefined;
  if (codeSandbox) {
    notCode.push(
      ...Object.keys(codeSandbox)
        .filter((k) => !(SANDBOX_CODE_KEYS as readonly string[]).includes(k))
        .map((k) => `sandbox.${k}`),
    );
  }
  if (notCode.length > 0) {
    throw new HostMergeError(
      'x-asf.deployment holds keys code does not own (host keys live in host.yaml)',
      notCode.map((k) => `x-asf.deployment.${k}`),
    );
  }
  const ops: Rec = isRec(applied.operations) ? applied.operations : {};
  const appKey = bindingFile(host, GITHUB_APP_KEY_SECRET, 'github-app', 'the factory App key');
  if (appKey === undefined) throw new HostMergeError('host.yaml binds no GITHUB_APP_PRIVATE_KEY', ['secrets']);

  const deploy: Rec = {};
  for (const [k, v] of Object.entries(deployment)) if (DEPLOYMENT_CODE_KEYS.has(k)) deploy[k] = v;
  const local = deploy.mode === 'local';
  if (codeSandbox) {
    const { e2bUrl, envdUrl } = host.sandbox ?? {};
    const apiKeyPath = bindingFile(host, null, 'sandbox', 'the E2B key');
    deploy.sandbox = {
      ...pick(codeSandbox, SANDBOX_CODE_KEYS),
      ...(e2bUrl === undefined ? {} : { e2bUrl }),
      ...(envdUrl === undefined ? {} : { envdUrl }),
      ...(apiKeyPath === undefined ? {} : { apiKeyPath }),
    };
  } else if (!local) deploy.sandbox = null;
  if (host.proxy) deploy.proxy = { ...host.proxy, ...pick(codeProxy, PROXY_CODE_KEYS) };
  else if (!local) deploy.proxy = null;
  if (host.seatBox) deploy.seatBox = host.seatBox;
  if (host.organisation) deploy.organisation = host.organisation;
  if (host.listen) deploy.listen = host.listen;
  if (applied.harnessDigests) deploy.harness = { digests: applied.harnessDigests };
  if (applied.schedules) deploy.schedules = applied.schedules;
  // §6.6 "enabled = module on": with no enabled ask automation, Ask is off (fail closed; #199 Q9).
  // An enabled one is `{}`: Ask on, which `service.yaml` says by leaving `ask` out (P1: same object).
  if (applied.ask === undefined) deploy.ask = false;
  else if (!(isRec(applied.ask) && Object.keys(applied.ask).length === 0)) deploy.ask = applied.ask;
  if (deployment.accept !== undefined) deploy.accept = pick(codeAccept, ACCEPT_CODE_KEYS);
  if (isRec(deployment.redactor)) deploy.redactor = { ...codeRedactor, ...(host.redactor ?? {}) };

  const spike = isRec(deployment.spikeS3) ? codeSpike : undefined;
  const raw: Rec = {
    controlRepo: host.controlRepo,
    owner: host.owner,
    githubApp: { appId: host.githubApp.appId, clientId: host.githubApp.clientId, privateKeyPath: appKey },
    ...(host.identityApp ? { identityApp: host.identityApp } : {}),
    ...(host.reviewApp ? { reviewApp: host.reviewApp } : {}),
    postgres: host.postgres,
    vm: host.vm,
    ports: host.ports,
    ...(typeof ops.dailyRunCap === 'number' ? { dailyRunCap: ops.dailyRunCap } : {}),
    ...(typeof ops.liveSteps === 'number' ? { run: { maxLiveSteps: ops.liveSteps } } : {}),
    harnessBinaryPath: host.harnessBinaryPath,
    extraUsageOffConfirmedAt: applied.extraUsageOffConfirmedAt ?? null,
    // #199 Q7: an absent door token binding or pack cache takes `loadServiceConfig`'s default.
    apiTokenPath: bindingFile(host, null, 'door-cli', 'the CLI door token') ?? join(home, LOCAL_FILES.apiToken),
    slackApiTokenPath:
      bindingFile(host, null, 'door-slack', 'the Slack door token') ?? join(home, LOCAL_FILES.slackApiToken),
    slackTeamApiTokenPath:
      bindingFile(host, null, 'door-slack-team', 'the team door token') ?? join(home, LOCAL_FILES.slackTeamApiToken),
    consoleApiTokenPath: host.consoleApiTokenPath ?? join(home, LOCAL_FILES.consoleApiToken),
    workerId: host.workerId,
    ...(deployment.environment !== undefined ? { environment: deployment.environment } : {}),
    ...(typeof ops.sessionPollSeconds === 'number' ? { sessionPollSeconds: ops.sessionPollSeconds } : {}),
    ...(host.oauth ? { oauth: host.oauth } : {}),
    // Remote MCP door (spec 3.1): a host binding, checked again by `parseServiceConfig`'s rules.
    ...(host.mcp?.public ? { mcp: { public: host.mcp.public } } : {}),
    packCacheDir: host.packCacheDir ?? join(home, '.cache', 'asf', 'packs'),
    ...(host.mirrorRoot ? { mirrorRoot: host.mirrorRoot } : {}),
    ...(spike ? { spikeS3: spike } : {}),
    deploy,
  };
  return parseServiceConfig(raw);
}

/** What start runs on, and where it came from (§7.2). */
export interface StartConfig {
  readonly config: ServiceConfig;
  readonly format: FactoryFormat;
  /** OFS only: `host.yaml` as loaded. */
  readonly host?: HostConfig;
  /** OFS only: the applied code half start merged. */
  readonly applied?: AppliedSettings;
}

/**
 * Start's config (§7.2, R1): `service.yaml` is read as today; then the applied tree's format
 * (`factory_state.format`, read through `service.yaml`'s own `postgres.url`; unset or absent is
 * legacy) picks the file start runs on. Legacy: that config, unchanged. OFS: `host.yaml` in full,
 * which must exist and be valid, merged with `factory_state.applied_settings` (§7.1a). Nothing is
 * read from the forge before wiring.
 */
export async function loadStart(
  servicePath: string,
  readFormat: (databaseUrl: string) => Promise<FactoryFormat>,
  home: string = homedir(),
  readApplied?: (databaseUrl: string) => Promise<unknown>,
): Promise<StartConfig> {
  const legacy = await loadServiceConfig(servicePath, home);
  const format = await readFormat(legacy.postgres.url);
  if (format === 'legacy') return { config: legacy, format };
  const host = await loadHostConfig(hostConfigPathBeside(servicePath), home);
  if (!readApplied) throw new HostFormatError('the applied factory is an OFS tree, and start cannot read its settings');
  const applied = await readApplied(host.postgres.url);
  // The format is set only together with the settings (`setAppliedOfs`); one without the other is
  // a store this release did not write: refuse, never start on guessed settings.
  if (!isRec(applied)) {
    throw new HostFormatError('the applied factory is an OFS tree, but factory_state.applied_settings is not set');
  }
  // Review of #204: the stored code half is checked against the host file start reads now (it may
  // have changed since apply): every destination inside `trust.*`, no trust anchor in code.
  const trust = settingsTrustProblems((applied as AppliedSettings).deployment, host.trust);
  if (trust.length > 0) {
    throw new HostMergeError(
      `the applied settings fall outside host.yaml trust: ${trust.map((d) => d.message).join('; ')}`,
      trust.map((d) => d.path ?? d.file),
    );
  }
  return { config: mergeHostConfig(host, applied as AppliedSettings, home), format, host, applied };
}

/** `loadStart`'s config only (WP6a's entry point, kept for its callers). */
export async function loadStartConfig(
  servicePath: string,
  readFormat: (databaseUrl: string) => Promise<FactoryFormat>,
  home: string = homedir(),
  readApplied?: (databaseUrl: string) => Promise<unknown>,
): Promise<ServiceConfig> {
  return (await loadStart(servicePath, readFormat, home, readApplied)).config;
}

/** Reads the API bearer token (0600 file). Never logged. */
export async function readApiToken(path: string): Promise<string> {
  const token = (await readPrivateFile(path)).toString('utf8').trim();
  if (!API_TOKEN_RE.test(token)) throw new ServiceConfigError('token', 'the API token file holds no valid token');
  return token;
}

/**
 * The Slack door's API token (review m2), or null when no path is set or the file is absent (the
 * Slack door is then shut out). A file that exists but fails a check is an error, not a null.
 */
export async function readSlackApiToken(path: string | undefined): Promise<string | null> {
  if (path === undefined) return null;
  try {
    return await readApiToken(path);
  } catch (e) {
    if (e instanceof ServiceConfigError && e.code === 'missing') return null;
    throw e;
  }
}

/** The code half the start merge reads back (`factory_state.applied_settings`), JSON only. */
export function appliedSettingsOf(loaded: LoadedFactory, harnessAuthSecretName: string | undefined): AppliedSettings {
  const s = loaded.settings;
  const out: AppliedSettings = JSON.parse(JSON.stringify(s)) as AppliedSettings;
  if (loaded.extraUsageOffConfirmedAt !== null) out.extraUsageOffConfirmedAt = loaded.extraUsageOffConfirmedAt;
  if (harnessAuthSecretName !== undefined) out.harnessAuthSecretName = harnessAuthSecretName;
  return out;
}

/** `workerDefaults.harness.auth.secretName` of a tree's `factory.yaml` bytes, when it is a string. */
export function harnessAuthSecretNameOf(files: ReadonlyMap<string, Uint8Array>): string | undefined {
  const bytes = files.get('factory.yaml');
  if (!bytes) return undefined;
  try {
    const f = parseYaml(Buffer.from(bytes).toString('utf8')) as {
      workerDefaults?: { harness?: { auth?: { secretName?: unknown } } };
    };
    const n = f?.workerDefaults?.harness?.auth?.secretName;
    return typeof n === 'string' ? n : undefined;
  } catch {
    return undefined;
  }
}
