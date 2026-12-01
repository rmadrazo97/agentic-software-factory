// The release step's decision (plan-v0.8 3.3; operating model stage 8). `packs/kit/ci/release-mark.mjs`
// (V8-12) gathers the deployed commits and the items' statuses, and performs exactly the writes
// this returns. Rules:
// - Only commits that touch the app's root count, and only `Refs: <key>` trailers name an item:
//   never `#n`, never a closing keyword (inv-73).
// - A forward deploy completes an item only if it reads "Merged"; any other status gets no write.
// - A revert commit (it keeps the key) or a deploy of an older version comments "rolled back" and
//   reopens an item that reads "completed"; any other status gets no write.
// - Comments are fixed templates over a validated app name and version: no commit text is copied.

import { AppNameSchema, pathSegments, ShaSchema } from '@asf/api';
import { TrackerKeySchema } from './proposed-contract.js';
import { compareVersions, ReleaseVersionSchema } from './version.js';

export type ItemStatus = 'open' | 'merged' | 'completed' | 'cancelled';

export interface DeployedCommit {
  readonly sha: string;
  readonly message: string;
  readonly paths: readonly string[];
}

export interface DeployInput {
  readonly app: string;
  readonly version: string;
  /** The version this deploy replaces; null for the first deploy. */
  readonly previousVersion: string | null;
  /** The app's root in the repo, `''` for the whole repo. */
  readonly appRoot: string;
  /**
   * Forward deploy: the commits in this version and not in the previous one. Older version: the
   * commits in the previous version and not in this one (the ones taken out).
   */
  readonly commits: readonly DeployedCommit[];
  /** Each key's status as the tracker reads it now. A key missing here gets no write. */
  readonly statuses: Readonly<Record<string, ItemStatus>>;
}

export type MarkAction =
  | { readonly kind: 'complete'; readonly key: string; readonly comment: string }
  | { readonly kind: 'reopen'; readonly key: string; readonly comment: string };

export type MarkSkip = {
  readonly key: string;
  readonly reason: 'not-merged' | 'not-completed' | 'unknown-key' | 'reverted-in-same-deploy';
};

export type MarkResult =
  | {
      readonly ok: true;
      readonly direction: 'forward' | 'rollback' | 'redeploy';
      readonly actions: readonly MarkAction[];
      readonly skipped: readonly MarkSkip[];
    }
  | { readonly ok: false; readonly refused: 'bad-app' | 'bad-version' | 'bad-app-root' | 'bad-commit' };

const TRAILER = /^Refs: ([A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9})$/;
const REVERT_LINE = /^This reverts commit [0-9a-f]{40}(?:[0-9a-f]{24})?\.?$/m;

/**
 * Keys named by `Refs:` lines in the message's trailer block: its last paragraph, never the
 * subject (as git: a message of one paragraph has no trailers).
 */
export function refsKeys(message: string): string[] {
  const paragraphs = message
    .replace(/\r\n/g, '\n')
    .trimEnd()
    .split(/\n[ \t]*\n/)
    .filter((p) => p.trim() !== '');
  if (paragraphs.length < 2) return [];
  const last = paragraphs[paragraphs.length - 1] ?? '';
  const keys: string[] = [];
  for (const line of last.split('\n')) {
    const m = TRAILER.exec(line);
    if (m && TrackerKeySchema.safeParse(m[1]).success) keys.push(m[1] as string);
  }
  return keys;
}

/** git's own revert message: a `Revert "…"` subject and a `This reverts commit <sha>` line. */
export function isRevertCommit(message: string): boolean {
  return message.startsWith('Revert "') && REVERT_LINE.test(message);
}

function underRoot(path: string, root: string): boolean {
  if (!pathSegments(path)) return false;
  return root === '' || path === root || path.startsWith(`${root}/`);
}

export function planReleaseMark(input: DeployInput): MarkResult {
  if (!AppNameSchema.safeParse(input.app).success) return { ok: false, refused: 'bad-app' };
  if (!ReleaseVersionSchema.safeParse(input.version).success) return { ok: false, refused: 'bad-version' };
  if (input.previousVersion !== null && !ReleaseVersionSchema.safeParse(input.previousVersion).success)
    return { ok: false, refused: 'bad-version' };
  const root = input.appRoot.replace(/\/+$/, '');
  if (root !== '' && !pathSegments(root)) return { ok: false, refused: 'bad-app-root' };
  if (input.commits.some((c) => !ShaSchema.safeParse(c.sha).success)) return { ok: false, refused: 'bad-commit' };

  const cmp = input.previousVersion === null ? 1 : compareVersions(input.version, input.previousVersion);
  const direction = cmp > 0 ? 'forward' : cmp < 0 ? 'rollback' : 'redeploy';
  if (direction === 'redeploy') return { ok: true, direction, actions: [], skipped: [] };

  const released = new Set<string>();
  const rolledBack = new Set<string>();
  for (const c of input.commits) {
    if (!c.paths.some((p) => underRoot(p, root))) continue;
    const keys = refsKeys(c.message);
    const target = direction === 'rollback' || isRevertCommit(c.message) ? rolledBack : released;
    for (const k of keys) target.add(k);
  }

  const where = `${input.app}@${input.version}`;
  const actions: MarkAction[] = [];
  const skipped: MarkSkip[] = [];
  const status = (k: string): ItemStatus | undefined =>
    Object.hasOwn(input.statuses, k) ? input.statuses[k] : undefined;

  for (const key of [...rolledBack].sort()) {
    const s = status(key);
    if (s === undefined) skipped.push({ key, reason: 'unknown-key' });
    else if (s !== 'completed') skipped.push({ key, reason: 'not-completed' });
    else actions.push({ kind: 'reopen', key, comment: `rolled back in \`${where}\`` });
  }
  for (const key of [...released].sort()) {
    if (rolledBack.has(key)) {
      skipped.push({ key, reason: 'reverted-in-same-deploy' });
      continue;
    }
    const s = status(key);
    if (s === undefined) skipped.push({ key, reason: 'unknown-key' });
    else if (s !== 'merged') skipped.push({ key, reason: 'not-merged' });
    else actions.push({ kind: 'complete', key, comment: `released in \`${where}\`` });
  }
  return { ok: true, direction, actions, skipped };
}
