// Decision 81 (with 76; plan-v0.8-security §4, review A6; inv-86): the dependency-file blocker and
// the dependency watch's fixes. `dependency-manifest` blocks auto-merge of every pull request that
// touches a dependency file, except a watch fix that changes only the advisory's package, to
// exactly its named fixed version, and passes the post-install lockfile check. Everything else that
// touches a dependency file stays blocked. The other blockers still apply (decision 75: only a
// review-optional repo can auto-merge at all; the low-risk tier, `cooldown-exception`, coverage).
//
// Read from the service's own facts only: the run (trigger, lane, agent), the item (not private),
// the item's fixed fields (`event.item_opened`, as the watch wrote them), the pull request's files,
// and the two trees from the mirror. Anything unreadable or off-shape keeps the blocker.
import { posix } from 'node:path';
import {
  AUTO_MERGE_BLOCKERS,
  type AutoMergeBlocker,
  type DepWatchStore,
  type Repo,
  type SreWakeup,
  SreWakeupSchema,
  type Store,
} from '@asf/api';
import { type Forge, git } from '@asf/seams';
import type { AutoMergeReport } from '../context.js';
import {
  checkLockfile,
  type LockedVersion,
  managerOfLockfile,
  type PackageManager,
  parseLockfile,
  SRE_AGENT_NAME,
} from '../egress/pm-config.js';
import { watchWakeupOf } from '../watch/item-fields.js';
import type { RegistryMeta } from '../watch/registry.js';

/** Manifests a watch fix may also change (the package's own line only). */
export const WATCH_FIX_MANIFESTS: readonly string[] = ['package.json', 'pyproject.toml'];
/** `package.json` keys that list dependencies: only these may differ, and only for the package. */
const DEP_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
/** A file read from the mirror at most (a lockfile; larger keeps the blocker). */
const FILE_MAX_BYTES = 20 * 1024 * 1024;

export interface WatchFixDeps {
  store: Pick<Store, 'getRun' | 'getWorkItem' | 'listLog' | 'cooldownVersion'> & Partial<Pick<Store, 'digestRows'>>;
  /** The watch's store (the item's key and first sighting, for its fixed fields). */
  defence?: { readonly depWatch?: Partial<DepWatchStore> };
  forge: Pick<Forge, 'mirror'>;
  registry: RegistryMeta;
  now: () => Date;
  /** Versions of the app's open `MAL-` items (the run guard's deny list); throws: unknown. */
  denied: (app: string) => Promise<readonly LockedVersion[]>;
}

/** The item's fixed fields as the watch wrote them, or null. */
async function wakeupOf(d: WatchFixDeps, workItemId: string): Promise<SreWakeup | null> {
  const rows = await d.store.listLog({ workItemId, limit: 200 });
  const row = rows.find((r) => r.event === 'event.item_opened');
  const parsed = row ? SreWakeupSchema.safeParse(row.data) : null;
  if (parsed?.success) return parsed.data;
  return watchWakeupOf({ store: d.store, ...(d.defence ? { defence: d.defence } : {}) }, workItemId);
}

/** PEP 503 for PyPI names; npm names compare as written. */
function sameName(manager: PackageManager, a: string, b: string): boolean {
  const norm = (s: string) => (manager === 'uv' ? s.toLowerCase().replace(/[-_.]+/g, '-') : s);
  return norm(a) === norm(b);
}

async function readAt(gitDir: string, sha: string, path: string): Promise<string | null> {
  const r = await git(['cat-file', 'blob', `${sha}:${path}`], { gitDir, check: false });
  if (r.code !== 0 || r.stdoutBuffer.length > FILE_MAX_BYTES) return null;
  return r.stdoutBuffer.toString('utf8');
}

/** `package.json`: equal except the package's own entry in the dependency maps. */
export function packageJsonOnly(base: string | null, head: string | null, pkg: string): boolean {
  if (base === null || head === null) return false;
  let a: Record<string, unknown>;
  let b: Record<string, unknown>;
  try {
    a = JSON.parse(base) as Record<string, unknown>;
    b = JSON.parse(head) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  const strip = (o: Record<string, unknown>) => {
    const c: Record<string, unknown> = { ...o };
    for (const k of DEP_KEYS) {
      const m = c[k];
      if (typeof m === 'object' && m !== null && !Array.isArray(m)) {
        const { [pkg]: _drop, ...rest } = m as Record<string, unknown>;
        c[k] = rest;
      }
    }
    return c;
  };
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

/** `pyproject.toml`: every changed line names the package (PEP 503 compared). */
export function pyprojectOnly(base: string | null, head: string | null, pkg: string): boolean {
  if (base === null || head === null) return false;
  const norm = (s: string) => s.toLowerCase().replace(/[-_.]+/g, '-');
  const want = norm(pkg);
  const a = base.split('\n');
  const b = head.split('\n');
  if (a.length !== b.length) return false;
  for (let n = 0; n < a.length; n += 1) {
    if (a[n] === b[n]) continue;
    const names = (l: string) => (norm(l).match(/[a-z0-9][a-z0-9-]*/g) ?? ([] as string[])).includes(want);
    if (!names(a[n] as string) || !names(b[n] as string)) return false;
  }
  return true;
}

/**
 * True when the run's pull request is a watch fix decision 81 exempts from `dependency-manifest`.
 * `files` are the pull request's changed paths; `baseSha`/`headSha` its two commits.
 */
export async function watchFixExempt(
  d: WatchFixDeps,
  i: { runId: string; repo: Repo; files: readonly string[]; baseSha: string; headSha: string },
): Promise<boolean> {
  try {
    const run = await d.store.getRun(i.runId);
    if (run?.trigger !== 'security-update' || run.lane !== 'maintenance' || run.agent !== SRE_AGENT_NAME) return false;
    const item = await d.store.getWorkItem(run.workItemId);
    // A `MAL-` finding's item is private (its fixed fields say `malicious`, refused below too).
    if (!item || item.raise?.private === true) return false;
    const w = await wakeupOf(d, item.id);
    if (w?.kind !== 'security-update' || w.malicious === true) return false;
    const pkg = w.package;
    const fixed = w.fixed ?? null;
    if (pkg === undefined || w.version === undefined || fixed === null || fixed === w.version) return false;
    if (i.files.length === 0) return false;
    const lockfiles = i.files.filter((f) => managerOfLockfile(f) !== null);
    if (lockfiles.length === 0) return false;
    if (i.files.some((f) => managerOfLockfile(f) === null && !WATCH_FIX_MANIFESTS.includes(posix.basename(f))))
      return false;
    const { gitDir } = await d.forge.mirror(i.repo);
    const cooldown = await d.store.cooldownVersion(run.id);
    const denied = await d.denied(run.app);
    for (const path of i.files) {
      const base = await readAt(gitDir, i.baseSha, path);
      const head = await readAt(gitDir, i.headSha, path);
      const manager = managerOfLockfile(path);
      if (manager === null) {
        const ok =
          posix.basename(path) === 'package.json' ? packageJsonOnly(base, head, pkg) : pyprojectOnly(base, head, pkg);
        if (!ok) return false;
        continue;
      }
      if (head === null) return false;
      // Only the package moves, and only to the named fixed version.
      const before = base === null ? { ok: true as const, entries: [] } : parseLockfile(manager, base);
      const after = parseLockfile(manager, head);
      if (!before.ok || !after.ok) return false;
      const key = (e: { name: string; version: string }) => `${e.name}\u0000${e.version}`;
      const was = new Set(before.entries.map(key));
      const is = new Set(after.entries.map(key));
      const added = after.entries.filter((e) => !was.has(key(e)));
      const removed = before.entries.filter((e) => !is.has(key(e)));
      if (added.length === 0) return false;
      if (added.some((e) => !sameName(manager, e.name, pkg) || e.version !== fixed)) return false;
      if (removed.some((e) => !sameName(manager, e.name, pkg))) return false;
      // And the post-install check passes on it (source, age or the one exception, no `MAL-`).
      const check = await checkLockfile({
        manager,
        base,
        head,
        excepted: cooldown === null ? null : { package: pkg, version: cooldown },
        denied,
        publishedAt: (name, version) => d.registry.publishedAt(manager, name, version),
        now: d.now(),
      });
      if (!check.ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** The report without `dependency-manifest` (decision 81); only that blocker is ever removed. */
export function withoutDependencyManifest(r: AutoMergeReport): AutoMergeReport {
  if (!r.blockers.includes('dependency-manifest')) return r;
  const blockers = AUTO_MERGE_BLOCKERS.filter(
    (b: AutoMergeBlocker) => b !== 'dependency-manifest' && r.blockers.includes(b),
  );
  return { would: blockers.length === 0, blockers };
}
