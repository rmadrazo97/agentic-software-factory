// AU-12 (#22): how one digest build reads. `/v1/digest` took 5 to 10 s on a small local factory:
// it read the store once per item and run (N+1), and the forge one call after another (each a
// GitHub round trip), the same heads twice (number 8 and the heartbeat block) and each app's mirror
// twice (a `git fetch` each). Two layers, both transparent to the code that reads:
//   - the store: `getRun`, `getWorkItem` and `listLog` by one item or run are remembered for the
//     build and gathered into one batched query (`getRuns`, `getWorkItems`, `listLogMany`) per turn
//     of the event loop, so reads made together (`Promise.all`) cost one query;
//   - the forge: the reads the digest makes are remembered across builds for `DIGEST_FORGE_TTL_MS`
//     (the heartbeat counts weeks: a five-minute-old check or review changes no number that
//     matters, and the console asks every minute), and at most `DIGEST_FORGE_CONCURRENCY` run at
//     once. A failed read is never remembered. A mirror fetched again drops the remembered default
//     branch of its repo, so a head read after the fetch is never older than the mirror.
// Nothing here changes what is read or how a missing read fails closed: only how often and when.
import type { RunLogEntry, Store } from '@asf/api';

export const DIGEST_FORGE_TTL_MS = 5 * 60_000;
export const DIGEST_FORGE_CONCURRENCY = 6;
/** The forge reads remembered across builds; every other forge call passes through (limited). */
const REMEMBERED: ReadonlySet<string> = new Set([
  'mirror',
  'defaultBranch',
  'checks',
  'reviewEvents',
  'readProtected',
  'codeowners',
  'teams',
]);
const BATCH_MAX = 1000;

/** At most `n` calls at once; the rest wait in order. */
export function limiter(n: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (fn) => {
    if (active < n) active += 1;
    else await new Promise<void>((r) => waiting.push(r));
    try {
      return await fn();
    } finally {
      // The slot passes to the next waiter, or is freed.
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

export interface ForgeCache {
  /** The forge as one build reads it: remembered reads valid at `now`, the concurrency limit. */
  forBuild<F extends object>(forge: F, now: Date): F;
}

export function createForgeCache(o: { ttlMs?: number; concurrency?: number } = {}): ForgeCache {
  const ttl = o.ttlMs ?? DIGEST_FORGE_TTL_MS;
  const limit = limiter(o.concurrency ?? DIGEST_FORGE_CONCURRENCY);
  const memo = new Map<string, { at: number; value: Promise<unknown> }>();
  const keyOf = (method: string, args: readonly unknown[]) => `${method}\u0000${JSON.stringify(args)}`;
  return {
    forBuild(forge, now) {
      const start = now.getTime();
      return new Proxy(forge, {
        get(target, prop) {
          const v = Reflect.get(target, prop) as unknown;
          if (typeof v !== 'function' || typeof prop !== 'string') return v;
          const call = (args: unknown[]) => limit(() => Promise.resolve(v.apply(target, args)));
          if (!REMEMBERED.has(prop)) return (...args: unknown[]) => call(args);
          return (...args: unknown[]) => {
            const key = keyOf(prop, args);
            const hit = memo.get(key);
            // Valid for the whole build when it was read less than `ttl` before the build began.
            if (hit && hit.at > start - ttl) return hit.value;
            if (prop === 'mirror') memo.delete(keyOf('defaultBranch', args));
            const value = call(args);
            const entry = { at: start, value };
            memo.set(key, entry);
            value.catch(() => {
              if (memo.get(key) === entry) memo.delete(key);
            });
            return value;
          };
        },
      });
    },
  };
}

type BatchStore = Pick<Store, 'getRun' | 'getWorkItem' | 'listLog'> &
  Partial<Pick<Store, 'getRuns' | 'getWorkItems' | 'listLogMany'>>;

/** One pending read: the ID and its promise's ends. */
interface Pending<V> {
  id: string;
  resolve(v: V): void;
  reject(e: unknown): void;
}

/**
 * Reads by ID, remembered, and gathered: the IDs asked for in one turn of the event loop are read
 * in one `many` call (chunks of `BATCH_MAX`). Without `many` (a store without the batched reads),
 * each ID is read alone, still remembered.
 */
function loader<V>(
  one: (id: string) => Promise<V>,
  many: ((ids: string[]) => Promise<Map<string, V>>) | undefined,
  absent: V,
): (id: string) => Promise<V> {
  const memo = new Map<string, Promise<V>>();
  let queue: Pending<V>[] = [];
  const flush = async () => {
    const batch = queue;
    queue = [];
    for (let i = 0; i < batch.length; i += BATCH_MAX) {
      const chunk = batch.slice(i, i + BATCH_MAX);
      try {
        const found = await (many as (ids: string[]) => Promise<Map<string, V>>)(chunk.map((p) => p.id));
        for (const p of chunk) p.resolve(found.get(p.id) ?? absent);
      } catch (e) {
        for (const p of chunk) {
          memo.delete(p.id);
          p.reject(e);
        }
      }
    }
  };
  return (id) => {
    const hit = memo.get(id);
    if (hit) return hit;
    let p: Promise<V>;
    if (many === undefined) {
      p = one(id);
    } else {
      p = new Promise<V>((resolve, reject) => {
        if (queue.length === 0) setImmediate(() => void flush());
        queue.push({ id, resolve, reject });
      });
    }
    memo.set(id, p);
    p.catch(() => memo.delete(id));
    return p;
  };
}

/** The store as one build reads it (see the header). Every other method passes through. */
export function batchingStore<S extends BatchStore>(store: S): S {
  const getRuns = store.getRuns?.bind(store);
  const getWorkItems = store.getWorkItems?.bind(store);
  const listLogMany = store.listLogMany?.bind(store);
  const byId = <V extends { id: string }>(xs: readonly V[]) => new Map(xs.map((x) => [x.id, x]));
  const run = loader((id) => store.getRun(id), getRuns && (async (ids) => byId(await getRuns(ids))), null);
  const item = loader(
    (id) => store.getWorkItem(id),
    getWorkItems && (async (ids) => byId(await getWorkItems(ids))),
    null,
  );
  const logs = new Map<string, (id: string) => Promise<RunLogEntry[]>>();
  const logLoader = (by: 'workItemId' | 'runId', limit: number | undefined) => {
    const key = `${by}:${limit ?? ''}`;
    let l = logs.get(key);
    if (l === undefined) {
      l = loader(
        (id) => store.listLog({ [by]: id, ...(limit === undefined ? {} : { limit }) }),
        listLogMany &&
          (async (ids) => {
            const rows = await listLogMany({
              ...(by === 'workItemId' ? { workItemIds: ids } : { runIds: ids }),
              ...(limit === undefined ? {} : { limit }),
            });
            const out = new Map<string, RunLogEntry[]>(ids.map((id) => [id, []]));
            for (const r of rows) out.get((by === 'workItemId' ? r.workItemId : r.runId) ?? '')?.push(r);
            return out;
          }),
        [],
      );
      logs.set(key, l);
    }
    return l;
  };
  return new Proxy(store, {
    get(target, prop) {
      if (prop === 'getRun') return run;
      if (prop === 'getWorkItem') return item;
      if (prop === 'listLog') {
        return (f: Parameters<Store['listLog']>[0]) => {
          // Only a first page by exactly one item or run is gathered; any other read passes through.
          const one = (f.workItemId === undefined) !== (f.runId === undefined) && f.afterId === undefined;
          if (!one) return target.listLog(f);
          return f.workItemId !== undefined
            ? logLoader('workItemId', f.limit)(f.workItemId)
            : logLoader('runId', f.limit)(f.runId as string);
        };
      }
      const v = Reflect.get(target, prop) as unknown;
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}
