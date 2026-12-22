// plan-ofs WP6a (§7.2, §7.3): `host.yaml`, the host half of the service config once the applied tree
// is OFS. It holds only bindings (where this machine keeps something), trust anchors (what the
// control repo must not assert about itself), the `trust.*` destination allowlists and the typed
// secret bindings. A behaviour key here is refused with `moved-to-code`, naming its destination
// (`HOST_MOVED_KEYS`, table-driven from §7.1). Nothing in this file reads a secret value.
//
// The legacy `service.yaml` (`ServiceConfigSchema` in the service) stays byte-for-byte as it was:
// the applied tree's format picks which file start reads (§7.2), and no value is compared.
import { isAbsolute, normalize } from 'node:path';
import { z } from 'zod';
import { DeployListenSchema, DeploySchema } from './deploy.js';
import { SecretRefSchema } from './deploy-model.js';
import { RepoSchema } from './ids.js';
import { DEFAULT_PORTS, LOOPBACK_HOST } from './local.js';
import { MCP_AUTH_MODES } from './mcp.js';
import { PresidioRedactorConfigSchema } from './redactor.js';
import { checkPublicHostname, MCP_PUBLIC_DEFAULT_PORT, MCP_PUBLIC_ISSUER } from './remote-mcp.js';

/** The file name of the host half, beside `service.yaml` (`~/.config/asf`, per instance, `/etc/asf`). */
export const HOST_CONFIG_FILE = 'host.yaml';
/** The legacy file name. */
export const LEGACY_SERVICE_CONFIG_FILE = 'service.yaml';
/** What the owner runs when `host.yaml` is missing (§7.2). */
export const HOST_MIGRATE_COMMAND = 'factory migrate --write';

/** The applied tree's format (`factory_state.format`; unset is legacy). It picks the host file. */
export const FACTORY_FORMATS = ['legacy', 'ofs'] as const;
export type FactoryFormat = (typeof FACTORY_FORMATS)[number];

// ---- shared checks (moved here from `service/src/config.ts`, which re-exports them) ----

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
export function isGitHubIssuer(raw: string): boolean {
  try {
    return new URL(raw).hostname.toLowerCase() === 'github.com';
  } catch {
    return false;
  }
}

const absPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => isAbsolute(p) && normalize(p) === p && !p.includes('\0'), 'must be a normalised absolute path');
const port = z.number().int().min(0).max(65535);
const loginRe = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const clientIdRe = /^[A-Za-z0-9._-]{1,64}$/;
const sshTargetRe = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/;

/** `controlRepo`: `{owner, name}` or `owner/name` (the same two forms `service.yaml` takes). */
export const ControlRepoSchema = z.union([
  RepoSchema,
  z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/)
    .transform((s) => {
      const [owner = '', name = ''] = s.split('/');
      return { owner, name };
    }),
]);

/**
 * A GitHub App's slug, as in `https://github.com/apps/<slug>`: lowercase letters, digits and
 * hyphens. Only ever used to build a link to the App's page, never to call GitHub.
 */
export const GitHubAppSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

/**
 * `identityApp` (row 33): the sign-in App, a client with no permission. `slug` (SA/RV H-1) only
 * names its page for the Security & access screen's link; absent, the link goes to the Apps list.
 */
export const IdentityAppSchema = z
  .object({
    clientId: z.string().regex(clientIdRe),
    kind: z.enum(['github-app', 'oauth-app']).default('github-app'),
    slug: GitHubAppSlugSchema.optional(),
  })
  .strict();

/**
 * `reviewApp` (SA/RV H-1): the review App, a third GitHub App (`pull_requests: write`, nothing
 * else, device flow off) whose one-use user token sends a person's own review from the console.
 * Public facts only: its client secret stays on the console host, never in this file.
 */
export const ReviewAppSchema = z
  .object({
    clientId: z.string().regex(clientIdRe),
    slug: GitHubAppSlugSchema.optional(),
  })
  .strict();
export type ReviewApp = z.infer<typeof ReviewAppSchema>;

/** The other clients the review App's client ID must not be (one client, one token class). */
export interface ReviewAppPeers {
  readonly githubApp: { readonly clientId: string };
  readonly identityApp?: { readonly clientId: string } | undefined;
  readonly oauth?: { readonly clientId: string } | undefined;
  /** The remote MCP door's own App (`mcp.public`, spec 3.1). */
  readonly mcp?: { readonly public?: { readonly clientId: string } | undefined } | undefined;
}

/**
 * Why `reviewApp.clientId` is refused, with its message, or none. A review token must never pass as
 * the factory App's (it can write), the sign-in App's (identity) or the MCP door's (an agent holds it).
 */
export function reviewAppClashes(reviewApp: ReviewApp, peers: ReviewAppPeers): string[] {
  const out: string[] = [];
  if (reviewApp.clientId === peers.githubApp.clientId) out.push('must not be the factory App');
  if (reviewApp.clientId === peers.identityApp?.clientId) out.push('must not be identityApp.clientId');
  if (reviewApp.clientId === peers.oauth?.clientId) out.push('must not be oauth.clientId');
  if (reviewApp.clientId === peers.mcp?.public?.clientId) out.push('must not be mcp.public.clientId');
  return out;
}

/** Decision 93: slot VMs 2..N; at most `MAX_LIVE_STEPS - 1` (the service's constant, 4). */
export const MAX_SLOT_VMS = 3;

// ---- §7.3: typed secret bindings ----

/** Every use a binding may declare (§7.3). */
export const SECRET_USES = [
  'run',
  'model',
  'hook',
  'sandbox',
  'dump',
  'github-app',
  'oauth-app',
  'slack-bot',
  'slack-app',
  'slack-oauth',
  'door-cli',
  'door-slack',
  'door-slack-team',
] as const;
export type SecretUse = (typeof SECRET_USES)[number];

/** Uses only host keys may reference: code can never name a binding of these (§7.3). */
export const SERVICE_SECRET_USES = [
  'github-app',
  'oauth-app',
  'slack-bot',
  'slack-app',
  'slack-oauth',
  'door-cli',
  'door-slack',
  'door-slack-team',
] as const satisfies readonly SecretUse[];

/** The code slots that may name a secret, and the one use each takes (§7.3's table). */
export const CODE_SECRET_SLOT_USES = {
  'x-asf.deployment.credentials[].secret': 'run',
  'workerDefaults.harness.auth.secretName': 'model',
  'webhooks/*.yaml secretName': 'hook',
  'x-asf.deployment.dump credentials': 'dump',
  'runner sandbox key': 'sandbox',
} as const satisfies Readonly<Record<string, SecretUse>>;

/** Door token uses: one binding each at most, never sharing a file (the `*TokenPath` rules ported). */
export const DOOR_SECRET_USES = ['door-cli', 'door-slack', 'door-slack-team'] as const satisfies readonly SecretUse[];

/** A secret's name, as code names it: `NPM_READ_TOKEN` (§7.3: `^[A-Z][A-Z0-9_]*$`). */
export const SecretNameSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/);
/** A DNS name a run credential may be sent to (the registry's `host` pattern). */
const BindingHostSchema = z
  .string()
  .max(253)
  .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

/**
 * One binding: where the value is (exactly one of `file`, `env`, `secretRef`), its declared `use`,
 * and for `use: run` the hosts it may be sent to. `clientId`: the public client ID beside a client
 * secret (`oauth-app`, `slack-oauth`), as the legacy registry's client entries hold it.
 */
export const SecretBindingSchema = z
  .object({
    file: absPath.optional(),
    env: z
      .string()
      .regex(/^[A-Z_][A-Z0-9_]{0,127}$/)
      .optional(),
    secretRef: SecretRefSchema.optional(),
    use: z.enum(SECRET_USES),
    hosts: z.array(BindingHostSchema).min(1).max(16).optional(),
    clientId: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,128}$/)
      .optional(),
  })
  .strict()
  .superRefine((b, c) => {
    const where = [b.file, b.env, b.secretRef].filter((v) => v !== undefined).length;
    if (where !== 1) c.addIssue({ code: 'custom', message: 'name exactly one of file, env and secretRef' });
    if (b.use === 'run' && b.hosts === undefined) {
      c.addIssue({ code: 'custom', path: ['hosts'], message: 'required with use: run' });
    }
    if (b.use !== 'run' && b.hosts !== undefined) {
      c.addIssue({ code: 'custom', path: ['hosts'], message: 'only a use: run binding lists hosts' });
    }
    if (b.clientId !== undefined && b.use !== 'oauth-app' && b.use !== 'slack-oauth') {
      c.addIssue({ code: 'custom', path: ['clientId'], message: 'only an oauth-app or slack-oauth binding has one' });
    }
  });
export type SecretBinding = z.infer<typeof SecretBindingSchema>;

/** `secrets`: name → binding. */
export const SecretBindingsSchema = z.record(SecretNameSchema, SecretBindingSchema);
export type SecretBindings = z.infer<typeof SecretBindingsSchema>;

/** The factory App's private key binding name (§7.1 row 33). */
export const GITHUB_APP_KEY_SECRET = 'GITHUB_APP_PRIVATE_KEY';

// ---- §7.2: `trust.*`, the destination allowlists code is checked against ----

/** An https origin: scheme, host and port only. */
const HttpsOriginSchema = z.url({ protocol: /^https$/ }).refine((u) => {
  const p = new URL(u);
  return !p.username && !p.password && !p.search && !p.hash && (p.pathname === '/' || p.pathname === '');
}, 'an https origin only: no credentials, path, query or fragment');

/** A dump sink the code's `dump` must fall inside: the bucket, the endpoint (absent: AWS S3), the recipients. */
export const TrustDumpSinkSchema = z
  .object({
    bucket: DeploySchema.shape.dump.unwrap().shape.bucket,
    endpoint: HttpsOriginSchema.optional(),
    recipients: DeploySchema.shape.dump.unwrap().shape.recipients,
  })
  .strict();
export type TrustDumpSink = z.infer<typeof TrustDumpSinkSchema>;

export const TrustSchema = z
  .object({
    /** Where `x-asf.deployment.dump` may write (row 19). */
    dumpSinks: z.array(TrustDumpSinkSchema).max(16).optional(),
    /** Origins `x-asf.deployment.pages.*.url` may post to (row 20). */
    pageOrigins: z.array(HttpsOriginSchema).max(16).optional(),
    /** Image repositories `x-asf.deployment.image.repository` may name (row 25). */
    imageRepositories: z.array(DeploySchema.shape.image.unwrap().shape.repository).max(16).optional(),
    /** OpenRouter upstream slugs `x-asf.deployment.openrouter.upstream` may name (row 15). */
    modelUpstreams: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9._/-]{0,127}$/))
      .max(16)
      .optional(),
  })
  .strict();
export type HostTrust = z.infer<typeof TrustSchema>;

// ---- Remote MCP door (spec 3.1): the public listener's binding ----

/** The public origin: https, a host and nothing else (no credentials, port, path, query or fragment). */
function checkPublicOrigin(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'not a URL';
  }
  if (u.protocol !== 'https:') return 'must be https';
  if (u.username !== '' || u.password !== '') return 'holds credentials';
  if (u.port !== '') return 'has a port';
  if ((u.pathname !== '/' && u.pathname !== '') || u.search !== '' || u.hash !== '') {
    return 'an origin only: no path, query or fragment';
  }
  return checkPublicHostname(u.hostname);
}

/**
 * An `Origin` header value the public listener accepts: exactly an https origin, as browsers send it,
 * of a public host name (`checkPublicHostname`: no wildcard, IP literal or loopback name). The
 * listener compares each with `===` only, never as a pattern.
 */
const ExactHttpsOriginSchema = z
  .string()
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && u.origin === v && checkPublicHostname(u.hostname) === null;
    } catch {
      return false;
    }
  }, 'an exact https origin of a public host name: scheme and host (and port), nothing else');

/**
 * `mcp.public` (spec 3.1), strict: where the public MCP listener binds and what it accepts. There is
 * no secret here: the remote door App's client secret stays in the owner's connector. The rules that
 * need other keys (`oauth`, the other Apps, the ports) are in `HostConfigSchema`'s refinement.
 */
export const McpPublicHostSchema = z
  .object({
    /** The public origin; the door serves `<url>/mcp`. Normalised to the origin (no trailing slash). */
    url: z
      .string()
      .max(2048)
      .superRefine((u, c) => {
        const why = checkPublicOrigin(u);
        if (why) c.addIssue({ code: 'custom', message: why });
      })
      .transform((u) => {
        try {
          return new URL(u).origin;
        } catch {
          return u;
        }
      }),
    /** The remote door App's client ID: not the factory App, not the sign-in App. */
    clientId: z.string().regex(clientIdRe),
    /** Loopback port of the public listener. */
    port: port.default(MCP_PUBLIC_DEFAULT_PORT),
    /** Exact `Origin` values to accept; default none (every `Origin` is refused). */
    origins: z
      .array(ExactHttpsOriginSchema)
      .max(16)
      .refine((o) => new Set(o).size === o.length, 'each origin once')
      .default([]),
  })
  .strict();
export type McpPublicHost = z.infer<typeof McpPublicHostSchema>;

// ---- GitHub sign-in §5.7 (plan item 18): the URLs people open the console on ----

/** The console's fixed sign-in callback path on every listed URL (decision §5.7). */
export const SIGNIN_CALLBACK_PATH = '/_console/signin/callback';
/**
 * GitHub keeps at most 10 callback URLs on an App, and every sign-in App carries 3 loopback ones
 * (`factory setup signin`), so at most 7 listed URLs need a callback of their own. A listed
 * `http://127.0.0.1` URL needs none: GitHub's any-port loopback rule covers it.
 */
export const SIGNIN_URLS_MAX = 7;

/**
 * GitHub sign-in §5.7, the HTTPS rule: why `raw` is refused as a URL people sign in on, or null.
 * An origin only (scheme, host and port: no credentials, path, query or fragment), `https` on any
 * host, or plain `http` on `127.0.0.1` alone: the session cookie is `Secure` and the bearer crosses
 * the network. Spike item 1: only `127.0.0.1` gets GitHub's any-port loopback rule, so `localhost`
 * and `[::1]` are refused. The console (refusing to start sign-in) and the CLI (`factory login
 * <url>`) apply the same rule.
 */
export function checkSignInUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'not a URL';
  }
  if (u.username !== '' || u.password !== '') return 'holds credentials';
  if ((u.pathname !== '/' && u.pathname !== '') || u.search !== '' || u.hash !== '' || /[?#]/.test(raw)) {
    return 'an origin only: no path, query or fragment';
  }
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:')
    return u.hostname === LOOPBACK_HOST ? null : `must be https (or http on ${LOOPBACK_HOST})`;
  return 'must be https';
}

/** True when `origin` is plain `http` on `127.0.0.1` (any port): the loopback sign-in. */
export function isLoopbackSignInOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && u.hostname === LOOPBACK_HOST && u.origin === origin;
  } catch {
    return false;
  }
}

/**
 * GitHub sign-in §5.7: why a sign-in may not start on `origin` (the origin of the URL the person is
 * using), or null. Allowed: `http://127.0.0.1` on any port, and exactly one of the listed `urls`
 * (`signIn.urls`, as normalised). Anything else, and plain `http` off loopback first of all, is refused.
 */
export function checkSignInOrigin(origin: string, urls: readonly string[]): string | null {
  const why = checkSignInUrl(origin);
  if (why) return why;
  if (isLoopbackSignInOrigin(origin)) return null;
  return urls.includes(origin) ? null : 'not a listed sign-in URL (signIn.urls)';
}

/**
 * `signIn` (decision §5.7, §6 step 3), strict: the URLs people open the console on, as code in the
 * host file. Setup builds the sign-in App's callback list from it, the console serves sign-in on
 * these hosts only and the CLI may log in to them. Absent: loopback only, as today. Each URL is
 * normalised to its origin (no trailing slash, the default port dropped).
 */
export const SignInHostSchema = z
  .object({
    urls: z
      .array(
        z
          .string()
          .max(2048)
          .superRefine((u, c) => {
            const why = checkSignInUrl(u);
            if (why) c.addIssue({ code: 'custom', message: why });
          })
          .transform((u) => {
            try {
              return new URL(u).origin;
            } catch {
              return u;
            }
          }),
      )
      .min(1)
      .max(SIGNIN_URLS_MAX + 1)
      .superRefine((urls, c) => {
        if (new Set(urls).size !== urls.length) c.addIssue({ code: 'custom', message: 'each URL once' });
        if (urls.filter((u) => !isLoopbackSignInOrigin(u)).length > SIGNIN_URLS_MAX) {
          c.addIssue({ code: 'custom', message: `at most ${SIGNIN_URLS_MAX} URLs besides http://${LOOPBACK_HOST}` });
        }
        if (urls.filter((u) => isLoopbackSignInOrigin(u)).length > 1) {
          c.addIssue({ code: 'custom', message: `http://${LOOPBACK_HOST} at most once (any port signs in)` });
        }
      }),
  })
  .strict();
export type SignInHost = z.infer<typeof SignInHostSchema>;

// ---- §7.2: the host file ----

const proxyShape = DeploySchema.shape.proxy.unwrap();
const sandboxShape = DeploySchema.shape.sandbox.unwrap();

/**
 * `host.yaml` (§7.2), strict. Bindings (B) and trust anchors (T) of §7.1, `trust.*` and `secrets`.
 * Field schemas are the legacy ones where the field is the same (P7). Cross-field rules are the
 * host-only refinements of `ServiceConfigSchema`, with today's messages; the door token files and the
 * factory App's key are now bindings, so their rules read `secrets`.
 */
export const HostConfigSchema = z
  .object({
    // ---- trust anchors (T): rows 14, 32, 34 ----
    controlRepo: ControlRepoSchema,
    owner: z.object({ login: z.string().regex(loginRe), id: z.number().int().positive() }).strict(),
    organisation: z.string().regex(loginRe).optional(),
    oauth: z
      .object({
        issuer: z
          .string()
          .max(2048)
          .superRefine((u, c) => {
            const why = checkOAuthIssuer(u);
            if (why) c.addIssue({ code: 'custom', message: why });
          }),
        clientId: z.string().regex(clientIdRe),
        mode: z.enum(MCP_AUTH_MODES).optional(),
      })
      .strict()
      .optional(),
    trust: TrustSchema.default({}),
    // ---- bindings (B): rows 7, 8, 11-13, 22, 26, 31, 33, 36 ----
    githubApp: z.object({ appId: z.number().int().positive(), clientId: z.string().regex(clientIdRe) }).strict(),
    identityApp: IdentityAppSchema.optional(),
    /** SA/RV H-1: the review App. Absent: console reviews are off (Approve stays a link). */
    reviewApp: ReviewAppSchema.optional(),
    workerId: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,64}$/)
      .default('asf-service'),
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
        sshTarget: z.string().regex(sshTargetRe),
        sshKeyPath: absPath,
        sshConfigPath: absPath.optional(),
        slots: z
          .array(z.object({ sshTarget: z.string().regex(sshTargetRe), sshKeyPath: absPath }).strict())
          .max(MAX_SLOT_VMS)
          .optional(),
      })
      .strict(),
    ports: z.object({ api: port, mcp: port }).strict().default({ api: DEFAULT_PORTS.api, mcp: DEFAULT_PORTS.mcp }),
    harnessBinaryPath: absPath,
    packCacheDir: absPath.optional(),
    mirrorRoot: absPath.optional(),
    /** GH-115: no door use names the console's token in §7.3, so its path stays a host key (§16). */
    consoleApiTokenPath: absPath.optional(),
    /** Row 11: the E2B control plane's URL (the rest of `sandbox` is the runner's `x-asf.sandbox`). */
    sandbox: z.object({ e2bUrl: sandboxShape.shape.e2bUrl }).strict().optional(),
    /** Row 12: the run proxy's local facts (`envoyDigest` is code). */
    proxy: proxyShape.omit({ envoyDigest: true }).strict().optional(),
    seatBox: DeploySchema.shape.seatBox.unwrap().optional(),
    listen: DeployListenSchema.optional(),
    /** Row 26: the inbound endpoint's listener (the sources are `webhooks/*.yaml`). */
    hooks: z
      .object({
        listen: z.object({ host: z.string().min(1).max(255), port: z.number().int().min(1).max(65535) }).strict(),
      })
      .strict()
      .optional(),
    /**
     * Row 31: the Presidio Analyzer's URL and the optional Anonymizer's (both receive pre-redaction
     * text, so both are data destinations the host binds; the switch and settings are code).
     */
    redactor: z
      .object({
        url: PresidioRedactorConfigSchema.shape.url,
        anonymizerUrl: PresidioRedactorConfigSchema.shape.anonymizerUrl,
      })
      .strict()
      .optional(),
    /** Remote MCP door (spec 3.1): the public listener. Absent: no second listener, nothing changes. */
    mcp: z.object({ public: McpPublicHostSchema.optional() }).strict().optional(),
    /**
     * GitHub sign-in §5.7 (plan item 18): the URLs people open the console on. Absent: loopback only.
     * Not the remote MCP door's `mcp.public.url`: the two may name the same host, on other paths.
     */
    signIn: SignInHostSchema.optional(),
    // ---- §7.3 ----
    secrets: SecretBindingsSchema.default({}),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.ports.api !== 0 && c.ports.api === c.ports.mcp) {
      ctx.addIssue({ code: 'custom', path: ['ports'], message: 'api and mcp ports must differ' });
    }
    // Decision 47; v0.8 correctness review 1: the control repo is the owner's, or the organisation's.
    const account = c.organisation ?? c.owner.login;
    if (c.controlRepo.owner.toLowerCase() !== account.toLowerCase()) {
      ctx.addIssue({
        code: 'custom',
        path: ['controlRepo'],
        message: c.organisation ? 'must be in organisation' : 'must be in the owner account',
      });
    }
    if (c.identityApp && c.identityApp.clientId === c.githubApp.clientId) {
      ctx.addIssue({ code: 'custom', path: ['identityApp'], message: 'must not be the factory App' });
    }
    if (c.oauth && c.oauth.clientId === c.githubApp.clientId) {
      ctx.addIssue({ code: 'custom', path: ['oauth', 'clientId'], message: 'must not be the factory App' });
    }
    if (c.oauth && isGitHubIssuer(c.oauth.issuer) && c.oauth.clientId !== c.identityApp?.clientId) {
      ctx.addIssue({ code: 'custom', path: ['oauth', 'clientId'], message: 'must be identityApp.clientId' });
    }
    if (c.reviewApp) {
      for (const message of reviewAppClashes(c.reviewApp, c)) {
        ctx.addIssue({ code: 'custom', path: ['reviewApp', 'clientId'], message });
      }
    }
    const pub = c.mcp?.public;
    if (pub) {
      // Spec 3.1: the public listener rides on GitHub's own sign-in, direct, with its own App.
      if (!c.oauth) {
        ctx.addIssue({
          code: 'custom',
          path: ['oauth'],
          message: 'required with mcp.public (a GitHub issuer, mode: direct)',
        });
      } else {
        if (c.oauth.issuer !== MCP_PUBLIC_ISSUER) {
          ctx.addIssue({
            code: 'custom',
            path: ['oauth', 'issuer'],
            message: `must be ${MCP_PUBLIC_ISSUER} with mcp.public`,
          });
        }
        if (c.oauth.mode === 'proxy') {
          ctx.addIssue({ code: 'custom', path: ['oauth', 'mode'], message: 'must be direct with mcp.public' });
        }
      }
      const clientIdIssue = (message: string): void => {
        ctx.addIssue({ code: 'custom', path: ['mcp', 'public', 'clientId'], message });
      };
      // The factory App's user tokens can write; the sign-in App's secret must not go to a chat app.
      if (pub.clientId === c.githubApp.clientId) clientIdIssue('must not be the factory App');
      if (pub.clientId === c.identityApp?.clientId) clientIdIssue('must not be identityApp.clientId');
      if (pub.clientId === c.oauth?.clientId) clientIdIssue('must not be oauth.clientId');
      if (pub.port !== 0 && (pub.port === c.ports.api || pub.port === c.ports.mcp)) {
        ctx.addIssue({
          code: 'custom',
          path: ['mcp', 'public', 'port'],
          message: 'must differ from ports.api and ports.mcp',
        });
      }
      if (pub.port !== 0 && c.hooks && pub.port === c.hooks.listen.port) {
        ctx.addIssue({
          code: 'custom',
          path: ['mcp', 'public', 'port'],
          message: 'must differ from hooks.listen.port',
        });
      }
      // The accept page's default port: a tunnel sent there would skip its access policy. P4 also
      // refuses, at start, a port equal to the accept listener's configured one.
      if (pub.port === DEFAULT_PORTS.accept) {
        ctx.addIssue({
          code: 'custom',
          path: ['mcp', 'public', 'port'],
          message: `must not be ${DEFAULT_PORTS.accept}, the accept page's port`,
        });
      }
      if (pub.port !== 0 && c.proxy && pub.port === c.proxy.seatPort) {
        ctx.addIssue({ code: 'custom', path: ['mcp', 'public', 'port'], message: 'must differ from proxy.seatPort' });
      }
    }
    if (c.seatBox && c.seatBox.sshKeyPath === c.vm.sshKeyPath) {
      ctx.addIssue({ code: 'custom', path: ['seatBox', 'sshKeyPath'], message: 'must differ from vm.sshKeyPath' });
    }
    if (c.proxy && c.proxy.seatPort === c.ports.mcp) {
      ctx.addIssue({ code: 'custom', path: ['proxy', 'seatPort'], message: 'must differ from ports.mcp' });
    }
    const slotVms = [{ sshTarget: c.vm.sshTarget, sshKeyPath: c.vm.sshKeyPath }, ...(c.vm.slots ?? [])];
    if (new Set(slotVms.map((v) => v.sshTarget)).size !== slotVms.length) {
      ctx.addIssue({ code: 'custom', path: ['vm', 'slots'], message: 'each slot VM needs its own sshTarget' });
    }
    if (new Set(slotVms.map((v) => v.sshKeyPath)).size !== slotVms.length) {
      ctx.addIssue({ code: 'custom', path: ['vm', 'slots'], message: 'each slot VM needs its own sshKeyPath' });
    }
    // Row 33: the factory App's key is a binding of its own use.
    const app = c.secrets[GITHUB_APP_KEY_SECRET];
    if (!app) {
      ctx.addIssue({ code: 'custom', path: ['secrets', GITHUB_APP_KEY_SECRET], message: 'required (use: github-app)' });
    } else if (app.use !== 'github-app') {
      ctx.addIssue({ code: 'custom', path: ['secrets', GITHUB_APP_KEY_SECRET, 'use'], message: 'must be github-app' });
    }
    // The `*TokenPath` rules (review m2, fix-cht-shd, GH-115), ported: one binding per door use, and
    // no two doors (nor the console) read the same token file.
    const doorFiles: string[] = [];
    for (const use of DOOR_SECRET_USES) {
      const named = Object.entries(c.secrets).filter(([, b]) => b.use === use);
      if (named.length > 1) {
        ctx.addIssue({ code: 'custom', path: ['secrets'], message: `at most one binding with use: ${use}` });
      }
      for (const [, b] of named) if (b.file !== undefined) doorFiles.push(b.file);
    }
    if (c.consoleApiTokenPath !== undefined) doorFiles.push(c.consoleApiTokenPath);
    if (new Set(doorFiles).size !== doorFiles.length) {
      ctx.addIssue({ code: 'custom', path: ['secrets'], message: 'each door reads its own token file' });
    }
  });
export type HostConfig = z.infer<typeof HostConfigSchema>;

// ---- §7.2: behaviour keys refused with `moved-to-code` (table-driven from §7.1) ----

/**
 * Where a key that is no longer a host key went. `code`: a committed file (`moved-to-code`);
 * `host`: another host key or a secret binding (the legacy name, refused with its new one); `env`:
 * the environment only (row 38).
 */
export interface MovedKey {
  readonly to: string;
  readonly kind: 'code' | 'host' | 'env';
  /** The §7.1 row. */
  readonly row: number;
}

const code = (row: number, to: string): MovedKey => ({ to, kind: 'code', row });
const host = (row: number, to: string): MovedKey => ({ to, kind: 'host', row });

/**
 * The home of every `service.yaml` `deploy.<key>` (§7.1 rows 10-31). `null`: kept, under the same
 * name, at the top of `host.yaml`. Split keys (`sandbox`, `proxy`, `hooks`, `redactor`) list their
 * moved sub-keys in `HOST_MOVED_KEYS` below.
 */
const DEPLOY_KEY_HOMES: Readonly<Record<string, MovedKey | null>> = {
  mode: code(10, 'factory.yaml x-asf.deployment.mode'),
  clientWork: code(10, 'factory.yaml x-asf.deployment.clientWork'),
  sandbox: code(
    11,
    'runners/<name>.yaml x-asf.sandbox (e2bUrl: host.yaml sandbox.e2bUrl; the key: a use: sandbox binding)',
  ),
  proxy: host(12, 'host.yaml proxy (envoyDigest: factory.yaml x-asf.deployment.proxy.envoyDigest)'),
  seatBox: null,
  modelKey: host(16, 'host.yaml secrets.ANTHROPIC_API_KEY (use: model)'),
  openrouterKey: host(16, 'host.yaml secrets.OPENROUTER_API_KEY (use: model)'),
  modelAccount: code(15, 'factory.yaml x-asf.deployment.modelAccount'),
  harness: code(17, 'factory.yaml workerDefaults.harness.x-asf.digests'),
  meter: code(15, 'factory.yaml x-asf.deployment.meter'),
  openrouter: code(15, 'factory.yaml x-asf.deployment.openrouter (upstream inside host.yaml trust.modelUpstreams)'),
  organisation: null,
  credentials: code(18, 'factory.yaml x-asf.deployment.credentials (values: host.yaml secrets)'),
  dump: code(19, 'factory.yaml x-asf.deployment.dump (inside host.yaml trust.dumpSinks)'),
  pages: code(20, 'factory.yaml x-asf.deployment.pages (inside host.yaml trust.pageOrigins)'),
  tracker: code(21, 'factory.yaml x-asf.deployment.tracker'),
  listen: null,
  channel: code(23, 'factory.yaml x-asf.deployment.channel'),
  image: code(25, 'factory.yaml x-asf.deployment.image (inside host.yaml trust.imageRepositories)'),
  hooks: code(26, 'webhooks/<name>.yaml (listen: host.yaml hooks.listen; secrets: use: hook bindings)'),
  depWatch: code(27, 'factory.yaml x-asf.deployment.depWatch'),
  accept: code(28, 'factory.yaml x-asf.deployment.accept'),
  schedules: code(29, 'automations/<lane>/automation.md schedule.cron'),
  ask: code(30, 'automations/ask/automation.md (asf/question_asked)'),
  redactor: code(31, 'factory.yaml x-asf.deployment.redactor (url, anonymizerUrl: host.yaml redactor)'),
  chat: code(24, 'factory.yaml integrations[type=slack].x-asf.door'),
};

/**
 * Every key path that is not (or no longer) a host key, with its destination. The `deploy` block of
 * `service.yaml` is split: each `deploy.<key>` is listed, and so is the flat `<key>` of a behaviour
 * key (someone writing `dump:` at the top of `host.yaml`). `hostMovedKeys` reads this table only.
 */
export const HOST_MOVED_KEYS: Readonly<Record<string, MovedKey>> = (() => {
  const t: Record<string, MovedKey> = {
    dailyRunCap: code(3, 'factory.yaml x-asf.operations.dailyRunCap'),
    run: code(6, 'factory.yaml x-asf.operations.liveSteps'),
    'run.maxLiveSteps': code(6, 'factory.yaml x-asf.operations.liveSteps'),
    sessionPollSeconds: code(9, 'factory.yaml x-asf.operations.sessionPollSeconds'),
    environment: code(10, 'factory.yaml x-asf.deployment.environment'),
    extraUsageOffConfirmedAt: code(37, 'factory.yaml x-asf.models.seat.extraUsageOffConfirmedAt'),
    'spikeS3.settingsMayLoadMidRun': code(35, 'factory.yaml x-asf.deployment.spikeS3.settingsMayLoadMidRun'),
    'spikeS3.mcpAuthMode': host(34, 'host.yaml oauth.mode'),
    spikeS3: code(35, 'factory.yaml x-asf.deployment.spikeS3 (mcpAuthMode: host.yaml oauth.mode)'),
    telemetry: { to: 'the OTEL_* environment variables', kind: 'env', row: 38 },
    'githubApp.privateKeyPath': host(33, `host.yaml secrets.${GITHUB_APP_KEY_SECRET} (use: github-app)`),
    apiTokenPath: host(36, 'host.yaml secrets (use: door-cli)'),
    slackApiTokenPath: host(36, 'host.yaml secrets (use: door-slack)'),
    slackTeamApiTokenPath: host(36, 'host.yaml secrets (use: door-slack-team)'),
    deploy: host(10, 'host.yaml (bindings and trust anchors) and factory.yaml (the rest); run factory migrate --write'),
    // The split keys' moved halves, at the top of host.yaml.
    'sandbox.adapter': code(11, 'runners/<name>.yaml x-asf.sandbox.adapter'),
    'sandbox.templateId': code(11, 'runners/<name>.yaml x-asf.sandbox.templateId'),
    'sandbox.templateDigest': code(11, 'runners/<name>.yaml x-asf.sandbox.templateDigest'),
    'sandbox.maxConcurrent': code(11, 'runners/<name>.yaml x-asf.sandbox.maxConcurrent'),
    'sandbox.mirrors': code(11, 'runners/<name>.yaml x-asf.sandbox.mirrors'),
    'sandbox.apiKeyPath': host(11, 'host.yaml secrets (use: sandbox)'),
    'proxy.envoyDigest': code(12, 'factory.yaml x-asf.deployment.proxy.envoyDigest'),
    'hooks.sources': code(26, 'webhooks/<name>.yaml'),
    'redactor.kind': code(31, 'factory.yaml x-asf.deployment.redactor.kind'),
    'redactor.timeoutMs': code(31, 'factory.yaml x-asf.deployment.redactor.timeoutMs'),
    'redactor.maxChars': code(31, 'factory.yaml x-asf.deployment.redactor.maxChars'),
    'redactor.fields': code(31, 'factory.yaml x-asf.deployment.redactor.fields'),
  };
  for (const [k, home] of Object.entries(DEPLOY_KEY_HOMES)) {
    t[`deploy.${k}`] = home ?? host(10, `host.yaml ${k}`);
    // A flat behaviour key at the top of host.yaml (the split and kept keys are host keys there).
    if (home?.kind === 'code' && !['sandbox', 'hooks', 'redactor'].includes(k)) t[k] = home;
  }
  return Object.freeze(t);
})();

/** The keys of every `deploy.<key>` of the legacy file, for the completeness test. */
export const LEGACY_DEPLOY_KEYS: readonly string[] = Object.freeze(Object.keys(DEPLOY_KEY_HOMES));

/** One refused key of a host file: its dotted path and where it lives now. */
export interface MovedKeyHit extends MovedKey {
  readonly path: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The keys of a raw `host.yaml` that belong elsewhere (§7.2), deepest first, each once. A key whose
 * parent is itself listed is reported under the parent's sub-key rows when they exist (`deploy.*`,
 * `run.maxLiveSteps`), else under the parent. Reads key names only, never a value.
 */
export function hostMovedKeys(raw: unknown): MovedKeyHit[] {
  if (!isRecord(raw)) return [];
  const hits: MovedKeyHit[] = [];
  for (const [path, moved] of Object.entries(HOST_MOVED_KEYS)) {
    const parts = path.split('.');
    let at: unknown = raw;
    for (const p of parts) at = isRecord(at) && Object.hasOwn(at, p) ? at[p] : undefined;
    if (at === undefined) continue;
    // A parent row is reported only when none of its listed children is present.
    const childHit = Object.keys(HOST_MOVED_KEYS).some((other) => {
      if (!other.startsWith(`${path}.`)) return false;
      let o: unknown = raw;
      for (const p of other.split('.')) o = isRecord(o) && Object.hasOwn(o, p) ? o[p] : undefined;
      return o !== undefined;
    });
    if (childHit) continue;
    hits.push({ path, ...moved });
  }
  return hits.sort((a, b) => a.path.localeCompare(b.path));
}
