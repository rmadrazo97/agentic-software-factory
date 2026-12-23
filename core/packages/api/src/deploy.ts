// v0.8 (plan-v0.8 3.1, 3.2, 3.6, §5 `config.ts`): the install's own deployment fields: the
// credential registry, the dump, the two page destinations, the tracker, the listener and the
// release channel. `DeployConfig` (config.ts) holds them, each optional so a v0.7 deploy file still
// types; an absent field fails closed where it is read. Schemas are strict: inv-82's "no field for
// an `age` identity" and inv-84's "no endpoint the service reads from" hold because no such key
// parses. Values (keys, tokens, webhook secrets) never sit here: files and Compose secrets only.
import { isAbsolute, normalize } from 'node:path';
import { z } from 'zod';
import { type DeployAskConfig, DeployAskConfigSchema } from './ask.js';
import { DeployModelKeySchema, ModelAccountSchema, type OpenRouterRouteConfig } from './deploy-model.js';
import { SlackTeamChannelIdSchema, SlackWorkspaceIdSchema } from './door.js';
import { AGE_IDENTITY_MARK, AGE_RECIPIENT_RE } from './dump.js';
import { KEY_PREFIX_RE, RepoSchema } from './ids.js';
import { PresidioRedactorConfigSchema, type RedactorConfig } from './redactor.js';
import { MODEL_PROVIDERS } from './states.js';
import { TRACKER_UPDATE_MODES } from './tracker.js'; // AU-2
import { type DeploySchedules, DeploySchedulesSchema, type HooksConfig } from './triggers.js';

/**
 * A credential's registry name: what `Policy.apps.<app>.credentials` lists. v1.x (V1x design D2):
 * v0.8's pattern kept, plus CHT's refusal of a token pasted where a name belongs (`xoxb-…`,
 * `xapp-…`, `sk-ant-…`, `sk-or-…`).
 */
export const CredentialNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,62}$/)
  .refine((s) => !/^(xox[a-z]|xapp|sk-ant|sk-or)-/.test(s), { message: 'a token, not a registry name' });

/** An absolute path to a 0600 file or a Compose secret (`/run/secrets/<name>`). */
const SecretFileSchema = z
  .string()
  .regex(/^\/[A-Za-z0-9._/-]+$/)
  .refine((p) => !p.split('/').includes('..'), { message: 'no `..` segment' });

const HostSchema = z
  .string()
  .max(253)
  .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

/**
 * v0.8 agentic defence and v1.x (V1x design D2): the service-side secret kinds. One registry holds
 * them beside the run credentials, so there is one list to audit and rotate; none of them is ever
 * injected into a run (`Policy.apps.*.credentials` takes run entries only:
 * `credentials.not-for-runs`). `hook-secret` (v0.8): `hooks.sources[].secret` (at least
 * `HOOK_SECRET_MIN_BYTES`, one per source). v1.x: `github-app`, `oauth-app` (ACC's
 * `accept.oauthClient`) and the three `slack-*` (CHT's `chat.install.*`).
 */
export const SERVICE_SECRET_KINDS = [
  'github-app',
  'oauth-app',
  'slack-oauth-client',
  'slack-bot-token',
  'slack-app-token',
  'hook-secret',
] as const;
export type ServiceSecretKind = (typeof SERVICE_SECRET_KINDS)[number];
/** The service-secret kinds with a public client ID beside the secret file (v1.x). */
export const CLIENT_SECRET_KINDS = [
  'github-app',
  'oauth-app',
  'slack-oauth-client',
] as const satisfies readonly ServiceSecretKind[];
/** The service-secret kinds that are one secret value only. */
export const TOKEN_SECRET_KINDS = [
  'slack-bot-token',
  'slack-app-token',
  'hook-secret',
] as const satisfies readonly ServiceSecretKind[];
/** A `hook-secret` value is at least this many bytes (v1.x D2). */
export const HOOK_SECRET_MIN_BYTES = 32;

/** Fields every registry entry has. */
const credentialBase = {
  name: CredentialNameSchema,
  file: SecretFileSchema,
  /** Who answers for the credential at the client: a role, never a person's name. */
  owner: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  /** When it rotates, as the client's own words for it: a date or `on-departure`. */
  rotatesOn: z.string().regex(/^(?:\d{4}-\d{2}-\d{2}|on-departure)$/),
  production: z.literal(false),
};

/**
 * One run credential of the registry (3.1; identity 5, decision 7). A run gets only the names its
 * app lists, each bound to `host`, `methods` and `pathPrefixes` at the proxy (inv-79). The value
 * stays in `file`. `production` is always false: a production credential fails start, as does a
 * key with a known live prefix (identity's fixed check). v0.7's `modelKey.file` becomes `model`.
 * v0.8 agentic defence (v1.x D2): `kind` absent or `run`; absent keeps every v0.8 file parsing (X1).
 */
export const RunCredentialSchema = z
  .object({
    ...credentialBase,
    kind: z.literal('run').optional(),
    host: HostSchema,
    methods: z.array(z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'])).min(1),
    pathPrefixes: z.array(z.string().regex(/^\/[A-Za-z0-9._~/-]*$/)).min(1),
    /** The header the proxy sets, e.g. `authorization` or `x-api-key` (lower case). */
    header: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  })
  .strict();
export type RunCredential = z.infer<typeof RunCredentialSchema>;

/** v1.x (D2): an OAuth or app client the service itself uses: its public client ID; the secret in `file`. */
export const ClientSecretSchema = z
  .object({
    ...credentialBase,
    kind: z.enum(CLIENT_SECRET_KINDS),
    clientId: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
  })
  .strict();
export type ClientSecret = z.infer<typeof ClientSecretSchema>;

/** v1.x (D2): a token or shared secret the service itself uses; the value in `file`. */
export const TokenSecretSchema = z.object({ ...credentialBase, kind: z.enum(TOKEN_SECRET_KINDS) }).strict();
export type TokenSecret = z.infer<typeof TokenSecretSchema>;

/**
 * One entry of the credential registry (D2): a run credential (`kind` absent or `run`) or a
 * service-side secret. Injection fields exist on run entries only, so a service secret can never
 * be bound to a run's proxy.
 */
export const DeployCredentialSchema = z.union([RunCredentialSchema, ClientSecretSchema, TokenSecretSchema]);
export type DeployCredential = z.infer<typeof DeployCredentialSchema>;
/** A service-side registry entry (any kind but `run`). */
export type ServiceSecret = ClientSecret | TokenSecret;

/** True for a run credential: `kind` absent or `run` (D2). Only these reach a proxy. */
export function isRunCredential(c: DeployCredential): c is RunCredential {
  return c.kind === undefined || c.kind === 'run';
}

/**
 * v1.x (D2): resolves a registry name of one service-secret kind to its bytes. `undefined`: no
 * entry of that name and kind (the caller fails at start and names itself: X4). Never logged.
 */
export type SecretResolver = (name: string, kind: ServiceSecretKind) => Promise<Uint8Array | undefined>;

const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const PREFIX_RE = /^[a-z0-9][a-z0-9._-]{0,62}(\/[a-z0-9][a-z0-9._-]{0,62}){0,3}$/;
const REGION_RE = /^[a-z]{2}(-[a-z0-9]+){1,3}$/;

/**
 * `DeployConfig.dump` (plan v0.8 3.1, inv-82; request ahead-v08-ops 3). Strict: there is no field
 * for an `age` identity, a key, a token or a secret, and no string in it may hold an identity. The credential is the host's
 * instance role (limited to put, get and list on `prefix`), so the config names none. `at` is the
 * nightly time in UTC. `endpoint` is for S3-compatible storage; absent means AWS S3 in `region`.
 */
export const DeployDumpSchema = z
  .object({
    adapter: z.literal('s3'),
    bucket: z.string().regex(BUCKET_RE),
    prefix: z.string().regex(PREFIX_RE),
    region: z.string().regex(REGION_RE),
    endpoint: z
      .url({ protocol: /^https$/ })
      .refine((u) => {
        const p = new URL(u);
        return !p.username && !p.password && !p.search && !p.hash && (p.pathname === '/' || p.pathname === '');
      }, 'an origin only: no credentials, path, query or fragment')
      .optional(),
    recipients: z.array(z.string().regex(AGE_RECIPIENT_RE)).min(1).max(4),
    at: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (JSON.stringify(c).toUpperCase().includes(AGE_IDENTITY_MARK)) {
      ctx.addIssue({ code: 'custom', message: 'an age identity never belongs in the host config (inv-82)' });
    }
  });
export type DeployDump = z.infer<typeof DeployDumpSchema>;

/** One page destination: an outbound, write-only webhook (inv-84). The secret part stays in `file`. */
export const DeployPageSchema = z
  .object({ url: z.url({ protocol: /^https$/ }), file: SecretFileSchema.optional() })
  .strict();
/** `pages: [ours, client]`: every page goes to both (inv-83). */
export const DeployPagesSchema = z.object({ ours: DeployPageSchema, client: DeployPageSchema }).strict();
export type DeployPages = z.infer<typeof DeployPagesSchema>;

/** The tracker door (3.2): one tracker repo, polled on one label; keys `<keyPrefix>-<n>`. */
export const DeployTrackerSchema = z
  .object({
    adapter: z.literal('github-issues'),
    repo: RepoSchema,
    label: z.string().regex(/^[a-z][a-z0-9-]{0,49}$/),
    keyPrefix: z.string().regex(KEY_PREFIX_RE),
    // AU-2 (proposed decision 87): status comments on an item's issue. Absent: none (today).
    updates: z.enum(TRACKER_UPDATE_MODES).optional(),
  })
  .strict();
export type DeployTracker = z.infer<typeof DeployTrackerSchema>;
export const DEFAULT_TRACKER_LABEL = 'factory';
export const DEFAULT_KEY_PREFIX = 'GH';

/**
 * Where the API and MCP doors bind (3.1; request ahead-v08-people 2): `host` an IP literal, loopback
 * or private (RFC 1918, RFC 6598, fc00::/7), never `0.0.0.0`, `::`, link-local or public (checked at
 * start by V8-8's `checkListen`); `names` the DNS names people use, allowed in `Host`. No public
 * listener *(ours)*. Absent: loopback only, as before v0.8.
 */
export const DeployListenSchema = z
  .object({
    host: z.union([z.ipv4(), z.ipv6()]),
    names: z.array(z.string().regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)).max(8),
  })
  .strict();
export type DeployListen = z.infer<typeof DeployListenSchema>;

/** The release channel the install follows (3.6): `stable` only until a canary ring exists. */
export const RELEASE_CHANNELS = ['stable'] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

/**
 * The image the install runs (3.1, 3.6; request ahead-v08-kit 4): the client's mirror of it and the
 * promoted digest, never a tag. `repository` is `<registry>/<name>` (the mirror job's
 * `FACTORY_MIRROR_IMAGE`, the same pattern: `packs/kit` tests the two agree); `digest` the one in the
 * client's `factory-release.yaml`, which only a merged pull request changes. The host runs
 * `<repository>@<digest>`.
 */
export const IMAGE_REPOSITORY_RE = /^[a-z0-9][a-z0-9.-]*(:[0-9]+)?(\/[a-z0-9][a-z0-9._-]*)+$/;
export const IMAGE_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
export const DeployImageSchema = z
  .object({
    repository: z.string().max(255).regex(IMAGE_REPOSITORY_RE),
    digest: z.string().regex(IMAGE_DIGEST_RE),
  })
  .strict();
export type DeployImage = z.infer<typeof DeployImageSchema>;

// ---- Decision 80: `deploy.mode: local` (the owner's Mac; decisions 47, 66, 69, 79) ----

/**
 * Where the install runs. `cloud` (also when `mode` is absent): today's path, the E2B microVM, Envoy
 * and the seat box or a key route, with every v0.6+ check. `local`: the owner's own machine, the
 * Lima VM sandbox (`poc-vm`, open egress, decision 66), the seat route only (decision 69), the
 * owner's own repos and GitHub Issues on the owner's repo (decision 80). Never client work: start-up
 * refuses local mode unless `clientWork` is the literal `false` (`service/src/local-mode.ts`).
 */
export const DEPLOY_MODES = ['cloud', 'local'] as const;
export type DeployMode = (typeof DEPLOY_MODES)[number];

/** The mode a deploy block names (absent: `cloud`, today's behaviour). */
export function deployModeOf(d: { mode?: DeployMode | undefined } | null | undefined): DeployMode {
  return d?.mode === 'local' ? 'local' : 'cloud';
}

/**
 * What local mode sets aside (decision 66; shown by health, status, the digest and the start-up
 * log): no microVM (runs share one Lima VM, isolation `poc-vm`), open egress (no run proxy), and the
 * `claude` login in the same VM as the agent's commands.
 */
export const LOCAL_MODE_PROTECTIONS_OFF = ['microvm', 'egress-proxy', 'login-separation'] as const;
export type LocalModeProtectionOff = (typeof LOCAL_MODE_PROTECTIONS_OFF)[number];
/** Fixed text per protection set aside (doors print these; never a host, path or name). */
export const LOCAL_MODE_PROTECTION_TEXT: Readonly<Record<LocalModeProtectionOff, string>> = Object.freeze({
  microvm: 'no microVM: every run shares one Lima VM (poc-vm)',
  'egress-proxy': 'open egress: no run proxy',
  'login-separation': 'the claude login is in the same VM as agent commands',
});

/**
 * The run proxy local mode wires (`@asf/sandbox-poc`'s `OpenLocalProxy`): it starts nothing and
 * enforces nothing (egress is open, decision 66); the sandbox gate accepts it in local mode only.
 */
export const LOCAL_OPEN_PROXY_ADAPTER = 'open-local';

/** Health, `status` and the digest in local mode (absent in cloud mode). */
export const LocalModeViewSchema = z
  .object({
    mode: z.literal('local'),
    route: z.literal('seat'),
    protectionsOff: z.array(z.enum(LOCAL_MODE_PROTECTIONS_OFF)).min(1),
  })
  .strict();
export type LocalModeView = z.infer<typeof LocalModeViewSchema>;

/** The local-mode view (the same in every door). */
export function localModeView(): LocalModeView {
  return { mode: 'local', route: 'seat', protectionsOff: [...LOCAL_MODE_PROTECTIONS_OFF] };
}

/** One line for a door: `LOCAL MODE (seat route; off: ...)`. Fixed text only. */
export function localModeLine(v: LocalModeView): string {
  return `LOCAL MODE (${v.route} route; owner's own repos only; off: ${v.protectionsOff
    .map((p) => LOCAL_MODE_PROTECTION_TEXT[p])
    .join('; ')})`;
}
/**
 * v1.x ACC (V1x contracts design §3): `DeployConfig.accept`. `url` is the accept page's public
 * origin, which the link and every Host/Origin check use. `oauthClient` names the identity-only
 * client's registry entry (kind `github-app` or `oauth-app`, D2): never a value, never the factory
 * App. `listen` *(ours)*: the page binds loopback only; anything in front of it (a TLS proxy, a
 * tunnel) is the operator's and forwards `url`'s Host. Present and invalid fails start, naming
 * `accept` (X4). Absent: no page route is bound.
 */
export const AcceptDeployConfigSchema = z
  .object({
    url: z.url(),
    oauthClient: CredentialNameSchema,
    listen: z
      .object({
        host: z.enum(['127.0.0.1', '::1']),
        port: z.number().int().min(1).max(65535),
      })
      .strict()
      .optional(),
  })
  .strict();
export type AcceptDeployConfig = z.infer<typeof AcceptDeployConfigSchema>;

/** The accept page's default listener *(ours)*: next to the API and MCP ports (`DEFAULT_PORTS.accept`). */
export const DEFAULT_ACCEPT_LISTEN = { host: '127.0.0.1', port: 7463 } as const;

// ---- v1.x CHT (V1x contracts design §4): the team chat door's config ----

/** The credential-registry kinds `DeployConfig.chat.install` names (D2's service-secret kinds). */
export const CHAT_CREDENTIAL_KINDS = {
  oauthClient: 'slack-oauth-client',
  botToken: 'slack-bot-token',
  appToken: 'slack-app-token',
} as const;

/** Most channels the team door reads mentions in *(ours)*. */
export const CHAT_CHANNELS_MAX = 50;

/**
 * `DeployConfig.chat` (CHT). `workspace`: the one Slack workspace the door serves; `install.*`:
 * registry names (kinds in `CHAT_CREDENTIAL_KINDS`), never values (decision 71: the client's own
 * app, installed by the client's admin; its tokens stay in the client's registry); `channels`
 * *(ours)*: which channels are read when `factory.yaml` turns `chat.history` on (decision 73:
 * absent or empty reads every channel the bot is in; a list narrows it). With history off (the
 * default, decision 65) only `/factory` in a DM is read and the list is ignored. It needs
 * `DeployConfig.accept` (the link page and install callback are ACC's page): start refuses
 * `chat` without it, naming `chat door` (X4).
 */
export const ChatDeployConfigSchema = z
  .object({
    kind: z.literal('slack'),
    workspace: SlackWorkspaceIdSchema,
    install: z
      .object({
        oauthClient: CredentialNameSchema,
        botToken: CredentialNameSchema,
        appToken: CredentialNameSchema,
      })
      .strict(),
    channels: z.array(SlackTeamChannelIdSchema).max(CHAT_CHANNELS_MAX).optional(),
  })
  .strict();
export type ChatDeployConfig = z.infer<typeof ChatDeployConfigSchema>;

/** The v0.8 deployment fields, as `DeployConfig` holds them. Each absent: fails closed where read. */
export interface DeployLaunchFields {
  /** The one GitHub organisation this install serves (inv-84: nothing of ours reaches two clients). */
  organisation?: string;
  credentials?: DeployCredential[];
  dump?: DeployDump;
  pages?: DeployPages;
  tracker?: DeployTracker;
  listen?: DeployListen;
  channel?: ReleaseChannel;
  /** The image pin (`DeployImageSchema`); absent: no pin is known, so none can be checked (V8-11). */
  image?: DeployImage;

  // ---- v0.8 agentic defence (plan-v0.8-security §4): each absent is its module off ----

  /** TRG: the inbound endpoint (`HooksConfig`). Absent (or no source): no listener is bound. */
  hooks?: HooksConfig;
  /**
   * The dependency watch (`DepWatchConfigSchema`). Absent: the defaults (`DEP_WATCH_DEFAULTS`)
   * where `security-update` is merged for an app (call 3); the watch itself is VS-4's and VS-6's.
   */
  depWatch?: DepWatchConfig;

  // ---- v1.x (V1x contracts design §3): each absent is its module off (inv-X-1, X-3) ----

  /** ACC: the accept page (`AcceptDeployConfigSchema`). Absent: no page route is bound. */
  accept?: AcceptDeployConfig;
  /** TRG (v1.x clock half): lane name → cron (`DeploySchedulesSchema`). Absent: no clock tick runs. */
  schedules?: DeploySchedules;
  /** `false`: nobody can ask. Else `ask` is on while the pinned core pack holds `core:answer`. */
  ask?: DeployAskConfig;
  /**
   * CHT (wave 2): the team chat door (`ChatDeployConfigSchema`); needs `accept`. Absent: the v0.1
   * pinned DM door only; nothing of CHT loads and no team action is served.
   */
  chat?: ChatDeployConfig;
  /**
   * PRS (wave 3): the redactor run on every text field before triage reads it
   * (`PresidioRedactorConfigSchema`). Absent: `maskRedactor`, the built-in mask only.
   */
  redactor?: RedactorConfig;
}

/**
 * v0.8 agentic defence: `DeployConfig.depWatch`. `hourUtc`: the daily run; `osv`: false refuses the
 * host (`api.osv.dev`, call 3); `privatePrefixes`: package-name prefixes never sent anywhere (review
 * A9), on top of the rows the lockfile marks as not from a public registry.
 */
export const DepWatchConfigSchema = z
  .object({
    hourUtc: z.number().int().min(0).max(23),
    osv: z.boolean(),
    privatePrefixes: z.array(z.string().regex(/^[A-Za-z0-9@][A-Za-z0-9@/._~+:-]{0,213}$/)).max(32),
    /**
     * VS-6: the pinned OSV-Scanner image's digest (`sha256:<64 hex>`, `OSV_SCANNER_PIN`). Absent: the
     * scanner is not wired, so the watch is off (it never runs an unpinned scanner).
     */
    scannerDigest: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
export type DepWatchConfig = z.infer<typeof DepWatchConfigSchema>;
/** *(ours)* The watch's defaults. */
export const DEP_WATCH_DEFAULTS = { hourUtc: 4, osv: true, privatePrefixes: [] } as const satisfies DepWatchConfig;

// ---- plan-ofs WP2a (§6.3): the zod deploy schema, copied verbatim from `service/src/config.ts` ----
// Since WP6a this is the only copy: the service's `ServiceConfigSchema.deploy` uses it, and its own
// copy is gone. `@asf/factory` does not validate `x-asf.deployment` with it: this is the host-era
// (legacy `service.yaml`) shape; `host.ts` holds the host half of an OFS install.

const absPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => isAbsolute(p) && normalize(p) === p && !p.includes('\0'), 'must be a normalised absolute path');

/**
 * v0.6: `deploy.sandbox.e2bUrl`, the E2B Embed control plane (and `envdUrl`): http(s), no credentials, query or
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
export const DeploySchema = z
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
        // Where a microVM's own daemon (envd) answers when Embed has no wildcard domain; same rules.
        envdUrl: z
          .string()
          .max(2048)
          .superRefine((u, c) => {
            const why = checkE2bUrl(u);
            if (why) c.addIssue({ code: 'custom', message: why });
          })
          .optional(),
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
