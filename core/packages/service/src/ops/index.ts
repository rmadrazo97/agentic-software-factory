// V8-11's running parts (plan-v0.8 3.1), one object for `main.ts` to start and stop (request V8-11
// §3): the session-hook socket (`operator.access`), and one tick a minute that takes the nightly
// dump when due, writes `patch.stale` once a day while the offered release is not running, and
// pages from the run log (both destinations). The admin commands are `ops/admin.ts`; the binary
// is `ops/factory-admin.ts`.
import type { DeployDump, DeployPages, Store } from '@asf/api';
import type { DumpStore } from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { runningRelease } from '../health.js';
import { type AccessListener, createAccessListener } from './access.js';
import { type DbTools, pgCliTools } from './db-tools.js';
import { createDumpScheduler } from './dump.js';
import { createPager, createPageWatcher, type Pager } from './pages.js';
import { patchStaleOf } from './rules.js';

export { ACCESS_SOCKET_PATH, createAccessListener } from './access.js';
export { type DbTools, pgCliTools, RESTORE_SCRATCH_DB } from './db-tools.js';
export { createDumpScheduler, runDump } from './dump.js';
export { createPager, createPageWatcher, pageKindOf, pageText } from './pages.js';
export { runRestoreCheck } from './restore.js';
export { ageHours, compareRowCounts, dumpDue, installGate, patchStaleOf } from './rules.js';

export const OPS_TICK_MS = 60_000;

export interface OpsDeps {
  deploy: { dump?: DeployDump; pages?: DeployPages } | undefined;
  postgresUrl: string;
  store: Pick<Store, 'appendLog' | 'getFactoryState' | 'setOpsState' | 'listLog' | 'exportBacklog'>;
  dumpStore: DumpStore;
  now: () => Date;
  log: ServiceLogger;
  /** Tests: fakes for the tools, the socket path, fetch and the environment. */
  tools?: DbTools;
  accessSocketPath?: string;
  fetch?: typeof fetch;
  env?: Readonly<Record<string, string | undefined>>;
  /** Default true; false leaves the socket off (a host without the hook folder). */
  access?: boolean;
}

export interface Ops {
  readonly pager: Pager;
  start(): Promise<void>;
  stop(): Promise<void>;
  /** One pass of the minute tick (tests call it directly). */
  tick(): Promise<void>;
}

export function createOps(d: OpsDeps): Ops {
  const tools = d.tools ?? pgCliTools({ url: d.postgresUrl });
  const dumps = createDumpScheduler({
    dump: d.deploy?.dump,
    store: d.store,
    dumpStore: d.dumpStore,
    tools,
    now: d.now,
    log: d.log,
  });
  const pager = createPager({
    pages: d.deploy?.pages,
    store: d.store,
    now: d.now,
    log: d.log,
    ...(d.fetch ? { fetch: d.fetch } : {}),
  });
  const watcher = createPageWatcher({ store: d.store, pager, now: d.now, log: d.log });
  const access: AccessListener | null =
    d.access === false
      ? null
      : createAccessListener({
          store: d.store,
          now: d.now,
          log: d.log,
          ...(d.accessSocketPath ? { path: d.accessSocketPath } : {}),
        });
  let staleDay: string | null = null;
  let timer: NodeJS.Timeout | null = null;
  let ticking: Promise<void> | null = null;

  async function patchStale(): Promise<void> {
    const now = d.now();
    const day = now.toISOString().slice(0, 10);
    if (staleDay === day) return;
    const state = await d.store.getFactoryState();
    // Correctness review 3: with no offer recorded (`factory-admin release-offered`), `patch.stale`
    // cannot fire; say so once a day rather than stay silent.
    if (!state.lastOfferedRelease) d.log.warn('ops.patch_stale_untracked');
    const due = patchStaleOf(
      runningRelease(d.env ?? process.env),
      { release: state.lastOfferedRelease ?? null, at: state.offeredAt ?? null },
      now,
    );
    staleDay = day;
    if (!due) return;
    await d.store.appendLog({
      event: 'patch.stale',
      data: due,
      workItemId: null,
      runId: null,
      stepId: null,
      decision: 'info',
      reason: null,
      actor: 'service',
    });
  }

  async function step(name: string, f: () => Promise<unknown>): Promise<void> {
    try {
      await f();
    } catch {
      d.log.warn('ops.tick_failed', { part: name });
    }
  }

  async function tick(): Promise<void> {
    ticking ??= (async () => {
      await step('patch-stale', patchStale);
      // Pages first: a dump can take minutes.
      await step('pages', () => watcher.tick());
      await step('dump', () => dumps.tick());
    })().finally(() => {
      ticking = null;
    });
    return ticking;
  }

  return {
    pager,
    async start() {
      if (access) {
        try {
          await access.listen();
        } catch {
          // Inv-84's record is the cloud audit log; the digest's view is lost until this is fixed.
          d.log.error('ops.access_unavailable');
        }
      }
      timer = setInterval(() => void tick(), OPS_TICK_MS);
      timer.unref();
      void tick();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = null;
      await ticking?.catch(() => undefined);
      await access?.close();
    },
    tick,
  };
}
