// `openStore`: the Postgres implementation of the store port (@asf/api `Store`).
import type {
  AskStore,
  DepWatchStore,
  LessonStore,
  LinkStore,
  PagedKeys,
  Store,
  StoreQueries,
  TrackerUpdateStore,
  TriggerStore,
  VisualStore,
} from '@asf/api';
import pg from 'pg';
import { askStore } from './ask.js';
import { chatLinkStore } from './chat-links.js';
import { SERVICE_ROLE, serviceClientConfig } from './connection.js';
import { PoolDb } from './db.js';
import { depWatchStore, type MaliciousDepStore } from './depwatch.js';
import { lessonStore } from './lessons.js';
import { pagedKeys } from './pages.js';
import { bindQueries } from './queries.js';
import { withSandboxSlot } from './slot.js';
import { trackerUpdateStore } from './tracker-updates.js';
import { type HookLedgerRelease, triggerStore } from './triggers.js';
import { visualStore } from './visuals.js';

export interface StoreOptions {
  /** A login that is a member of `asf_service` (or a superuser, in tests). Never logged. */
  databaseUrl: string;
  /** Pool size (default 10). The slot lock uses one more connection while held. */
  poolMax?: number;
  /** Connection errors on idle clients; the pool drops the client either way. */
  onError?: (e: Error) => void;
}

/**
 * v0.8 agentic defence (plan-v0.8-security §4): the store port plus the three ports of its own
 * (`TriggerStore`, `DepWatchStore`, `PagedKeys`), each over the same pool. Wave B fills them (VS-1,
 * VS-4, VS-2); until then each throws `StoreNotBuilt`. Nothing calls them while the modules are off.
 */
export type PgStore = Store & {
  /** With `releaseHookDelivery` (security review 3) until the api's port carries it. */
  readonly triggers: TriggerStore & HookLedgerRelease;
  /** With the `MAL-` queries (security review 2) until the api's port carries them. */
  readonly depWatch: DepWatchStore & MaliciousDepStore;
  readonly pagedKeys: PagedKeys;
  /** v1.x ASK (wave 1 wiring): the `ask` run and its log; written only while `DeployConfig.ask` is set. */
  readonly asks: AskStore;
  /** v1.x CHT (wave 2 wiring): `chat_links`; written only while `DeployConfig.chat` is set. */
  readonly chatLinks: LinkStore;
  /** AU-2: `tracker_updates` and `item_follow_ups`; written only while AU-2 is on. */
  readonly trackerUpdates: TrackerUpdateStore;
  /** AU-19: `item_visuals`; written only while the visual pack is pinned. */
  readonly visuals: VisualStore;
  /** AU-17: `lessons` and `lesson_proposals`; written only while `policy.spec.learn: true`. */
  readonly lessons: LessonStore;
};

export class StoreRoleError extends Error {
  override readonly name = 'StoreRoleError';
}

/**
 * Opens a pool whose connections all run as `asf_service`, and checks that they do (fails
 * closed: a store that would run as the table owner is refused).
 */
export async function openStore(o: StoreOptions): Promise<PgStore> {
  const config = serviceClientConfig(o.databaseUrl);
  const onError = o.onError ?? (() => undefined);
  const pool = new pg.Pool({ ...config, max: o.poolMax ?? 10 });
  pool.on('error', onError);
  try {
    const rows = await pool.query<{ role: string }>('SELECT current_user AS role');
    if (rows.rows[0]?.role !== SERVICE_ROLE) throw new StoreRoleError(`store connections must run as ${SERVICE_ROLE}`);
  } catch (e) {
    await pool.end().catch(() => undefined);
    throw e;
  }

  const db = new PoolDb(pool);
  const queries = bindQueries(db);
  return {
    ...queries,
    tx: <T>(fn: (q: StoreQueries) => Promise<T>) => db.atomic((t) => fn(bindQueries(t))),
    withSandboxSlot: (fn, opts) => withSandboxSlot(config, fn, opts, onError),
    ping: async () => {
      await pool.query('SELECT 1');
    },
    close: () => pool.end(),
    triggers: triggerStore(db),
    depWatch: depWatchStore(db),
    pagedKeys: pagedKeys(db),
    asks: askStore(db),
    // v1.x CHT (wave 2)
    chatLinks: chatLinkStore(db),
    // AU-2
    trackerUpdates: trackerUpdateStore(db),
    // AU-19
    visuals: visualStore(db),
    // AU-17
    lessons: lessonStore(db),
  };
}
