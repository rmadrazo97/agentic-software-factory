// `factory-admin depwatch [--app <name>]` (plan-v0.8-security §1, VS-6): the daily dependency watch,
// now. The binary has no loop: `wiring.adminAdapters` builds the watch's own context (the forge,
// the tracker, the applied configuration, the store's watch ports and the pinned scanner) only when
// `deploy.depWatch` is configured; otherwise the command says the watch is off. Output: counts and
// item keys only (no package, path or advisory ID).
import type { AdminCommand, AdminDeps } from '../admin-command.js';
import { ADMIN_EXIT } from '../admin-command.js';
import type { DepWatchAppReport } from './watch.js';

export const DEPWATCH_USAGE = 'depwatch [--app <name>]   run the dependency watch now (every watched app, or one)';

/** The watch run `adminAdapters` wires; absent: the watch is off on this host. */
export type AdminDepWatch = (o: { apps?: readonly string[] }) => Promise<DepWatchAppReport[]>;

const APP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

/** One line per app: counts and the opened item keys. */
export function depWatchReportLine(r: DepWatchAppReport): string {
  const opened = r.opened.length > 0 ? ` (${r.opened.join(', ')})` : '';
  return `${r.app}: ${r.failed ? 'not checked (failed)' : 'checked'}; packages ${r.packages}; not watched ${r.notWatched}; not checked ${r.notChecked}; opened ${r.opened.length}${opened}; occurrences ${r.occurrences}; runs started ${r.started}; waiting ${r.waiting}`;
}

export const depWatchCommand: AdminCommand<AdminDeps & { depWatch?: AdminDepWatch }> = {
  name: 'depwatch',
  usage: DEPWATCH_USAGE,
  async run(args, deps) {
    let apps: string[] | undefined;
    if (args.length === 2 && args[0] === '--app' && APP_RE.test(args[1] ?? '')) apps = [args[1] as string];
    else if (args.length !== 0) return { code: ADMIN_EXIT.usage, out: `usage: factory-admin ${DEPWATCH_USAGE}` };
    if (!deps.depWatch)
      return { code: ADMIN_EXIT.failed, out: 'depwatch: the watch is off (deploy.depWatch with scannerDigest)' };
    const reports = await deps.depWatch(apps ? { apps } : {});
    if (reports.length === 0) {
      return {
        code: ADMIN_EXIT.ok,
        out: 'depwatch: no watched app ran (paused, killed, or no app lists security-update)',
      };
    }
    const failed = reports.some((r) => r.failed);
    return { code: failed ? ADMIN_EXIT.failed : ADMIN_EXIT.ok, out: reports.map(depWatchReportLine).join('\n') };
  },
};
