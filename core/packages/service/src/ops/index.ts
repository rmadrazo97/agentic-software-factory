// V8-11's running parts (plan-v0.8 3.1), one object for `main.ts` to start and stop (request V8-11
// §3): the session-hook socket (`operator.access`), and one tick a minute that records the update
// bot's offer (decision 63: read through the forge, hourly), takes the nightly dump when due, writes
// `patch.stale` once a day while the offered release is not running, and pages from the run log
// (both destinations). The admin commands are `ops/admin.ts`; the binary
// is `ops/factory-admin.ts`.
import type { DeployDump, DeployPages, Store } from '@asf/api';
import type { DumpStore } from '@asf/seams';
import type { ServiceLogger } from '../context.js';
import { runningDigest, runningRelease } from '../health.js';
import { type AccessListener, createAccessListener } from './access.js';
import { type DbTools, pgCliTools } from './db-tools.js';
import { createDumpScheduler } from './dump.js';
import { OFFER_READ_EVERY_MS } from './offer.js';
import { createPager, createPageWatcher, type DefencePageDeps, type Pager } from './pages.js';
import { patchStaleOf } from './rules.js';

export { ACCESS_SOCKET_PATH, createAccessListener } from './access.js';
export { type DbTools, pgCliTools, RESTORE_SCRATCH_DB } from './db-tools.js';
export { createDumpScheduler, runDump } from './dump.js';
export { OFFER_READ_EVERY_MS, offeredDigestOf, RELEASE_FILE_RE, readOfferedImage } from './offer.js';
export {
  createPager,
  createPageWatcher,
  type DefencePageDeps,
  defencePageOf,
  maliciousPageText,
  pageKindOf,
  pageText,
  safeDashboard,
} from './pages.js';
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
  /**
   * Decision 63: the image digest the update bot's open pull request offers (`readOfferedImage` on
   * the control repo), null when none is open; throws when the forge cannot be read. Absent: no
   * offer is read (an install without a forge, a test).
   */
  offer?: () => Promise<string | null>;
  /** v0.8 agentic defence (VS-6): the `alert.raise` and `security.fix` pages; absent: none sent. */
  defencePages?: DefencePageDeps;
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
  const watcher = createPageWatcher({
    store: d.store,
    pager,
    now: d.now,
    log: d.log,
    ...(d.defencePages ? { defence: d.defencePages } : {}),
  });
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
  let offerReadAt: number | null = null;
  let timer: NodeJS.Timeout | null = null;
  let ticking: Promise<void> | null = null;

  /** Decision 63: a new offer is recorded with the day it was first seen; an unchanged one is left as it is. */
  async function recordOffer(): Promise<void> {
    if (!d.offer) return;
    const now = d.now();
    if (offerReadAt !== null && now.getTime() - offerReadAt < OFFER_READ_EVERY_MS) return;
    offerReadAt = now.getTime();
    const digest = await d.offer();
    if (digest === null) return;
    const state = await d.store.getFactoryState();
    if (state.lastOfferedRelease === digest) return;
    await d.store.setOpsState({ lastOfferedRelease: digest, offeredAt: now });
    d.log.info('ops.release_offered');
  }

  async function patchStale(): Promise<void> {
    const now = d.now();
    const day = now.toISOString().slice(0, 10);
    if (staleDay === day) return;
    const state = await d.store.getFactoryState();
    // Correctness review 3: with no offer seen yet (decision 63: the update bot's pull request),
    // `patch.stale` cannot fire; say so once a day rather than stay silent.
    if (!state.lastOfferedRelease) d.log.warn('ops.patch_stale_untracked');
    const env = d.env ?? process.env;
    const due = patchStaleOf(
      { release: runningRelease(env), digest: runningDigest(env) },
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
      await step('offer', recordOffer);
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
        } catch (err) {
          // Inv-84's record is the cloud audit log; the digest's view is lost until this is fixed.
          // The reason is an error code or class name only (never the message, which may carry a path).
          const reason = (err as { code?: unknown } | null)?.code;
          d.log.error('ops.access_unavailable', {
            reason: typeof reason === 'string' ? reason : err instanceof Error ? err.name : 'unknown',
          });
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
