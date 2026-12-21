// Ship v1 (F3): the deploy state `status {key}` shows on a merged item. It reads the check named
// `deploy` on the item's merge commit (the `merge.decision` row's `mergeSha`) through `ctx.forge`, the
// factory App's own token (Checks: read, which it already has). Display only: no gate, merge, accept
// or undo reads it, so a forged check named `deploy` changes nothing.
//
// Bounded: one read per repo and commit per `DEPLOY_CHECK_CACHE_MS` (reads in flight are shared), at
// most `DEPLOY_READ_CACHE_MAX` cached commits, and a read that takes longer than
// `DEPLOY_READ_TIMEOUT_MS` is `unknown`. A failed read is `unknown`, never a pass, and never fails
// the status call. List rows (`status` list, `history`, `needs-you`) never call this.
import {
  type CheckStatus,
  DEPLOY_CHECK_CACHE_MS,
  type DeployCheck,
  deployCheckOf,
  type Repo,
  ShaSchema,
  type WorkItem,
} from '@asf/api';
import type { ServiceContext } from '../context.js';

/** The most repo-and-commit reads kept at once; the oldest goes first. */
export const DEPLOY_READ_CACHE_MAX = 256;
/** A forge read slower than this is `unknown`, so a slow forge cannot hold the status call. */
export const DEPLOY_READ_TIMEOUT_MS = 10_000;

type Read = readonly { readonly name: string; readonly status: CheckStatus }[] | null;
interface Entry {
  readonly until: number;
  readonly read: Promise<Read>;
}

export type DeployReadCtx = Pick<ServiceContext, 'store' | 'forge' | 'factory' | 'clock' | 'log'>;

/** One cache per forge, so a test's fresh forge starts empty and the service shares one. */
const byForge = new WeakMap<object, Map<string, Entry>>();

function cacheOf(ctx: DeployReadCtx): Map<string, Entry> {
  let c = byForge.get(ctx.forge);
  if (c === undefined) {
    c = new Map();
    byForge.set(ctx.forge, c);
  }
  return c;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('deploy read timed out')), ms);
    timer.unref?.();
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** The checks of `sha` in `repo`, from the cache when read within `DEPLOY_CHECK_CACHE_MS`; `null`: unreadable. */
function checksOf(ctx: DeployReadCtx, repo: Repo, sha: string, key: string): Promise<Read> {
  const cache = cacheOf(ctx);
  const now = ctx.clock.now().getTime();
  const id = `${repo.owner}/${repo.name}@${sha}`;
  const hit = cache.get(id);
  if (hit !== undefined && hit.until > now) return hit.read;
  cache.delete(id);
  for (const [k, e] of cache) if (e.until <= now) cache.delete(k);
  while (cache.size >= DEPLOY_READ_CACHE_MAX) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
  const read: Promise<Read> = withTimeout(
    Promise.resolve().then(() => ctx.forge.checks(repo, sha)),
    DEPLOY_READ_TIMEOUT_MS,
  ).then(
    (rows) => rows.map((r) => ({ name: r.name, status: r.status })),
    () => {
      ctx.log.warn('status.deploy_unreadable', { key });
      return null;
    },
  );
  cache.set(id, { until: now + DEPLOY_CHECK_CACHE_MS, read });
  return read;
}

/**
 * `{ deploy }` for a merged item whose merge commit is on record and whose app is in the applied
 * config; `{}` otherwise (the field is left out).
 */
export async function deployOf(
  ctx: DeployReadCtx,
  item: Pick<WorkItem, 'id' | 'key' | 'app' | 'state'>,
): Promise<{ deploy?: DeployCheck }> {
  if (item.state !== 'merged') return {};
  const repo = ctx.factory.current()?.apps[item.app]?.repo;
  if (!repo) return {};
  const row = await ctx.store.latestItemLog({
    workItemId: item.id,
    event: 'merge.decision',
    data: { check: 'merged' },
  });
  const sha = ShaSchema.safeParse(row?.event === 'merge.decision' ? row.data.mergeSha : null);
  if (!sha.success) return {};
  const deploy = deployCheckOf(sha.data, await checksOf(ctx, repo, sha.data, item.key));
  return deploy ? { deploy } : {};
}
