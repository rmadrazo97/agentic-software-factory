// Adapter configuration. `wiring.ts` builds it from `DeployConfig.tracker {adapter, repo, label,
// keyPrefix}` (plan 3.2) and the App credentials; the App key lives only in this process's memory.
import type { Repo } from '@asf/seams';
import { KEY_PREFIX_RE, TrackerError, WORK_ITEM_KEY_RE } from '@asf/seams';

/** An Octokit `request` wrap hook. */
export type RequestHook = <O extends { method: string; url: string }, R extends { status: number; headers: object }>(
  request: (options: O) => R | Promise<R>,
  options: O,
) => Promise<R>;

export interface GitHubTrackerOptions {
  /** The GitHub App's numeric ID (the client's own App, C1). */
  appId: number;
  /** The App's private key (PEM). Signs App JWTs; never written anywhere by this adapter. */
  privateKey: string;
  /** The one tracker repository. Issues elsewhere are never read or written. */
  repo: Repo;
  /** Key prefix: keys are `<keyPrefix>-<issue number>`. Default `GH`. */
  keyPrefix?: string;
  /** The poll label (ours: `factory`). Items without it are not polled. */
  label?: string;
  /**
   * Ring 0 mapping (`factory-admin tracker export`): old key → issue number, so old `ASF-n` keys
   * stay readable. A legacy key must not use `keyPrefix`.
   */
  legacyKeys?: Readonly<Record<string, number>>;
  /** REST base URL. Default `https://api.github.com`. */
  apiBaseUrl?: string;
  /** Web base URL for item links and the merged pull request link. Default `https://github.com`. */
  webBaseUrl?: string;
  /** Retries for 5xx and network failures. Default 2. */
  retries?: number;
  /** Octokit throttling. Default true. */
  throttle?: boolean;
  userAgent?: string;
  /**
   * Soft bound on items one `changedSince` returns (a flood of issues, plan 3.2). The poll stops at
   * the first change of `updated_at` after this many, so the cursor never skips an item. Default 200.
   */
  maxItemsPerPoll?: number;
  /** Caps on what `rawText` returns, in UTF-16 units. Default title 256, body 65536 (GitHub's own). */
  rawTextLimits?: { title: number; body: number };
  /**
   * The App's hourly allowance, shared with the forge adapter (wiring passes its hook): counts every
   * call and refuses it while GitHub says the allowance is used up. `owner` null: as the App itself.
   */
  allowanceHook?: (owner: string | null) => RequestHook;
}

export interface ResolvedOptions {
  appId: number;
  privateKey: string;
  repo: Repo;
  keyPrefix: string;
  label: string;
  legacyKeys: ReadonlyMap<string, number>;
  apiBaseUrl: string;
  webBaseUrl: string;
  retries: number;
  throttle: boolean;
  userAgent: string;
  maxItemsPerPoll: number;
  rawTextLimits: { title: number; body: number };
  allowanceHook?: (owner: string | null) => RequestHook;
}

export const DEFAULT_KEY_PREFIX = 'GH';
export const DEFAULT_LABEL = 'factory';
export const DEFAULT_API_BASE_URL = 'https://api.github.com';
export const DEFAULT_WEB_BASE_URL = 'https://github.com';

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
/** Our label names: lowercase, no spaces, nothing a template could break on. */
export const LABEL_RE = /^[a-z0-9][a-z0-9:._-]{0,49}$/;

/** GitHub owner and repository names only: they become URL segments. */
export function checkRepo(r: Repo): Repo {
  if (!OWNER_RE.test(r.owner) || !NAME_RE.test(r.name) || r.name === '.' || r.name === '..') {
    throw new TypeError('repo is not a GitHub repository name');
  }
  return r;
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

/** https only, except plain http to loopback (local test servers). No credentials in the URL. */
function checkBaseUrl(raw: string, what: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new TypeError(`${what} is not a URL`);
  }
  if (u.username || u.password) throw new TypeError(`${what} must not hold credentials`);
  if (u.search || u.hash) throw new TypeError(`${what} must not have a query or fragment`);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
    throw new TypeError(`${what} must be https (http only on loopback)`);
  }
  return raw.replace(/\/+$/, '');
}

export function resolveOptions(o: GitHubTrackerOptions): ResolvedOptions {
  if (!Number.isInteger(o.appId) || o.appId <= 0) throw new TypeError('appId must be a positive integer');
  if (!o.privateKey.includes('PRIVATE KEY')) throw new TypeError('privateKey must be a PEM private key');
  const repo = checkRepo({ owner: o.repo.owner, name: o.repo.name });
  const keyPrefix = o.keyPrefix ?? DEFAULT_KEY_PREFIX;
  if (!KEY_PREFIX_RE.test(keyPrefix)) throw new TypeError('keyPrefix must match ^[A-Z][A-Z0-9]{1,9}$');
  const label = o.label ?? DEFAULT_LABEL;
  if (!LABEL_RE.test(label)) throw new TypeError('label must match ^[a-z0-9][a-z0-9:._-]{0,49}$');
  const legacy = new Map<string, number>();
  for (const [k, n] of Object.entries(o.legacyKeys ?? {})) {
    if (!WORK_ITEM_KEY_RE.test(k)) throw new TypeError('legacy key is malformed');
    if (k.startsWith(`${keyPrefix}-`)) throw new TypeError('a legacy key must not use keyPrefix');
    if (!Number.isSafeInteger(n) || n <= 0) throw new TypeError('legacy issue number must be a positive integer');
    legacy.set(k, n);
  }
  const maxItemsPerPoll = o.maxItemsPerPoll ?? 200;
  if (!Number.isInteger(maxItemsPerPoll) || maxItemsPerPoll < 1) throw new TypeError('maxItemsPerPoll must be >= 1');
  const rawTextLimits = o.rawTextLimits ?? { title: 256, body: 65536 };
  if (
    !Number.isInteger(rawTextLimits.title) ||
    !Number.isInteger(rawTextLimits.body) ||
    rawTextLimits.title < 1 ||
    rawTextLimits.body < 1
  ) {
    throw new TypeError('rawTextLimits must be positive integers');
  }
  return {
    appId: o.appId,
    privateKey: o.privateKey,
    repo,
    keyPrefix,
    label,
    legacyKeys: legacy,
    apiBaseUrl: checkBaseUrl(o.apiBaseUrl ?? DEFAULT_API_BASE_URL, 'apiBaseUrl'),
    webBaseUrl: checkBaseUrl(o.webBaseUrl ?? DEFAULT_WEB_BASE_URL, 'webBaseUrl'),
    retries: o.retries ?? 2,
    throttle: o.throttle ?? true,
    userAgent: o.userAgent ?? 'asf-tracker-github/0.1',
    maxItemsPerPoll,
    rawTextLimits: { ...rawTextLimits },
    ...(o.allowanceHook ? { allowanceHook: o.allowanceHook } : {}),
  };
}

/** Thrown by option-dependent checks at call time (never by the constructor). */
export function badKey(): TrackerError {
  return new TrackerError('bad-key', 'not a work-item key of this tracker');
}
