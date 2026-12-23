// App authentication (plan §11). The App key signs short JWTs; a JWT buys an installation token
// scoped to the one repository a call is about and to the permissions its call class needs
// (review m5): reads carry read-only tokens, and write is asked for only to push, to open or
// update a pull request, to set a status or to merge. Tokens live in this process's memory only
// (auth-app's cache) and leave it only as an HTTP header: to GitHub's REST API, or to git
// through the environment (never argv, never a file). Nothing here logs.

import type { Repo } from '@asf/seams';
import { ForgeError } from '@asf/seams';
import { createAppAuth } from '@octokit/auth-app';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { Octokit } from '@octokit/rest';
import { type RequestHook, SHORT_LIMIT_S } from './allowance.js';
import { CutAnswer, call, codeFor, statusOf, toForgeError } from './errors.js';
import type { ResolvedOptions } from './options.js';

const GitHubOctokit = Octokit.plugin(retry, throttling);
/** The plugins add no method the adapter calls, so the plain `Octokit` type names the instance. */
export type Kit = Octokit;

const noop = (): void => {};
/** Octokit's default logger writes warnings with request details to stderr; this one is silent. */
export const SILENT_LOG = { debug: noop, info: noop, warn: noop, error: noop };

/**
 * Rate limits: wait once for a short reset, otherwise fail with `rate-limited` (the poller retries
 * later). A call sent with `request.retries` 0 never waits.
 */
function onLimit(retryAfter: number, options: unknown, _octokit: unknown, retryCount: number): boolean {
  if ((options as { request?: { retries?: unknown } }).request?.retries === 0) return false;
  return retryCount < 1 && retryAfter <= SHORT_LIMIT_S;
}

/** `counted`: the allowance hook of the account the calls are made with (none: a person's own token). */
export function makeKit(
  o: ResolvedOptions,
  authorization: (() => Promise<string>) | null,
  counted: RequestHook | null = null,
): Kit {
  const kit: Kit = new GitHubOctokit({
    baseUrl: o.apiBaseUrl,
    userAgent: o.userAgent,
    log: SILENT_LOG,
    retry: o.retries > 0 ? { retries: o.retries } : { enabled: false },
    throttle: o.throttle
      ? { onRateLimit: onLimit, onSecondaryRateLimit: onLimit }
      : { enabled: false, onRateLimit: onLimit, onSecondaryRateLimit: onLimit },
  });
  if (authorization) {
    kit.hook.before('request', async (req) => {
      req.headers.authorization = await authorization();
    });
  }
  // After `before`, so outermost: while the allowance is used up, no token is renewed either.
  if (counted) kit.hook.wrap('request', counted);
  // Octokit hands over a body the network cut as '' (or as the text that did arrive), with status 200
  // and its ETag. Every body read here is JSON, so that is a failed read, never an answer. A new App
  // token (a POST answered 201) is one too: auth-app would keep `undefined` as the token for an hour.
  kit.hook.after('request', (res, req) => {
    const read = (req.method === 'GET' && res.status === 200) || req.url.endsWith('/access_tokens');
    if (read && typeof res.data !== 'object') throw new CutAnswer();
  });
  return kit;
}

/** What a call needs from an installation token. */
export type TokenClass = 'read' | 'push' | 'pr' | 'status' | 'merge' | 'alerts';
type Level = 'read' | 'write';

/** The permissions asked for per class (always narrowed further to what the installation holds). */
export const TOKEN_PERMISSIONS: Readonly<Record<TokenClass, Readonly<Record<string, Level>>>> = {
  read: { metadata: 'read', contents: 'read', pull_requests: 'read', statuses: 'read', checks: 'read' },
  push: { metadata: 'read', contents: 'write' },
  pr: { metadata: 'read', contents: 'read', pull_requests: 'write' },
  status: { metadata: 'read', statuses: 'write' },
  merge: { metadata: 'read', contents: 'write', pull_requests: 'write' },
  // v0.8 (plan 3.1: "security alerts (read)"): Dependabot alerts only, for `Forge.advisories`.
  alerts: { metadata: 'read', vulnerability_alerts: 'read' },
};

/**
 * v0.8 (plan 3.1: "organisation members (read)"): the one organisation-level token, for
 * `Forge.teams`. It asks for members alone, never a repository permission.
 */
export const ORG_TOKEN_PERMISSIONS: Readonly<Record<string, Level>> = { members: 'read' };

/**
 * `want` narrowed to what the installation `held`: a permission it lacks is left out, and write
 * becomes read when only read is held (GitHub refuses a token asking for more than the App has).
 */
export function narrowPermissions(
  want: Readonly<Record<string, Level>>,
  held: Readonly<Record<string, string>>,
): Record<string, Level> {
  const out: Record<string, Level> = {};
  for (const [k, level] of Object.entries(want)) {
    const h = held[k];
    if (h === 'write' || h === 'admin') out[k] = level;
    else if (h === 'read') out[k] = 'read';
  }
  if (Object.keys(out).length === 0) out.metadata = 'read';
  return out;
}

/**
 * The organisation token's permissions: members read when held. With nothing held it asks for
 * members anyway and GitHub refuses the token (never a wider fallback such as `metadata`).
 */
function orgPermissions(held: Readonly<Record<string, string>>): Record<string, Level> {
  const out: Record<string, Level> = {};
  for (const [k, level] of Object.entries(ORG_TOKEN_PERMISSIONS)) {
    const h = held[k];
    if (h === 'read' || h === 'write' || h === 'admin') out[k] = level;
  }
  return Object.keys(out).length > 0 ? out : { ...ORG_TOKEN_PERMISSIONS };
}

function repoKey(r: Repo): string {
  return `${r.owner}/${r.name}`.toLowerCase();
}

export class AppAuth {
  private readonly appAuth: ReturnType<typeof createAppAuth>;
  /** Calls made as the App itself (JWT): installation lookup only. */
  readonly appKit: Kit;
  private readonly installations = new Map<string, { id: number; permissions: Record<string, string> }>();
  private readonly kits = new Map<string, Kit>();
  private readonly orgInstallations = new Map<string, { id: number; permissions: Record<string, string> }>();

  constructor(private readonly o: ResolvedOptions) {
    const asApp = o.allowance.hook(null);
    const plain = makeKit(o, null, asApp);
    this.appAuth = createAppAuth({ appId: o.appId, privateKey: o.privateKey, request: plain.request, log: SILENT_LOG });
    this.appKit = makeKit(o, async () => `bearer ${(await this.appAuth({ type: 'app' })).token}`, asApp);
  }

  /** The installation that covers `r` (`GET /repos/{owner}/{repo}/installation`, as the App). */
  async installationId(r: Repo): Promise<number> {
    return (await this.installationOf(r)).id;
  }

  private async installationOf(r: Repo): Promise<{ id: number; permissions: Record<string, string> }> {
    const k = repoKey(r);
    const known = this.installations.get(k);
    if (known !== undefined) return known;
    const { data } = await call('GET installation', () =>
      this.appKit.rest.apps.getRepoInstallation({ owner: r.owner, repo: r.name }),
    );
    const permissions: Record<string, string> = {};
    for (const [p, v] of Object.entries(data.permissions ?? {})) if (typeof v === 'string') permissions[p] = v;
    const inst = { id: data.id, permissions };
    this.installations.set(k, inst);
    return inst;
  }

  /**
   * An installation token for `r` only (`repositories: [name]`) with the permissions of `cls`
   * only, cached by auth-app (keyed on both) until shortly before it expires. A failure drops the
   * cached installation so an uninstall, reinstall or permission change is seen.
   */
  async installationToken(r: Repo, cls: TokenClass): Promise<string> {
    const inst = await this.installationOf(r);
    try {
      const a = await this.appAuth({
        type: 'installation',
        installationId: inst.id,
        repositoryNames: [r.name],
        permissions: narrowPermissions(TOKEN_PERMISSIONS[cls], inst.permissions),
      });
      return a.token;
    } catch (e) {
      // Says nothing about the installation, so it stays known.
      if (codeFor(e) === 'rate-limited') throw toForgeError(e, 'installation token');
      this.installations.delete(repoKey(r));
      const status = statusOf(e);
      throw new ForgeError(
        status === 404 || status === 422 ? 'not-found' : 'unavailable',
        `GitHub: installation token failed${status === null ? '' : ` (HTTP ${status})`}`,
      );
    }
  }

  /**
   * v0.8: a token of the organisation's installation (`GET /orgs/{org}/installation`, as the App)
   * with `ORG_TOKEN_PERMISSIONS` only, narrowed to what the installation holds. A failure drops the
   * cached installation, as for a repository.
   */
  async orgInstallationToken(org: string): Promise<string> {
    const k = org.toLowerCase();
    let inst = this.orgInstallations.get(k);
    if (inst === undefined) {
      const { data } = await call('GET org installation', () => this.appKit.rest.apps.getOrgInstallation({ org }));
      const permissions: Record<string, string> = {};
      for (const [p, v] of Object.entries(data.permissions ?? {})) if (typeof v === 'string') permissions[p] = v;
      inst = { id: data.id, permissions };
      this.orgInstallations.set(k, inst);
    }
    try {
      const a = await this.appAuth({
        type: 'installation',
        installationId: inst.id,
        permissions: orgPermissions(inst.permissions),
      });
      return a.token;
    } catch (e) {
      if (codeFor(e) === 'rate-limited') throw toForgeError(e, 'installation token');
      this.orgInstallations.delete(k);
      const status = statusOf(e);
      throw new ForgeError(
        status === 404 || status === 422 ? 'not-found' : 'unavailable',
        `GitHub: installation token failed${status === null ? '' : ` (HTTP ${status})`}`,
      );
    }
  }

  /** An Octokit whose every call carries the organisation's members-only token. */
  orgKit(org: string): Kit {
    const k = `org:${org.toLowerCase()}`;
    let kit = this.kits.get(k);
    if (!kit) {
      kit = makeKit(this.o, async () => `token ${await this.orgInstallationToken(org)}`, this.o.allowance.hook(org));
      this.kits.set(k, kit);
    }
    return kit;
  }

  /** An Octokit whose every call carries `r`'s installation token of class `cls`. */
  repoKit(r: Repo, cls: TokenClass): Kit {
    const k = `${repoKey(r)} ${cls}`;
    let kit = this.kits.get(k);
    if (!kit) {
      kit = makeKit(
        this.o,
        async () => `token ${await this.installationToken(r, cls)}`,
        this.o.allowance.hook(r.owner),
      );
      this.kits.set(k, kit);
    }
    return kit;
  }
}
