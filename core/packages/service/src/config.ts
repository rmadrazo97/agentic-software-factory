// `~/.config/asf/service.yaml` (plan §3): the service's own configuration. It names files that
// hold secrets (App key, API token, ssh key) and never a secret itself; every file it names, and
// the config file itself, must be 0600 (or narrower) and a regular file.
import { homedir } from 'node:os';
import { isAbsolute, join, normalize } from 'node:path';
import {
  AcceptDeployConfigSchema,
  ChatDeployConfigSchema,
  DEFAULT_PORTS,
  DEPLOY_ASK_HELP,
  DEPLOY_MODES,
  DeployAskConfigSchema,
  DeployCredentialSchema,
  DeployDumpSchema,
  DeployImageSchema,
  DeployListenSchema,
  DeployModelKeySchema,
  DeployPagesSchema,
  DeploySchedulesSchema,
  DeployTrackerSchema,
  DepWatchConfigSchema,
  type HooksConfig,
  LOCAL_FILES,
  LOOPBACK_HOST,
  MCP_AUTH_MODES,
  MODEL_PROVIDERS,
  ModelAccountSchema,
  type OpenRouterRouteConfig,
  PresidioRedactorConfigSchema,
  PrivateFileError,
  RELEASE_CHANNELS,
  RepoSchema,
  readPrivateFileChecked,
} from '@asf/api';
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

/**
 * v0.3 §3.6: the MCP door's authorization server. `https`, or loopback `http` (the fake IdP in
 * tests), with no credentials, query or fragment; the MCP door refuses anything else at start.
 */
export function checkOAuthIssuer(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'not a URL';
  }
  if (url.username !== '' || url.password !== '') return 'holds credentials';
  if (url.search !== '' || url.hash !== '') return 'has a query or fragment';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && url.hostname === LOOPBACK_HOST) return null;
  return 'must be https (or http on 127.0.0.1)';
}

/** True when the issuer is GitHub's own authorization server (any other is a test server). */
function isGitHubIssuer(raw: string): boolean {
  try {
    return new URL(raw).hostname.toLowerCase() === 'github.com';
  } catch {
    return false;
  }
}

/**
 * v0.6: `deploy.sandbox.e2bUrl`, the E2B Embed control plane: http(s), no credentials, query or
 * fragment (the key, when Embed needs one, is in the 0600 file `apiKeyPath`, never in the URL).
 */
export function checkE2bUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'not a URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'must be http(s)';
  if (url.username !== '' || url.password !== '') return 'holds credentials';
  if (url.search !== '' || url.hash !== '') return 'has a query or fragment';
  return null;
}

/** A lowercase DNS name of two or more labels (a mirror host): no IP literal, port, path or `*`. */
const DNS_NAME_RE =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/**
 * Review m1: the address Envoy's listeners bind is one unicast address: never the wildcard
 * (0.0.0.0/8), which would make each run's listeners a relay for anyone who reaches this host, nor
 * multicast, reserved or broadcast. Loopback stays allowed: it widens nothing (the end-to-end
 * suite binds there); on a KVM host no microVM reaches it, so no step would start.
 */
function listenHostProblem(a: string): string | null {
  const first = Number(a.split('.')[0]);
  if (first === 0) return 'must not be 0.0.0.0 (or 0.0.0.0/8): bind one address the microVMs reach';
  if (first >= 224) return 'must be a unicast address';
  return null;
}
/** A pin: `sha256:<64 hex>`. */
const SHA256_PIN_RE = /^sha256:[0-9a-f]{64}$/;
/** A template ID or build as E2B issues it (the adapter checks the same). */
const TEMPLATE_RE = /^[A-Za-z0-9._@:-]{1,128}$/;

/**
 * v0.6 §5 (`DeployConfig`): the sandbox adapter, the run proxy and the seat box. Paths, pins and
 * addresses only, never a secret. The block may be absent or null here (a v0.5 config parses), but
 * wiring refuses to start without `sandbox`, `proxy` and `seatBox` (review M3): ring 0 stays on the
 * v0.5 release until the owner's real conformance run (plan §10 check 2, V6-12).
 */
const DeploySchema = z
  .object({
    // Decision 80: `local` wires the Lima VM, the seat route and the owner's own repos only; absent
    // is `cloud` (today's path). `local-mode.ts` refuses the start on anything local mode excludes.
    mode: z.enum(DEPLOY_MODES).optional(),
    // Decision 80: local mode needs the literal `false` (absent: unknown, refused).
    clientWork: z.boolean().optional(),
    sandbox: z
      .object({
        adapter: z.literal('e2b'),
        e2bUrl: z
          .string()
          .max(2048)
          .superRefine((u, c) => {
            const why = checkE2bUrl(u);
            if (why) c.addIssue({ code: 'custom', message: why });
          }),
        templateId: z.string().regex(TEMPLATE_RE),
        templateDigest: z.string().regex(TEMPLATE_RE),
        // Spike RT-2: one microVM per service today (the sandbox slot holds it).
        maxConcurrent: z.number().int().min(1).max(64),
        mirrors: z.array(z.string().regex(DNS_NAME_RE)).max(64),
        apiKeyPath: absPath.optional(),
      })
      .strict()
      .nullable(),
    proxy: z
      .object({
        envoyBin: absPath,
        envoyDigest: z.string().regex(SHA256_PIN_RE),
        listenHost: z
          .string()
          .regex(IPV4_RE)
          .superRefine((a, c) => {
            const why = listenHostProblem(a);
            if (why) c.addIssue({ code: 'custom', message: why });
          }),
        seatPort: z.number().int().min(1).max(65535),
        // Request V6-5: never root (the host firewall is keyed on this uid).
        envoyUser: z
          .object({
            uid: z
              .number()
              .int()
              .min(1)
              .max(2 ** 31 - 2),
            gid: z
              .number()
              .int()
              .min(1)
              .max(2 ** 31 - 2),
          })
          .strict(),
        runRoot: absPath,
      })
      .strict()
      .nullable(),
    seatBox: z
      .object({
        sshTarget: z.string().regex(/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/),
        sshKeyPath: absPath,
        // Review m9: the seat box's address as a microVM would reach it; every `create` probes it.
        address: z.string().regex(IPV4_RE).optional(),
      })
      .strict()
      .optional(),
    // v0.7 (plan-v0.7 3.1, 3.2, 3.4, 3.5; request V7-10b §4): the key route's deployment facts,
    // paths, names and figures only, never a key.
    modelKey: DeployModelKeySchema.optional(),
    // v0.7 review fix W1: route `openrouter`'s own key file.
    openrouterKey: DeployModelKeySchema.optional(),
    modelAccount: ModelAccountSchema.optional(),
    harness: z
      .object({ digests: z.record(z.string().regex(/^\d+\.\d+\.\d+$/), z.string().regex(SHA256_PIN_RE)) })
      .strict()
      .optional(),
    meter: z
      .object({ usage: z.partialRecord(z.enum(MODEL_PROVIDERS), z.boolean()) })
      .strict()
      .optional(),
    // Checked in full by route-key's loader at wiring (`openRouterRoute`); the route is off unless it passes.
    openrouter: z
      .custom<OpenRouterRouteConfig>((v) => v !== null && typeof v === 'object' && !Array.isArray(v))
      .optional(),
    // v0.8 (plan-v0.8 3.1, 3.2, 3.6; requests V8-9 §3, V8-11 §4): the install's own fields, names,
    // paths, addresses and pins only, never a value. Each schema is api's (strict: no field for an
    // `age` identity, inv-82; no endpoint the service reads from, inv-84).
    organisation: z
      .string()
      .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/)
      .optional(),
    credentials: z.array(DeployCredentialSchema).max(64).optional(),
    dump: DeployDumpSchema.optional(),
    pages: DeployPagesSchema.optional(),
    tracker: DeployTrackerSchema.optional(),
    listen: DeployListenSchema.optional(),
    channel: z.enum(RELEASE_CHANNELS).optional(),
    image: DeployImageSchema.optional(),
    // v0.8 agentic defence (plan-v0.8-security §4): names, hours and prefixes only. `hooks` is checked
    // in full by `@asf/webhooks`' loader at wiring (VS-1); absent, no listener is bound (inv-X-1).
    hooks: z.custom<HooksConfig>((v) => v !== null && typeof v === 'object' && !Array.isArray(v)).optional(),
    depWatch: DepWatchConfigSchema.optional(),
    // v1.x wave 1 (plan-v1.x §4; the start-up refusals lifted only for these three): each module is
    // off while its key is absent (inv-X-1), and a present but wrong one refuses the start, naming
    // the module (X-4). ACC: the accept page (`accept/`, `@asf/accept-screen` loaded by wiring only
    // when set). TRG: the clock (`triggers/clock.ts`; each cron is parsed at start). `ask` is
    // the owner's no: `false` is off, left out or an older block is the pinned core pack's to decide.
    accept: AcceptDeployConfigSchema.optional(),
    schedules: DeploySchedulesSchema.optional(),
    ask: DeployAskConfigSchema.optional(),
    // ---- v1.x PRS (wave 3): the redactor in front of triage. Absent: the built-in mask only, nothing
    // loaded (inv-X-1, X-2); `@asf/redactor-presidio` is loaded by `wiring.redactorFor` only when set.
    // A present but wrong block (a public host, an unknown field, no `request.text`) refuses the
    // start, naming `redactor` (X-4). ----
    redactor: PresidioRedactorConfigSchema.optional(),
    // ---- end v1.x PRS ----
    // v1.x wave 2, CHT (the `chat` start-up refusal lifted): the team chat door. Off while absent
    // (nothing of `@asf/chat-team` is loaded, no route is bound, `chat_links` stays empty); present,
    // it needs `accept` (the link page and the install run on ACC's page) and its registry entries,
    // checked at wiring (`resolveChat`), and a wrong one refuses the start naming `chat door` (X-4).
    chat: ChatDeployConfigSchema.optional(),
  })
  .strict()
  .superRefine((d, c) => {
    // Candidate A (3.4): the microVM holds no harness, so a sandbox without its seat box runs
    // nothing. v0.7: a key-route deployment (`modelKey`) runs the harness in the microVM and never
    // builds a seat box (inv-64).
    if (d.sandbox && !d.seatBox && !d.modelKey)
      c.addIssue({ code: 'custom', path: ['seatBox'], message: 'required with sandbox (or modelKey, v0.7)' });
    if (d.modelKey && d.seatBox)
      c.addIssue({ code: 'custom', path: ['seatBox'], message: 'a key-route deployment builds no seat box (inv-64)' });
    if (d.sandbox && !d.proxy) c.addIssue({ code: 'custom', path: ['proxy'], message: 'required with sandbox' });
  });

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
    identityApp: z
      .object({
        clientId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
        kind: z.enum(['github-app', 'oauth-app']).default('github-app'),
      })
      .strict()
      .optional(),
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
