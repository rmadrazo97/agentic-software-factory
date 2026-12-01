// v0.8 agentic defence (plan-v0.8-security §5 VS-3/VS-6; FL-1; inv-86, inv-88): the post-install
// lockfile check, the control the user-level files cannot be (a project file, flag or variable
// overrides them). Before any push, every lockfile a run's step changed (the fixed table of
// `managerOfLockfile`) is checked against the same path at the run's parent commit: each version
// the run added comes from the public registry with a hash, is at least 7 days old (its publish
// time read by the service, decision 82) or exactly the run's one excepted version, and no version
// of an open `MAL-` item is locked. Anything it cannot read fails it; the publish is refused
// (`lockfile-check`), with the lockfile paths only.
import { type DepWatchStore, type Run, SreWakeupSchema, type Store } from '@asf/api';
import { checkLockfile, type LockedVersion, managerOfLockfile } from '../egress/pm-config.js';
import { watchWakeupOf } from '../watch/item-fields.js';
import type { RegistryMeta } from '../watch/registry.js';
import { NO_REGISTRY_META } from '../watch/registry.js';

/** One changed lockfile: its path, the parent's text (null: added) and the run's. */
export interface ChangedLockfile {
  path: string;
  base: string | null;
  head: string | null;
}

export interface LockfileGateDeps {
  store: Partial<Pick<Store, 'listLog' | 'cooldownVersion' | 'digestRows'>>;
  /** The watch's store (a watch item's key and first sighting, for its fixed fields). */
  defence?: { readonly depWatch?: Partial<DepWatchStore> };
  registry?: RegistryMeta;
  now: () => Date;
  /** The app's open `MAL-` versions; throws: unknown (the check then denies nothing it cannot name). */
  denied?: (app: string) => Promise<readonly LockedVersion[]>;
}

/** The package the run's item names (`event.item_opened`), for its excepted version; else null. */
export async function itemPackage(d: Pick<LockfileGateDeps, 'store' | 'defence'>, run: Run): Promise<string | null> {
  const store = d.store;
  if (!run.workItemId) return null;
  if (store.listLog) {
    const rows = await store.listLog({ workItemId: run.workItemId, limit: 200 });
    const row = rows.find((r) => r.event === 'event.item_opened');
    const w = row ? SreWakeupSchema.safeParse(row.data) : null;
    if (w?.success) return w.data.kind === 'security-update' ? (w.data.package ?? null) : null;
  }
  const w = await watchWakeupOf({ store, ...(d.defence ? { defence: d.defence } : {}) }, run.workItemId);
  return w?.kind === 'security-update' ? (w.package ?? null) : null;
}

/**
 * Scenario (cf), review A5: the pull request of a run with an excepted version says so: the one
 * version, its publish time as the service read it (decision 82), and that it will not auto-merge.
 * Empty for any other run.
 */
export async function cooldownNote(
  d: Pick<LockfileGateDeps, 'store' | 'registry' | 'defence'>,
  run: Run,
): Promise<string> {
  const version = d.store.cooldownVersion ? await d.store.cooldownVersion(run.id).catch(() => null) : null;
  if (version === null) return '';
  const pkg = await itemPackage(d, run).catch(() => null);
  const at = pkg ? await (d.registry ?? NO_REGISTRY_META).publishedAt('pnpm', pkg, version).catch(() => null) : null;
  const when = at ? at.toISOString().replace(/\.\d{3}Z$/, 'Z') : 'unknown';
  return `\n\n**Cooldown exception:** \`${pkg ?? 'the package'}@${version}\`, published ${when} (newer than the 7-day release age; the advisory's named fix). Would auto-merge: no (cooldown-exception).`;
}

/** The changed lockfile paths that fail the check (empty: every one passed, or none changed). */
export async function lockfileRefusals(
  d: LockfileGateDeps,
  run: Run,
  changed: readonly ChangedLockfile[],
): Promise<string[]> {
  const files = changed.filter((c) => managerOfLockfile(c.path) !== null);
  if (files.length === 0) return [];
  let excepted: { package: string; version: string } | null = null;
  const version = d.store.cooldownVersion ? await d.store.cooldownVersion(run.id).catch(() => null) : null;
  if (version !== null) {
    const pkg = await itemPackage(d, run).catch(() => null);
    if (pkg !== null) excepted = { package: pkg, version };
  }
  let denied: readonly LockedVersion[] = [];
  try {
    denied = d.denied ? await d.denied(run.app) : [];
  } catch {
    denied = [];
  }
  const registry = d.registry ?? NO_REGISTRY_META;
  const bad: string[] = [];
  for (const f of files) {
    const manager = managerOfLockfile(f.path);
    if (manager === null) continue;
    // A deleted lockfile adds nothing; the run's own install wrote no version.
    if (f.head === null) continue;
    try {
      const check = await checkLockfile({
        manager,
        base: f.base,
        head: f.head,
        excepted,
        denied,
        publishedAt: (name, v) => registry.publishedAt(manager, name, v),
        now: d.now(),
      });
      if (!check.ok) bad.push(f.path);
    } catch {
      bad.push(f.path);
    }
  }
  return bad;
}
