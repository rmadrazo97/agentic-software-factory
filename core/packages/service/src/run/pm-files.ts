// v0.8 agentic defence (plan-v0.8-security §5 VS-3, VS-6; FL-1; inv-86): the package managers'
// user-level settings in every sandboxed run step, and the one cooldown exception.
//
// - Files (`packageManagerFiles`): `.npmrc` (scripts off, the 7-day release age for npm and pnpm 10;
//   pnpm 11 ignores it and takes the same settings from the `pnpm_config_*` variables)
//   and `uv.toml` (`exclude-newer`), written beside the worktree in `PM_DIR`, and named by the
//   step's variables (`npm_config_userconfig`, `UV_CONFIG_FILE`, relative to the worktree, the
//   commands' working folder), with the variables that outrank a project file
//   (`packageManagerEnv`, security review 5). A command run from another folder loses the file
//   but keeps the variables; the post-install lockfile check stays the control either way.
// - The exception (`cooldownException`): an `sre` run of a `security-update` item only, on its
//   item's fixed fields, for pnpm only, never for a `MAL-` item, and only when OSV says the fixed
//   version is not itself malicious. `runs.cooldown_version` is written first; the files name the
//   version only once that write has returned (else they are written without it).
import { posix } from 'node:path';
import { type Run, type SreWakeup, SreWakeupSchema } from '@asf/api';
import type { ServiceContext } from '../context.js';
import {
  type CooldownException,
  cooldownException,
  MANAGER_ECOSYSTEM,
  managerOfLockfile,
  type PackageManager,
  packageManagerEnv,
  packageManagerFiles,
  USER_FILES,
} from '../egress/pm-config.js';
import { watchWakeupOf } from '../watch/item-fields.js';

/** The step folder that holds the user-level files (beside `worktree/`, never in it). */
export const PM_DIR = 'pm';
const FROM_CWD = `../${PM_DIR}`;

/** The step's files (relative to `PM_DIR`) and the variables every command of the step gets. */
export interface StepPackageConfig {
  files: Record<string, string>;
  env: Record<string, string>;
  /** The excepted version written to the run row (null: none). */
  cooldownVersion: string | null;
}

/** The settings for one step, given the run's exception (null: none). */
export function stepPackageConfig(exception: CooldownException | null): StepPackageConfig {
  const pm = packageManagerFiles(exception);
  return {
    files: pm.files,
    env: {
      ...packageManagerEnv(),
      // pnpm 11 reads no `.npmrc` setting but auth, so the one exception also goes in its variable;
      // only the JSON array form is honoured (checked with pnpm 11.1.3, 2026-12-11).
      ...(exception
        ? { pnpm_config_minimum_release_age_exclude: JSON.stringify([`${exception.package}@${exception.version}`]) }
        : {}),
      npm_config_userconfig: posix.join(FROM_CWD, USER_FILES.npmrc),
      UV_CONFIG_FILE: posix.join(FROM_CWD, USER_FILES.uv),
    },
    cooldownVersion: pm.cooldownVersion,
  };
}

/** The item's fixed fields as the watch or the forge poll wrote them, or null. */
async function wakeupOfItem(
  ctx: Pick<ServiceContext, 'store' | 'defence'>,
  workItemId: string,
): Promise<SreWakeup | null> {
  const rows = await ctx.store.listLog({ workItemId, limit: 200 });
  const row = rows.find((r) => r.event === 'event.item_opened');
  const parsed = row ? SreWakeupSchema.safeParse(row.data) : null;
  if (parsed?.success) return parsed.data;
  // The watch's row names no item: found by the item's key and first sighting.
  return watchWakeupOf(ctx, workItemId);
}

/**
 * The run's exception, after `runs.cooldown_version` was written for it; null: none (any fact
 * missing, refused or unwritten). A run that has one already keeps exactly that version.
 */
export async function runException(
  ctx: Pick<ServiceContext, 'store' | 'forge' | 'factory' | 'log' | 'defence'>,
  run: Run,
): Promise<CooldownException | null> {
  if (run.trigger !== 'security-update' || run.lane !== 'maintenance') return null;
  try {
    const item = await ctx.store.getWorkItem(run.workItemId);
    if (!item) return null;
    const wakeup = await wakeupOfItem(ctx, item.id);
    const w = wakeup?.kind === 'security-update' ? wakeup : null;
    const repo = ctx.factory.current()?.apps[run.app]?.repo;
    let manager: PackageManager | null = null;
    if (w && repo) {
      const managers = new Set(
        (await ctx.forge.lockfiles(repo, run.appCommit))
          .map((l) => managerOfLockfile(l.path))
          .filter((m): m is PackageManager => m !== null && MANAGER_ECOSYSTEM[m] === w.ecosystem),
      );
      // One manager of the package's ecosystem locks the app; two or none: no exception.
      if (managers.size === 1) manager = [...managers][0] ?? null;
    }
    let malOnFixed: boolean | null = null;
    const advisories = ctx.defence?.advisories;
    if (w?.package !== undefined && w.fixed && advisories) {
      try {
        const hits = await advisories.query([
          { ecosystem: w.ecosystem, name: w.package, version: w.fixed, publicRegistry: true },
        ]);
        malOnFixed = hits.some((h) => h.malicious);
      } catch {
        malOnFixed = null;
      }
    }
    const decided = cooldownException({
      run,
      item: { private: item.raise?.private === true || w?.malicious === true, eventKind: 'security-update' },
      wakeup,
      manager,
      malOnFixed,
    });
    if (!decided.ok) {
      ctx.log.info('run.cooldown_none', { runId: run.id, reason: decided.reason });
      return null;
    }
    await ctx.store.setCooldownVersion({ runId: run.id, version: decided.exception.version, actor: 'service' });
    return decided.exception;
  } catch {
    ctx.log.warn('run.cooldown_unwritten', { runId: run.id });
    return null;
  }
}
