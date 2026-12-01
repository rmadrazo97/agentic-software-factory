// The shape of one `factory-admin` command (plan-v0.8 3.1). Apart from `admin.ts` so the command
// files (`items/admin.ts`, `people/admin.ts`, `ops/admin.ts`) and the table import no cycle.
import type { Store } from '@asf/api';
import type { Clock, DumpStore, Tracker } from '@asf/seams';
import type { ServiceConfig } from './context.js';
import type { DepWatchAppReport } from './watch/watch.js';

/** Exit codes: 0 done, 1 the command ran and failed, 2 bad usage, 3 not built yet. */
export const ADMIN_EXIT = { ok: 0, failed: 1, usage: 2, notBuilt: 3 } as const;
export type AdminExit = (typeof ADMIN_EXIT)[keyof typeof ADMIN_EXIT];

export interface AdminIo {
  out(line: string): void;
  err(line: string): void;
}

/** What a command gets: the store and the two v0.8 seams, opened by the binary's entry (V8-11). */
export interface AdminDeps {
  store: Store;
  config: ServiceConfig;
  tracker: Tracker;
  dumpStore: DumpStore;
  clock: Clock;
  io: AdminIo;
  /** v0.8 agentic defence (VS-6): the watch run, wired only with `deploy.depWatch` (absent: off). */
  depWatch?: (o: { apps?: readonly string[] }) => Promise<DepWatchAppReport[]>;
}

/**
 * One command (request ahead-v08-people 6: V8-8's shape). `D` is what the command reads of
 * `AdminDeps`; `out` is fixed text, printed by `runAdmin` (to stderr when the code is not 0).
 */
export interface AdminCommand<D = AdminDeps> {
  /** The first word on the command line. */
  readonly name: string;
  readonly usage: string;
  run(args: readonly string[], deps: D): Promise<{ code: AdminExit; out: string }>;
}
