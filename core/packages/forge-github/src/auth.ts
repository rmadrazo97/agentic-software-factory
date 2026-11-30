// App authentication (plan §11). The App key signs short JWTs; a JWT buys an installation token
// scoped to the one repository a call is about. Tokens live in this process's memory only
// (auth-app's cache) and leave it only as an HTTP header: to GitHub's REST API, or to git
// through the environment (never argv, never a file). Nothing here logs.

import type { Repo } from '@asf/seams';
import { ForgeError } from '@asf/seams';
import { createAppAuth } from '@octokit/auth-app';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { Octokit } from '@octokit/rest';
import { call, statusOf } from './errors.js';
import type { ResolvedOptions } from './options.js';

const GitHubOctokit = Octokit.plugin(retry, throttling);
/** The plugins add no method the adapter calls, so the plain `Octokit` type names the instance. */
export type Kit = Octokit;

const noop = (): void => {};
/** Octokit's default logger writes warnings with request details to stderr; this one is silent. */
export const SILENT_LOG = { debug: noop, info: noop, warn: noop, error: noop };

/** Rate limits: wait once for a short reset, otherwise fail with `rate-limited` (the poller retries later). */
function onLimit(retryAfter: number, _options: unknown, _octokit: unknown, retryCount: number): boolean {
  return retryCount < 1 && retryAfter <= 60;
}

export function makeKit(o: ResolvedOptions, authorization: (() => Promise<string>) | null): Kit {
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
  return kit;
}

function repoKey(r: Repo): string {
  return `${r.owner}/${r.name}`.toLowerCase();
}

export class AppAuth {
  private readonly appAuth: ReturnType<typeof createAppAuth>;
  /** Calls made as the App itself (JWT): installation lookup only. */
  readonly appKit: Kit;
  private readonly installations = new Map<string, number>();
  private readonly kits = new Map<string, Kit>();

  constructor(private readonly o: ResolvedOptions) {
    const plain = makeKit(o, null);
    this.appAuth = createAppAuth({ appId: o.appId, privateKey: o.privateKey, request: plain.request, log: SILENT_LOG });
    this.appKit = makeKit(o, async () => `bearer ${(await this.appAuth({ type: 'app' })).token}`);
  }

  /** The installation that covers `r` (`GET /repos/{owner}/{repo}/installation`, as the App). */
  async installationId(r: Repo): Promise<number> {
    const k = repoKey(r);
    const known = this.installations.get(k);
    if (known !== undefined) return known;
    const { data } = await call('GET installation', () =>
      this.appKit.rest.apps.getRepoInstallation({ owner: r.owner, repo: r.name }),
    );
    this.installations.set(k, data.id);
    return data.id;
  }

  /**
   * An installation token for `r` only (`repositories: [name]`), cached by auth-app until shortly
   * before it expires. A failure drops the cached installation so an uninstall or reinstall is seen.
   */
  async installationToken(r: Repo): Promise<string> {
    const installationId = await this.installationId(r);
    try {
      const a = await this.appAuth({ type: 'installation', installationId, repositoryNames: [r.name] });
      return a.token;
    } catch (e) {
      this.installations.delete(repoKey(r));
      const status = statusOf(e);
      throw new ForgeError(
        status === 404 || status === 422 ? 'not-found' : 'unavailable',
        `GitHub: installation token failed${status === null ? '' : ` (HTTP ${status})`}`,
      );
    }
  }

  /** An Octokit whose every call carries `r`'s installation token. */
  repoKit(r: Repo): Kit {
    const k = repoKey(r);
    let kit = this.kits.get(k);
    if (!kit) {
      kit = makeKit(this.o, async () => `token ${await this.installationToken(r)}`);
      this.kits.set(k, kit);
    }
    return kit;
  }
}
