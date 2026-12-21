// Ship v1 (F3): the deploy read on a merged item. The check named `deploy` on the merge commit, read
// through the factory's forge, cached 30 s per repo and commit, bounded, and never failing status.
import { DEPLOY_CHECK_CACHE_MS, DeployCheckSchema, type WorkItem } from '@asf/api';
import { describe, expect, it, vi } from 'vitest';
import { DEPLOY_READ_CACHE_MAX, type DeployReadCtx, deployOf } from './deploy-read.js';

const SHA = 'a'.repeat(40);
const REPO = { owner: 'o', name: 'web' };
type Row = { name: string; status: 'success' | 'failure' | 'pending' | 'neutral' };

function world(opts: { rows?: Row[]; fail?: boolean; mergeSha?: string | null; hang?: boolean } = {}) {
  let now = Date.parse('2026-12-21T10:00:00Z');
  const calls: string[] = [];
  const warns: string[] = [];
  const logReads: unknown[] = [];
  const forge = {
    checks: async (r: { owner: string; name: string }, sha: string) => {
      calls.push(`${r.owner}/${r.name}@${sha}`);
      if (opts.hang) return new Promise<Row[]>(() => {});
      if (opts.fail) throw new Error('forge down');
      return opts.rows ?? [];
    },
  };
  const ctx = {
    forge,
    clock: { now: () => new Date(now) },
    log: { info: () => {}, warn: (e: string) => warns.push(e), error: () => {} },
    factory: { current: () => ({ apps: { web: { repo: REPO } } }) },
    store: {
      latestItemLog: async (f: unknown) => {
        logReads.push(f);
        return opts.mergeSha === null
          ? null
          : { event: 'merge.decision', data: { check: 'merged', merged: true, mergeSha: opts.mergeSha ?? SHA } };
      },
    },
  } as unknown as DeployReadCtx;
  return { ctx, calls, warns, logReads, tick: (ms: number) => (now += ms) };
}

const item = (over: Partial<WorkItem> = {}) =>
  ({ id: '00000000-0000-4000-8000-000000000001', key: 'WEB-1', app: 'web', state: 'merged', ...over }) as WorkItem;

describe('Ship v1 (F3): deployOf', () => {
  it('reads the deploy check on the merge commit (passed, with the sha)', async () => {
    const w = world({
      rows: [
        { name: 'code-health', status: 'failure' },
        { name: 'deploy', status: 'success' },
      ],
    });
    expect(await deployOf(w.ctx, item())).toEqual({ deploy: { state: 'passed', sha: SHA } });
    expect(w.calls).toEqual([`o/web@${SHA}`]);
    expect(w.logReads).toEqual([{ workItemId: item().id, event: 'merge.decision', data: { check: 'merged' } }]);
  });

  it('maps every state; none when there is no deploy check', async () => {
    for (const [status, state] of [
      ['failure', 'failed'],
      ['pending', 'pending'],
      ['neutral', 'skipped'],
    ] as const) {
      const w = world({ rows: [{ name: 'deploy', status }] });
      expect((await deployOf(w.ctx, item())).deploy?.state).toBe(state);
    }
    expect((await deployOf(world({ rows: [{ name: 'Deploy', status: 'success' }] }).ctx, item())).deploy?.state).toBe(
      'none',
    );
  });

  it('a failed forge read is unknown, logged, and the call still answers', async () => {
    const w = world({ fail: true });
    expect(await deployOf(w.ctx, item())).toEqual({ deploy: { state: 'unknown', sha: SHA } });
    expect(w.warns).toEqual(['status.deploy_unreadable']);
  });

  it('a forge that throws at once is unknown too', async () => {
    const w = world();
    const ctx = {
      ...w.ctx,
      forge: {
        checks: () => {
          throw new Error('no forge');
        },
      },
    } as unknown as DeployReadCtx;
    expect(await deployOf(ctx, item())).toEqual({ deploy: { state: 'unknown', sha: SHA } });
  });

  it('a read slower than the bound is unknown', async () => {
    vi.useFakeTimers();
    try {
      const w = world({ hang: true });
      const p = deployOf(w.ctx, item());
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await p).toEqual({ deploy: { state: 'unknown', sha: SHA } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('no field when the item is not merged, has no merge sha, or its app is not configured', async () => {
    const w = world({ rows: [{ name: 'deploy', status: 'success' }] });
    expect(await deployOf(w.ctx, item({ state: 'in_review' }))).toEqual({});
    expect(await deployOf(w.ctx, item({ app: 'gone' }))).toEqual({});
    expect(await deployOf(world({ mergeSha: null }).ctx, item())).toEqual({});
    expect(await deployOf(world({ mergeSha: 'not-a-sha' }).ctx, item())).toEqual({});
    expect(w.calls).toEqual([]);
    expect(w.logReads).toEqual([]);
  });

  it('two reads within 30 s make one forge call; after 30 s it reads again', async () => {
    const w = world({ rows: [{ name: 'deploy', status: 'pending' }] });
    await deployOf(w.ctx, item());
    w.tick(DEPLOY_CHECK_CACHE_MS - 1);
    await deployOf(w.ctx, item());
    expect(w.calls).toHaveLength(1);
    w.tick(1);
    await deployOf(w.ctx, item());
    expect(w.calls).toHaveLength(2);
  });

  it('the cache holds a bounded number of commits', async () => {
    const w = world({ rows: [] });
    for (let i = 0; i <= DEPLOY_READ_CACHE_MAX; i++) {
      const sha = i.toString(16).padStart(40, '0');
      const ctx = {
        ...w.ctx,
        store: {
          latestItemLog: async () => ({ event: 'merge.decision', data: { check: 'merged', mergeSha: sha } }),
        },
      } as unknown as DeployReadCtx;
      await deployOf(ctx, item());
    }
    // The first commit was dropped to make room, so reading it again calls the forge.
    const first = {
      ...w.ctx,
      store: {
        latestItemLog: async () => ({
          event: 'merge.decision',
          data: { check: 'merged', mergeSha: '0'.repeat(40) },
        }),
      },
    } as unknown as DeployReadCtx;
    await deployOf(first, item());
    expect(w.calls).toHaveLength(DEPLOY_READ_CACHE_MAX + 2);
  });

  it('the field parses as the status output says', async () => {
    const w = world({ rows: [{ name: 'deploy', status: 'success' }] });
    const { deploy } = await deployOf(w.ctx, item());
    expect(DeployCheckSchema.safeParse(deploy).success).toBe(true);
  });
});
