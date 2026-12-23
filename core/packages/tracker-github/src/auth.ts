// App authentication for the tracker repo (plan §3.1: the App gains issues (write) on the tracker
// repo only). Every token is scoped to that one repository and to `issues` + `metadata`: reads
// carry a read-only token; write is asked for only to create an item, label it "Merged", link
// the pull request, post a status comment (AU-2) and create the missing poll label (issue #35). Tokens live in auth-app's in-memory cache and leave the process only as an
// HTTP header to the REST API. Nothing here logs.

import { TrackerError } from '@asf/seams';
import { createAppAuth } from '@octokit/auth-app';
import { retry } from '@octokit/plugin-retry';
import { throttling } from '@octokit/plugin-throttling';
import { Octokit } from '@octokit/rest';
import { conditionalReads } from './conditional.js';
import { call, codeFor, statusOf, toTrackerError } from './errors.js';
import type { RequestHook, ResolvedOptions } from './options.js';

const TrackerOctokit = Octokit.plugin(retry, throttling);
export type Kit = Octokit;

const noop = (): void => {};
/** Octokit's default logger writes request details to stderr; this one is silent. */
const SILENT_LOG = { debug: noop, info: noop, warn: noop, error: noop };

/** Rate limits: wait once for a short reset, otherwise fail with `rate-limited` (the poll retries). */
function onLimit(retryAfter: number, _options: unknown, _octokit: unknown, retryCount: number): boolean {
  return retryCount < 1 && retryAfter <= 60;
}

function makeKit(
  o: ResolvedOptions,
  authorization: (() => Promise<string>) | null,
  counted: RequestHook | undefined,
): Kit {
  const kit: Kit = new TrackerOctokit({
    baseUrl: o.apiBaseUrl,
    userAgent: o.userAgent,
    log: SILENT_LOG,
    // A redirect (a transferred issue answers 301) is not followed: the item left the tracker repo.
    request: { redirect: 'manual' },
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
  // After `before`, so outside it: while the allowance is used up, no token is renewed either.
  if (counted) kit.hook.wrap('request', counted);
  // As the forge adapter's: Octokit hands over a body the network cut as '' (or as the text that did
  // arrive), with status 200 and its ETag, and `paginate` reads '' as an empty page. A failed read.
  // So is a cut App token (a POST answered 201), which auth-app would keep as `undefined` for an hour.
  kit.hook.after('request', (res, req) => {
    const read = (req.method === 'GET' && res.status === 200) || req.url.endsWith('/access_tokens');
    if (read && typeof res.data !== 'object') {
      throw Object.assign(new Error('GitHub: the answer was cut off'), { status: 500 });
    }
  });
  return kit;
}

export type TokenClass = 'read' | 'write';
type Level = 'read' | 'write';

/** The only permissions this adapter ever asks for (narrowed further to what the App holds). */
export const TOKEN_PERMISSIONS: Readonly<Record<TokenClass, Readonly<Record<string, Level>>>> = {
  read: { metadata: 'read', issues: 'read' },
  write: { metadata: 'read', issues: 'write' },
};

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

export class TrackerAuth {
  private readonly appAuth: ReturnType<typeof createAppAuth>;
  private readonly appKit: Kit;
  private installation: { id: number; permissions: Record<string, string> } | null = null;
  private readonly kits = new Map<TokenClass, Kit>();

  constructor(private readonly o: ResolvedOptions) {
    const asApp = o.allowanceHook?.(null);
    const plain = makeKit(o, null, asApp);
    this.appAuth = createAppAuth({ appId: o.appId, privateKey: o.privateKey, request: plain.request, log: SILENT_LOG });
    this.appKit = makeKit(o, async () => `bearer ${(await this.appAuth({ type: 'app' })).token}`, asApp);
  }

  private async installationOf(): Promise<{ id: number; permissions: Record<string, string> }> {
    if (this.installation) return this.installation;
    const { owner, name } = this.o.repo;
    const { data } = await call('GET installation', () =>
      this.appKit.rest.apps.getRepoInstallation({ owner, repo: name }),
    );
    const permissions: Record<string, string> = {};
    for (const [p, v] of Object.entries(data.permissions ?? {})) if (typeof v === 'string') permissions[p] = v;
    this.installation = { id: data.id, permissions };
    return this.installation;
  }

  /**
   * Issue #35: whether the installation holds Issues write on the tracker repo. With `fresh`, the
   * cached installation is dropped first, so a permission the owner granted since is seen.
   */
  async holdsIssuesWrite(fresh = false): Promise<boolean> {
    if (fresh) this.installation = null;
    const held = (await this.installationOf()).permissions.issues;
    return held === 'write' || held === 'admin';
  }

  /** A token for the tracker repo only, with the permissions of `cls` only. */
  async token(cls: TokenClass): Promise<string> {
    const inst = await this.installationOf();
    try {
      const a = await this.appAuth({
        type: 'installation',
        installationId: inst.id,
        repositoryNames: [this.o.repo.name],
        permissions: narrowPermissions(TOKEN_PERMISSIONS[cls], inst.permissions),
      });
      return a.token;
    } catch (e) {
      // Says nothing about the installation, so it stays known.
      if (codeFor(e) === 'rate-limited') throw toTrackerError(e, 'installation token');
      this.installation = null;
      const status = statusOf(e);
      throw new TrackerError(
        status === 404 || status === 422 ? 'bad-token' : 'unavailable',
        `GitHub: installation token failed${status === null ? '' : ` (HTTP ${status})`}`,
      );
    }
  }

  kit(cls: TokenClass): Kit {
    let kit = this.kits.get(cls);
    if (!kit) {
      // Writes are not idempotent (a retried create makes two issues): the write kit never retries.
      const o = cls === 'write' ? { ...this.o, retries: 0 } : this.o;
      kit = makeKit(o, async () => `token ${await this.token(cls)}`, this.o.allowanceHook?.(this.o.repo.owner));
      if (cls === 'read') conditionalReads(kit);
      this.kits.set(cls, kit);
    }
    return kit;
  }
}
